import { defineModule } from '../../module.ts'
import { remind } from './approvals.ts'
import { approvalApi, bookingApi, counts } from './booking.api.ts'
import { clientWorkApi } from './clientWork.ts'
import { fillRates } from './currency.ts'
import { demo } from './demo.ts'
import { disposalApi, disposalRoutes, remindDisposal, runDisposals } from './disposal.ts'
import { fileRoutes, filesApi } from './files.api.ts'
import { flowApi, remindRuns } from './flows.ts'
import { fetchAllMail, mailboxApi } from './mailbox.ts'
import { readWaiting } from './reader.ts'
import { searchApi } from './search.ts'
import { sharingApi } from './sharing.ts'
import { typeApi } from './types.ts'
import { versionApi } from './versions.ts'
import { documentsSchema } from './schema.ts'

export default defineModule({
  migrations: documentsSchema,
  api: { counts, ...filesApi, ...clientWorkApi, ...searchApi, ...sharingApi, ...flowApi, ...versionApi, ...typeApi, ...disposalApi, ...bookingApi, ...approvalApi, ...mailboxApi },
  routes: { ...fileRoutes, ...disposalRoutes },
  jobs: [
    { name: 'read', every: 2, run: readWaiting },
    { name: 'mail', every: 10, run: fetchAllMail },
    { name: 'remind', every: 24 * 60, run: (db) => (remind(db), remindDisposal(db), remindRuns(db)) },
    { name: 'rates', every: 60, run: fillRates },
    { name: 'dispose', every: 5, run: runDisposals },
  ],
  demo,
})
