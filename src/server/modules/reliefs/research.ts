import { z } from 'zod'
import { addDays, addMonths, daysInMonth, diffDays, type IsoDate, makeDate, month as monthOf, today, year as yearOf } from '../../../core/dates.ts'
import { sum } from '../../../core/money.ts'
import { type Certificate, type CostKind, costKinds, credit, filingDeadline, type FiscalPeriod, research, type ResearchResult, segmentsOf, wageHours } from '../../../core/tax/reliefs/research.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, partnerships, zCents, zDate, zId } from '../../module.ts'
import { fiscalYears } from '../clients/index.ts'
import { employees, lockedSlips } from '../payroll/service.ts'
import { requireStaff } from '../portal/service.ts'
import { kstForYear } from '../taxes/service.ts'
import { prepaidFor } from '../taxes/store.ts'
import { keepDeadline } from './deadline.ts'
import { partnerShares, researchForm } from './researchForm.ts'

const text = (max = 160) => z.string().trim().max(max)
const hours = z.number().min(0).max(9_000)
const zPerson = z.object({
  kind: z.literal('person'), role: z.enum(['wages', 'own', 'partner']), name: text().min(2, 'Name fehlt'), activity: text(200), segment: zDate,
  /** Taxable pay, or what was agreed with a partner. */
  pay: zCents.min(0), social: zCents.min(0),
  weekHours: z.number().min(0).max(60), weekDays: z.number().min(1).max(7), weeks: z.number().min(0).max(53), absent: z.number().min(0).max(366), months: z.number().min(0).max(12),
  /** Hours by project where no time sheet is kept here. */
  hours: z.record(z.string().regex(/^\d+$/), hours),
})
const zContract = z.object({ kind: z.literal('contract'), segment: zDate, name: text().min(2, 'Name fehlt'), address: text(200), country: z.string().length(2), taxNumber: text(40), ordered: zDate, fee: zCents.positive('Entgelt fehlt') })
const zAsset = z.object({ kind: z.literal('asset'), segment: zDate, name: text().min(2, 'Bezeichnung fehlt'), acquired: zDate, opening: zCents.min(0), closing: zCents.min(0), idle: z.number().int().min(0).max(12), percent: z.number().min(0).max(100) })
const zFunding = z.object({ kind: z.literal('funding'), segment: zDate, name: text().min(2, 'Geber fehlt'), granted: zDate, amount: zCents.min(0), covers: z.enum(Object.keys(costKinds) as [CostKind]), costs: zCents.min(0) })
const zCost = z.discriminatedUnion('kind', [zPerson, zContract, zAsset, zFunding])
export type PersonData = z.output<typeof zPerson>
export type ContractData = z.output<typeof zContract>
export type AssetData = z.output<typeof zAsset>
export type FundingData = z.output<typeof zFunding>
export type CostData = z.output<typeof zCost>
type Stored<T> = T & { id: number; projectId: number | null }

const zYear = z.object({
  sme: z.boolean(), affiliated: z.boolean(), capShare: zCents.min(0).nullable(), deMinimis: zCents.min(0), difficulty: z.boolean(), recovery: z.boolean(),
  /** The assessment the allowance counts against. */
  taxYear: z.number().int().min(2020).max(2100).nullable(), tax: zCents.min(0).nullable(), prepaid: zCents.min(0).nullable(), reduce: z.boolean(),
})
export type YearData = z.output<typeof zYear>
const noYear: YearData = { sme: false, affiliated: false, capShare: null, deMinimis: 0, difficulty: false, recovery: false, taxYear: null, tax: null, prepaid: null, reduce: false }

export interface ProjectRow {
  id: number
  clientId: number
  title: string
  /** Vorhabens-ID of the BSFZ. */
  number: string | null
  mode: 'own' | 'contract' | 'cooperation'
  start: IsoDate
  end: IsoDate | null
  appliedOn: IsoDate | null
  decidedOn: IsoDate | null
  certificate: string | null
  aid: number
  note: string | null
}
const projectsOf = (db: Db, clientId: number) => db.all<ProjectRow>('SELECT id, clientId, title, number, mode, start, "end", appliedOn, decidedOn, certificate, aid, note FROM researchProjects WHERE clientId = ? ORDER BY start, id', [clientId])
export const projectOf = (db: Db, clientId: number, id: number): ProjectRow => {
  const row = projectsOf(db, clientId).find((p) => p.id === id)
  if (!row) throw new AppError('Dieses Vorhaben gibt es nicht.', undefined, 404)
  return row
}

export interface Period extends FiscalPeriod {
  name: string
}
const nameOf = (p: FiscalPeriod) => (p.start.endsWith('-01-01') && p.end.endsWith('-12-31') ? String(yearOf(p.end)) : `${yearOf(p.start)}/${yearOf(p.end)}`)
/** Fiscal years one can still apply for: those on file, and earlier ones of the same rhythm since the client exists. */
export function periodsOf(db: Db, owner: Client, now = today()): Period[] {
  const from = makeDate(yearOf(now) - 5, 1, 1)
  const known: FiscalPeriod[] = fiscalYears(db, owner.id).filter((f) => f.end >= from && f.start <= now).map((f) => ({ start: f.start, end: f.end })).sort((a, b) => a.start.localeCompare(b.start))
  if (!known.length) known.push({ start: makeDate(yearOf(now), 1, 1), end: makeDate(yearOf(now), 12, 31) })
  for (let first = known[0]!; ; first = known[0]!) {
    const end = addDays(first.start, -1)
    if (end < from || (owner.since && end < owner.since)) break
    known.unshift({ start: addMonths(first.start, -12), end })
  }
  return known.map((p) => ({ ...p, name: nameOf(p) })).reverse()
}
function periodAt(db: Db, owner: Client, end: IsoDate | null | undefined): Period {
  const periods = periodsOf(db, owner)
  const found = end ? periods.find((p) => p.end === end) : (periods.find((p) => p.end < today()) ?? periods[0])
  if (!found) throw new AppError('Dieses Wirtschaftsjahr gibt es nicht.', 'fiscalEnd', 404)
  return found
}

export const roleFor = (owner: Client): 'own' | 'partner' | null => (partnerships.includes(owner.legalForm) ? 'partner' : owner.legalForm === 'einzelunternehmen' || owner.legalForm === 'freiberufler' ? 'own' : null)
const refOf = (clientId: number, end: IsoDate) => `relief:research:${clientId}:${end}`

interface YearRow {
  data: string
  filedOn: IsoDate | null
  ticket: string | null
  filedAmount: number | null
}

/** Everything one application needs: entries, calculation, deadline and the form. */
export function loadResearch(db: Db, owner: Client, fiscalEnd?: IsoDate | null) {
  const period = periodAt(db, owner, fiscalEnd)
  const segments = segmentsOf(period)
  const projects = projectsOf(db, owner.id)
  const rows = db.all<{ id: number; projectId: number | null; data: string }>('SELECT id, projectId, data FROM researchCosts WHERE clientId = ? AND fiscalEnd = ? ORDER BY id', [owner.id, period.end])
  const costs = rows.map((r): Stored<CostData> => ({ ...json<CostData>(r.data, {} as CostData), id: r.id, projectId: r.projectId }))
  const only = <K extends CostData['kind']>(kind: K) => costs.filter((c): c is Stored<Extract<CostData, { kind: K }>> => c.kind === kind)
  const [persons, contracts, assets, fundings] = [only('person'), only('contract'), only('asset'), only('funding')]
  const sheets = db.all<{ personId: number; projectId: number; minutes: number }>(
    'SELECT h.personId, h.projectId, SUM(h.minutes) AS minutes FROM researchHours h JOIN researchCosts c ON c.id = h.personId WHERE c.clientId = ? AND c.fiscalEnd = ? GROUP BY h.personId, h.projectId', [owner.id, period.end])
  const stored = db.one<YearRow>('SELECT data, filedOn, ticket, filedAmount FROM researchYears WHERE clientId = ? AND fiscalEnd = ?', [owner.id, period.end])
  const settings: YearData = { ...noYear, ...json<Partial<YearData>>(stored?.data, {}) }

  const people = persons.map((p) => {
    const recorded = Object.fromEntries(sheets.filter((s) => s.personId === p.id).map((s) => [s.projectId, Math.round((s.minutes / 60) * 100) / 100]))
    return { ...p, recorded, worked: { ...p.hours, ...recorded } as Record<string, number>, agreed: p.role === 'wages' ? wageHours(p) : 0 }
  })
  const result: ResearchResult = research({
    year: period, projects: projects.map((p) => ({ id: p.id, start: p.start, aid: p.aid })),
    persons: people.map((p) => ({ kind: p.role, segment: p.segment, amount: p.pay + p.social, agreed: p.agreed, months: p.months, hours: p.worked })),
    contracts: contracts.map((c) => ({ ...c, project: c.projectId! })), assets: assets.map((a) => ({ ...a, project: a.projectId! })), fundings: fundings.map((f) => ({ project: f.projectId!, segment: f.segment, kind: f.covers, costs: f.costs })),
    sme: settings.sme, capShare: settings.affiliated ? settings.capShare : null, deMinimis: settings.deMinimis,
  })
  const certificates: Certificate[] = projects.filter((p) => result.projects.some((r) => r.id === p.id && r.total > 0)).map((p) => ({ applied: p.appliedOn, decided: p.decidedOn }))
  const effect = settings.tax !== null ? credit({ tax: settings.tax, prepaid: settings.prepaid ?? 0, allowance: result.allowance, reduce: settings.reduce }) : null
  return {
    period, segments, projects, people, contracts, assets, fundings, settings, result, effect, costKinds, deadline: filingDeadline(period.end, certificates),
    filedOn: stored?.filedOn ?? null, ticket: stored?.ticket ?? null, filedAmount: stored?.filedAmount ?? null,
  }
}
export type ResearchData = ReturnType<typeof loadResearch>

/** What still stands in the way of the application. */
function obstacles(data: ResearchData): string[] {
  const used = data.projects.filter((p) => data.result.projects.some((r) => r.id === p.id && r.total > 0))
  return [
    data.period.end >= today() && 'Der Antrag geht erst nach dem Ende des Wirtschaftsjahres.',
    ...used.filter((p) => !p.decidedOn).map((p) => `Für „${p.title}“ fehlt die Bescheinigung der BSFZ.`),
    ...used.filter((p) => p.decidedOn && !p.number).map((p) => `Für „${p.title}“ fehlt die Vorhabens-ID.`),
    data.settings.difficulty && 'Unternehmen in Schwierigkeiten bekommen keine Forschungszulage (§ 9 Abs. 2 FZulG).',
    data.settings.recovery && 'Vor einer offenen Rückzahlung von EU-Beihilfen wird keine Zulage gewährt (§ 9 Abs. 3 FZulG).',
    data.settings.affiliated && data.settings.capShare === null && 'Der eigene Anteil am Höchstbetrag der verbundenen Unternehmen fehlt.',
  ].filter((x): x is string => typeof x === 'string')
}

function refreshDeadline(db: Db, owner: Client, end: IsoDate, again = false): void {
  const data = loadResearch(db, owner, end)
  if (data.filedOn) return
  const base = refOf(owner.id, end)
  keepDeadline(db, data.result.costs > 0 ? { clientId: owner.id, kind: 'return', title: `Forschungszulage ${data.period.name} beantragen`, due: data.deadline.due, ref: base, strict: true } : null, base, { again })
}
const refreshAll = (db: Db, owner: Client) => db.all<{ fiscalEnd: string }>('SELECT DISTINCT fiscalEnd FROM researchCosts WHERE clientId = ?', [owner.id]).forEach((r) => refreshDeadline(db, owner, r.fiscalEnd))
const notFiled = (db: Db, clientId: number, end: IsoDate) => {
  if (db.value('SELECT filedOn FROM researchYears WHERE clientId = ? AND fiscalEnd = ?', [clientId, end])) throw new AppError('Der Antrag für dieses Jahr ist schon gestellt. Je Jahr gibt es nur einen (BMF Rn. 207).')
}

const zProject = {
  title: text(200).min(3, 'Bezeichnung fehlt'), number: text(60).nullable(), mode: z.enum(['own', 'contract', 'cooperation']), start: zDate, end: zDate.nullable(), appliedOn: zDate.nullable(), decidedOn: zDate.nullable(), certificate: text(60).nullable(), aid: zCents.min(0), note: text(2_000).nullable(),
}
export type ProjectInput = z.output<z.ZodObject<typeof zProject>>
export function saveProject(db: Db, owner: Client, i: ProjectInput, id?: number): number {
  if (i.start < '2020-01-01') throw new AppError('Begünstigt sind nur Vorhaben, die nach dem 1. Januar 2020 begonnen haben (§ 8 FZulG).', 'start')
  if (i.end && i.end < i.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  if (i.decidedOn && (!i.appliedOn || i.decidedOn < i.appliedOn)) throw new AppError('Die Bescheinigung kommt nach dem Antrag. Bitte beide Tage prüfen.', 'decidedOn')
  if (id) db.update('researchProjects', projectOf(db, owner.id, id).id, { ...i })
  const saved = id ?? db.insert('researchProjects', { ...i, clientId: owner.id, createdAt: new Date().toISOString() })
  refreshAll(db, owner)
  return saved
}

export function saveCost(db: Db, owner: Client, i: { id?: number; fiscalEnd: IsoDate; projectId: number | null; cost: CostData }): number {
  const period = periodAt(db, owner, i.fiscalEnd)
  notFiled(db, owner.id, period.end)
  if (!segmentsOf(period).some((s) => s.from === i.cost.segment)) throw new AppError('Dieser Zeitraum gehört nicht zum Wirtschaftsjahr.', 'segment')
  if (i.cost.kind === 'person') {
    if (i.cost.role !== 'wages' && i.cost.role !== roleFor(owner)) throw new AppError('Bei dieser Rechtsform zählen nur Löhne.', 'role')
    for (const id of Object.keys(i.cost.hours)) projectOf(db, owner.id, Number(id))
  } else if (!i.projectId) throw new AppError('Bitte das Vorhaben wählen.', 'projectId')
  else projectOf(db, owner.id, i.projectId)
  if (i.cost.kind === 'contract' && !europe.has(i.cost.country)) throw new AppError('Der Auftragnehmer muss seine Geschäftsleitung in der EU oder im EWR haben (§ 2 Abs. 5 FZulG).', 'country')
  if (i.cost.kind === 'asset' && i.cost.closing > i.cost.opening) throw new AppError('Der Buchwert am Ende liegt über dem Anfangswert.', 'closing')
  const row = { projectId: i.cost.kind === 'person' ? null : i.projectId, kind: i.cost.kind, data: JSON.stringify(i.cost) }
  let id = i.id
  if (id) {
    costOf(db, owner.id, id, i.cost.kind)
    db.update('researchCosts', id, row)
  } else id = db.insert('researchCosts', { ...row, clientId: owner.id, fiscalEnd: period.end })
  refreshDeadline(db, owner, period.end)
  return id
}
export const europe = new Set(['DE', 'AT', 'BE', 'BG', 'CY', 'CZ', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'])

interface CostRow {
  id: number
  fiscalEnd: IsoDate
  data: string
}
const costOf = (db: Db, clientId: number, id: number, kind: CostData['kind'] | null = null): CostRow => {
  const row = db.one<CostRow>('SELECT id, fiscalEnd, data FROM researchCosts WHERE id = $id AND clientId = $clientId AND ($kind IS NULL OR kind = $kind)', { id, clientId, kind })
  if (!row) throw new AppError('Diesen Eintrag gibt es nicht.', undefined, 404)
  return row
}

export interface SheetData {
  person: PersonData & { id: number }
  project: ProjectRow
  period: Period
  /** Minutes by day. */
  days: Record<IsoDate, number>
}
export function loadSheet(db: Db, owner: Client, personId: number, projectId: number): SheetData {
  const row = costOf(db, owner.id, personId, 'person')
  const days = db.all<{ date: string; minutes: number }>('SELECT date, minutes FROM researchHours WHERE personId = ? AND projectId = ? ORDER BY date', [personId, projectId])
  return { person: { ...json<PersonData>(row.data, {} as PersonData), id: personId }, project: projectOf(db, owner.id, projectId), period: periodAt(db, owner, row.fiscalEnd), days: Object.fromEntries(days.map((d) => [d.date, d.minutes])) }
}
export function saveHours(db: Db, owner: Client, i: { personId: number; projectId: number; month: string; hours: number[] }): void {
  const sheet = loadSheet(db, owner, i.personId, i.projectId)
  notFiled(db, owner.id, sheet.period.end)
  const [y, m] = [yearOf(`${i.month}-01`), monthOf(`${i.month}-01`)]
  const segment = segmentsOf(sheet.period).find((s) => s.from === sheet.person.segment)
  if (i.hours.length > daysInMonth(y, m)) throw new AppError('Der Monat hat weniger Tage.', 'hours')
  db.run("DELETE FROM researchHours WHERE personId = ? AND projectId = ? AND substr(date, 1, 7) = ?", [i.personId, i.projectId, i.month])
  i.hours.forEach((h, n) => {
    if (h <= 0) return
    const date = makeDate(y, m, n + 1)
    if (!segment || date < segment.from || date > segment.to) throw new AppError('Der Tag liegt außerhalb des Zeitraums, für den die Person eingetragen ist.', 'hours')
    db.insert('researchHours', { personId: i.personId, projectId: i.projectId, date, minutes: Math.round(h * 60) })
  })
  refreshDeadline(db, owner, sheet.period.end)
}

/** Taxable pay and employer contributions from the locked pay slips of the segment. */
export function wageProposals(db: Db, owner: Client, period: Period, segment: { from: IsoDate; to: IsoDate }) {
  const staff = new Map(employees(db, owner.id, { who: 'all', date: segment.to }).map((e) => [e.id, e]))
  // Regular pay follows the month it was earned in; a segment that starts within a month is split by days in the form.
  const slips = lockedSlips(db, owner.id, segment.from.slice(0, 7), segment.to.slice(0, 7)).filter((s) => s.month >= segment.from.slice(0, 7) && s.month <= segment.to.slice(0, 7))
  return [...Map.groupBy(slips, (s) => s.employeeId)].flatMap(([id, list]) => {
    const person = staff.get(id)
    // Of a corrected month only the last slip counts.
    const current = [...new Map(list.map((s) => [s.month, s.slip])).values()]
    if (!person) return []
    const daily = person.week.filter((h) => h > 0)
    const first = [person.start, segment.from].sort().at(-1)!
    const last = [person.end ?? segment.to, segment.to].sort()[0]!
    return [{
      employeeId: id, name: `${person.firstName} ${person.lastName}`, activity: person.jobTitle ?? '',
      pay: sum(current.map((s) => s.taxable.regular + s.taxable.once)), social: sum(current.map((s) => s.sv.employer + s.subsidy.kv + s.subsidy.pv + s.subsidy.fund)),
      weekHours: sum(daily), weekDays: Math.max(1, daily.length), weeks: Math.min(52, Math.round(((diffDays(first, last) + 1) / (diffDays(period.start, period.end) + 1)) * 52 * 100) / 100),
      vacation: person.vacationDays, sick: sum(current.map((s) => s.days.sick)),
    }]
  })
}

const end = { fiscalEnd: zDate }
export const researchApi = {
  research: client('steuern:read', { fiscalEnd: zDate.nullable().optional() }, (c, i) => {
    const data = loadResearch(c.db, c.client, i.fiscalEnd)
    return { ...data, periods: periodsOf(c.db, c.client), role: roleFor(c.client), obstacles: obstacles(data), partners: partnerShares(c.db, c.client, data.period.end, data.result.allowance), form: researchForm(c.db, c.client, data) }
  }),
  saveProject: client('steuern:write', { id: zId.optional(), ...zProject }, (c, { id, clientId: _, ...i }: ProjectInput & { id?: number; clientId?: number }) => {
    const saved = saveProject(c.db, c.client, i, id)
    c.audit(id ? 'update' : 'create', 'researchProject', saved, { title: i.title })
    return { id: saved }
  }),
  removeProject: client('steuern:write', { id: zId }, (c, i) => {
    const row = projectOf(c.db, c.clientId, i.id)
    if (c.db.value("SELECT 1 FROM researchCosts c JOIN researchYears y ON y.clientId = c.clientId AND y.fiscalEnd = c.fiscalEnd AND y.filedOn IS NOT NULL WHERE c.clientId = ? AND (c.projectId = ? OR c.kind = 'person')", [c.clientId, i.id])) throw new AppError('Zu diesem Mandanten ist schon ein Antrag gestellt. Das Vorhaben bleibt als Nachweis stehen.')
    const years = c.db.all<{ fiscalEnd: string }>('SELECT DISTINCT fiscalEnd FROM researchCosts WHERE clientId = ?', [c.clientId])
    c.db.remove('researchProjects', row.id)
    for (const y of years) refreshDeadline(c.db, c.client, y.fiscalEnd)
    c.audit('delete', 'researchProject', row.id, { title: row.title })
  }),
  saveCost: client('steuern:write', { id: zId.optional(), ...end, projectId: zId.nullable(), cost: zCost }, (c, i) => {
    const id = saveCost(c.db, c.client, i)
    c.audit(i.id ? 'update' : 'create', 'researchCost', id, { kind: i.cost.kind, name: i.cost.name })
    return { id }
  }),
  removeCost: client('steuern:write', { id: zId }, (c, i) => {
    const row = costOf(c.db, c.clientId, i.id)
    notFiled(c.db, c.clientId, row.fiscalEnd)
    c.db.remove('researchCosts', row.id)
    refreshDeadline(c.db, c.client, row.fiscalEnd)
    c.audit('delete', 'researchCost', row.id)
  }),
  saveResearchYear: client('steuern:write', { ...end, settings: zYear }, (c, i) => {
    const period = periodAt(c.db, c.client, i.fiscalEnd)
    if (i.settings.capShare !== null && i.settings.capShare > segmentsOf(period).at(-1)!.cap) throw new AppError('Mehr als den Höchstbetrag können die Unternehmen nicht verteilen.', 'capShare')
    c.db.run('INSERT INTO researchYears (clientId, fiscalEnd, data) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data', [c.clientId, period.end, JSON.stringify(i.settings)])
    c.audit('update', 'researchYear', period.end)
  }),
  timeSheet: client('steuern:read', { personId: zId, projectId: zId }, (c, i) => loadSheet(c.db, c.client, i.personId, i.projectId)),
  saveHours: client('steuern:write', { personId: zId, projectId: zId, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), hours: z.array(z.number().min(0).max(24)).max(31) }, (c, i) => {
    saveHours(c.db, c.client, i)
    c.audit('update', 'researchHours', i.personId, { projectId: i.projectId, month: i.month })
  }),
  /** null when the person may not see the payroll. */
  researchWages: client('steuern:read', { ...end, segment: zDate }, (c, i) => {
    if (!c.can('lohn:read')) return null
    const period = periodAt(c.db, c.client, i.fiscalEnd)
    return wageProposals(c.db, c.client, period, segmentsOf(period).find((s) => s.from === i.segment) ?? segmentsOf(period)[0]!)
  }),
  /** Corporation tax and prepayments as the tax pages see them; null for others, whose income tax depends on more than the firm. */
  corporateTaxOf: client('steuern:read', { year: z.number().int().min(2020).max(2100) }, (c, i) => {
    const result = kstForYear(c.db, c.clientId, i.year)
    return result && { tax: result.corporateTax, prepaid: prepaidFor(c.db, c.clientId, 'kst', i.year)?.main ?? 0 }
  }),
  fileResearch: client('steuern:commit', { ...end, date: zDate, ticket: text(60).nullable() }, (c, i) => {
    requireStaff(c.user)
    const data = loadResearch(c.db, c.client, i.fiscalEnd)
    notFiled(c.db, c.clientId, i.fiscalEnd)
    if (data.result.allowance === 0) throw new AppError('Es gibt noch keine Zulage zu beantragen.')
    if (i.date <= data.period.end) throw new AppError('Der Antrag geht erst nach dem Ende des Wirtschaftsjahres.', 'date')
    if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
    c.db.run('INSERT INTO researchYears (clientId, fiscalEnd, filedOn, ticket, filedAmount) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET filedOn = excluded.filedOn, ticket = excluded.ticket, filedAmount = excluded.filedAmount', [c.clientId, i.fiscalEnd, i.date, i.ticket, data.result.allowance])
    keepDeadline(c.db, null, refOf(c.clientId, i.fiscalEnd), { userId: c.user.id })
    c.audit('file', 'researchYear', i.fiscalEnd, { amount: data.result.allowance })
  }),
  reopenResearch: client('steuern:commit', end, (c, i) => {
    requireStaff(c.user)
    c.db.run('UPDATE researchYears SET filedOn = NULL, ticket = NULL, filedAmount = NULL WHERE clientId = ? AND fiscalEnd = ?', [c.clientId, i.fiscalEnd])
    refreshDeadline(c.db, c.client, i.fiscalEnd, true)
    c.audit('reopen', 'researchYear', i.fiscalEnd)
  }),
}
