import { formatDate, type IsoDate, localDay, year as yearOf } from '../../../core/dates.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import { mulDiv } from '../../../core/tax/est.ts'
import { taxDuties } from '../../../core/tax/legalForms.ts'
import { type Db, json } from '../../db.ts'
import { type Client, type LegalForm, legalForms } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { clientSetting } from '../clients/index.ts'
import { fullName, shareholders } from '../closing/shareholders.ts'
import { fiscalYearsOf } from './books.ts'
import type { Data } from './forms/types.ts'
import type { ReturnRow } from './store.ts'

/** A legal form the client had before, and its last day. */
export interface FormerForm {
  legalForm: LegalForm
  until: IsoDate
}
export interface FormHistory {
  list: FormerForm[]
  /** Nobody has said since when the new form counts: the log of the master data says only when it was entered. */
  open: { at: string } | null
}

/** Oldest first. Without an answer a form counts until the end of the year before it was changed. */
export function formHistory(db: Db, c: Pick<Client, 'id' | 'legalForm' | 'settings'>): FormHistory {
  const told = clientSetting<{ list: FormerForm[] | null }>(c as Client, 'taxes.forms', { list: null }).list
  if (told) return { list: told, open: null }
  const changes = db.memo(`legalForms ${c.id}`, () => readRows('Eintrag im Änderungsprotokoll', db.all<{ id: number; at: string; data: string }>("SELECT id, at, data FROM auditLog WHERE clientId = ? AND entity = 'client' AND action = 'update' AND data LIKE '%\"legalForm\"%' ORDER BY id", [c.id]), (r) => ({ at: r.at, before: (JSON.parse(r.data) as { before?: { legalForm?: LegalForm } }).before?.legalForm }))).filter((x) => x.before && x.before in legalForms)
  const list: FormerForm[] = []
  for (const { at, before } of changes) {
    const until = `${yearOf(localDay(at)) - 1}-12-31`
    // Several changes in one year: what counted before the first of them.
    if (list.at(-1)?.until !== until) list.push({ legalForm: before!, until })
  }
  const real = list.filter((f, i) => f.legalForm !== (list[i + 1]?.legalForm ?? c.legalForm)).filter((f) => db.value('SELECT 1 FROM fiscalYears WHERE clientId = ? AND start <= ? LIMIT 1', [c.id, f.until]) !== null)
  return { list: real, open: real.length ? { at: localDay(changes.at(-1)!.at) } : null }
}

/** The client as it is in the master data, behind the one that counts for a year. */
const itself = new WeakMap<Client, Client>()
const kept = new WeakSet<Client>()
export const originalOf = (c: Client): Client => itself.get(c) ?? c
function as(c: Client, legalForm: LegalForm): Client {
  const owner = originalOf(c)
  if (owner.legalForm === legalForm) return owner
  const changed = { ...owner, legalForm }
  itself.set(changed, owner)
  return changed
}
/** Keeps the form of one year for figures of another, as a forecast needs it. */
export function keepForm(c: Client): Client {
  const same = { ...c }
  itself.set(same, originalOf(c))
  kept.add(same)
  return same
}

/** The legal form at the end of a year, without the option of § 1a KStG. */
export function formIn(db: Db, c: Client, year: number): Client {
  if (kept.has(c)) return c
  const owner = originalOf(c)
  return as(owner, formHistory(db, owner).list.find((f) => f.until >= `${year}-12-31`)?.legalForm ?? owner.legalForm)
}

/** A partnership that has filed the option of § 1a KStG is a corporation for the taxes of these years; nothing else about it changes. */
export function taxedAs(db: Db, c: Client, year: number): Client {
  if (kept.has(c)) return c
  const then = formIn(db, c, year)
  if (!taxDuties[then.legalForm].option) return then
  const filed = db.all<ReturnRow>("SELECT * FROM taxReturns WHERE clientId = ? AND form = 'corporateOption' AND filedAt IS NOT NULL ORDER BY filedAt, id", [c.id])
  if (!filed.length) return then
  const start = fiscalYearsOf(db, c.id, year)[0]?.start ?? `${year}-01-01`
  const last = filed.map((row) => readRow('Abgegebene Steuererklärung', row, (r) => json<Data>(r.filedData, {})).option?.[0]?.values ?? {}).filter((v) => v.from && String(v.from) <= start).sort((a, b) => String(a.from).localeCompare(String(b.from))).at(-1)
  return last?.kind === 'option' ? as(then, 'gmbh') : then
}

export interface TradeLoss {
  /** Part of the loss of the year before that stays, 0 to 1; null: only a person can say it. */
  part: number | null
  /** Percent of the trade income those have who bring the loss; null: not known. Only partnerships. */
  share: number | null
  /** Why not all of it stays, with the law. */
  note: string | null
  ask: boolean
}
const all: TradeLoss = { part: 1, share: null, note: null, ask: false }
const incomeOf = (c: Client) => taxDuties[c.legalForm].income

/** Trade loss of the year before: a loss belongs to the business and to the persons behind it (§ 10a GewStG). */
export function tradeLoss(db: Db, client: Client, year: number): TradeLoss {
  const [before, now] = [incomeOf(taxedAs(db, originalOf(client), year - 1)), incomeOf(client)]
  if (before === null || now === null || (before === 'kst' && now === 'kst')) return all
  const gone = (law: string): TradeLoss => ({ part: 0, share: null, note: `geht nicht über (${law})`, ask: false })
  if (now === 'kst') return gone('§ 23 Abs. 5 UmwStG, bei der Option und beim Formwechsel mit § 25 UmwStG')
  if (before === 'kst') return gone('§ 18 Abs. 1 Satz 2 UmwStG')
  if (before === 'est' && now === 'est') return all
  if (before === 'est') return { part: 1, share: null, note: 'mindert nur den Anteil des früheren Inhabers am Gewerbeertrag (§ 10a Satz 5 GewStG)', ask: true }
  const sizeOf = (s: { numerator: number; denominator: number }) => s.numerator / s.denominator
  const on = (day: IsoDate) => shareholders(db, client.id, day).filter((s) => s.numerator > 0)
  const [old, present] = [on(`${year - 1}-12-31`), on(`${year}-12-31`)]
  if (!old.length) return all
  const stays = present.filter((s) => old.some((o) => o.id === s.id))
  const left = old.filter((o) => !stays.some((s) => s.id === o.id))
  const names = left.map(fullName).join(', ')
  if (now === 'est' && stays.length !== 1) return { part: null, share: null, note: 'geht nur mit dem Anteil dessen über, der den Betrieb allein weiterführt (§ 10a Satz 4 GewStG)', ask: true }
  const part = sum(stays.map(sizeOf)) / sum(old.map(sizeOf))
  const share = now === 'est' ? 100 : Math.round((sum(stays.map(sizeOf)) / sum(present.map(sizeOf))) * 1_000_000) / 10_000
  const came = present.length > stays.length
  if (part === 1 && !came) return all
  return { part, share, note: [names && `bleibt ohne den Anteil von ${names} (§ 10a Satz 4 GewStG)`, came && `mindert nur den Anteil derer, die schon ${year - 1} beteiligt waren (§ 10a Satz 5 GewStG)`].filter(Boolean).join(' und '), ask: false }
}
export const partOf = (amount: Cents, t: TradeLoss): Cents => (t.part === null ? 0 : t.part === 1 ? amount : mulDiv(amount, Math.round(t.part * 1_000_000), 1_000_000))

/** What the page asks as long as nobody has answered. */
export const formQuestion = (db: Db, client: Client): string | null => {
  const owner = originalOf(client)
  const { list, open } = formHistory(db, owner)
  const last = list.at(-1)
  return open && last ? `Seit wann gilt die neue Rechtsform? In den Stammdaten wurde sie von ${legalForms[last.legalForm]} auf ${legalForms[owner.legalForm]} geändert. Gerechnet ist ein Wechsel nach dem ${formatDate(last.until)}. Bitte unter „Steuern“ bestätigen.` : null
}
export const lossNote = (amount: Cents, t: TradeLoss, year: number): string | null => (amount && t.note ? `Der Gewerbeverlust von ${formatEuro(amount)} zum 31.12.${year - 1} ${t.note}.` : null)
