import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { allocate, type Cents, formatEuro, sum } from '../../../core/money.ts'
import { objectionDeadline } from '../../../core/tax/deadlines.ts'
import { type Hardship, hardships, hardshipsOf, payments, remission, REMISSIONS, type RemissionInput, type RemissionKind, remissionDue, remissionKinds, type Rhythm, rhythmAllowed, RHYTHMS } from '../../../core/tax/property/procedure.ts'
import { FIRST_YEAR } from '../../../core/tax/property/tables.ts'
import type { Db } from '../../db.ts'
import { AppError, client, zCents, zDate, zId } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { zTaxYear } from './register.ts'
import { deadlineRef, dues, getProperty, type Notice, type NoticeKind, notices, type Property, remissions, statements, yearView } from './store.ts'

export const NOTICES: Record<NoticeKind, string> = { value: 'Grundsteuerwertbescheid', base: 'Messbescheid', tax: 'Grundsteuerbescheid' }
export const setRate = (db: Db, propertyId: number, fromYear: number, rate: number): void => void db.run('INSERT INTO landRates (propertyId, fromYear, rate) VALUES (?, ?, ?) ON CONFLICT (propertyId, fromYear) DO UPDATE SET rate = excluded.rate', [propertyId, fromYear, rate])

/** What is due in a year: the last tax notice counts for later years as well until a new one comes (§ 27 Abs. 3 GrStG), otherwise the own figures. */
function taxOf(db: Db, property: Property, year: number): { tax: Cents | null; from: Notice | null } {
  const view = yearView(db, property, year)
  if (!view.assessment) return { tax: null, from: null }
  const notice = notices(db, property.id).find((n) => n.kind === 'tax' && n.year <= year) ?? null
  // A later rate or a new value makes the old notice outdated.
  const outdated = notice && notice.year < year && (statements(db, property.id).some((s) => s.date > `${notice.year}-01-01` && s.date <= `${year}-01-01`) || (view.rate !== null && notice.rate !== null && view.rate !== notice.rate))
  return notice && !outdated ? { tax: notice.amount, from: notice } : { tax: view.tax, from: null }
}

export function makeDues(db: Db, property: Property, year: number, userId: number | null): number {
  const { tax, from } = taxOf(db, property, year)
  if (tax === null) throw new AppError('Für dieses Jahr fehlt noch der Hebesatz oder ein Grundsteuerbescheid.', 'rate')
  const all = dues(db, property.id)
  const known = all.filter((d) => d.year === year)
  const paid = known.filter((d) => d.paidOn)
  for (const d of known) if (!d.paidOn) { finishDeadline(db, deadlineRef.due(d.id), userId); db.remove('landDues', d.id) }
  // § 31 GrStG: without earlier payments, the dates before the notice are due one month after it.
  const late = from?.year === year && !all.some((d) => d.year < year) ? from : null
  const plan = new Map<string, Cents>()
  for (const p of payments(tax, year, yearView(db, property, year).rhythm, property.state)) {
    const due = late && p.due <= late.date ? late.objectionEnd : p.due
    if (!paid.some((d) => d.due === due)) plan.set(due, (plan.get(due) ?? 0) + p.amount)
  }
  const open = [...plan.keys()].sort()
  // What was paid stays; the rest is spread over the open dates.
  const amounts = allocate(Math.max(0, tax - sum(paid.map((d) => d.amount))), open.map((due) => plan.get(due)!))
  open.forEach((due, i) => {
    if (!amounts[i]) return
    const id = db.insert('landDues', { propertyId: property.id, year, due, amount: amounts[i] })
    if (due >= today()) setDeadline(db, { clientId: property.clientId, kind: 'payment', title: `Grundsteuer ${property.name}, ${formatEuro(amounts[i]!)}`, due, ref: deadlineRef.due(id) })
  })
  return open.length
}

export function saveNotice(db: Db, property: Property, i: { id?: number; kind: NoticeKind; year: number; date: string; amount: Cents; rate: number | null; note: string | null }, userId: number | null): number {
  if (i.kind === 'tax' && i.year < FIRST_YEAR) throw new AppError(`Die neue Grundsteuer gilt ab ${FIRST_YEAR}.`, 'year')
  if (i.kind === 'value' && property.state === 'HE' && !statements(db, property.id).some((s) => s.facts.kind === 'farm')) throw new AppError('In Hessen gibt es für Grundstücke keinen Wertbescheid, nur den Messbescheid (§ 4 HGrStG).', 'kind')
  const { end } = objectionDeadline(i.date, property.state)
  const values = { kind: i.kind, year: i.year, date: i.date, amount: i.amount, rate: i.kind === 'tax' ? i.rate : null, note: i.note, objectionEnd: end }
  if (i.id && !notices(db, property.id).some((n) => n.id === i.id)) throw new AppError('Diesen Bescheid gibt es nicht.', undefined, 404)
  const id = i.id ?? db.insert('landNotices', { propertyId: property.id, ...values, createdAt: new Date().toISOString(), createdBy: userId })
  if (i.id) db.update('landNotices', i.id, values)
  setDeadline(db, { clientId: property.clientId, kind: 'objection', title: `${NOTICES[i.kind]} ${i.year} vom ${formatDate(i.date)}: ${property.name}`, due: end, strict: true, ref: deadlineRef.notice(id) })
  if (i.kind === 'tax' && i.rate !== null) setRate(db, property.id, i.year, i.rate)
  if (i.kind === 'tax') makeDues(db, property, i.year, userId)
  return id
}

/** Hamburg waives only the tax on the buildings. */
function buildingsOf(db: Db, property: Property, year: number): { base: Cents; full: Cents } | null {
  const a = property.state === 'HH' ? yearView(db, property, year).assessment : null
  return a?.fullBase ? { base: a.fullBase - (a.landBase ?? 0), full: a.fullBase } : null
}
export function saveRemission(db: Db, property: Property, i: { id?: number; year: number; input: RemissionInput; reason: string }, userId: number | null): number {
  const farm = yearView(db, property, i.year).statement?.facts.kind === 'farm'
  if (!remissionKinds(property.state, farm).includes(i.input.kind)) throw new AppError(property.state === 'BW' && !farm ? 'Baden-Württemberg kennt keinen Erlass wegen Leerstand oder Mietausfall (§§ 56 bis 58 LGrStG).' : 'Dieser Erlass passt nicht zur Art des Grundstücks.', 'kind')
  const { tax } = taxOf(db, property, i.year)
  if (tax === null) throw new AppError('Für dieses Jahr fehlt noch der Hebesatz oder ein Grundsteuerbescheid.', 'year')
  const clash = db.value<number>('SELECT id FROM landRemissions WHERE propertyId = ? AND year = ? AND id IS NOT ?', [property.id, i.year, i.id ?? null])
  if (clash) throw new AppError(`Für ${i.year} gibt es schon einen Antrag.`, 'year')
  const known = i.id ? remissions(db, property.id).find((r) => r.id === i.id) : null
  if (i.id && !known) throw new AppError('Diesen Antrag gibt es nicht.', undefined, 404)
  if (known?.filedOn) throw new AppError('Dieser Antrag ist schon gestellt.')
  if (i.input.kind === 'hardship' && !hardshipsOf(property.state).includes(i.input.hardship ?? 'other')) throw new AppError('Diesen Härtefall kennt das Land nicht.', 'hardship')
  const result = remission(i.input, tax, buildingsOf(db, property, i.year))
  if (!result.percent) throw new AppError(i.input.kind === 'hardship' ? 'Bitte eintragen, wie viel Prozent erlassen werden sollen.' : i.input.kind === 'culture' ? 'Kein Erlass: Die Kosten liegen nicht über den Einnahmen (§ 32 GrStG).' : `Kein Erlass: Der Ertrag ist um ${String(result.loss).replace('.', ',')} % gemindert, nötig sind mehr als 50 % (${REMISSIONS[i.input.kind].law}).`, 'actual')
  const due = remissionDue(i.year, property.state)
  const values = { year: i.year, input: JSON.stringify(i.input), reason: i.reason, tax, amount: result.amount, due }
  const id = i.id ?? db.insert('landRemissions', { propertyId: property.id, ...values, createdAt: new Date().toISOString(), createdBy: userId })
  if (i.id) db.update('landRemissions', i.id, values)
  // § 35 Abs. 2 GrStG is a cut-off date, nobody can extend it.
  setDeadline(db, { clientId: property.clientId, kind: 'return', title: `Erlass der Grundsteuer ${i.year} beantragen: ${property.name}`, due, strict: true, ref: deadlineRef.remission(id) })
  return id
}

const zInput = z.object({ kind: z.enum(Object.keys(REMISSIONS) as [RemissionKind, ...RemissionKind[]]), normal: zCents.min(0), actual: zCents.min(0), idle: z.number().min(0).max(100, 'Höchstens 100 %'), ownShare: z.number().min(0).max(100, 'Höchstens 100 %'), hardship: z.enum(Object.keys(hardships) as [Hardship, ...Hardship[]]).optional() })

export const moneyApi = {
  saveRate: client('steuern:write', { propertyId: zId, fromYear: zTaxYear, rate: z.number().int().min(0).max(1_000_000, 'Höchstens 10.000 %') }, (c, i) => {
    requireStaff(c.user)
    const p = getProperty(c.db, c.clientId, i.propertyId)
    setRate(c.db, p.id, i.fromYear, i.rate)
    c.audit('update', 'landRate', p.id, i)
    return true
  }),
  saveRhythm: client('steuern:write', { propertyId: zId, year: zTaxYear, rhythm: z.enum(Object.keys(RHYTHMS) as [Rhythm, ...Rhythm[]]) }, (c, i) => {
    requireStaff(c.user)
    const p = getProperty(c.db, c.clientId, i.propertyId)
    const { tax } = taxOf(c.db, p, i.year)
    if (tax !== null && !rhythmAllowed(i.rhythm, tax)) throw new AppError(`Diese Raten gibt es nur bis ${i.rhythm === 'single' ? '15' : '30'} € im Jahr (§ 28 Abs. 2 GrStG).`, 'rhythm')
    return c.db.tx(() => {
      c.db.update('landProperties', p.id, { rhythm: i.rhythm })
      if (dues(c.db, p.id).some((d) => d.year === i.year)) makeDues(c.db, { ...p, rhythm: i.rhythm }, i.year, c.user.id)
      c.audit('update', 'landProperty', p.id, { rhythm: i.rhythm })
      return true
    })
  }),
  makeDues: client('steuern:write', { propertyId: zId, year: zTaxYear }, (c, i) => {
    requireStaff(c.user)
    const p = getProperty(c.db, c.clientId, i.propertyId)
    return c.db.tx(() => {
      const count = makeDues(c.db, p, i.year, c.user.id)
      c.audit('create', 'landDues', p.id, { year: i.year, count })
      return { count }
    })
  }),
  payDue: client('steuern:write', { propertyId: zId, id: zId, paidOn: zDate.nullable() }, (c, i) => {
    requireStaff(c.user)
    const p = getProperty(c.db, c.clientId, i.propertyId)
    const due = dues(c.db, p.id).find((d) => d.id === i.id)
    if (!due) throw new AppError('Diese Zahlung gibt es nicht.', undefined, 404)
    c.db.update('landDues', due.id, { paidOn: i.paidOn })
    if (i.paidOn) finishDeadline(c.db, deadlineRef.due(due.id), c.user.id)
    c.audit('update', 'landDue', due.id, { paidOn: i.paidOn })
    return true
  }),
  saveNotice: client('steuern:write', { propertyId: zId, id: zId.optional(), kind: z.enum(['value', 'base', 'tax']), year: z.number().int().min(2022).max(2100), date: zDate, amount: zCents.min(0), rate: z.number().int().min(0).max(1_000_000).nullable(), note: z.string().trim().max(1000).nullable() }, (c, i) => {
    requireStaff(c.user)
    return c.db.tx(() => {
      const id = saveNotice(c.db, getProperty(c.db, c.clientId, i.propertyId), i, c.user.id)
      c.audit(i.id ? 'update' : 'create', 'landNotice', id, i)
      return { id }
    })
  }),
  closeNotice: client('steuern:commit', { propertyId: zId, id: zId, status: z.enum(['open', 'accepted', 'objection']) }, (c, i) => {
    requireStaff(c.user)
    const p = getProperty(c.db, c.clientId, i.propertyId)
    if (!notices(c.db, p.id).some((n) => n.id === i.id)) throw new AppError('Diesen Bescheid gibt es nicht.', undefined, 404)
    c.db.update('landNotices', i.id, { status: i.status })
    if (i.status !== 'open') finishDeadline(c.db, deadlineRef.notice(i.id), c.user.id)
    c.audit('update', 'landNotice', i.id, { status: i.status })
    return true
  }),
  removeNotice: client('steuern:write', { propertyId: zId, id: zId }, (c, i) => {
    requireStaff(c.user)
    const p = getProperty(c.db, c.clientId, i.propertyId)
    const row = notices(c.db, p.id).find((n) => n.id === i.id)
    if (!row) throw new AppError('Diesen Bescheid gibt es nicht.', undefined, 404)
    c.db.remove('landNotices', row.id)
    finishDeadline(c.db, deadlineRef.notice(row.id), c.user.id)
    c.audit('delete', 'landNotice', row.id, row)
    return true
  }),
  previewRemission: client('steuern:read', { propertyId: zId, year: zTaxYear, input: zInput }, (c, i) => {
    const p = getProperty(c.db, c.clientId, i.propertyId)
    const { tax } = taxOf(c.db, p, i.year)
    return { tax, due: remissionDue(i.year, p.state), result: tax === null ? null : remission(i.input, tax, buildingsOf(c.db, p, i.year)) }
  }),
  saveRemission: client('steuern:write', { propertyId: zId, id: zId.optional(), year: zTaxYear, input: zInput, reason: z.string().trim().max(4000) }, (c, i) => {
    requireStaff(c.user)
    return c.db.tx(() => {
      const id = saveRemission(c.db, getProperty(c.db, c.clientId, i.propertyId), i, c.user.id)
      c.audit(i.id ? 'update' : 'create', 'landRemission', id, i)
      return { id }
    })
  }),
  fileRemission: client('steuern:commit', { propertyId: zId, id: zId, date: zDate.nullable(), granted: zCents.min(0).nullable() }, (c, i) => {
    requireStaff(c.user)
    const row = remissions(c.db, getProperty(c.db, c.clientId, i.propertyId).id).find((r) => r.id === i.id)
    if (!row) throw new AppError('Diesen Antrag gibt es nicht.', undefined, 404)
    c.db.update('landRemissions', row.id, { filedOn: i.date, granted: i.granted })
    if (i.date) finishDeadline(c.db, deadlineRef.remission(row.id), c.user.id)
    c.audit('file', 'landRemission', row.id, i)
    return true
  }),
  removeRemission: client('steuern:write', { propertyId: zId, id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = remissions(c.db, getProperty(c.db, c.clientId, i.propertyId).id).find((r) => r.id === i.id)
    if (!row) throw new AppError('Diesen Antrag gibt es nicht.', undefined, 404)
    if (row.filedOn) throw new AppError('Dieser Antrag ist schon gestellt.')
    c.db.remove('landRemissions', row.id)
    finishDeadline(c.db, deadlineRef.remission(row.id), c.user.id)
    c.audit('delete', 'landRemission', row.id, { year: row.year })
    return true
  }),
}
