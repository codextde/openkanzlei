import type { Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'

export interface BankSettings {
  /** Another person than the one who entered a payment has to approve it. */
  fourEyes: boolean
  /** transit: book against Geldtransit when the file is made. statement: wait for the bank. */
  booking: 'statement' | 'transit'
  /** One sum per file on the statement instead of single bookings. */
  collective: boolean
}
export const bankSettings = (client: Client): BankSettings => clientSetting<BankSettings>(client, 'bank', { fourEyes: false, booking: 'statement', collective: true })
