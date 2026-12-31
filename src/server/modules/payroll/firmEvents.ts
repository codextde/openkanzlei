import { addDays, formatDate, type IsoDate } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { markPaid } from './dated.ts'
import { nameOf } from './run.ts'
import { changeEmployee, employees } from './service.ts'
import { type FirmEvent, payrollSettings, type PayrollSettings, settingsAt } from './settings.ts'

/** What ends or changes the payroll as a whole. With a transfer everybody leaves the old employer the day before, without notice of dismissal (§ 613a BGB); returns their names. */
export function addFirmEvent(db: Db, client: Client, event: { kind: FirmEvent; day: IsoDate }, userId: number): string[] {
  const settings = payrollSettings(client)
  if (settings.events.some((e) => e.kind === event.kind)) throw new AppError('Dieses Ereignis ist schon eingetragen. Zum Ändern bitte erst entfernen.')
  const last = addDays(event.day, -1)
  const leaving = event.kind === 'transfer' ? employees(db, client.id, { who: 'active', date: event.day }).filter((e) => e.kind !== 'companyPension' && e.start <= last && (!e.end || e.end > last)) : []
  const month = event.day.slice(0, 7)
  db.tx(() => {
    for (const e of leaving) changeEmployee(db, client.id, e.id, { end: last, endReason: 'transfer' }, { validFrom: last, note: `Betriebsübergang am ${formatDate(event.day)}`, userId })
    if (event.kind === 'insolvency') levyChanged(db, client, settings, month)
    saveClientSetting(db, client.id, 'payroll', { ...settings, events: [...settings.events, event] })
  })
  return leaving.map(nameOf)
}
/** What is paid after the opening bears no insolvency levy (§ 358 SGB III): closed months since then are calculated again. */
function levyChanged(db: Db, client: Client, settings: PayrollSettings, month: string): void {
  if (settingsAt(settings, month).insolvency) markPaid(db, client.id, month, 'Insolvenz', () => true)
}
export function removeFirmEvent(db: Db, client: Client, kind: FirmEvent): void {
  const settings = payrollSettings(client)
  const event = settings.events.find((e) => e.kind === kind)
  db.tx(() => {
    if (event?.kind === 'insolvency') levyChanged(db, client, settings, event.day.slice(0, 7))
    saveClientSetting(db, client.id, 'payroll', { ...settings, events: settings.events.filter((e) => e !== event) })
  })
}
