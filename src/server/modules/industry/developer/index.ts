import type { PackServer } from '../types.ts'
import { billingApi } from './billing.ts'
import { checks } from './checks.ts'
import { demo } from './demo.ts'
import { routes } from './output.ts'
import { siteApi } from './sites.ts'
import { stockApi } from './stock.ts'
import { taxApi } from './tax.ts'
import { trustApi } from './trust.ts'

export const developer = { api: { ...siteApi, ...billingApi, ...stockApi, ...taxApi, ...trustApi }, routes, checks, demo } satisfies PackServer
