import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { type RequestRow, requestColumns } from '../../../core/public/enforcement.ts'
import { formatReference, makeReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { letterPdf } from '../../pdf.ts'
import { body, type Books, nextNumber, requireOfficer, requirePartner, requireProduct, stored } from './base.ts'
import { sender } from './dunning.ts'
import { fileLetter, forAct, lawFor, ruleOf } from './enforcement.ts'
import { createItem, foreignAccount, isOthers, items, type OpenItem } from './items.ts'
import { personId, zOrder } from './orders.ts'
import { claimTable, noticeDates, p } from './seizureLetters.ts'

export interface RequestRecord {
  id: number
  nr: number
  direction: 'in' | 'out'
  date: string
  officeId: number
  theirNr: string
  reference: string
  partnerId: number
  claims: string
  amount: number
  forwarded: number
  closedOn: string | null
  result: string | null
  documentId: number | null
}
export function requireRequest(b: Books, id: number, open = false): RequestRecord {
  const row = b.db.one<RequestRecord>('SELECT * FROM publicRequests WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Dieses Ersuchen gibt es nicht.')
  if (open && row.closedOn) throw new AppError('Dieses Ersuchen ist schon erledigt.')
  return row
}
/** Money that came in for the other authority. Our own fees stay with us. */
const collected = (b: Books, reference: string): number => items(b, { reference, direction: 'in', all: true }).filter(isOthers).reduce((n, i) => n + i.paid, 0)

export const zRow = z.object({
  theirNr: z.string().trim().max(60).default(''), name: z.string().trim().min(2, 'Der Schuldner fehlt.').max(120), street: z.string().trim().max(100).default(''), zip: z.string().trim().max(10).default(''), city: z.string().trim().max(80).default(''),
  text: z.string().trim().min(2, 'Der Grund der Forderung fehlt.').max(150), noticeDate: zDate, due: zDate, remindedOn: zDate, amount: zCents.positive('Der Betrag der Forderung fehlt.'), extra: zCents.min(0).default(0),
})
const debtorId = (b: Books, r: RequestRow): number =>
  b.db.value<number>("SELECT id FROM partners WHERE clientId = ? AND name = ? AND COALESCE(street, '') = ? AND COALESCE(zip, '') = ? ORDER BY id", [b.clientId, r.name, r.street, r.zip]) ??
  personId(b, null, { name: r.name, street: r.street || null, zip: r.zip || null, city: r.city || null, iban: null, email: null }, 'customer')

/** One request for each debtor and file number of the other authority. Nothing is booked: the claim is not ours. */
export function takeRequests(b: Books, i: { officeId: number; date: string; product: string; rows: RequestRow[] }): number[] {
  const account = foreignAccount(b)
  return [...Map.groupBy(i.rows, (r) => [r.theirNr, r.name, r.street, r.zip].join('|')).values()].map((rows) => {
    const [first] = rows as [RequestRow]
    if (rows.some((r) => r.remindedOn > i.date || r.due > r.remindedOn)) throw new AppError(`${first.name}: Eine Forderung wird erst fällig, dann gemahnt, dann ersucht. Bitte prüfen Sie die Daten.`)
    if (first.theirNr && b.db.value("SELECT 1 FROM publicRequests WHERE clientId = ? AND direction = 'in' AND officeId = ? AND theirNr = ? AND closedOn IS NULL", [b.clientId, i.officeId, first.theirNr])) throw new AppError(`Das Ersuchen ${first.theirNr} ist schon erfasst.`)
    const partnerId = debtorId(b, first)
    const id = b.db.insert('publicRequests', { clientId: b.clientId, nr: nextNumber(b, 'publicRequests'), direction: 'in', date: i.date, officeId: i.officeId, theirNr: first.theirNr, reference: '', partnerId, claims: JSON.stringify(rows), amount: rows.reduce((n, r) => n + r.amount + r.extra, 0), createdBy: b.userId })
    const reference = makeReference('assist', id)
    b.db.update('publicRequests', id, { reference })
    const claim = { clientId: b.clientId, direction: 'in', reference, partnerId, date: i.date, account, counter: account, product: i.product, measure: '', reminded: 1, enforcedOn: i.date }
    for (const r of rows) {
      const parentId = b.db.insert('publicItems', { ...claim, kind: 'main', text: `${r.text}, Bescheid vom ${formatDate(r.noticeDate)}`, amount: r.amount, due: r.due, originalDue: r.due })
      if (r.extra) b.db.insert('publicItems', { ...claim, kind: 'surcharge', text: `Nebenforderungen ${r.text}`, amount: r.extra, due: r.remindedOn, originalDue: r.remindedOn, parentId })
    }
    return id
  })
}

/** What a request of our own asks for; one of another authority holds its rows instead. */
const claimsOf = (r: RequestRecord) => stored(z.object({ reason: z.string(), items: z.array(zId) }), r.claims, { reason: '', items: [] })
async function fileRequest(b: Books, id: number): Promise<void> {
  const r = requireRequest(b, id)
  const debtor = requirePartner(b, r.partnerId)
  const { reason, items: ids } = claimsOf(r)
  const open = items(b, { ids })
  const list = { reference: r.reference, partnerId: r.partnerId, name: debtor.name, since: r.date, items: open, civil: false, office: null, sums: { main: 0, interest: 0, penalty: 0, cost: 0, total: r.amount } }
  const reminded = remindedOn(b, r.reference)
  const content: Content = [
    p('Guten Tag,'),
    p(`wir bitten Sie, diese Forderungen gegen ${debtor.name}, ${[debtor.street, [debtor.zip, debtor.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}, für uns zu vollstrecken.${reason ? ` ${reason}` : ''}`),
    claimTable(b, list),
    p(`Die Forderungen sind fällig, der Zeitpunkt der Fälligkeit steht oben.${reminded ? ` Gemahnt haben wir am ${formatDate(reminded)}, die Frist der Mahnung ist abgelaufen.` : ''} Sie sind vollstreckbar.`),
    p(`Bitte überweisen Sie, was Sie einziehen,${b.client.iban ? ` auf das Konto ${b.client.iban}` : ''} mit dem Kassenzeichen ${formatReference(r.reference)}. Ihre eigenen Kosten ziehen Sie bitte bei der Schuldnerin oder dem Schuldner ein.`, 20),
    ...(ruleOf(b)?.clause ? [p(ruleOf(b)!.clause!, 20)] : []),
    p('Unterschrift und Dienstsiegel: ______________________________', 14),
    ...(lawFor(b, 'assist') ? [{ text: `Rechtsgrundlage: ${lawFor(b, 'assist')}`, fontSize: 7.5, color: '#62646b' }] : []),
  ]
  const bytes = await letterPdf(b.db, { from: sender(b), to: requirePartner(b, r.officeId), date: r.date, subject: 'Vollstreckungsersuchen', facts: [['Ersuchen', String(r.nr)], ['Kassenzeichen', formatReference(r.reference)]], content })
  b.db.update('publicRequests', id, { documentId: fileLetter(b, bytes, { name: `Vollstreckungsersuchen ${r.nr}`, title: `Vollstreckungsersuchen ${r.nr}`, reference: r.reference, date: r.date, partnerId: r.partnerId, amount: r.amount }) })
}
const remindedOn = (b: Books, reference: string): string | null => b.db.value<string>('SELECT MAX(date) FROM publicReminders WHERE clientId = ? AND reference = ?', [b.clientId, reference]) ?? null
/** The request as a table other cash offices can read in. */
export function requestTable(b: Books, id: number): { name: string; rows: (string | number)[][] } {
  const r = requireRequest(b, id)
  if (r.direction !== 'out') throw new AppError('Als Datei gibt es nur Ersuchen, die Sie selbst stellen.')
  const debtor = requirePartner(b, r.partnerId)
  const list = items(b, { ids: claimsOf(r).items, all: true })
  const notices = noticeDates(b, list.map((i) => i.id))
  const reminded = formatDate(remindedOn(b, r.reference) ?? r.date)
  const open = (i: OpenItem[]) => i.reduce((n, x) => n + x.open, 0)
  const main = list.filter((i) => (i.kind === 'main' || i.kind === 'interest') && i.open > 0)
  const side = Map.groupBy(list.filter((i) => !main.includes(i)), (i) => main.find((m) => m.id === i.parentId) ?? main[0])
  const row = (i: OpenItem, text: string, extra: number) => [r.reference, debtor.name, debtor.street ?? '', debtor.zip ?? '', debtor.city ?? '', text, formatDate(notices.get(i.id) ?? i.date), formatDate(i.originalDue), reminded, i.open, extra]
  const rows = main.length ? main.map((i) => row(i, i.text, open(side.get(i) ?? []))) : list.filter((i) => i.open > 0).map((i) => row(i, i.text, 0))
  return { name: `Vollstreckungsersuchen ${r.nr}.csv`, rows: [requestColumns, ...rows] }
}

const zOffice = { officeId: zId.nullable().default(null), office: zOrder.person }
export const requestsApi = {
  requests: body('bank:read', {}, (c) =>
    c.db.all<RequestRecord & { name: string; office: string; officeIban: string | null }>('SELECT r.*, p.name, o.name AS office, o.iban AS officeIban FROM publicRequests r JOIN partners p ON p.id = r.partnerId JOIN partners o ON o.id = r.officeId WHERE r.clientId = ? ORDER BY r.closedOn IS NOT NULL, r.nr DESC LIMIT 1000', [c.clientId])
      .map((r) => ({ ...r, collected: r.direction === 'in' ? collected(c, r.reference) : 0, open: items(c, { reference: r.reference, direction: 'in' }).filter((i) => r.direction === 'out' || isOthers(i)).reduce((n, i) => n + i.open, 0) }))),
  /** Requests of another authority, typed in or read from its file. */
  takeRequests: body('bank:write', { ...zOffice, date: zDate, product: z.string(), rows: z.array(zRow).min(1, 'Bitte tragen Sie die Forderungen ein.').max(2000) }, (c, i) => {
    requireOfficer(c, 'cash')
    if (i.date > today()) throw new AppError('Das Ersuchen bekommt kein Datum in der Zukunft.', 'date')
    requireProduct(c, i.product)
    const ids = c.db.tx(() => takeRequests(c, { ...i, officeId: personId(c, i.officeId, i.office, 'supplier') }))
    c.audit('create', 'publicRequest', null, { ids, office: i.office?.name ?? i.officeId, count: i.rows.length })
    return { ids }
  }),
  /** Asks another authority to collect for us, where the debtor lives outside. */
  sendRequest: body('bank:write', { ...zOffice, reference: z.string(), date: zDate, reason: z.string().trim().max(500).default('') }, async (c, i) => {
    requireOfficer(c, 'cash')
    if (c.db.value("SELECT 1 FROM publicRequests WHERE clientId = ? AND reference = ? AND direction = 'out' AND closedOn IS NULL", [c.clientId, i.reference])) throw new AppError('Für diesen Fall gibt es schon ein Ersuchen.')
    const id = c.db.tx(() => {
      const found = forAct(c, i.reference, i.date)
      if (found.office) throw new AppError('Diese Forderung vollstrecken Sie selbst für eine andere Behörde.')
      return c.db.insert('publicRequests', { clientId: c.clientId, nr: nextNumber(c, 'publicRequests'), direction: 'out', date: i.date, officeId: personId(c, i.officeId, i.office, 'supplier'), reference: i.reference, partnerId: found.partnerId, claims: JSON.stringify({ reason: i.reason, items: found.items.map((x) => x.id) }), amount: found.sums.total, createdBy: c.userId })
    })
    await fileRequest(c, id)
    c.audit('create', 'publicRequest', id, i)
    return { id }
  }),
  /** What came in for the other authority becomes a debt to it and leaves with the next payment run. */
  forwardRequest: body('bank:write', { id: zId, date: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    const r = requireRequest(c, i.id)
    if (r.direction !== 'in') throw new AppError('Weitergeleitet wird nur Geld, das Sie für andere einziehen.')
    const amount = collected(c, r.reference) - r.forwarded
    if (amount <= 0) throw new AppError('Es ist nichts weiterzuleiten.')
    c.db.tx(() => {
      createItem(c, { direction: 'out', kind: 'main', reference: `VE${r.nr}`, partnerId: r.officeId, text: `Eingezogen für ${requirePartner(c, r.partnerId).name}, Ihr Zeichen ${r.theirNr || formatReference(r.reference)}`.slice(0, 140), amount, date: i.date, due: i.date, account: foreignAccount(c), product: '' })
      c.db.update('publicRequests', r.id, { forwarded: r.forwarded + amount })
    })
    c.audit('forward', 'publicRequest', r.id, { ...i, amount })
    return { amount }
  }),
  closeRequest: body('bank:write', { id: zId, date: zDate, result: z.string().trim().min(3, 'Bitte nennen Sie das Ergebnis.').max(500) }, async (c, i) => {
    requireOfficer(c, 'cash')
    const r = requireRequest(c, i.id, true)
    if (i.date < r.date) throw new AppError('Der Abschluss liegt vor dem Ersuchen.', 'date')
    const money = collected(c, r.reference)
    if (r.direction === 'in' && money > r.forwarded) throw new AppError(`Bitte leiten Sie zuerst ${formatEuro(money - r.forwarded)} weiter.`)
    c.db.tx(() => {
      c.db.update('publicRequests', r.id, { closedOn: i.date, result: i.result })
      // What stays open goes back to its owner. Nothing was booked, so nothing is reversed.
      if (r.direction === 'in') for (const x of items(c, { reference: r.reference, direction: 'in' }).filter(isOthers)) c.db.update('publicItems', x.id, x.paid ? { amount: x.paid } : { cancelled: true })
      // Our own fees stay a case of ours.
      if (r.direction === 'in') c.db.run("UPDATE publicItems SET enforcedOn = ? WHERE clientId = ? AND reference = ? AND kind = 'cost'", [r.date, c.clientId, r.reference])
    })
    if (r.direction === 'in') {
      const bytes = await letterPdf(c.db, { from: sender(c), to: requirePartner(c, r.officeId), date: i.date, subject: 'Ergebnis Ihres Vollstreckungsersuchens', facts: [['Ihr Zeichen', r.theirNr], ['Unser Zeichen', formatReference(r.reference)]], content: [
        p('Guten Tag,'), p(`Ihr Ersuchen vom ${formatDate(r.date)} gegen ${requirePartner(c, r.partnerId).name} über ${formatEuro(r.amount)} ist abgeschlossen.`), p(i.result),
        p(money ? `Eingezogen und an Sie weitergeleitet haben wir ${formatEuro(money)}.${money < r.amount ? ` Offen bleiben ${formatEuro(r.amount - money)}.` : ''}` : 'Eingezogen haben wir nichts.'),
      ] })
      c.db.update('publicRequests', r.id, { documentId: fileLetter(c, bytes, { name: `Ergebnis Ersuchen ${r.nr}`, title: `Ergebnis des Vollstreckungsersuchens ${r.theirNr || r.nr}`, reference: r.reference, date: i.date, partnerId: r.officeId }) })
    }
    c.audit('close', 'publicRequest', r.id, i)
    return true
  }),
}
