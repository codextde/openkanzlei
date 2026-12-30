import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { avertedFee, leastBid, saleFee, saleFrom, usual } from '../../../core/public/measures.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { body, type Books, nextNumber, requireLiquid, requireOfficer, requirePartner } from './base.ts'
import { charge, fileLetter, forAct, requireCase, ruleOf } from './enforcement.ts'
import { releaseLetter, saleNotice, saleOrder, statementLetter } from './goodsLetters.ts'
import { payBack, receive } from './payments.ts'

export const saleKinds = { onSite: 'Versteigerung vor Ort', online: 'Versteigerung im Internet', free: 'Verkauf aus freier Hand' } as const
export type SaleKind = keyof typeof saleKinds
export const zThing = z.object({ name: z.string().trim().min(2, 'Bitte benennen Sie die Sache.').max(200), value: zCents.min(1, 'Der gewöhnliche Verkaufswert fehlt.'), metal: zCents.min(0).default(0), taken: z.boolean().default(false) })
export interface Good {
  id: number
  errandId: number
  reference: string
  partnerId: number
  name: string
  /** Usual price, and what the gold or silver in it is worth. */
  value: number
  metal: number
  /** 1: the officer took it along, 0: it stayed there under seal. */
  taken: number
  seizedOn: string
  saleId: number | null
  price: number | null
  buyer: string | null
  status: 'seized' | 'sold' | 'released'
  endedOn: string | null
  endReason: string | null
}
export interface Sale {
  id: number
  nr: number
  reference: string
  partnerId: number
  date: string
  kind: SaleKind
  day: string
  time: string | null
  place: string
  reason: string | null
  officer: string
  status: 'planned' | 'done' | 'cancelled'
  doneOn: string | null
  proceeds: number
  fee: number
  expense: number
  surplus: number
  paymentId: number | null
  documentId: number | null
  noticeId: number | null
  statementId: number | null
}
export const goodsOf = (b: Books, saleId: number) => b.db.all<Good>('SELECT * FROM publicGoods WHERE clientId = ? AND saleId = ? ORDER BY id', [b.clientId, saleId])
const saleRule = (b: Books) => ruleOf(b)?.sale ?? usual.sale
function requireSale(b: Books, id: number): Sale {
  const row = b.db.one<Sale>('SELECT * FROM publicSales WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Verwertung gibt es nicht.')
  if (row.status !== 'planned') throw new AppError(row.status === 'done' ? 'Diese Verwertung ist schon abgerechnet.' : 'Diese Verwertung ist aufgehoben.')
  return row
}
function requireGoods(b: Books, ids: number[]): Good[] {
  const rows = b.db.all<Good>('SELECT * FROM publicGoods WHERE clientId = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY id', [b.clientId, JSON.stringify(ids)])
  if (!rows.length || rows.length !== new Set(ids).size) throw new AppError('Diese Sachen gibt es nicht.')
  if (new Set(rows.map((g) => g.reference)).size > 1) throw new AppError('Bitte wählen Sie nur Sachen eines Kassenzeichens.')
  const ended = rows.find((g) => g.status !== 'seized' || g.saleId)
  if (ended) throw new AppError(`„${ended.name}“ ist ${ended.status === 'sold' ? 'verkauft' : ended.status === 'released' ? 'freigegeben' : 'schon zur Verwertung vorgesehen'}.`)
  return rows
}
/** What the officer took or sealed, from the record of the visit. */
export const seize = (b: Books, e: { id: number; reference: string; partnerId: number }, date: string, things: z.output<typeof zThing>[]): void =>
  things.forEach((t) => b.db.insert('publicGoods', { clientId: b.clientId, errandId: e.id, reference: e.reference, partnerId: e.partnerId, name: t.name, value: t.value, metal: t.metal, taken: t.taken ? 1 : 0, seizedOn: date }))

const zPlan = { ids: z.array(zId).min(1, 'Bitte wählen Sie Sachen aus.').max(200), kind: z.enum(Object.keys(saleKinds) as [SaleKind]), date: zDate, day: zDate, time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Bitte die Uhrzeit angeben.').nullable().default(null), place: z.string().trim().min(3, 'Wo wird verkauft?').max(200), reason: z.string().trim().max(400).nullable().default(null), officer: z.string().trim().min(3, 'Wer führt die Verwertung durch?').max(120) }
/** Written order to sell what was seized, and the notice everybody can read. */
export async function planSale(b: Books, i: z.output<z.ZodObject<typeof zPlan>>): Promise<Sale> {
  const goods = requireGoods(b, i.ids)
  const { reference, partnerId } = goods[0]!
  forAct(b, reference, i.date, 'sale')
  const from = saleFrom(goods.map((g) => g.seizedOn).sort().at(-1)!)
  const reason = i.reason ?? ''
  if (i.day < i.date) throw new AppError('Der Termin liegt vor der Anordnung.', 'day')
  if (i.day < from && reason.length < 10) throw new AppError(`Zwischen Pfändung und Verwertung liegt eine volle Woche, hier also ab dem ${formatDate(from)}. Früher geht es nur, wenn die Person zustimmt, die Sachen schnell an Wert verlieren oder die Aufbewahrung zu teuer ist. Bitte begründen Sie das.`, 'reason')
  if (i.kind === 'free' && reason.length < 10) throw new AppError('Bitte begründen Sie, warum aus freier Hand verkauft wird, zum Beispiel auf Antrag der Person oder weil kein Gebot reichte.', 'reason')
  if (i.kind === 'onSite' && !i.time) throw new AppError('Bitte legen Sie die Uhrzeit fest. Zeit und Ort werden öffentlich bekannt gemacht.', 'time')
  const id = b.db.tx(() => {
    const saleId = b.db.insert('publicSales', { clientId: b.clientId, nr: nextNumber(b, 'publicSales'), reference, partnerId, date: i.date, kind: i.kind, day: i.day, time: i.time, place: i.place, reason: i.reason, officer: i.officer, createdBy: b.userId })
    for (const g of goods) b.db.update('publicGoods', g.id, { saleId })
    return saleId
  })
  const s = requireSale(b, id)
  const file = async (what: string, pdf: Promise<Uint8Array>) => fileLetter(b, await pdf, { name: `${what} ${s.nr}`, title: `${what} ${s.nr}`, reference, date: s.date, partnerId })
  b.db.update('publicSales', id, { documentId: await file('Verwertungsanordnung', saleOrder(b, s)), ...(s.kind === 'free' ? {} : { noticeId: await file('Bekanntmachung zur Versteigerung', saleNotice(b, s)) }) })
  return s
}
const owedOn = (b: Books, reference: string, day: string): number => requireCase(b, reference, day).sums.total
const release = (b: Books, ids: number[], date: string, reason: string): void => ids.forEach((id) => b.db.update('publicGoods', id, { status: 'released', saleId: null, endedOn: date, endReason: reason }))

const zFinish = { id: zId, date: zDate, prices: z.array(z.object({ id: zId, price: zCents.min(0).nullable(), buyer: z.string().trim().max(200).default('') })), fee: zCents.min(0), expense: zCents.min(0).default(0), account: z.string(), surplusTo: zId.nullable().default(null) }
/** The proceeds count as payment of the debtor; costs first go on his account, what is left over goes back. */
export async function finishSale(b: Books, i: z.output<z.ZodObject<typeof zFinish>>): Promise<Sale> {
  const s = requireSale(b, i.id)
  const goods = goodsOf(b, s.id)
  if (i.date < s.day || i.date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(s.day)} und heute.`, 'date')
  if (i.prices.length !== goods.length || goods.some((g) => !i.prices.some((x) => x.id === g.id))) throw new AppError('Bitte geben Sie für jede Sache an, ob und für wie viel sie verkauft wurde.', 'prices')
  const least = saleRule(b).least
  const sold = goods.flatMap((g) => {
    const x = i.prices.find((y) => y.id === g.id)!
    if (!x.price) return []
    const bid = leastBid(g.value, g.metal, s.kind === 'free' ? null : least)
    if (x.price < bid) throw new AppError(`„${g.name}“ darf nicht unter ${formatEuro(bid)} zugeschlagen werden.`, 'prices')
    if (x.buyer.length < 2) throw new AppError(`Wer hat „${g.name}“ gekauft?`, 'prices')
    return [{ ...g, price: x.price, buyer: x.buyer }]
  })
  const proceeds = sold.reduce((n, g) => n + g.price, 0)
  if (proceeds) requireLiquid(b, i.account)
  b.db.tx(() => {
    const what = `${saleKinds[s.kind]} ${s.nr}`
    charge(b, s.reference, `Gebühr ${what}`, i.fee, i.date)
    charge(b, s.reference, `Auslagen ${what}`, i.expense, i.date)
    let [surplus, paymentId] = [0, null as number | null]
    if (proceeds) {
      const paid = receive(b, { date: i.date, account: i.account, amount: proceeds, name: requirePartner(b, s.partnerId).name, text: `Erlös ${what}`, reference: s.reference })
      paymentId = paid.id
      surplus = proceeds - paid.assigned
      if (surplus) payBack(b, paid.id, i.surplusTo ?? s.partnerId, i.date)
    }
    for (const g of sold) b.db.update('publicGoods', g.id, { status: 'sold', price: g.price, buyer: g.buyer, endedOn: i.date })
    const rest = goods.filter((g) => !sold.some((x) => x.id === g.id)).map((g) => g.id)
    // § 818 ZPO: the sale stops when the proceeds cover the claim, and nothing may stay seized for it.
    if (owedOn(b, s.reference, i.date) === 0) release(b, rest, i.date, 'Forderung gedeckt')
    else for (const id of rest) b.db.update('publicGoods', id, { saleId: null })
    b.db.update('publicSales', s.id, { status: 'done', doneOn: i.date, proceeds, fee: i.fee, expense: i.expense, surplus, paymentId })
  })
  const done = b.db.one<Sale>('SELECT * FROM publicSales WHERE id = ?', [s.id])!
  b.db.update('publicSales', s.id, { statementId: fileLetter(b, await statementLetter(b, done, sold, goods.filter((g) => !sold.some((x) => x.id === g.id)), i.surplusTo), { name: `Abrechnung der Verwertung ${s.nr}`, title: `Abrechnung der Verwertung ${s.nr}`, reference: s.reference, date: i.date, partnerId: s.partnerId }) })
  return done
}

export const goodsApi = {
  goods: body('bank:read', { reference: z.string().optional() }, (c, i) => {
    const owed = new Map<string, number>()
    const open = (reference: string): number => owed.get(reference) ?? owed.set(reference, requireCase(c, reference).sums.total).get(reference)!
    return c.db.all<Good & { person: string; saleDay: string | null }>("SELECT g.*, p.name AS person, s.day AS saleDay FROM publicGoods g JOIN partners p ON p.id = g.partnerId LEFT JOIN publicSales s ON s.id = g.saleId WHERE g.clientId = $c AND ($r IS NULL OR g.reference = $r) ORDER BY g.status = 'seized' DESC, g.id DESC LIMIT 1000", { c: c.clientId, r: i.reference })
      .map((g) => ({ ...g, from: saleFrom(g.seizedOn), least: leastBid(g.value, g.metal, saleRule(c).least), open: open(g.reference) }))
  }),
  sales: body('bank:read', { reference: z.string().optional() }, (c, i) =>
    c.db.all<Sale & { name: string }>("SELECT s.*, p.name FROM publicSales s JOIN partners p ON p.id = s.partnerId WHERE s.clientId = $c AND ($r IS NULL OR s.reference = $r) ORDER BY s.status = 'planned' DESC, s.nr DESC LIMIT 1000", { c: c.clientId, r: i.reference }).map((s) => ({ ...s, goods: goodsOf(c, s.id) }))),
  /** The fee for these prices, before anybody books it. */
  saleNumbers: body('bank:read', { id: zId, date: zDate, prices: z.array(zCents.min(0)).max(200), hours: z.number().min(0).max(24).default(0) }, (c, i) => {
    const s = requireSale(c, i.id)
    const owed = owedOn(c, s.reference, i.date)
    const place = s.kind === 'online' ? 'online' as const : 'onSite' as const
    return { owed, fee: saleFee(ruleOf(c), place, i.prices, owed, i.hours), averted: avertedFee(ruleOf(c), place, goodsOf(c, s.id).map((g) => g.value), owed), feeLaw: ruleOf(c)?.sale.feeLaw ?? '', hours: Boolean(ruleOf(c)?.sale.hour) && place === 'onSite', least: saleRule(c).least }
  }),
  planSale: body('bank:write', zPlan, async (c, i) => {
    requireOfficer(c, 'cash')
    const s = await planSale(c, i)
    c.audit('create', 'publicSale', s.id, i)
    return { id: s.id, nr: s.nr }
  }),
  finishSale: body('bank:write', zFinish, async (c, i) => {
    requireOfficer(c, 'cash')
    const s = await finishSale(c, i)
    c.audit('finish', 'publicSale', s.id, i)
    return { proceeds: s.proceeds, surplus: s.surplus }
  }),
  /** Paid before, or put off: the goods stay seized until somebody releases them. */
  cancelSale: body('bank:write', { id: zId, date: zDate, reason: z.string().trim().min(3, 'Bitte geben Sie den Grund an.').max(300), fee: zCents.min(0).default(0) }, (c, i) => {
    requireOfficer(c, 'cash')
    const s = requireSale(c, i.id)
    if (i.date < s.date || i.date > today()) throw new AppError(`Der Tag liegt zwischen dem ${formatDate(s.date)} und heute.`, 'date')
    c.db.tx(() => {
      charge(c, s.reference, `Gebühr ${saleKinds[s.kind]} ${s.nr}, aufgehoben`, i.fee, i.date)
      c.db.run('UPDATE publicGoods SET saleId = NULL WHERE saleId = ? AND clientId = ?', [s.id, c.clientId])
      c.db.update('publicSales', s.id, { status: 'cancelled', doneOn: i.date, fee: i.fee, reason: i.reason })
    })
    c.audit('cancel', 'publicSale', s.id, i)
    return true
  }),
  releaseGoods: body('bank:write', { ids: z.array(zId).min(1).max(200), date: zDate, reason: z.string().trim().min(3, 'Bitte geben Sie den Grund an.').max(300) }, async (c, i) => {
    requireOfficer(c, 'cash')
    const goods = requireGoods(c, i.ids)
    if (i.date < goods.map((g) => g.seizedOn).sort().at(-1)! || i.date > today()) throw new AppError('Der Tag liegt zwischen der Pfändung und heute.', 'date')
    release(c, i.ids, i.date, i.reason)
    const { reference, partnerId } = goods[0]!
    const documentId = fileLetter(c, await releaseLetter(c, goods, i.date, i.reason), { name: `Freigabe ${reference}`, title: `Freigabe gepfändeter Sachen, ${formatReference(reference)}`, reference, date: i.date, partnerId })
    c.audit('release', 'publicGood', null, i)
    return { documentId }
  }),
}
