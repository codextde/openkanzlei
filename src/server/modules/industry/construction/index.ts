import type { PackServer } from '../types.ts'
import { certificateApi } from './certificates.ts'
import { checks } from './checks.ts'
import { demo } from './demo.ts'
import { labourApi } from './labour.ts'
import { routes } from './output.ts'
import { projectApi } from './projects.ts'
import { retentionApi } from './retentions.ts'
import { valuationApi } from './valuation.ts'
import { withholdingApi } from './withholding.ts'

export const construction = {
  api: { ...projectApi, ...retentionApi, ...certificateApi, ...withholdingApi, ...valuationApi, ...labourApi },
  routes,
  checks,
  demo,
} satisfies PackServer
