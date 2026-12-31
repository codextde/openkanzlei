import { getClient, visibleClients } from '../../access.ts'
import { tillStates } from '../../../core/cash/duty.ts'
import { formatDate } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import { client, type Ctx, fileResponse, firm, type RouteCtx, zDate } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { requireStaff } from '../portal/service.ts'
import { csv } from '../system/csv.ts'
import { type ClientDuty, clientDuty } from './duty.ts'

export interface DutyRow extends ClientDuty {
  id: number
  number: number
  name: string
}
/** Clients the duty concerns, those without a till first. Their figures come from the books and the cash book, so both rights are needed. */
async function dutyRows(c: Pick<Ctx, 'db' | 'user'>): Promise<DutyRow[]> {
  const cash = new Set(visibleClients(c.db, c.user, 'bank:read'))
  const rows: DutyRow[] = []
  for (const id of visibleClients(c.db, c.user, 'rewe:read').filter((x) => cash.has(x))) {
    const one = getClient(c.db, id)
    const duty = one.archived ? null : clientDuty(c.db, one)
    if (duty) rows.push({ id, number: one.number, name: one.name, ...duty })
    // Everybody else may go on working while a large firm is looked through.
    await Bun.sleep(0)
  }
  // What has to be done first, then what is not sure, then what is settled.
  const rank = (r: DutyRow) => (r.released ? 9 : { none: 0, till: 1, tse: 2 }[r.till.state] + (r.exempt === null ? 0 : 4))
  return rows.sort((a, b) => rank(a) - rank(b) || a.from.localeCompare(b.from) || a.number - b.number)
}

/** Duty to use an electronic till (§ 146b AO). */
export const dutyApi = {
  duty: client('bank:read', {}, (c) => {
    const duty = clientDuty(c.db, c.client)
    if (!duty) return null
    const { cause, exempt, ...rest } = duty
    return { ...rest, year: cause.year, unsure: exempt !== null, figures: c.can('rewe:read', c.clientId) ? { turnover: cause.turnover, cash: cause.cash, exempt } : null }
  }),
  saveRelease: client('rewe:write', { released: zDate.nullable() }, (c, i) => {
    saveClientSetting(c.db, c.clientId, 'tillDuty', { released: i.released })
    c.audit('save', 'tillDuty', c.clientId, i)
    return true
  }),
  dutyList: firm('rewe:read', {}, (c) => dutyRows(c)),
}

export async function dutyCsv(c: RouteCtx): Promise<Response> {
  requireStaff(c.user)
  const rows = await dutyRows(c)
  c.audit('export', 'tillDuty', null, { rows: rows.length })
  const text = csv(['Nummer', 'Mandant', 'Kassenpflicht ab', 'Endet frühestens am', 'Jahr', 'Gesamtumsatz', 'Davon bar', 'Steuerfrei bar, zu klären', 'Kasse', 'Welche', 'Befreit seit'], rows.map((r) => [r.number, r.name, formatDate(r.from), r.mayEnd && formatDate(r.mayEnd), r.cause.year, formatCents(r.cause.turnover), formatCents(r.cause.cash), r.exempt && formatCents(r.exempt), tillStates[r.till.state], r.till.names.join(', '), r.released && formatDate(r.released)]))
  return fileResponse(text, 'Kassenpflicht.csv', 'text/csv; charset=utf-8')
}
