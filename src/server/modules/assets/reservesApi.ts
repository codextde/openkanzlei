import { z } from 'zod'
import { releaseSurcharge, reserveAge, type ReserveKind, type ReserveObject, reserveTargets } from '../../../core/assets/reserves.ts'
import { AppError, client, type ClientCtx, zCents, zDate, zId } from '../../module.ts'
import { fiscalYear } from '../clients/index.ts'
import { viewEntries, withEntries } from './entries.ts'
import { getReserve, loadReserves, releaseReserve, removeReserve, type Reserve, reserveCandidates, reserveTargetsFor, reserveYear, saveReserve, transferReserve, undoReserveUse } from './reserves.ts'
import { calendarOf } from './store.ts'

const scope = (c: ClientCtx) => ({ db: c.db, client: c.client, userId: c.user.id })
const preview = z.boolean().default(false)
const text = z.string().trim().max(400).nullable().default(null)
/** A new building gives more time, and so does a delay with movable replacements (§ 6b Abs. 3 Satz 3 EStG, R 6.6 Abs. 4 Satz 5, 6 EStR). */
const mayExtend = (r: Reserve) => ({ building: (r.kind === 'gain' || r.kind === 'replacement') && reserveTargets(r.terms).includes('building'), delay: (r.kind === 'replacement' || r.kind === 'damage') && r.sold === 'movable' })
const zKind = z.enum(['gain', 'shares', 'replacement', 'damage'] satisfies ReserveKind[])
const zObject = z.enum(['land', 'growth', 'building', 'vessel', 'shares', 'movable'] satisfies ReserveObject[])

export const reservesApi = {
  /** Reserves of § 6b EStG and R 6.6 EStR with their periods, and sales that could go into one. */
  reserves: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    const calendar = calendarOf(c.db, c.clientId)
    return {
      list: loadReserves(c.db, c.client).filter((r) => r.date <= fy.end).map((r) => {
        const years = reserveAge(r.date, fy.end, calendar)
        return { ...r, year: reserveYear(r, fy.start, fy.end), overdue: r.open > 0 && r.end < fy.start, due: r.open > 0 && r.end <= fy.end, years, surcharge: releaseSurcharge(r.kind, r.open, years) }
      }),
      candidates: reserveCandidates(c.db, c.client),
    }
  }),
  reserve: client('rewe:read', { id: zId }, (c, i) => {
    const r = getReserve(c.db, c.client, i.id)
    return { ...r, mayExtend: mayExtend(r), entries: viewEntries(c.db, c.client, r.entryIds), uses: r.uses.map((u) => ({ ...u, entries: viewEntries(c.db, c.client, u.entryIds) })), targets: reserveTargetsFor(scope(c), r) }
  }),
  saveReserve: client('rewe:write', {
    kind: zKind, sold: zObject, name: z.string().trim().min(2, 'Bezeichnung fehlt').max(120), date: zDate, assetId: zId.nullable().default(null), price: zCents.nonnegative().default(0), costs: zCents.nonnegative().default(0), bookValue: zCents.nonnegative().default(0),
    amount: zCents.positive('Der Betrag fehlt'), carried: z.boolean().default(false), urban: z.boolean().default(false), reason: text, note: text, preview,
  }, (c, { preview: dry, ...i }) => {
    const result = withEntries(c.db, c.client, dry, () => saveReserve(scope(c), i))
    if (!dry) c.audit('create', 'assetReserve', result.id, i)
    return result
  }),
  /** Longer period: a new building was begun, or the replacement is delayed for special reasons. */
  extendReserve: client('rewe:write', { id: zId, building: z.boolean(), extended: z.boolean(), reason: z.string().trim().min(3, 'Bitte den Grund nennen').max(400) }, (c, { id, ...i }) => {
    const r = getReserve(c.db, c.client, id)
    const may = mayExtend(r)
    if (i.building && !may.building) throw new AppError('Die Frist für neue Gebäude gibt es hier nicht.')
    if (i.extended && !may.delay) throw new AppError('Diese Verlängerung gilt nur für bewegliche Wirtschaftsgüter (R 6.6 Abs. 4 Satz 5 EStR).')
    c.db.update('assetReserves', id, { ...i, reason: [r.reason, i.reason].filter(Boolean).join(' · ') })
    c.audit('update', 'assetReserve', id, i)
    return { end: getReserve(c.db, c.client, id).end }
  }),
  transferReserve: client('rewe:write', { id: zId, assetId: zId, amount: zCents.positive('Der Betrag fehlt'), note: text, preview }, (c, { preview: dry, id, ...i }) => {
    const result = withEntries(c.db, c.client, dry, () => transferReserve(scope(c), id, i))
    if (!dry) c.audit('transfer', 'assetReserve', id, i)
    return result
  }),
  releaseReserve: client('rewe:write', { id: zId, amount: zCents.positive('Der Betrag fehlt'), fiscalYearId: zId, note: text, preview }, (c, { preview: dry, id, ...i }) => {
    const result = withEntries(c.db, c.client, dry, () => releaseReserve(scope(c), id, i))
    if (!dry) c.audit('release', 'assetReserve', id, { ...i, surcharge: result.surcharge })
    return result
  }),
  undoReserveUse: client('rewe:write', { id: zId }, (c, i) => {
    const r = undoReserveUse(scope(c), i.id)
    c.audit('undo', 'assetReserve', r.id, r.uses.find((u) => u.id === i.id))
    return true
  }),
  removeReserve: client('rewe:write', { id: zId }, (c, i) => {
    const r = removeReserve(scope(c), i.id)
    c.audit('delete', 'assetReserve', r.id, { name: r.name, amount: r.amount })
    return true
  }),
}
