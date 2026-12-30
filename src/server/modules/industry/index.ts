import { defineModule } from '../../module.ts'
import { church } from './church/index.ts'
import { construction } from './construction/index.ts'
import { developer } from './developer/index.ts'
import { estate } from './estate/index.ts'
import { farming } from './farming/index.ts'
import { health } from './health/index.ts'
import { hotel } from './hotel/index.ts'
import { nonprofit } from './nonprofit/index.ts'
import { retail } from './retail/index.ts'
import { activatePack, packApi } from './packs.ts'
import { schema } from './schema.ts'
import { servers } from './servers.ts'
import type { PackServer } from './types.ts'

const all = Object.values(servers)

export default defineModule({
  migrations: schema,
  api: { ...packApi, ...nonprofit.api, ...church.api, ...health.api, ...hotel.api, ...farming.api, ...construction.api, ...estate.api, ...retail.api, ...developer.api },
  routes: Object.assign({}, ...all.map((p) => p.routes ?? {})) as NonNullable<PackServer['routes']>,
  async demo(db) {
    for (const pack of all) await pack.demo?.(db, activatePack)
  },
})
