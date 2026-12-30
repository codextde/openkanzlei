import { formatDate, year as yearOf } from '../../../../core/dates.ts'
import { fundsRows, reserveKinds, useKinds } from '../../../../core/industry/nonprofit/funds.ts'
import { donationKinds } from '../../../../core/industry/nonprofit/receipts.ts'
import { type SphereAmounts, sphereIds, spheres, splitBySphere } from '../../../../core/industry/nonprofit/spheres.ts'
import { formatEuro } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, type RouteCtx } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { type Report, sendReport } from '../output.ts'
import { keysOf, type SphereBooks, sphereBooks } from './books.ts'
import { donationView } from './donations.ts'
import { fundsView } from './funds.ts'
import { gemView } from './gem.ts'
import { helperView } from './helpers.ts'
import { memberView } from './members.ts'
import { need } from './settings.ts'

type Sheet = Report['sheets'][number]
type Cell = Sheet['rows'][number][number]
const money = (label: string) => ({ label, type: 'money' as const })
const four = (a: SphereAmounts): Cell[] => sphereIds.map((s) => a[s])

function sphereSheet(db: Db, c: Client, b: SphereBooks, title: string[]): Sheet {
  const keys = keysOf(db, c.id)
  const rows: Sheet['rows'] = []
  const bold: number[] = []
  const part = (income: boolean) => {
    const accounts = new Map<string, { name: string; parts: SphereAmounts; open: number }>()
    for (const l of b.lines.filter((x) => x.income === income)) {
      const row = accounts.get(l.account) ?? accounts.set(l.account, { name: `${l.account} ${l.name}`, parts: { ideell: 0, vermoegen: 0, zweck: 0, geschaeft: 0 }, open: 0 }).get(l.account)!
      if (!l.target) row.open += l.amount
      else for (const [s, v] of Object.entries(splitBySphere(l.amount, l.target, keys))) row.parts[s as keyof SphereAmounts] += v
    }
    for (const [, r] of [...accounts].sort(([x], [y]) => x.localeCompare(y))) rows.push([r.name, ...four(r.parts), r.open || null])
  }
  const total = (label: string, a: SphereAmounts, open: number) => (bold.push(rows.length), rows.push([label, ...four(a), open || null]))
  part(true)
  total('Einnahmen', b.income, b.open.income)
  part(false)
  total('Ausgaben', b.costs, b.open.costs)
  total('Ergebnis', b.result, b.open.income - b.open.costs)
  return { name: 'Bereiche', title, columns: [{ label: 'Konto', width: 46 }, ...sphereIds.map((s) => money(spheres[s].label)), money('Nicht zugeordnet')], rows, bold }
}

const reports: Record<string, (db: Db, c: Client, fy: FiscalYear) => Report> = {
  bereiche: (db, c, fy) => ({ file: 'Bereiche', title: 'Ergebnis nach Bereichen', subtitle: `${fy.name}, Beträge ohne Umsatzsteuer`, landscape: true, sheets: [sphereSheet(db, c, sphereBooks(db, c, fy), [c.name, `Ergebnis nach Bereichen ${fy.name}`])] }),
  mittel(db, c, fy) {
    const f = fundsView(db, c, fy)
    const s = f.statement
    const lines = fundsRows(s, f.year)
    return {
      file: 'Mittelverwendungsrechnung', title: 'Mittelverwendungsrechnung', subtitle: `Stand ${formatDate(fy.end)}`,
      sheets: [
        {
          name: 'Mittelverwendung', columns: [{ label: `Stand ${formatDate(fy.end)}`, width: 62 }, money('Betrag')], bold: lines.flatMap((r, n) => (r.sum ? [n] : [])),
          rows: [...lines.map((r): Cell[] => [r.label, r.amount]), ...(s.duty ? [] : [[`Keine Pflicht zur zeitnahen Verwendung: Einnahmen bis ${formatEuro(f.limit)} (§ 55 Abs. 1 Nr. 5 Satz 4 AO)`, null]])],
        },
        { name: 'Rücklagen', columns: [{ label: 'Rücklage', width: 34 }, { label: 'Vorschrift', width: 24 }, { label: 'Zweck und Zeitplan', width: 44 }, { label: 'Bis', type: 'date' }, money('Stand')], rows: f.reserves.map((r) => [r.name, reserveKinds[r.kind].law, r.reason, r.until, r.amount]) },
        { name: 'Bewegungen', columns: [{ label: 'Datum', type: 'date' }, { label: 'Rücklage', width: 36 }, { label: 'Bemerkung', width: 40 }, money('Betrag')], rows: f.reserves.flatMap((r) => r.moves.map((m) => [m.date, r.name, m.note, m.amount] as Cell[])).sort((x, y) => String(x[0]).localeCompare(String(y[0]))) },
        { name: 'Freie Rücklage', columns: [{ label: 'Jahr' }, money('Höchstbetrag'), money('Aus Vorjahren'), money('Verfügbar'), money('Zugeführt'), money('Noch nachholbar')], rows: f.free.map((r) => [String(r.year), r.own, r.carried, r.available, r.used, r.left]) },
        { name: 'Vermögensaufstellung', columns: [{ label: 'Konto' }, { label: 'Bezeichnung', width: 40 }, { label: 'Einordnung', width: 24 }, money('Betrag')], rows: f.accounts.map((a) => [a.account, a.name, useKinds[a.use], a.amount]) },
      ],
    }
  },
  gem(db, c, fy) {
    const g = gemView(db, c, fy)
    return { file: 'KSt1_Gem_Ausfuellhilfe', title: 'Ausfüllhilfe KSt 1 mit Anlage Gem', subtitle: `${g.year}, zum Übertragen in ELSTER`, sheets: g.parts.map((p) => ({ name: p.title.slice(0, 31), title: [p.title], columns: [{ label: 'Zeile', width: 14 }, { label: 'Angabe', width: 64 }, money('Betrag'), { label: 'Text', width: 40 }], rows: p.rows.map((r) => [r.line, r.label, r.kind === 'money' ? (r.value as number) : null, r.kind === 'text' ? ((r.value as string) ?? 'Bitte ergänzen') : (r.hint ?? null)]) })) }
  },
  spenden(db, c, fy) {
    const d = donationView(db, c, yearOf(fy.end))
    return {
      file: 'Zuwendungen', title: 'Verzeichnis der Zuwendungen', subtitle: String(d.year), landscape: true,
      sheets: [
        { name: 'Zuwendungen', columns: [{ label: 'Datum', type: 'date' }, { label: 'Zuwendender', width: 30 }, { label: 'Anschrift', width: 36 }, { label: 'Art', width: 26 }, { label: 'Bestätigung' }, money('Betrag')], rows: d.rows.map((r) => [r.date, r.donor, [r.street, [r.zip, r.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), donationKinds[r.kind], r.receiptNr, r.amount]) },
        { name: 'Bestätigungen', columns: [{ label: 'Nummer' }, { label: 'Datum', type: 'date' }, { label: 'Zuwendender', width: 34 }, { label: 'Zurückgezogen', width: 34 }, money('Betrag')], rows: d.receipts.map((r) => [r.nr, r.date, r.donor, r.cancelledAt ? r.reason : null, r.amount]) },
      ],
    }
  },
  mitglieder(db, c, fy) {
    const m = memberView(db, c, fy.end)
    const fees = new Map(m.fees.map((f) => [f.id, f.name]))
    return {
      file: 'Mitglieder', title: 'Mitglieder', subtitle: `Stand ${formatDate(m.day)}`, landscape: true,
      sheets: [
        { name: 'Mitglieder', columns: [{ label: 'Nr.' }, { label: 'Name', width: 28 }, { label: 'Geboren', type: 'date' }, { label: 'Anschrift', width: 36 }, { label: 'Eintritt', type: 'date' }, { label: 'Austritt', type: 'date' }, { label: 'Abteilung', width: 18 }, { label: 'Beitrag', width: 20 }, money('Offen')], rows: m.rows.filter((r) => r.active).map((r) => [String(r.nr), r.name, r.born, [r.street, [r.zip, r.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), r.joined, r.left, r.groupName, r.feeId ? (fees.get(r.feeId) ?? null) : null, r.open]) },
        { name: 'Altersgruppen', columns: [{ label: 'Alter', width: 20 }, { label: 'Mitglieder', type: 'number' }], rows: m.ages.map((a) => [a.label, a.count]) },
      ],
    }
  },
  ehrenamt(db, c, fy) {
    const h = helperView(db, c, yearOf(fy.end))
    return { file: 'Uebungsleiter_Ehrenamt', title: 'Übungsleiter und Ehrenamt', subtitle: String(h.year), sheets: [{ name: 'Pauschalen', columns: [{ label: 'Name', width: 28 }, { label: 'Tätigkeit', width: 30 }, { label: 'Vorschrift', width: 20 }, { label: 'Erklärung vom', type: 'date' }, money('Woanders genutzt'), money('Gezahlt'), money('Noch frei')], rows: h.rows.map((r) => [r.name, r.activity, r.kind === 'trainer' ? '§ 3 Nr. 26 EStG' : '§ 3 Nr. 26a EStG', r.declaredOn, r.elsewhere, r.amount, r.left]) }] }
  },
}
export const routes: Record<string, (c: RouteCtx) => Promise<Response>> = {
  'GET /industry/nonprofit/:clientId/:report': async (c) => {
    const client = c.requireClient(Number(c.params.clientId), 'rewe:read')
    need(c.db, client.id)
    const make = reports[c.params.report!]
    if (!make) throw new AppError('Diese Auswertung gibt es nicht.', undefined, 404)
    const q = c.url.searchParams
    return sendReport(c.db, client, make(c.db, client, fiscalYear(c.db, client.id, Number(q.get('fy')))), q.get('format'))
  },
}
