import { z } from 'zod'
import type { Content } from 'pdfmake/interfaces'
import { formatDate, today, year as yearOf } from '../../../core/dates.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import { type Holder, type HolderShare, withheld, withholding } from '../../../core/tax/distribution.ts'
import type { State } from '../../../core/tax/est.ts'
import { taxDuties } from '../../../core/tax/legalForms.ts'
import { el } from '../../../core/xml.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import { fullName, shareholders } from '../closing/service.ts'
import { approveFiling, fileByHand } from '../elster/sending.ts'
import { prepareFiling } from '../elster/service.ts'
import { requireStaff } from '../portal/service.ts'
import { officeAddress } from '../practice/letters.ts'
import { placeOf } from '../practice/plan.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { bookDistribution } from './booking.ts'
import { standingOf } from './bodyTax.ts'
import { type BookFigures, bookFigures, fiscalYearsOf } from './books.ts'
import { kstFigures } from './corporate.ts'
import { taxedAs } from './formChange.ts'
import { unbook } from './posting.ts'
import { distributionProposals } from './proposals.ts'

interface Row {
  id: number
  clientId: number
  profitYear: number
  resolvedOn: string
  paidOn: string
  amount: number
  fromContribution: number
  holders: string
  dueId: number | null
  filedAt: string | null
  note: string | null
}

const getRow = (db: Db, clientId: number, id: number): Row => {
  const row = db.one<Row>('SELECT * FROM taxDistributions WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Ausschüttung gibt es nicht.', undefined, 404)
  return row
}
const refOf = (row: Pick<Row, 'id' | 'clientId'>) => `return:${row.clientId}:kapest:${row.id}`
const view = (owner: Client, { holders, clientId: _, ...row }: Row) => {
  const shares = withholding(row.amount, row.fromContribution, json<Holder[]>(holders, []), owner.state as State)
  return { ...row, holders: shares, tax: withheld(shares), title: titleOf(row) }
}
const titleOf = (row: Pick<Row, 'profitYear'>) => `Gewinnausschüttung für ${row.profitYear}`

/** What the contribution account pays for when this amount goes out as well (§ 27 Abs. 1 KStG). */
function fromAccount(db: Db, owner: Client, paidOn: string, amount: Cents, except: number | null): Cents {
  const { contribution: c, reader } = kstFigures(db, owner, yearOf(paidOn))
  const already = db.value<number>('SELECT SUM(amount) FROM taxDistributions WHERE clientId = ? AND paidOn BETWEEN ? AND ? AND id IS NOT ?', [owner.id, `${yearOf(paidOn)}-01-01`, `${yearOf(paidOn)}-12-31`, except]) ?? 0
  const opening = Math.max(0, reader.one('contribution').money('opening'))
  const used = (paid: Cents) => Math.min(opening, Math.max(0, paid - c.distributable))
  return used(already + amount) - used(already)
}

const zHolder = z.object({ name: z.string().trim().min(2, 'Name fehlt').max(120), street: z.string().trim().max(120), city: z.string().trim().max(120), numerator: z.number().positive().max(1e9), denominator: z.number().positive().max(1e9), church: z.boolean() })
const shape = { id: zId.optional(), profitYear: z.number().int().min(2015).max(2100), resolvedOn: zDate, paidOn: zDate, amount: zCents.positive('Betrag fehlt'), holders: z.array(zHolder).min(1, 'Bitte mindestens eine Person eintragen').max(50) }

/** Why this client has no distributions with 25 % capital gains tax; null when it can have them. */
function refusal(db: Db, c: Client, year: number): string | null {
  const owner = taxedAs(db, c, year)
  const { payout } = taxDuties[owner.legalForm]
  if (!payout) return 'Ausschüttungen gibt es nur bei Kapitalgesellschaften, Genossenschaften und anderen Körperschaften.'
  if (payout.percent === 15) return 'Ein Betrieb gewerblicher Art schüttet nichts aus. Für den Gewinn, der nicht in die Rücklagen geht, meldet der Träger 15 % Kapitalertragsteuer an (§ 43a Abs. 1 Satz 1 Nr. 2 EStG).'
  // A charitable company may still pass money on to another charity (§ 58 Nr. 1 AO).
  return !taxDuties[owner.legalForm].allTrade && standingOf(db, owner, year).status === 'charity' ? 'Eine gemeinnützige Körperschaft darf ihren Mitgliedern keine Gewinne zuwenden (§ 55 Abs. 1 Nr. 1 AO).' : null
}
const guard = (db: Db, owner: Client, year: number) => {
  const why = refusal(db, owner, year)
  if (why) throw new AppError(why)
}

export function saveDistribution(db: Db, owner: Client, i: { id?: number; profitYear: number; resolvedOn: string; paidOn: string; amount: Cents; holders: Holder[]; note?: string | null }, userId: number | null): number {
  guard(db, owner, yearOf(i.paidOn))
  if (i.paidOn < i.resolvedOn) throw new AppError('Ausgezahlt wird erst nach dem Beschluss.', 'paidOn')
  if (Math.abs(sum(i.holders.map((h) => h.numerator / h.denominator)) - 1) > 1e-9) throw new AppError('Die Anteile ergeben zusammen nicht 100 %.', 'holders')
  const known = i.id ? getRow(db, owner.id, i.id) : null
  if (known?.filedAt) throw new AppError('Diese Ausschüttung ist schon angemeldet.')
  const fromContribution = fromAccount(db, owner, i.paidOn, i.amount, i.id ?? null)
  const shares = withholding(i.amount, fromContribution, i.holders, owner.state as State)
  // § 44 Abs. 1 Satz 5 EStG: on dividends the tax is due on the day they are paid.
  const due = nextWorkday(i.paidOn, placeOf(db, owner.id))
  const amounts = { main: sum(shares.map((s) => s.capitalTax)), soli: sum(shares.map((s) => s.soli)), church: sum(shares.map((s) => s.churchTax)), due, year: yearOf(i.paidOn) }
  const dueId = known?.dueId ?? db.insert('taxDues', { clientId: owner.id, tax: 'kapest', kind: 'assessment', note: titleOf(i), createdAt: new Date().toISOString(), ...amounts })
  if (known?.dueId) db.update('taxDues', known.dueId, { ...amounts, note: titleOf(i) })
  const values = { profitYear: i.profitYear, resolvedOn: i.resolvedOn, paidOn: i.paidOn, amount: i.amount, holders: JSON.stringify(i.holders), note: i.note ?? null, fromContribution, dueId }
  const id = i.id ?? db.insert('taxDistributions', { ...values, clientId: owner.id, createdAt: new Date().toISOString(), createdBy: userId })
  if (i.id) db.update('taxDistributions', i.id, values)
  setDeadline(db, { clientId: owner.id, kind: 'return', title: `Kapitalertragsteuer anmelden, ${titleOf(i)}`, due, ref: refOf({ id, clientId: owner.id }), strict: true })
  return id
}

/** Marks the KapESt-Anmeldung as handed in. The data type cannot be sent from here. */
export function fileDistribution(db: Db, owner: Client, id: number, date: string, ticket: string | null, userId: number | null): void {
  const row = getRow(db, owner.id, id)
  if (row.filedAt) throw new AppError('Diese Ausschüttung ist schon angemeldet.')
  const v = view(owner, row)
  const total = (pick: (h: HolderShare) => Cents) => sum(v.holders.map(pick))
  const figures: [string, Cents][] = [['Ausschüttung', row.amount], ['davon aus dem Einlagekonto', row.fromContribution], ['Kapitalertragsteuer', total((h) => h.capitalTax)], ['Solidaritätszuschlag', total((h) => h.soli)], ['Kirchensteuer', total((h) => h.churchTax)]]
  const filingId = prepareFiling(db, {
    clientId: owner.id, type: 'Sonstige', period: row.paidOn.slice(0, 7), title: `Kapitalertragsteuer-Anmeldung, ${v.title}`, version: row.paidOn.slice(0, 4), amount: v.tax, userId, summary: figures.map(([k, n]) => [k, formatEuro(n)]),
    payload: el('Kapitalertragsteuer', { zufluss: row.paidOn }, figures.map(([k, n]) => el('Betrag', { name: k }, formatEuro(n)))),
  })
  approveFiling(db, owner.id, filingId, `Beschluss vom ${formatDate(row.resolvedOn)}`, userId)
  fileByHand(db, owner.id, filingId, { date, ticket }, userId)
  db.update('taxDistributions', id, { filedAt: date })
  finishDeadline(db, refOf(row), userId)
}

export const distributionApi = {
  distributions: client('steuern:read', {}, (c) => {
    const year = yearOf(today())
    if (refusal(c.db, c.client, year)) return null
    const profits = new Map<number, BookFigures>()
    for (const y of [year, year - 1, year - 2]) {
      const years = fiscalYearsOf(c.db, c.clientId, y)
      if (years.length) profits.set(y, bookFigures(c.db, c.client, years))
    }
    return {
      rows: readRows('Ausschüttung', c.db.all<Row>('SELECT * FROM taxDistributions WHERE clientId = ? ORDER BY paidOn DESC, id DESC', [c.clientId]), (r) => view(c.client, r)),
      /** § 27 KStG, year by year. */
      account: [...profits.keys()].map((y) => {
        const { contribution, reader } = kstFigures(c.db, c.client, y)
        const v = reader.one('contribution')
        return { year: y, opening: v.money('opening'), paidIn: v.money('paidIn'), paidOut: v.money('paidOut'), ...contribution }
      }),
      holders: shareholders(c.db, c.clientId, today()).filter((s) => s.numerator > 0).map((s): Holder => ({ name: fullName(s), street: s.street ?? '', city: [s.zip, s.city].filter(Boolean).join(' '), numerator: s.numerator, denominator: s.denominator, church: false })),
      profits: [...profits].map(([y, f]) => ({ year: y, result: f.result })),
    }
  }),
  previewDistribution: client('steuern:read', { ...shape, holders: z.array(zHolder.extend({ name: z.string().max(120) })).max(50) }, (c, i) => {
    guard(c.db, c.client, yearOf(i.paidOn))
    const free = fromAccount(c.db, c.client, i.paidOn, i.amount, i.id ?? null)
    const shares = i.holders.length ? withholding(i.amount, free, i.holders, c.client.state as State) : []
    return { fromContribution: free, due: nextWorkday(i.paidOn, placeOf(c.db, c.clientId)), holders: shares, proposals: shares.length ? distributionProposals(c.db, c.client, { ...i, shares }) : [] }
  }),
  saveDistribution: client('steuern:write', { ...shape, note: z.string().trim().max(500).nullable(), book: z.boolean().default(false) }, (c, i) => {
    requireStaff(c.user)
    if (i.book && !c.can('rewe:write')) throw new AppError('Zum Buchen fehlt Ihnen das Recht.', undefined, 403)
    return c.db.tx(() => {
      const id = saveDistribution(c.db, c.client, i, c.user.id)
      unbook(c.db, c.clientId, { distributionId: id }, c.user.id)
      if (i.book) bookDistribution(c.db, c.client, id, c.user.id)
      c.audit(i.id ? 'update' : 'create', 'taxDistribution', id, i)
      return { id }
    })
  }),
  fileDistribution: client('steuern:commit', { id: zId, date: zDate, ticket: z.string().trim().max(60).nullable() }, (c, i) => {
    requireStaff(c.user)
    fileDistribution(c.db, c.client, i.id, i.date, i.ticket, c.user.id)
    c.audit('file', 'taxDistribution', i.id, i)
    return true
  }),
  removeDistribution: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = getRow(c.db, c.clientId, i.id)
    if (row.filedAt) throw new AppError('Diese Ausschüttung ist schon angemeldet.')
    if (row.dueId && c.db.value('SELECT id FROM taxPayments WHERE dueId = ? LIMIT 1', [row.dueId])) throw new AppError('Dazu sind Zahlungen erfasst. Bitte diese zuerst entfernen.')
    c.audit('delete', 'taxDistribution', row.id, row)
    unbook(c.db, c.clientId, { distributionId: row.id }, c.user.id)
    c.db.remove('taxDistributions', row.id)
    if (row.dueId) c.db.remove('taxDues', row.dueId)
    finishDeadline(c.db, refOf(row), c.user.id)
    return true
  }),
}

/** § 45a Abs. 2 and 3 EStG, § 27 Abs. 3 KStG: what each shareholder needs for the own return. */
export function certificatePdf(db: Db, owner: Client, id: number, index: number): Promise<Uint8Array> {
  const v = view(owner, getRow(db, owner.id, id))
  const h = v.holders[index]
  if (!h) throw new AppError('Diese Person ist an der Ausschüttung nicht beteiligt.', undefined, 404)
  const [zip = '', ...town] = h.city.split(' ')
  const lines: [string, Cents][] = [['Höhe der Kapitalerträge', h.taxable], ['Kapitalertragsteuer', h.capitalTax], ['Solidaritätszuschlag zur Kapitalertragsteuer', h.soli], ['Kirchensteuer zur Kapitalertragsteuer', h.churchTax], ['Leistungen aus dem steuerlichen Einlagekonto (§ 27 Abs. 1 bis 7 KStG)', h.free]]
  const content: Content = [
    { text: `Wir bescheinigen ${h.name} für die Ausschüttung der ${owner.name} vom ${formatDate(v.paidOn)}:`, margin: [0, 0, 0, 10] },
    { table: { widths: ['*', 90], body: [['Bruttobetrag der Ausschüttung', moneyCell(h.amount, { bold: true })], ...lines.map(([k, n]) => [k, moneyCell(n)]), ['Ausgezahlt', moneyCell(h.paidOut, { bold: true })]] }, layout: plainTable },
    { margin: [0, 12, 0, 0], text: `Beschluss vom ${formatDate(v.resolvedOn)}, Zahlungstag ${formatDate(v.paidOn)}, Wirtschaftsjahr ${v.profitYear}. Die Kapitalertragsteuer wird an das ${officeAddress(owner).name} unter der Steuernummer ${owner.taxNumber ?? ''} abgeführt.` },
    { margin: [0, 12, 0, 0], text: 'Die Steuerbescheinigung wird einmal ausgestellt. Bitte heben Sie sie für Ihre Einkommensteuererklärung (Anlage KAP) auf.' },
  ]
  return letterPdf(db, { from: owner, to: { name: h.name, street: h.street, zip, city: town.join(' ') }, subject: 'Steuerbescheinigung nach § 45a EStG', facts: [['Steuernummer', owner.taxNumber ?? ''], ['Anteil', `${h.numerator}/${h.denominator}`]], content })
}
