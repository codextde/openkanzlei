import { z } from 'zod'
import { addDays, makeDate } from '../../../core/dates.ts'
import { isA } from '../../../core/public/accounts.ts'
import { wornBy } from '../../../core/public/assets.ts'
import { calculateFee, type FeeInput } from '../../../core/public/feeCalculation.ts'
import { json } from '../../db.ts'
import { AppError, zCents, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { centerCosts } from '../costing/service.ts'
import { post } from '../ledger/service.ts'
import { assets, grants, grantWear, wearOf } from './assets.ts'
import { accountName, body, type Books, fiscalYearOf, requireProduct } from './base.ts'
import { bySelf } from './follow.ts'
import { bases, objects, saveRate, tariffRate, tariffs } from './levies.ts'
import { requireYear } from './statements.ts'

const zPart = z.array(z.object({ label: z.string().trim().max(120), amount: zCents })).max(60)
const zInput = z.object({
  years: z.number().int().min(1).max(5), costs: zPart, income: zPart, depreciation: zCents.min(0), capital: zCents.min(0), foreignCapital: zCents.min(0), interestRate: z.number().min(0).max(20), publicShare: z.number().min(0).max(100), carried: zCents,
  tariffs: z.array(z.object({ key: z.string(), label: z.string().max(120), unit: z.string().max(20), quantity: z.number().min(0).max(1e9), weight: z.number().min(0).max(1e6), fixed: zCents.nullable() })).max(40),
})

/** Costs, income, assets and quantities of a product from books, cost accounting and levies: the start of a calculation. */
export function feeBase(b: Books, product: string, year: number): FeeInput {
  const fy = requireYear(b, year)
  const { accounts, allocated } = centerCosts(b.db, b.clientId, fy, product)
  const { depreciation } = b.profile.accounts
  const keep = [...Object.values(b.profile.grantIncome)]
  const line = (a: { account: string; amount: number }, sign: 1 | -1) => ({ label: `${a.account} ${accountName(b, a.account)}`, amount: sign * a.amount })
  const own = tariffs(b).filter((t) => t.product === product)
  // What went into the reserve for fees is their surplus, not a cost.
  const reserved = b.db.value<number>("SELECT COALESCE(SUM(amount), 0) FROM entries WHERE clientId = ? AND fiscalYearId = ? AND cost1 = ? AND origin LIKE 'public:fee:%'", [b.clientId, fy.id, product]) ?? 0
  const booked = accounts.map((a) => (a.account === b.profile.accounts.feeReserveCost ? { ...a, amount: a.amount - reserved } : a)).filter((a) => a.amount)
  const charges = new Set(own.map((t) => b.profile.levies[t.levy]))
  const [eve, end] = [addDays(fy.start, -1), fy.end]
  const list = assets(b).filter((a) => a.product === product && a.acquired <= end && !(a.disposedOn && a.disposedOn <= end))
  const mean = (x: number, y: number) => Math.round((x + y) / 2)
  const [capital, wear] = list.reduce(([c, w], a) => [c + mean(a.acquired <= eve ? a.cost - wornBy(wearOf(a), eve) : 0, a.cost - wornBy(wearOf(a), end)), w + wornBy(wearOf(a), end) - wornBy(wearOf(a), eve)], [0, 0])
  const foreign = grants(b).reduce((n, g) => {
    const a = list.find((x) => x.id === g.assetId)
    return a ? n + mean(g.start <= eve ? g.amount - wornBy(grantWear(a, g), eve) : 0, g.amount - wornBy(grantWear(a, g), end)) : n
  }, 0)
  const uses = bases(b).filter((x) => x.kind === 'use')
  const day = makeDate(year, 12, 31)
  const quantity = (key: string, use: boolean) => objects(b).filter((o) => o.start <= day && !(o.end && o.end < fy.start)).reduce((n, o) => {
    const item = o.data.items?.find((x) => x.tariff === key)
    return item ? n + (use ? (uses.filter((u) => u.objectId === o.id && u.year <= year).at(-1)?.amount ?? 0) : item.quantity) : n
  }, 0)
  return {
    years: 1,
    costs: [...booked.filter((a) => isA(b.profile, 'expense', a.account) && a.account !== depreciation).map((a) => line(a, 1)), ...(allocated > 0 ? [{ label: 'Umlagen aus der Kostenrechnung', amount: allocated }] : [])],
    // The release of grants does not lower fees, it lowers the capital that bears interest. The charges themselves are what is sought.
    income: accounts.filter((a) => isA(b.profile, 'income', a.account) && !keep.includes(a.account) && !charges.has(a.account)).map((a) => line(a, -1)),
    depreciation: wear, capital, foreignCapital: foreign, interestRate: 0, publicShare: 0, carried: 0,
    tariffs: own.map((t) => ({ key: t.key, label: t.name, unit: t.unit, quantity: quantity(t.key, t.mode === 'use'), weight: 1, fixed: null })),
  }
}

interface CalcRow {
  id: number
  name: string
  product: string
  from: number
  to: number
  data: string
  updatedAt: string
}
function requireCalc(b: Books, id: number): Omit<CalcRow, 'data'> & { data: FeeInput } {
  const row = b.db.one<CalcRow>('SELECT * FROM publicFeeCalcs WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diese Kalkulation gibt es nicht.', undefined, 404)
  return { ...row, data: readRow('Gebührenkalkulation', row, (r) => json<FeeInput>(r.data, {} as FeeInput)) }
}

/** Charges of a year against the costs of the year: the over-cover goes back to the payers in the time the state gives. */
export function feeResult(b: Books, id: number, year: number) {
  const calc = requireCalc(b, id)
  const fy = requireYear(b, year)
  const actual = feeBase(b, calc.product, year)
  const { interestRate, publicShare } = calc.data
  const cost = calculateFee({ ...actual, interestRate, publicShare, tariffs: [] }).needed
  const charges = new Set(tariffs(b).filter((t) => t.product === calc.product).map((t) => b.profile.levies[t.levy]!))
  const income = b.db.value<number>("SELECT COALESCE(SUM(credit - debit), 0) FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'run' AND cost1 = ? AND account IN (SELECT value FROM json_each(?))", [b.clientId, fy.id, calc.product, JSON.stringify([...charges])]) ?? 0
  const posted = b.db.value<number>("SELECT COALESCE(SUM(amount), 0) FROM entries WHERE clientId = ? AND fiscalYearId = ? AND origin = ?", [b.clientId, fy.id, `public:fee:${id}`]) ?? 0
  return { cost, income, difference: income - cost, posted, law: b.profile.texts.feeLaw }
}

const zCalc = { name: z.string().trim().min(2, 'Der Name fehlt').max(100), product: z.string(), from: z.number().int().min(2000).max(2100), to: z.number().int().min(2000).max(2100), data: zInput }
export function saveCalc(b: Books, i: z.output<z.ZodObject<typeof zCalc>>, id?: number): number {
  requireProduct(b, i.product)
  const longest = b.profile.feePeriod?.years
  if (longest && i.data.years > longest) throw new AppError(`Der Zeitraum umfasst höchstens ${longest} Jahre (${b.profile.texts.feeLaw}).`, 'to')
  if (i.to < i.from || i.to - i.from + 1 !== i.data.years) throw new AppError('Der Zeitraum passt nicht zur Zahl der Jahre.', 'to')
  if (i.data.foreignCapital > i.data.capital) throw new AppError('Zuwendungen und Beiträge sind höher als das gebundene Kapital.', 'foreignCapital')
  const row = { name: i.name, product: i.product, from: i.from, to: i.to, data: JSON.stringify(i.data), updatedAt: new Date().toISOString() }
  if (id) {
    requireCalc(b, id)
    b.db.update('publicFeeCalcs', id, row)
    return id
  }
  return b.db.insert('publicFeeCalcs', { ...row, clientId: b.clientId })
}

export const feesApi = {
  feeCalcs: body('rewe:read', {}, (c) => readRows('Gebührenkalkulation', c.db.all<CalcRow>('SELECT * FROM publicFeeCalcs WHERE clientId = ? ORDER BY "from" DESC, name', [c.clientId]), (r) => {
    const data = json<FeeInput>(r.data, {} as FeeInput)
    return { ...r, data, result: calculateFee(data) }
  })),
  feeBase: body('rewe:read', { product: z.string(), year: z.number().int() }, (c, i) => {
    requireProduct(c, i.product)
    return feeBase(c, i.product, i.year)
  }),
  calculateFee: body('rewe:read', { data: zInput }, (_, i) => calculateFee(i.data)),
  saveFeeCalc: body('rewe:write', { id: zId.optional(), ...zCalc }, (c, i) => {
    const id = saveCalc(c, i, i.id)
    c.audit(i.id ? 'update' : 'create', 'publicFeeCalc', id, { name: i.name })
    return { id }
  }),
  removeFeeCalc: body('rewe:write', { id: zId }, (c, i) => {
    requireCalc(c, i.id)
    c.db.remove('publicFeeCalcs', i.id)
    c.audit('delete', 'publicFeeCalc', i.id)
    return true
  }),
  /** Hands the calculated rates to the levies, from the first day of the period. */
  applyFeeCalc: body('steuern:write', { id: zId, law: z.string().trim().min(3, 'Bitte nennen Sie die Satzung.').max(200) }, (c, i) => {
    const calc = requireCalc(c, i.id)
    const known = new Set(tariffs(c).map((t) => t.key))
    const list = calculateFee(calc.data).tariffs.filter((t) => known.has(t.key))
    if (!list.length) throw new AppError('Keine der Zeilen gehört zu einem Gebührensatz.')
    c.db.tx(() => list.forEach((t) => saveRate(c, { key: tariffRate(t.key), validFrom: makeDate(calc.from, 1, 1), value: t.rate, law: i.law })))
    c.audit('apply', 'publicFeeCalc', i.id, i)
    return { count: list.length }
  }),
  feeResult: body('rewe:read', { id: zId, year: z.number().int() }, (c, i) => (fiscalYearOf(c, i.year) ? feeResult(c, i.id, i.year) : null)),
  postFeeReserve: body('rewe:write', { id: zId, year: z.number().int() }, (c, i) => {
    const r = feeResult(c, i.id, i.year)
    const amount = r.difference - r.posted
    if (r.difference <= 0) throw new AppError('Es gibt keine Überdeckung. Eine Unterdeckung wird nicht gebucht, sie steht im Anhang.')
    if (amount <= 0) throw new AppError('Diese Überdeckung ist schon eingestellt.')
    const calc = requireCalc(c, i.id)
    const { feeReserve, feeReserveCost } = c.profile.accounts
    bySelf(() => post(c.db, c.clientId, [{ date: requireYear(c, i.year).end, amount, side: 'S', account: feeReserveCost, contra: feeReserve, cost1: calc.product, text: `Gebührenüberdeckung ${i.year} ${calc.name}`, origin: `public:fee:${i.id}` }], { userId: c.userId, origin: 'closing' }))
    c.audit('post', 'publicFeeCalc', i.id, { year: i.year, amount })
    return { amount }
  }),
}
