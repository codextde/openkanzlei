import type { PackServer } from '../types.ts'
import { checks } from './checks.ts'
import { demo } from './demo.ts'
import { donationApi } from './donations.ts'
import { duesApi } from './dues.ts'
import { fundsApi } from './funds.ts'
import { gemApi } from './gem.ts'
import { helperApi } from './helpers.ts'
import { limitApi } from './limits.ts'
import { memberApi } from './members.ts'
import { routes } from './output.ts'
import { activated, settingsApi } from './settings.ts'
import { sphereApi } from './spheres.ts'

export const nonprofit = {
  api: { ...settingsApi, ...sphereApi, ...limitApi, ...fundsApi, ...gemApi, ...donationApi, ...memberApi, ...duesApi, ...helperApi },
  routes,
  activated,
  checks,
  demo,
} satisfies PackServer
