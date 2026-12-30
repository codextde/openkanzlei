import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { objectionDeadline } from '../../../core/tax/deadlines.ts'
import { readAccount } from '../../../core/tax/notices/account.ts'
import { type Paper, paperOf, papers } from '../../../core/tax/notices/paper.ts'
import { type AccountLine, readPrepayments } from '../../../core/tax/notices/prepayments.ts'
import { dayOf, rowsOf, taxIn } from '../../../core/tax/notices/rows.ts'
import { townIn } from '../../../core/tax/notices/town.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { readDoc } from '../documents/access.ts'
import { requireStaff } from '../portal/service.ts'
import { placeOf } from '../practice/plan.ts'
import { setDeadline } from '../practice/service.ts'
import { addPayment, dues, type DueView, giveTown, saveAmount, setPrepayments, whichTown, whose, zPeriod, zTown, zUnnamed } from './account.ts'
import { contentOf } from './papersIn.ts'
import { dueTitle, type TaxName, taxNames } from './states.ts'
import { findTown, townOf } from './towns.ts'

export const zAccountLine = z.object({
  tax: z.enum(Object.keys(taxNames) as [TaxName, ...TaxName[]]), kind: z.enum(['assessment', 'interest', 'fee']), period: zPeriod, due: zDate,
  amount: zCents, soli: zCents.optional(), church: zCents.optional(), paid: zCents, paidOn: zDate.nullable(), ...zTown, unnamed: zUnnamed,
})
type Line = z.infer<typeof zAccountLine>
type Quarterly = 'est' | 'kst' | 'gewst'

/** Where a line of the statement belongs. A quarter of the income, corporation or trade tax is a prepayment. */
function placeOfLine(l: Pick<Line, 'tax' | 'kind' | 'period'>) {
  const year = Number(l.period.slice(0, 4))
  const quarter = l.kind === 'assessment' && (l.tax === 'est' || l.tax === 'kst' || l.tax === 'gewst') ? Number(l.period.match(/Q(\d)/)?.[1] ?? 0) || null : null
  return { year, quarter, kind: quarter ? ('prepayment' as const) : l.kind, period: quarter || l.period.length === 4 ? null : l.period }
}
type Named = Pick<AccountLine, 'tax' | 'kind' | 'period' | 'amount'> & Partial<Pick<Line, 'town' | 'unnamed'>>
interface Known {
  rows: DueView[]
  /** Nothing tells whether the rows are those of the line. `unnamed`: they have no town. `town`: the line has none. */
  ask?: 'unnamed' | 'town'
}
/** The rows of the own account a line is about, the oldest first. A row or a line without a town goes with the only one there is as long as the amount is the same. */
function knownRows(list: DueView[], line: Named, open = false): Known {
  const place = placeOfLine(line)
  const all = list.filter((d) => d.tax === line.tax && d.year === place.year && d.kind === place.kind && d.quarter === place.quarter && d.period === place.period).reverse()
  const own = all.filter((d) => d.town === (line.town ?? ''))
  if (own.length || !all.length) return { rows: own }
  const same = (rows: DueView[]) => sum(rows.map((d) => d.amount)) === line.amount || (open && sum(rows.map((d) => d.open)) === line.amount)
  if (!line.town) return new Set(all.map((d) => d.town)).size === 1 && same(all) ? { rows: all } : { rows: all, ask: 'town' }
  const unnamed = all.filter((d) => !d.town)
  if (!unnamed.length || line.unnamed === 'other') return { rows: [] }
  return line.unnamed === 'same' || same(unnamed) ? { rows: unnamed } : { rows: unnamed, ask: 'unnamed' }
}

/** Only trade tax has a town. */
const placed = <L extends { tax: TaxName; town?: string }>(lines: L[], named: (town: string | undefined, line: L) => string): (L & { town: string })[] => {
  const known = new Map<string, string>()
  return lines.map((l) => {
    if (l.tax !== 'gewst' || !l.town) return { ...l, town: '' }
    if (!known.has(l.town)) known.set(l.town, named(l.town, l))
    return { ...l, town: known.get(l.town)! }
  })
}
/** For looking only: a name in doubt stays as it is, and saving asks for the right one. */
const shown = <L extends { tax: TaxName; town?: string }>(db: Db, owner: Client, lines: L[]) => placed(lines, (town) => findTown(db, owner.id, town).town)

/**
 * Puts lines of a paper on the account: what is missing here is added, what differs becomes a line of its own.
 * `open`: the paper only says what is unpaid, so amounts and payments that are known stay as they are.
 */
export function enterLines(db: Db, owner: Client, lines: Line[], { source, open = false, userId }: { source: string; open?: boolean; userId: number }) {
  const done = { added: 0, same: 0, changed: 0, payments: 0 }
  for (const line of placed(lines, (town, l) => townOf(db, owner.id, town, l.townSure))) {
    const place = placeOfLine(line)
    const { rows: known, ask } = knownRows(dues(db, owner.id), line, open)
    if (ask === 'town') throw new AppError(whichTown(dueTitle({ ...line, ...place }), known.map((d) => d.town)), 'town')
    if (ask) throw new AppError(whose(line.town, known[0]!.title, sum(known.map((d) => d.amount))), 'unnamed')
    if (!line.town) line.town = known[0]?.town ?? ''
    giveTown(db, owner.id, known.filter((d) => d.town !== line.town).map((d) => d.id), line.town)
    const rows = () => knownRows(dues(db, owner.id), line).rows
    const difference = open && known.length ? 0 : line.amount - sum(known.map((d) => d.amount))
    const note = known.length ? `Abweichung laut ${source}` : null
    if (difference === 0 && known.length) done.same++
    else if (difference !== 0) {
      if (place.quarter) {
        // Without the parts the difference goes to the tax itself.
        const [soli, church] = [line.soli ?? known[0]?.soli ?? 0, line.church ?? known[0]?.church ?? 0]
        setPrepayments(db, owner, line.tax as Quarterly, place.year, [{ quarter: place.quarter, due: known[0]?.due ?? line.due, main: line.amount - soli - church, soli, church }], line.town)
        if (known[0]) db.update('taxDues', known[0].id, { note })
      } else saveAmount(db, owner.id, { tax: line.tax, year: place.year, period: place.period, kind: line.kind, due: line.due, main: difference, note, town: line.town })
      done[known.length ? 'changed' : 'added']++
    }
    const now = rows()
    let rest = open ? 0 : line.paid - sum(now.map((d) => d.paid))
    if (!line.paid || !rest) continue
    done.payments++
    for (const [n, d] of now.entries()) {
      const part = n === now.length - 1 ? rest : Math.sign(rest) * Math.min(Math.abs(rest), Math.sign(d.open) === Math.sign(rest) ? Math.abs(d.open) : 0)
      if (part) addPayment(db, owner, d.id, { date: line.paidOn ?? line.due, amount: part, note: source }, userId)
      rest -= part
    }
  }
  return done
}

/** Which way the office signs its amounts shows in what both accounts know: some statements print a debt with a minus. */
function turnedBy(list: DueView[], lines: AccountLine[]): boolean {
  const hits = (sign: 1 | -1) => lines.filter((l) => l.amount && l.kind === 'assessment' && sum(knownRows(list, l).rows.map((d) => d.amount)) === sign * l.amount).length
  return hits(-1) > hits(1)
}

export const statementApi = {
  /** A statement, a reminder or a notice that asks for money, read into lines. Nothing is saved. */
  readStatement: client('steuern:write', { documentId: zId }, async (c, i) => {
    requireStaff(c.user)
    const { text, ags } = await contentOf(c.db, readDoc(c, i.documentId))
    const paper = paperOf(text)
    const rows = rowsOf(text)
    const town = findTown(c.db, c.clientId, townIn(rows), ags).town || undefined
    const empty = { paper, date: dayOf(rows), lines: [] as AccountLine[], unclear: [] as string[], open: false, turned: false, difference: null as number | null }
    if (paper === 'assessment' || paper === null) return empty
    if (paper === 'prepayment') {
      const tax = taxIn(text)
      if (tax !== 'est' && tax !== 'kst' && tax !== 'gewst') return empty
      const { lines, unclear } = readPrepayments(rows, tax)
      return { ...empty, unclear, lines: shown(c.db, c.client, lines.map((l) => ({ ...l, town }))) }
    }
    const { lines: found, ...rest } = readAccount(text)
    const read = { ...rest, lines: shown(c.db, c.client, found.map((l) => ({ ...l, town }))) }
    const list = dues(c.db, c.clientId)
    const turned = turnedBy(list, read.lines)
    const lines = read.lines.map((l): AccountLine => {
      const known = knownRows(list, l).rows
      const sign = turned ? -1 : 1
      return { ...l, amount: l.amount === null ? (known.length ? sum(known.map((d) => d.amount)) : null) : l.amount * sign, paid: l.paid * sign || 0, ...(l.soli !== undefined && { soli: l.soli * sign }), ...(l.church !== undefined && { church: l.church * sign }), due: l.due ?? known[0]?.due ?? (l.kind === 'assessment' ? null : read.date) }
    })
    const total = sum(read.lines.map((l) => (l.amount ?? 0) - l.paid))
    return { ...empty, ...read, lines, turned, difference: read.printed === null || !read.lines.length ? null : read.printed - total }
  }),
  /** What the own account says to each line. `whole`: the paper shows the account, so a row of ours it lacks is worth a look. */
  compareStatement: client('steuern:read', { lines: z.array(zAccountLine).max(200), open: z.boolean(), whole: z.boolean(), date: zDate }, (c, i) => {
    const list = dues(c.db, c.clientId)
    const given = shown(c.db, c.client, i.lines)
    const matched = given.map((l) => knownRows(list, l, i.open))
    const lines = given.map((l, n) => {
      const { rows: known, ask } = matched[n]!
      const own = { amount: known.length ? sum(known.map((d) => d.amount)) : null, paid: sum(known.map((d) => d.paid)), open: sum(known.map((d) => d.open)), paidOn: known.flatMap((d) => d.payments).at(-1)?.date ?? null }
      const same = i.open ? own.open === l.amount : own.amount === l.amount && (!l.paid || own.paid === l.paid)
      const charge = l.kind === 'fee' && !known.length ? sum(knownRows(list, { ...l, kind: 'assessment' }).rows.map((d) => d.charge)) || null : null
      return { state: ask ?? (!known.length ? ('new' as const) : same ? ('same' as const) : ('differs' as const)), ...own, charge }
    })
    const about = new Set(given.map((l) => `${l.tax}:${l.period.slice(0, 4)}:${l.town}`))
    const hit = new Set(matched.flatMap((m) => m.rows).map((d) => d.id))
    // What is settled and older than the first line has left the statement.
    const first = i.lines.map((l) => l.due).sort()[0] ?? ''
    const missing = i.whole ? list.filter((d) => about.has(`${d.tax}:${d.year}:${d.town}`) && !hit.has(d.id) && d.due <= i.date && (d.open !== 0 || d.due >= first)).map((d) => ({ title: d.title, due: d.due, amount: d.amount })) : []
    return { lines, missing }
  }),
  /** `paper`: a notice of its own starts the time for an objection. */
  saveStatement: client('steuern:write', { date: zDate, lines: z.array(zAccountLine).min(1, 'Bitte mindestens eine Zeile ausfüllen').max(200), open: z.boolean().default(false), paper: z.enum(['prepayment', 'interest']).nullable().default(null) }, (c, i) => {
    requireStaff(c.user)
    const name: Record<Paper, string> = { ...papers, assessment: 'Bescheid' }
    const done = c.db.tx(() => {
      const result = enterLines(c.db, c.client, i.lines, { source: `${i.paper ? name[i.paper] : i.open ? name.reminder : name.statement} vom ${formatDate(i.date)}`, open: i.open, userId: c.user.id })
      const { tax, period, town } = shown(c.db, c.client, i.lines)[0]!
      if (i.paper && i.date <= today()) {
        setDeadline(c.db, { clientId: c.clientId, kind: 'objection', title: `Einspruch gegen ${name[i.paper]} ${[taxNames[tax], town, period.slice(0, 4)].filter(Boolean).join(' ')}`, due: objectionDeadline(i.date, placeOf(c.db, c.clientId)).end, strict: true, ref: `${i.paper}:${c.clientId}:${tax}:${period.slice(0, 4)}:${i.date}${town && `:${town}`}` })
      }
      return result
    })
    c.audit('statement', 'taxAccount', c.clientId, i)
    return done
  }),
}
