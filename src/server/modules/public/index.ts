import { defineModule } from '../../module.ts'
import { annexesApi } from './annexes.ts'
import { arrestsApi } from './arrests.ts'
import { bodiesApi } from './bodies.ts'
import { groupsApi } from './groups.ts'
import { groupRoutes } from './groupPdf.ts'
import { assetsApi } from './assets.ts'
import { budgetApi } from './budget.ts'
import { businessesApi } from './businesses.ts'
import { closingApi } from './closing.ts'
import { courtFilesApi } from './courtFiles.ts'
import { daysApi } from './days.ts'
import { demo } from './demo.ts'
import { disclosuresApi } from './disclosures.ts'
import { dunningApi } from './dunning.ts'
import { enforcementApi } from './enforcement.ts'
import { errandsApi } from './errands.ts'
import { feesApi } from './fees.ts'
import { followLedger } from './follow.ts'
import { frameRoutes, framesApi } from './frameEdit.ts'
import { goodsApi } from './goods.ts'
import { itemsApi } from './items.ts'
import { landCasesApi } from './landCases.ts'
import { leviesApi } from './levies.ts'
import { levyRunsApi } from './levyRuns.ts'
import { mortgagesApi } from './mortgages.ts'
import { ordersApi } from './orders.ts'
import { publicRoutes } from './output.ts'
import { paymentRunsApi } from './paymentRuns.ts'
import { paymentsApi } from './payments.ts'
import { reliefsApi } from './reliefs.ts'
import { requestsApi } from './requests.ts'
import { reservationsApi } from './reservations.ts'
import { publicSchema } from './schema.ts'
import { seizuresApi } from './seizures.ts'
import { servicesApi } from './services.ts'
import { setupApi } from './setup.ts'
import { statementsApi } from './statements.ts'
import { takeOverApi } from './takeover.ts'
import { joinBusinesses, townVatApi } from './vat.ts'
import { vatKeysApi } from './vatKeys.ts'
import { informBusinesses, yieldsApi } from './yields.ts'

followLedger()
joinBusinesses()
informBusinesses()

export default defineModule({
  migrations: publicSchema,
  api: { ...setupApi, ...framesApi, ...statementsApi, ...annexesApi, ...closingApi, ...budgetApi, ...reservationsApi, ...ordersApi, ...itemsApi, ...takeOverApi, ...paymentsApi, ...paymentRunsApi, ...daysApi, ...dunningApi, ...enforcementApi, ...seizuresApi, ...errandsApi, ...goodsApi, ...disclosuresApi, ...mortgagesApi, ...arrestsApi, ...landCasesApi, ...servicesApi, ...courtFilesApi, ...requestsApi, ...reliefsApi, ...leviesApi, ...levyRunsApi, ...assetsApi, ...feesApi, ...businessesApi, ...townVatApi, ...vatKeysApi, ...yieldsApi, ...bodiesApi, ...groupsApi },
  routes: { ...publicRoutes, ...frameRoutes, ...groupRoutes },
  demo,
})
