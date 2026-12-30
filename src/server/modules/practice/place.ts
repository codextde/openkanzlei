import type { State } from '../../../core/tax/est.ts'
import type { LocalHoliday, Place } from '../../../core/tax/deadlines.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { clientSetting } from '../clients/index.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'

/** Where the holiday calendar comes from: the client's tax office, otherwise the firm's seat. */
export function placeOf(db: Db, clientId: number | null): Place {
  if (clientId === null) return (getSetting<FirmProfile>(db, 'firm', { name: '' }).state ?? 'BW') as State
  const c = getClient(db, clientId)
  return { state: c.state as State, local: clientSetting<{ local?: LocalHoliday[] }>(c, 'practice.plan', {}).local }
}
