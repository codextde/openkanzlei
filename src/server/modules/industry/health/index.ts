import type { PackServer } from '../types.ts'
import { careApi } from './care.ts'
import { annexApi } from './careAnnex.ts'
import { costingApi } from './careCosting.ts'
import { checks } from './checks.ts'
import { demo } from './demo.ts'
import { doctorApi } from './doctors.ts'
import { incomeApi } from './income.ts'
import { routes } from './output.ts'
import { pharmacyApi } from './pharmacy.ts'
import { activated, settingsApi } from './settings.ts'
import { vatApi } from './vat.ts'

export const health = {
  api: { ...settingsApi, ...incomeApi, ...vatApi, ...doctorApi, ...careApi, ...annexApi, ...costingApi, ...pharmacyApi },
  routes,
  activated,
  checks,
  demo,
} satisfies PackServer
