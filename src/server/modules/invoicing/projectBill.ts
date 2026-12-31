import { addDays } from '../../../core/dates.ts'
import { emptyLine, type SalesLine, suggestTaxCase, type TaxCase } from '../../../core/einvoice/sales.ts'
import { round, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type DocInput, getPartner, type Means, saveDraft, zDoc } from './docs.ts'
import { dateText } from './labels.ts'
import { type ExpenseRow, getProject, type ProjectRow, type TimeRow } from './projects.ts'
import { type Language, type OutputFormat, settingsOf } from './settings.ts'

export type Grouping = 'activity' | 'worker' | 'single'

export interface Unbilled {
  id: number
  name: string
  partnerId: number
  customer: string
  minutes: number
  value: number
  expenses: number
  first: string
  last: string
  /** Times without an hourly rate. */
  unpriced: number
}
/** What can go on an invoice, per project. */
export function unbilled(db: Db, clientId: number, until: string): Unbilled[] {
  return db.all(
    `SELECT p.id, p.name, p.partnerId, k.name AS customer, SUM(x.minutes) AS minutes, SUM(x.value) AS value, SUM(x.expense) AS expenses, MIN(x.date) AS first, MAX(x.date) AS last, SUM(x.unpriced) AS unpriced
     FROM (SELECT projectId, date, minutes, ROUND(minutes * COALESCE(rate, 0) / 60.0) AS value, 0 AS expense, rate IS NULL AS unpriced FROM salesTimes WHERE clientId = $c AND billable = 1 AND docId IS NULL AND date <= $until
       UNION ALL SELECT projectId, date, 0, 0, amount, 0 FROM salesExpenses WHERE clientId = $c AND billable = 1 AND docId IS NULL AND date <= $until) x
     JOIN salesProjects p ON p.id = x.projectId JOIN partners k ON k.id = p.partnerId GROUP BY p.id ORDER BY k.name COLLATE NOCASE, p.name COLLATE NOCASE`, { c: clientId, until })
}

/** Head of an invoice for services with what is agreed with the customer. */
export function headFor(db: Db, client: Client, partnerId: number, date: string): Omit<DocInput, 'lines'> {
  const s = settingsOf(client)
  const partner = getPartner(db, client.id, partnerId)
  const own = db.one<{ discountPercent: number | null; language: Language | null; format: OutputFormat | null; buyerReference: string | null; taxCase: TaxCase | null; paymentMeans: Means | null }>(
    'SELECT discountPercent, language, format, buyerReference, taxCase, paymentMeans FROM salesCustomers WHERE partnerId = ?', [partnerId])
  return zDoc.omit({ lines: true }).parse({
    date, partnerId, language: own?.language ?? (['DE', 'AT', 'CH', 'LI', 'LU'].includes(partner.country) ? 'de' : 'en'), taxCase: own?.taxCase ?? suggestTaxCase({ smallBusiness: s.smallBusiness, country: partner.country, vatId: partner.vatId, service: true }),
    grossPrices: s.grossPrices, dueDate: addDays(date, partner.termDays ?? s.termDays), skontoDays: partner.discountDays ?? s.skontoDays, skontoPercent: partner.discountPercent ?? s.skontoPercent, discountPercent: own?.discountPercent ?? null,
    exemptionReason: s.exemptionReason || null, buyerReference: own?.buyerReference ?? null, format: own?.format ?? s.format, paymentMeans: own?.paymentMeans ?? 'transfer',
  })
}

type Time = TimeRow & { worker: string; activity: string | null; articleNumber: string | null; vatRate: number | null }

export interface BillInput {
  projectIds: number[]
  until: string
  date: string
  group: Grouping
  timeSheet: boolean
}
/** One draft per customer with everything open of the projects, and marks it as billed. */
export function billProjects(db: Db, client: Client, i: BillInput, userId: number): number[] {
  const projects = [...new Set(i.projectIds)].map((id) => getProject(db, client.id, id))
  return [...Map.groupBy(projects, (p) => p.partnerId).values()].map((list) => billCustomer(db, client, list, i, userId))
}
function billCustomer(db: Db, client: Client, projects: ProjectRow[], i: BillInput, userId: number): number {
  const head = headFor(db, client, projects[0]!.partnerId, i.date)
  const lines: SalesLine[] = []
  const times: Time[] = []
  const expenses: ExpenseRow[] = []
  for (const project of projects) {
    const open = db.all<Time>(
      `SELECT t.*, w.name AS worker, a.name AS activity, a.number AS articleNumber, a.rate AS vatRate FROM salesTimes t JOIN salesWorkers w ON w.id = t.workerId LEFT JOIN articles a ON a.id = t.articleId
       WHERE t.projectId = ? AND t.billable = 1 AND t.docId IS NULL AND t.date <= ? ORDER BY t.date, t.id`, [project.id, i.until])
    const unpriced = open.find((t) => t.rate === null)
    if (unpriced) throw new AppError(`Es fehlt der Stundensatz für ${unpriced.worker}${unpriced.activity ? `, ${unpriced.activity}` : ''}. Bitte im Projekt „${project.name}“ oder bei der Person eintragen.`)
    const costs = db.all<ExpenseRow>('SELECT * FROM salesExpenses WHERE projectId = ? AND billable = 1 AND docId IS NULL AND date <= ? ORDER BY date, id', [project.id, i.until])
    if (projects.length > 1 && open.length + costs.length) lines.push({ ...emptyLine(), type: 'text', name: project.name })
    lines.push(...timeLines(open, i.group, head.language, project.costCenter), ...costs.map((e) => ({ ...emptyLine(e.vatRate), name: e.text, details: i.group === 'single' ? dateText(e.date, head.language) : null, unit: 'LS', unitPrice: e.amount, costCenter: project.costCenter })))
    times.push(...open)
    expenses.push(...costs)
  }
  const days = [...times, ...expenses].map((x) => x.date).sort()
  const [from, to] = [days[0], days.at(-1)]
  if (!from || !to) throw new AppError(`Bis zum ${dateText(i.until, 'de')} ist bei „${projects.map((p) => p.name).join(', ')}“ nichts offen.`, 'until')
  const id = saveDraft(db, client, { ...head, ...(from === to ? { deliveryDate: to } : { periodStart: from, periodEnd: to }), lines }, { kind: 'invoice' }, userId)
  db.update('salesDocs', id, { timeSheet: i.timeSheet })
  for (const t of times) db.run('UPDATE salesTimes SET docId = ? WHERE id = ?', [id, t.id])
  for (const e of expenses) db.run('UPDATE salesExpenses SET docId = ? WHERE id = ?', [id, e.id])
  return id
}

function timeLines(times: Time[], group: Grouping, language: Language, costCenter: string | null): SalesLine[] {
  const key = (t: Time) => (group === 'single' ? t.id : `${t.articleId} ${t.rate}${group === 'worker' ? ` ${t.workerId}` : ''}`)
  return [...Map.groupBy(times, key).values()].map((list) => {
    const t = list[0]!
    const name = t.activity ?? (language === 'en' ? 'Working time' : 'Arbeitszeit')
    return {
      ...emptyLine(t.vatRate ?? 19), articleId: t.articleId, articleNumber: t.articleNumber, name: group === 'worker' ? `${name}, ${t.worker}` : name, details: group === 'single' ? `${dateText(t.date, language)}, ${t.worker}${t.text ? `: ${t.text}` : ''}` : null,
      quantity: round(sum(list.map((x) => x.minutes)) / 60, 2), unit: 'HUR', unitPrice: t.rate!, costCenter,
    }
  })
}

/** A cancelled invoice gives times and expenses back. */
export function releaseWork(db: Db, docId: number): void {
  db.run('UPDATE salesTimes SET docId = NULL WHERE docId = ?', [docId])
  db.run('UPDATE salesExpenses SET docId = NULL WHERE docId = ?', [docId])
}
