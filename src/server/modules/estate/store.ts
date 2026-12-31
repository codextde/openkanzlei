import { z } from 'zod'
import { firstDate } from '../../../core/tax/estate/params.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { assessEstate } from '../../../core/tax/estate/assess.ts'
import { dutiesOf } from '../../../core/tax/estate/duties.ts'
import { complete, emptyAcquirer, emptyEstate, type Estate, type Later, type Person } from '../../../core/tax/estate/types.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zDate, zId } from '../../module.ts'
import { jsonAt, readRow, readRows } from '../../rows.ts'
import { requireStaff } from '../portal/service.ts'
import { officeAddress } from '../practice/letters.ts'
import { placeOf } from '../practice/plan.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { zEstate, zLater } from './schema.ts'

interface Row {
  id: number
  clientId: number
  kind: Estate['kind']
  title: string
  input: string
  version: number
  tracked: number
  filedOn: string | null
  updatedAt: string
  person: string | null
}
export interface CaseView extends Omit<Row, 'input' | 'tracked'> {
  tracked: boolean
  input: Estate
  later: Later[]
}
const select = 'SELECT c.*, u.name AS person FROM estateCases c LEFT JOIN users u ON u.id = c.updatedBy'
/** The day of filing is kept beside the document: only who may file can set it. */
const view = (db: Db, { input, tracked, ...row }: Row): CaseView => {
  const e = complete(readRow('Erbfall', { ...row, input }, (r) => JSON.parse(r.input) as Estate))
  const later = db.all<Omit<Later, 'reinvested'> & { reinvested: number }>('SELECT id, kind, who, asset, date, percent, amount, reinvested, notified FROM estateLater WHERE caseId = ? ORDER BY date, id', [row.id]).map((l) => ({ ...l, reinvested: Boolean(l.reinvested) }))
  return { ...row, tracked: Boolean(tracked), input: { ...e, filing: { ...e.filing, filed: row.filedOn } }, later }
}
export function getCase(db: Db, clientId: number, id: number): CaseView {
  const row = db.one<Row>(`${select} WHERE c.id = ? AND c.clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diesen Fall gibt es nicht.', undefined, 404)
  return view(db, row)
}

function checked(input: unknown): Estate {
  const result = zEstate.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]!
    throw new AppError(`Eine Eingabe passt nicht: ${issue.message} (${issue.path.join('.')}).`, String(issue.path.at(-1) ?? ''))
  }
  if (result.data.date < firstDate) throw new AppError(`Fälle vor dem ${formatDate(firstDate)} folgen anderen Regeln und werden hier nicht gerechnet.`, 'date')
  return result.data
}

const refOf = (id: number, key: string) => `estate:${id}:${key}`
/** Notice, return and the periods for keeping homes and businesses in the deadline book of the firm. */
export function syncDeadlines(db: Db, id: number, userId: number | null): void {
  const row = view(db, db.one<Row>(`${select} WHERE c.id = ?`, [id])!)
  const e = row.input
  const wanted = row.tracked ? dutiesOf(e, assessEstate(e), placeOf(db, row.clientId), row.later).filter((d) => d.kind !== 'prior' && d.due && !d.done) : []
  const refs = new Set(wanted.map((d) => refOf(id, d.key)))
  for (const d of wanted) setDeadline(db, { clientId: row.clientId, kind: d.kind === 'return' ? 'return' : 'other', title: `${d.title} (${row.title})`, due: d.due!, ref: refOf(id, d.key), strict: d.kind === 'notice' })
  for (const old of db.all<{ ref: string }>("SELECT ref FROM deadlines WHERE clientId = ? AND ref LIKE ? AND status = 'open'", [row.clientId, `${refOf(id, '')}%`])) if (!refs.has(old.ref)) finishDeadline(db, old.ref, userId)
}

export function addCase(db: Db, c: { clientId: number; title: string; input: unknown; tracked?: boolean; userId: number | null }): number {
  const input = checked(c.input)
  const now = new Date().toISOString()
  const id = db.insert('estateCases', { clientId: c.clientId, kind: input.kind, title: c.title, input: JSON.stringify(input), tracked: c.tracked ?? false, createdAt: now, createdBy: c.userId, updatedAt: now, updatedBy: c.userId })
  if (c.tracked) syncDeadlines(db, id, c.userId)
  return id
}
const personOf = (c: Client): Person => ({ name: c.name, birthDate: null, street: c.street ?? '', city: [c.zip, c.city].filter(Boolean).join(' '), taxId: c.legalForm === 'privat' ? (c.taxId ?? '') : '', taxOffice: c.taxOffice ? officeAddress(c).name : '', taxNumber: c.taxNumber ?? '' })

const open = (db: Db, clientId: number, id: number): CaseView => {
  const row = getCase(db, clientId, id)
  if (row.filedOn) throw new AppError(`Die Erklärung ist seit dem ${formatDate(row.filedOn)} abgegeben. Bitte zuerst wieder öffnen.`)
  return row
}
const laterCase = (db: Db, clientId: number, id: number): number => {
  const caseId = db.value<number>('SELECT caseId FROM estateLater WHERE id = ? AND clientId = ?', [id, clientId])
  if (!caseId) throw new AppError('Diesen Eintrag gibt es nicht.', undefined, 404)
  return caseId
}
const zTitle = z.string().trim().min(1, 'Name fehlt').max(120)

export const caseApi = {
  cases: client('steuern:read', {}, (c) => readRows('Erb- oder Schenkungsfall', c.db.all<Row>(`${select} WHERE c.clientId = ? ORDER BY ${jsonAt('c.input', '$.date')} DESC, c.id DESC`, [c.clientId]), (r) => {
    const { input: e, later, ...row } = view(c.db, r)
    const result = assessEstate(e, undefined, later)
    const next = dutiesOf(e, result, placeOf(c.db, c.clientId), later).filter((d) => (d.kind === 'notice' || d.kind === 'return') && d.due && !d.done).toSorted((a, b) => a.due!.localeCompare(b.due!))[0]
    return { ...row, date: e.date, periodic: e.periodic, giver: e.giver.name, acquirers: e.acquirers.length, value: result.gross, tax: result.tax, missing: result.missing.length, next: next ? { title: next.title, due: next.due! } : null }
  })),
  case: client('steuern:read', { id: zId }, (c, i) => ({ ...getCase(c.db, c.clientId, i.id), place: placeOf(c.db, c.clientId) })),
  addCase: client('steuern:write', { kind: z.enum(['gift', 'death', 'periodic']), date: zDate, role: z.enum(['giver', 'acquirer', 'none']), title: zTitle }, (c, i) => {
    requireStaff(c.user)
    const periodic = i.kind === 'periodic'
    const e = { ...emptyEstate(i.kind === 'death' ? 'death' : 'gift', i.date), periodic }
    const me = personOf(c.client)
    const first = { ...emptyAcquirer('e1'), ...(i.role === 'acquirer' ? me : {}) }
    const id = addCase(c.db, { clientId: c.clientId, title: i.title, input: { ...e, giver: i.role === 'giver' ? me : e.giver, acquirers: [first] }, userId: c.user.id })
    c.audit('create', 'estateCase', id, i)
    return { id }
  }),
  copyCase: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = getCase(c.db, c.clientId, i.id)
    const id = addCase(c.db, { clientId: c.clientId, title: `${row.title.slice(0, 110)}, Kopie`, input: row.input, userId: c.user.id })
    c.audit('create', 'estateCase', id, { from: i.id })
    return { id }
  }),
  saveCase: client('steuern:write', { id: zId, version: z.number().int(), title: zTitle.optional(), input: z.unknown().optional() }, (c, i) => {
    requireStaff(c.user)
    const row = open(c.db, c.clientId, i.id)
    if (row.version !== i.version) throw new AppError(`${row.person ?? 'Jemand'} hat diesen Fall inzwischen geändert. Bitte die Seite neu laden.`, undefined, 409)
    const input = i.input === undefined ? undefined : checked(i.input)
    if (input && input.kind !== row.kind) throw new AppError('Aus einer Schenkung wird kein Erbfall. Bitte einen neuen Fall anlegen.', 'kind')
    return c.db.tx(() => {
      c.db.update('estateCases', i.id, { title: i.title, input: input && JSON.stringify({ ...input, filing: { ...input.filing, filed: null } }), version: row.version + 1, updatedAt: new Date().toISOString(), updatedBy: c.user.id })
      if (row.tracked) syncDeadlines(c.db, i.id, c.user.id)
      return { version: row.version + 1 }
    })
  }),
  addLater: client('steuern:write', zLater.extend({ caseId: zId }).shape, (c, { caseId, ...i }) => {
    requireStaff(c.user)
    const row = getCase(c.db, c.clientId, caseId)
    if (!row.input.acquirers.some((a) => a.id === i.who)) throw new AppError('Bitte wählen Sie, wen das betrifft.', 'who')
    const general = i.kind === 'limit' || i.kind === 'acquired'
    if (!general && !row.input.assets.some((a) => a.id === i.asset)) throw new AppError('Bitte wählen Sie, um welches Vermögen es geht.', 'asset')
    if (i.date < row.input.date) throw new AppError('Dieser Tag liegt vor dem Erwerb.', 'date')
    if (['withdrawal', 'limit', 'acquired'].includes(i.kind) && !i.amount) throw new AppError('Der Betrag fehlt.', 'amount')
    return c.db.tx(() => {
      const id = c.db.insert('estateLater', { ...i, asset: general ? '' : i.asset, caseId, clientId: c.clientId, createdAt: new Date().toISOString(), createdBy: c.user.id })
      if (row.tracked) syncDeadlines(c.db, caseId, c.user.id)
      c.audit('create', 'estateLater', id, { caseId, ...i })
      return { id }
    })
  }),
  notifyLater: client('steuern:write', { id: zId, date: zDate.nullable() }, (c, i) => {
    requireStaff(c.user)
    const caseId = laterCase(c.db, c.clientId, i.id)
    c.db.tx(() => {
      c.db.update('estateLater', i.id, { notified: i.date })
      syncDeadlines(c.db, caseId, c.user.id)
      c.audit('update', 'estateLater', i.id, { notified: i.date })
    })
    return true
  }),
  removeLater: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const caseId = laterCase(c.db, c.clientId, i.id)
    c.db.tx(() => {
      c.audit('delete', 'estateLater', i.id, c.db.one('SELECT * FROM estateLater WHERE id = ?', [i.id]))
      c.db.remove('estateLater', i.id)
      syncDeadlines(c.db, caseId, c.user.id)
    })
    return true
  }),
  trackCase: client('steuern:write', { id: zId, on: z.boolean() }, (c, i) => {
    requireStaff(c.user)
    getCase(c.db, c.clientId, i.id)
    c.db.tx(() => {
      c.db.update('estateCases', i.id, { tracked: i.on })
      syncDeadlines(c.db, i.id, c.user.id)
      c.audit('update', 'estateCase', i.id, { tracked: i.on })
    })
    return true
  }),
  reopenCase: client('steuern:commit', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = getCase(c.db, c.clientId, i.id)
    c.db.update('estateCases', i.id, { filedOn: null, filedBy: null })
    c.audit('reopen', 'estateCase', i.id, { filedOn: row.filedOn })
    return true
  }),
  removeCase: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = open(c.db, c.clientId, i.id)
    c.db.tx(() => {
      c.db.update('estateCases', i.id, { tracked: false })
      syncDeadlines(c.db, i.id, c.user.id)
      c.db.remove('estateCases', i.id)
      c.audit('delete', 'estateCase', i.id, { title: row.title, input: row.input, later: row.later })
    })
    return true
  }),
}

/** After the return went out by hand: closes the case and its deadline. */
export function fileCase(db: Db, clientId: number, id: number, date: string, userId: number | null): CaseView {
  const row = open(db, clientId, id)
  if (date > today()) throw new AppError('Dieser Tag liegt in der Zukunft.', 'date')
  if (date < row.input.date) throw new AppError(row.kind === 'death' ? 'Dieser Tag liegt vor dem Todestag.' : 'Dieser Tag liegt vor der Schenkung.', 'date')
  db.update('estateCases', id, { filedOn: date, filedBy: userId, updatedAt: new Date().toISOString(), updatedBy: userId })
  syncDeadlines(db, id, userId)
  return getCase(db, clientId, id)
}
