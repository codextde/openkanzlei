import type { PackId } from '../../../core/industry/types.ts'
import { church } from './church/index.ts'
import { construction } from './construction/index.ts'
import { developer } from './developer/index.ts'
import { estate } from './estate/index.ts'
import { farming } from './farming/index.ts'
import { health } from './health/index.ts'
import { hotel } from './hotel/index.ts'
import { nonprofit } from './nonprofit/index.ts'
import { retail } from './retail/index.ts'
import type { PackServer } from './types.ts'

export const servers: Record<PackId, PackServer> = { nonprofit, church, health, hotel, farming, construction, estate, retail, developer }
