import type { PackServer } from '../types.ts'
import { activityApi } from './activities.ts'
import { assetApi } from './assets.ts'
import { capitalApi } from './capital.ts'
import { checks } from './checks.ts'
import { demo } from './demo.ts'
import { routes } from './output.ts'
import { activated, settingsApi } from './settings.ts'
import { shiftApi } from './shifts.ts'

export const church = {
  api: { ...settingsApi, ...capitalApi, ...shiftApi, ...assetApi, ...activityApi },
  routes,
  activated,
  checks,
  demo,
} satisfies PackServer
