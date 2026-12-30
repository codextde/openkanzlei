import { defineModule } from '../../module.ts'
import { allocationApi } from './allocation.ts'
import { assignmentApi, followLedger } from './assignments.ts'
import { babApi } from './bab.ts'
import { babTemplateApi } from './babTemplates.ts'
import { centerApi } from './centers.ts'
import { consolidationApi } from './groupSetup.ts'
import { demo } from './demo.ts'
import { groupReportApi } from './groupApi.ts'
import { segmentApi } from './groupSegments.ts'
import { imputedApi } from './imputed.ts'
import { liquidityApi } from './liquidity.ts'
import { costingRoutes } from './output.ts'
import { planningApi } from './planning.ts'
import { costingSchema } from './schema.ts'
import { unitApi } from './units.ts'

followLedger()

export default defineModule({
  migrations: costingSchema,
  api: { ...centerApi, ...assignmentApi, ...allocationApi, ...babApi, ...babTemplateApi, ...unitApi, ...imputedApi, ...planningApi, ...liquidityApi, ...consolidationApi, ...groupReportApi, ...segmentApi },
  routes: costingRoutes,
  demo,
})
