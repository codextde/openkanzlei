import type { PackServer } from '../types.ts'
import { checks } from './checks.ts'
import { demo } from './demo.ts'
import { dueApi } from './dues.ts'
import { houseApi } from './house.ts'
import { objectApi } from './objects.ts'
import { routes } from './output.ts'
import { statementApi } from './statements.ts'

export const estate = {
  api: { ...houseApi, ...objectApi, ...dueApi, ...statementApi },
  routes,
  checks,
  demo,
} satisfies PackServer
