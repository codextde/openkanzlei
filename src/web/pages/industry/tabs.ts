import type { ComponentType, LazyExoticComponent } from 'react'
import type { PackId } from '~/core/industry/types.ts'
import { tabs as church } from './church/tabs.ts'
import { tabs as construction } from './construction/tabs.ts'
import { tabs as developer } from './developer/tabs.ts'
import { tabs as estate } from './estate/tabs.ts'
import { tabs as farming } from './farming/tabs.ts'
import { tabs as health } from './health/tabs.ts'
import { tabs as hotel } from './hotel/tabs.ts'
import { tabs as nonprofit } from './nonprofit/tabs.ts'
import { tabs as retail } from './retail/tabs.ts'

export interface PackTab {
  /** Part of the address: ?ansicht=spenden */
  id: string
  label: string
  component: LazyExoticComponent<ComponentType>
}

export const packTabs: Record<PackId, PackTab[]> = { nonprofit, church, health, hotel, farming, construction, estate, retail, developer }
