import { ebilanzApi } from './api/ebilanz.ts'
import { entriesApi } from './api/entries.ts'
import { eurApi } from './api/eur.ts'
import { partnersApi } from './api/partners.ts'
import { reportApi } from './api/report.ts'
import { workbenchApi } from './api/workbench.ts'
import { demo } from './demo.ts'
import { findPublicityDuties } from './disclosure.ts'
import { refreshCarried } from './refresh.ts'
import { closingRoutes } from './routes.ts'
import { closingSchema } from './schema.ts'
import { defineModule } from '../../module.ts'

export default defineModule({
  migrations: closingSchema,
  api: { ...workbenchApi, ...entriesApi, ...reportApi, ...ebilanzApi, ...eurApi, ...partnersApi },
  routes: closingRoutes,
  jobs: [{ name: 'carry', every: 1, run: (db) => void refreshCarried(db) }, { name: 'publicity', every: 24 * 60, run: findPublicityDuties }],
  demo,
})
