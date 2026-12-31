import { addDays, addMonths, formatDate } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { flatten, position } from '../../../core/reports/statements.ts'
import type { Db } from '../../db.ts'
import type { Client, LegalForm } from '../../module.ts'
import { reconcile } from '../assets/capture.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { cropDuty, cropsPage } from '../industry/farming/crops.ts'
import { openItems } from '../opos/service.ts'
import { balancesAt, previousYear } from '../reports/data.ts'
import type { HgbStatement } from '../reports/service.ts'
import { cashLimitHelper } from './helpers/cashLimit.ts'
import { provisionHelper } from './helpers/provisions.ts'
import { helperState, scopeOf, workInput } from './helpers/frame.ts'
import { taxProvision } from './helpers/taxes.ts'
import { entityOf, sizeName } from '../../../core/closing/entity.ts'
import { openClearing } from './clearing.ts'
import { declarationOf } from './records.ts'
import { carryDifferences } from './service.ts'
import type { SizeView } from './size.ts'
import { vatFindings } from './vatCheck.ts'

/** What the program can say about a step of the checklist by itself. */
export interface AutoCheck {
  ok: boolean
  text: string
  /** Where one step puts it right. */
  page?: string
}
interface Scope {
  db: Db
  client: Client
  fy: FiscalYear
  statement: HgbStatement
  size: SizeView | null
}
const good = (text: string): AutoCheck => ({ ok: true, text })
const bad = (text: string): AutoCheck => ({ ok: false, text })
const share = (a: number, b: number) => (b ? a / b : 0)
const percent = (n: number) => `${(n * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`

/** A loss that forces a meeting of the owners; the UG has a rule of its own (§ 5a Abs. 4 GmbHG), other legal forms have none. */
const halfLost: Partial<Record<LegalForm, string>> = {
  gmbh: 'Mehr als die Hälfte des Stammkapitals ist verloren (§ 49 Abs. 3 GmbHG).',
  ag: 'Mehr als die Hälfte des Grundkapitals ist verloren (§ 92 Abs. 1 AktG).',
  eg: 'Der Verlust ist höher als die Rücklagen und die Hälfte der Geschäftsguthaben (§ 33 Abs. 3 GenG).',
}

const checks: Record<string, (s: Scope) => AutoCheck | null> = {
  groessenklasse: ({ client, size }) => (size ? good(sizeName(size.size, entityOf(client))) : null),
  warnzeichen_krise({ client, statement: s }) {
    const equity = position(s, 'passiva.A')
    if (s.aktiva.some((n) => n.id === 'aktiva.F' && n.amount > 0)) return bad('Das Eigenkapital ist aufgebraucht. Fortführung und Überschuldung prüfen.')
    const lost = halfLost[client.legalForm]
    if (lost && (equity?.amount ?? 0) < (position(s, 'passiva.A.I')?.amount ?? 0) / 2) return bad(lost)
    return good(`Eigenkapital ${formatEuro(equity?.amount ?? 0)}`)
  },
  saldenvortrag_identisch({ db, client, fy }) {
    const before = previousYear(db, fy)
    if (!before) return null
    const list = carryDifferences(db, client.id, before.id)
    return list.length ? bad(`${list.length} Konten weichen vom Vorjahr ab`) : good('Alle Salden stimmen mit dem Vorjahr überein')
  },
  anlagen_gleich_fibu({ db, client, fy }) {
    const rows = reconcile(db, client, fy, fy.end)
    const off = rows.filter((r) => r.difference !== 0)
    return rows.length === 0 ? null : off.length ? bad(`Abweichung auf ${off.map((r) => (r as { account?: string }).account ?? '').filter(Boolean).slice(0, 4).join(', ')}`) : good('Anlagenverzeichnis und Konten stimmen überein')
  },
  opos_gleich_sammelkonto({ db, client, fy }) {
    const open = openItems(db, client.id, { asOf: fy.end })
    const personal = balancesAt(db, client, fy, fy.end).list.filter((b) => ['customer', 'supplier'].includes(b.account.kind))
    const difference = sum(personal.map((b) => Math.abs(b.amount))) - Math.abs(sum(open.filter((i) => i.kind === 'customer').map((i) => i.open))) - Math.abs(sum(open.filter((i) => i.kind === 'supplier').map((i) => i.open)))
    return personal.length === 0 ? null : difference === 0 ? good('Offene Posten gleich Salden') : bad(`Offene Posten weichen um ${formatEuro(Math.abs(difference))} ab`)
  },
  altersstruktur({ db, client, fy }) {
    const limit = addMonths(addDays(fy.end, 1), -3)
    const late = openItems(db, client.id, { kind: 'customer', asOf: fy.end }).filter((i) => i.dueDate < limit)
    return late.length ? bad(`${late.length} ${late.length === 1 ? 'Forderung' : 'Forderungen'} älter als drei Monate, ${formatEuro(sum(late.map((i) => i.open)))}`) : good('Keine Forderung älter als drei Monate')
  },
  kasse_negativ({ db, client, fy }) {
    const { opening, state } = balancesAt(db, client, fy, fy.end)
    for (const nr of getChart(db, client).all().filter((a) => a.cash).map((a) => a.nr)) {
      let rest = state === 'carried' ? (opening.get(nr) ?? 0) : 0
      for (const d of db.all<{ date: string; amount: number }>('SELECT date, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND account = ? GROUP BY date ORDER BY date', [client.id, fy.id, nr])) {
        rest += d.amount
        if (rest < 0) return bad(`Kasse ${nr} war am ${d.date.split('-').reverse().join('.')} im Minus`)
      }
    }
    const s = scopeOf(db, client, fy)
    const limit = helperState(s, 'cashLimit', cashLimitHelper.plan(s, workInput(db, fy, 'cashLimit', cashLimitHelper.input))).state
    if (limit !== 'none' && limit !== 'booked') return { ...bad('Mehr als 10.000 € bar bezahlt: Der Aufwand ist noch nicht umgebucht'), page: 'abschluss/buchungen?hilfe=cashLimit' }
    return good('Kasse nie im Minus')
  },
  anbauverzeichnis({ db, client, fy }) {
    const crops = cropDuty(db, client, fy)
    return crops && (crops.problem ? { ...bad(crops.problem), page: cropsPage } : good(`${crops.total.toLocaleString('de-DE', { maximumFractionDigits: 4 })} ha eingetragen`))
  },
  verrechnungskonten_null({ db, client, fy }) {
    const open = openClearing(db, client, fy)
    return open.length ? bad(`Nicht ausgeglichen: ${open.map((a) => a.text).join(', ')}`) : good('Alle Verrechnungskonten stehen auf null')
  },
  rohgewinn_abweichung({ statement: s }) {
    const margin = (field: 'amount' | 'previous') => share((position(s, 'guv.1')?.[field] ?? 0) - (position(s, 'guv.5')?.[field] ?? 0), position(s, 'guv.1')?.[field] ?? 0)
    if (!position(s, 'guv.5')) return null
    const [now, before] = [margin('amount'), margin('previous')]
    return before && Math.abs(now - before) > 0.05 ? bad(`Rohgewinn ${percent(now)}, Vorjahr ${percent(before)}`) : good(`Rohgewinn ${percent(now)}${before ? `, Vorjahr ${percent(before)}` : ''}`)
  },
  abweichung_vorjahr({ statement: s }) {
    const jumps = flatten(s.guv, true).filter((r) => r.account && r.account.previous && Math.abs(r.account.amount - r.account.previous) > Math.max(1_000_00, Math.abs(r.account.previous) * 0.3))
    return jumps.length ? bad(`${jumps.length} Konten über 30 % verändert: ${jumps.slice(0, 3).map((r) => r.account!.name).join(', ')}`) : good('Keine großen Abweichungen')
  },
  grosse_betraege_instandhaltung({ db, client, fy }) {
    const chart = getChart(db, client)
    const accounts = chart.all().filter((a) => /^(Reparatur|Instandhaltung|Wartung)/.test(a.name)).map((a) => a.nr)
    const rows = accounts.length ? db.all<{ debit: number }>(`SELECT debit FROM postings WHERE clientId = ? AND fiscalYearId = ? AND debit > 200000 AND account IN (${accounts.map(() => '?').join(',')})`, [client.id, fy.id, ...accounts]) : []
    return rows.length ? bad(`${rows.length} Buchungen über 2.000 € auf Instandhaltung`) : good('Keine großen Beträge auf Instandhaltung')
  },
  ust_verprobung({ db, client, fy }) {
    if (client.vatMethod === 'none') return null
    const off = vatFindings(db, client, fy)
    return off.length ? bad(off.slice(0, 3).join('. ')) : good('Umsätze und Steuer passen zusammen')
  },
  steuerberechnung({ db, client, fy }) {
    if (!taxProvision.applies(client)) return null
    const s = scopeOf(db, client, fy)
    const { state } = helperState(s, 'taxes', taxProvision.plan(s, {}))
    return state === 'booked' || state === 'none' ? good('Rückstellung entspricht der Berechnung') : bad('Rückstellung noch nicht gebucht')
  },
  rueckstellungsspiegel({ db, client, fy }) {
    const s = scopeOf(db, client, fy)
    const { state, notes } = helperState(s, 'provisions', provisionHelper.plan(s, {}))
    return notes.length ? bad('Spiegel und Konten weichen ab') : state === 'none' ? null : state === 'booked' ? good('Spiegel und Konten stimmen überein') : bad('Noch nicht gebucht')
  },
  vollstaendigkeitserklaerung({ db, fy }) {
    const d = declarationOf(db, fy)
    return d ? good(`${d.signedBy} hat am ${formatDate(d.signedOn)} unterschrieben`) : bad('Unterschrift noch nicht eingetragen, siehe Bericht und Anhang')
  },
}

export function autoCheck(name: string | undefined, scope: Scope): AutoCheck | null {
  const check = name ? checks[name] : undefined
  return check ? check(scope) : null
}
