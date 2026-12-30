import { defineModule } from '../../module.ts'
import { caseApi } from './cases.ts'
import { crisisApi } from './crisis.ts'
import { demo } from './demo.ts'
import { printApi, printRoutes } from './print.ts'
import { advisorySchema, noticeSchema, subsidySchema } from './schema.ts'
import { subsidyApi, subsidyRoutes } from './subsidies.ts'

export default defineModule({
  migrations: [advisorySchema, noticeSchema, subsidySchema],
  api: { ...caseApi, ...printApi, ...crisisApi, ...subsidyApi },
  routes: { ...printRoutes, ...subsidyRoutes },
  demo,
})
