import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { type EnforcementRule, enforcementRules, planFee, planState, seizureFee, startFee, visitFee, type VisitResult, visitResults } from '../../../core/public/enforcement.ts'
import { formatEuro } from '../../../core/money.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import { saveDocument } from '../files/service.ts'
import { body, type Books, requireOfficer, requirePartner, stored } from './base.ts'
import { newPenalty, sender, setPenalties } from './dunning.ts'
import { createItem, isOthers, items, type OpenItem } from './items.ts'

export const ruleOf = (b: Books): EnforcementRule | null => enforcementRules[b.profile.state] ?? null
type LawKey = keyof EnforcementRule['laws']
const typed: Partial<Record<LawKey, (c: Books['config']) => string>> = { seize: (c) => c.enforcementLaw, goods: (c) => c.enforcementLaw, disclose: (c) => c.disclosureLaw, enter: (c) => c.disclosureLaw, sale: (c) => c.saleLaw, land: (c) => c.landLaw, arrest: (c) => c.arrestLaw }
/** Law a measure rests on. Without rules of the state only what the municipality typed in, and that for the act itself. */
export const lawFor = (b: Books, key: LawKey): string => ruleOf(b)?.laws[key] || (typed[key]?.(b.config) ?? '')
export function requireLaw(b: Books, key: LawKey = 'seize'): void {
  if (!lawFor(b, key)) throw new AppError(`Das Vollstreckungsrecht von ${b.profile.name} ist nicht im Programm. Bitte tragen Sie die Rechtsgrundlage unter Gemeinde, Einstellungen ein.`)
}

/** Reminded, the week is over and still open (§ 6 VwVG NRW). */
export function enforcement(b: Books, day: string) {
  const groups = new Map<string, { reference: string; partnerId: number; name: string; street: string | null; zip: string | null; city: string | null; remindedOn: string; deadline: string; enforcedOn: string | null; main: number; extra: number; penalty: number; oldest: string }>()
  const reminders = new Map(b.db.all<{ reference: string; date: string; deadline: string }>('SELECT reference, MAX(date) AS date, MAX(deadline) AS deadline FROM publicReminders WHERE clientId = ? GROUP BY reference', [b.clientId]).map((r) => [r.reference, r]))
  const open = items(b, { direction: 'in', day }).filter((i) => i.open > 0 && !i.hold)
  for (const i of open.filter((x) => x.reminded)) {
    const r = reminders.get(i.reference)
    if (!r || r.deadline >= day) continue
    if (!groups.has(i.reference)) {
      const p = requirePartner(b, i.partnerId)
      groups.set(i.reference, { reference: i.reference, partnerId: i.partnerId, name: i.name, street: p.street, zip: p.zip, city: p.city, remindedOn: r.date, deadline: r.deadline, enforcedOn: i.enforcedOn, main: 0, extra: 0, penalty: 0, oldest: i.due })
    }
    const g = groups.get(i.reference)!
    g.main += i.open
    g.penalty += newPenalty(b, i, day)
  }
  for (const i of open.filter((x) => !x.reminded && (x.kind === 'cost' || x.kind === 'surcharge'))) if (groups.has(i.reference)) groups.get(i.reference)!.extra += i.open
  return [...groups.values()].sort((x, y) => x.name.localeCompare(y.name, 'de'))
}

export interface Sums {
  main: number
  interest: number
  penalty: number
  cost: number
  total: number
}
function sumsOf(list: OpenItem[]): Sums {
  const sum = (kind: OpenItem['kind']) => list.filter((i) => i.kind === kind).reduce((n, i) => n + i.open, 0)
  const s = { main: sum('main'), interest: sum('interest'), penalty: sum('surcharge'), cost: sum('cost') }
  return { ...s, total: s.main + s.interest + s.penalty + s.cost }
}
/** What a fee is taken from. Costs never count. */
export const feeBase = (b: Books, s: Sums): number => (ruleOf(b)?.feeBase === 'main' ? s.main : s.main + s.interest + s.penalty)
/** Claims under private law need the title of a court; what another authority sends us is enforceable by its own word. */
const byAct = (b: Books, i: OpenItem): boolean => i.kind === 'main' && i.counter !== b.profile.accounts.receivablePrivate
const inEnforcement = (list: OpenItem[]): OpenItem[] => list.filter((i) => i.open > 0 && !i.hold && (i.enforcedOn || i.kind === 'cost' || i.kind === 'surcharge'))

export interface Case {
  reference: string
  partnerId: number
  name: string
  since: string
  items: OpenItem[]
  sums: Sums
  /** The claim is one of private law. */
  civil: boolean
  /** Authority that asked us. */
  office: string | null
}
export const requireCase = (b: Books, reference: string, day?: string): Case => caseOf(b, items(b, { reference, direction: 'in', all: true, day }))
/** `all`: every claim of one reference, paid or not. */
function caseOf(b: Books, all: OpenItem[]): Case {
  const since = all.map((i) => i.enforcedOn).filter((d) => d !== null).sort()[0]
  if (!since) throw new AppError('Diese Forderung ist noch nicht an die Vollstreckung übergeben.')
  const open = inEnforcement(all)
  const { partnerId, name, reference } = all[0]!
  const office = !all.some(isOthers) ? null : b.db.value<string>("SELECT p.name FROM publicRequests r JOIN partners p ON p.id = r.officeId WHERE r.clientId = ? AND r.reference = ? AND r.direction = 'in'", [b.clientId, reference]) ?? null
  return { reference, partnerId, name, since, items: open, sums: sumsOf(open), civil: all.some((i) => i.kind === 'main') && !all.some((i) => byAct(b, i)), office }
}
/** A case an act may be directed at on that day. */
export function forAct(b: Books, reference: string, date: string, key: LawKey = 'seize'): Case {
  requireLaw(b, key)
  if (date > today()) throw new AppError('Eine Vollstreckungshandlung bekommt kein Datum in der Zukunft.', 'date')
  const plan = planOf(b, reference, date)
  if (plan && (plan.state === 'running' || plan.state === 'late')) throw new AppError(`Für ${formatReference(reference)} läuft eine Ratenzahlung${plan.state === 'late' ? ', die im Rückstand ist. Beenden Sie sie zuerst' : ''}.`)
  if (requireCase(b, reference, date).civil) throw new AppError(`${formatReference(reference)} ist eine Forderung des Privatrechts. Sie braucht einen Titel des Gerichts.`)
  setPenalties(b, reference, date)
  const found = requireCase(b, reference, date)
  if (!found.sums.total) throw new AppError(`Zu ${formatReference(reference)} ist nichts mehr offen.`)
  return found
}
/** Costs of enforcement go on the account of the debtor. */
export function charge(b: Books, reference: string, text: string, amount: number, date: string): number | null {
  if (!amount) return null
  const all = items(b, { reference, direction: 'in', all: true })
  const first = all.find((i) => i.kind === 'main') ?? all[0]!
  return createItem(b, { direction: 'in', kind: 'cost', reference, partnerId: first.partnerId, text, amount, date, due: date, account: b.profile.accounts.surcharge, product: first.product, parentId: first.id })
}

const startText = 'Grundgebühr der Vollstreckung'
/** Brandenburg: one fee for each debtor when the enforcement office takes over, from everything it collects from him. */
function chargeStart(b: Books, partnerId: number, date: string): void {
  const rule = ruleOf(b)
  if (!rule?.start) return
  const all = items(b, { partnerId, direction: 'in' })
  const mine = [...new Set(all.filter((i) => i.enforcedOn && !isOthers(i)).map((i) => i.reference))]
  const open = inEnforcement(all).filter((i) => mine.includes(i.reference))
  const charged = mine.flatMap((reference) => items(b, { reference, all: true })).filter((i) => i.text.startsWith(startText)).reduce((n, i) => n + i.amount, 0)
  charge(b, mine.at(-1)!, `${startText} vom ${formatDate(date)}`, Math.max(0, startFee(rule, feeBase(b, sumsOf(open))) - charged), date)
}

/** Baden-Württemberg: several seizures for one claim cost one fee. */
const feeSpent = (b: Books, reference: string): boolean =>
  Boolean(ruleOf(b)?.oneSeizure && b.db.value("SELECT 1 FROM publicSeizures WHERE clientId = $c AND reference = $r AND fee > 0 UNION SELECT 1 FROM publicErrands WHERE clientId = $c AND reference = $r AND fee > 0 AND result = 'seized'", { c: b.clientId, r: reference }))

/** What a measure of that day would cost, and what is open then with the penalties. */
export function caseCost(b: Books, reference: string, date: string) {
  const rule = ruleOf(b)
  const { sums } = requireCase(b, reference, date)
  const penalty = items(b, { reference, direction: 'in', day: date }).filter((x) => x.open > 0 && !x.hold).reduce((n, x) => n + newPenalty(b, x, date), 0)
  const open = sums.total + penalty
  const base = feeBase(b, { ...sums, penalty: sums.penalty + penalty })
  const spent = feeSpent(b, reference)
  const visit = (result: VisitResult) => (spent && result === 'seized' ? 0 : visitFee(rule, result, base, b.config.seizureFee))
  return {
    open, planFee: planFee(rule, open), seizure: spent ? 0 : seizureFee(rule, base, b.config.seizureFee), travel: rule?.travel ?? [{ upTo: null, fee: b.config.travelFee ?? 0 }], costLaw: rule?.fee ? lawFor(b, 'costs') : '',
    visits: Object.fromEntries((Object.keys(visitResults) as VisitResult[]).map((r) => [r, visit(r)])) as Record<VisitResult, number>,
  }
}

interface PlanRow {
  id: number
  reference: string
  partnerId: number
  date: string
  rates: string
  fee: number
  endedOn: string | null
  endReason: string | null
  documentId: number | null
}
export const zRates = z.array(z.object({ date: zDate, amount: zCents.positive('Eine Rate hat keinen Betrag.') }))
/** Payment plan of a case that nobody has ended, and how it stands. */
export function planOf(b: Books, reference: string, day: string) {
  const row = b.db.one<PlanRow>('SELECT * FROM publicPlans WHERE clientId = ? AND reference = ? AND endedOn IS NULL ORDER BY id DESC', [b.clientId, reference])
  if (!row) return null
  const paid = b.db.value<number>("SELECT SUM(s.amount) FROM publicSettlements s JOIN publicItems i ON i.id = s.itemId WHERE s.clientId = ? AND i.reference = ? AND s.reversed = 0 AND s.kind IN ('payment','offset','clearing') AND s.date BETWEEN ? AND ?", [b.clientId, reference, row.date, day]) ?? 0
  const rates = stored(zRates, row.rates, [])
  return { ...row, rates, paid, ...planState(rates, paid, day, ruleOf(b)?.planGrace ?? null) }
}
async function filePlan(b: Books, id: number): Promise<void> {
  const p = b.db.one<PlanRow>('SELECT * FROM publicPlans WHERE id = ?', [id])!
  const rates = stored(zRates, p.rates, [])
  const grace = ruleOf(b)?.planGrace ?? null
  const law = lawFor(b, 'plan')
  const content: Content = [
    { text: 'Guten Tag,', margin: [0, 0, 0, 8] },
    { text: 'wir sind mit diesen Raten einverstanden. Solange Sie pünktlich zahlen, vollstrecken wir nicht.', margin: [0, 0, 0, 8] },
    { table: { headerRows: 1, widths: ['*', 'auto'], body: [[{ text: 'Rate bis zum', style: 'th' }, { text: 'Betrag', style: 'th', alignment: 'right' }], ...rates.map((r) => [formatDate(r.date), moneyCell(r.amount)]), [{ text: 'Zusammen', bold: true }, moneyCell(rates.reduce((n, r) => n + r.amount, 0), { bold: true })]] }, layout: plainTable, margin: [0, 0, 0, 10] },
    ...(p.fee ? [{ text: `Darin ist eine Gebühr von ${formatEuro(p.fee)} für die Vereinbarung enthalten.`, margin: [0, 0, 0, 8] as [number, number, number, number] }] : []),
    { text: `Bitte überweisen Sie${b.client.iban ? ` auf das Konto ${b.client.iban}` : ''} und geben Sie das Kassenzeichen ${formatReference(p.reference)} an.`, margin: [0, 0, 0, 8] },
    { text: `${grace === null ? 'Kommt eine Rate nicht rechtzeitig, können wir die Vereinbarung beenden und weiter vollstrecken.' : `Fehlt eine Rate länger als ${grace} Tage ganz oder zum Teil, endet die Vereinbarung und wir vollstrecken weiter.`} Säumniszuschläge entstehen auch während der Ratenzahlung, soweit das Gesetz sie vorsieht.`, margin: [0, 0, 0, 14] },
    ...(law ? [{ text: `Rechtsgrundlage: ${law}`, fontSize: 7.5, color: '#62646b' }] : []),
  ]
  const bytes = await letterPdf(b.db, { from: sender(b), to: requirePartner(b, p.partnerId), date: p.date, subject: 'Ratenzahlung in der Vollstreckung', facts: [['Kassenzeichen', formatReference(p.reference)]], content })
  b.db.update('publicPlans', id, { documentId: fileLetter(b, bytes, { name: `Ratenzahlung ${p.reference} ${p.date}`, title: `Ratenzahlung ${formatReference(p.reference)}`, reference: p.reference, date: p.date, partnerId: p.partnerId }) })
}
export const fileLetter = (b: Books, bytes: Uint8Array, d: { name: string; title: string; reference: string; date: string; partnerId: number; amount?: number }): number =>
  saveDocument(b.db, { clientId: b.clientId, name: `${d.name}.pdf`, mime: 'application/pdf', bytes, kind: 'letter', status: 'filed', title: d.title, number: d.reference, date: d.date, partnerId: d.partnerId, amount: d.amount ?? null, source: 'public', userId: b.userId })

/** Hands the claims to the enforcement office and sets the penalties up to that day. */
export function handOver(b: Books, references: string[], date: string): number {
  const list = enforcement(b, date).filter((e) => references.includes(e.reference) && !e.enforcedOn)
  if (!list.length) throw new AppError('Diese Forderungen sind nicht vollstreckbar oder schon übergeben.')
  b.db.tx(() => {
    for (const e of list) {
      setPenalties(b, e.reference, date)
      b.db.run('UPDATE publicItems SET enforcedOn = ? WHERE clientId = ? AND reference = ? AND reminded = 1 AND enforcedOn IS NULL', [date, b.clientId, e.reference])
    }
    for (const partnerId of new Set(list.map((e) => e.partnerId))) chargeStart(b, partnerId, date)
  })
  return list.length
}

export const enforcementApi = {
  enforcement: body('bank:read', { date: zDate }, (c, i) => enforcement(c, i.date)),
  enforce: body('bank:write', { references: z.array(z.string()).min(1).max(2000), date: zDate }, (c, i) => {
    requireOfficer(c, 'cash')
    const count = handOver(c, i.references, i.date)
    c.audit('enforce', 'publicItem', null, i)
    return { count }
  }),
  /** Everything the enforcement office works on. */
  enforcementCases: body('bank:read', { date: zDate }, (c, i) => {
    const all = Map.groupBy(items(c, { direction: 'in', day: i.date, all: true }), (x) => x.reference)
    const count = (table: string) => new Map(c.db.all<{ reference: string; n: number }>(`SELECT reference, COUNT(*) AS n FROM ${table} GROUP BY reference`, [c.clientId]).map((r) => [r.reference, r.n]))
    const seizures = count('publicSeizures WHERE clientId = ? AND liftedOn IS NULL')
    const errands = count('publicErrands WHERE clientId = ? AND result IS NULL')
    const goods = count("publicGoods WHERE clientId = ? AND status = 'seized'")
    const mortgages = count('publicMortgages WHERE clientId = ? AND enteredOn IS NOT NULL AND clearedOn IS NULL')
    const summoned = count('publicDisclosures WHERE clientId = ? AND result IS NULL')
    const cases = [...all].filter(([, list]) => list.some((x) => x.enforcedOn)).map(([reference, list]) => ({ ...caseOf(c, list), seizures: seizures.get(reference) ?? 0, errands: errands.get(reference) ?? 0, goods: goods.get(reference) ?? 0, mortgages: mortgages.get(reference) ?? 0, summoned: summoned.get(reference) ?? 0 }))
    return cases.filter((x) => x.sums.total || x.seizures || x.errands || x.goods || x.mortgages).map(({ items: _, ...found }) => {
      const p = requirePartner(c, found.partnerId)
      const plan = planOf(c, found.reference, i.date)
      return { ...found, street: p.street, zip: p.zip, city: p.city, base: feeBase(c, found.sums), plan: plan && { id: plan.id, state: plan.state, behind: plan.behind, next: plan.next, date: plan.date, rates: plan.rates, paid: plan.paid, documentId: plan.documentId } }
    }).sort((x, y) => x.name.localeCompare(y.name, 'de'))
  }),
  savePlan: body('bank:write', { reference: z.string(), date: zDate, rates: zRates.min(1, 'Bitte legen Sie die Raten fest.').max(60) }, async (c, i) => {
    requireOfficer(c, 'cash')
    const id = c.db.tx(() => {
      if (i.date > today()) throw new AppError('Die Vereinbarung bekommt kein Datum in der Zukunft.', 'date')
      if (c.db.value('SELECT 1 FROM publicPlans WHERE clientId = ? AND reference = ? AND endedOn IS NULL', [c.clientId, i.reference])) throw new AppError('Für diesen Fall gibt es schon eine Ratenzahlung. Beenden Sie sie zuerst.')
      setPenalties(c, i.reference, i.date)
      const before = requireCase(c, i.reference, i.date)
      if (!before.sums.total) throw new AppError('Hier ist nichts mehr offen.')
      const fee = planFee(ruleOf(c), before.sums.total)
      charge(c, i.reference, `Gebühr der Ratenzahlung vom ${formatDate(i.date)}`, fee, i.date)
      const total = before.sums.total + fee
      const rates = [...i.rates].sort((x, y) => x.date.localeCompare(y.date))
      if (rates[0]!.date < i.date) throw new AppError('Die erste Rate liegt vor der Vereinbarung.', 'rates')
      if (rates.reduce((n, r) => n + r.amount, 0) !== total) throw new AppError(`Die Raten müssen zusammen ${formatEuro(total)} ergeben${fee ? `, darin ${formatEuro(fee)} Gebühr` : ''}.`, 'rates')
      return c.db.insert('publicPlans', { clientId: c.clientId, reference: i.reference, partnerId: before.partnerId, date: i.date, rates: JSON.stringify(rates), fee, createdBy: c.userId })
    })
    await filePlan(c, id)
    c.audit('create', 'publicPlan', id, i)
    return { id }
  }),
  endPlan: body('bank:write', { id: zId, date: zDate, reason: z.string().trim().min(3, 'Bitte nennen Sie den Grund.').max(200) }, (c, i) => {
    requireOfficer(c, 'cash')
    if (!c.db.run('UPDATE publicPlans SET endedOn = ?, endReason = ? WHERE id = ? AND clientId = ? AND endedOn IS NULL AND date <= ?', [i.date, i.reason, i.id, c.clientId, i.date]).changes) throw new AppError('Diese Ratenzahlung gibt es nicht, oder sie ist schon beendet.')
    c.audit('end', 'publicPlan', i.id, i)
    return true
  }),
  caseNumbers: body('bank:read', { reference: z.string(), date: zDate }, (c, i) => caseCost(c, i.reference, i.date)),
}
