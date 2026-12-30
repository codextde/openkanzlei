import { lazy } from 'react'
import type { PackTab } from '../tabs.ts'

export const tabs: PackTab[] = [
  { id: 'bereiche', label: 'Bereiche', component: lazy(() => import('./Spheres.tsx')) },
  { id: 'grenzen', label: 'Grenzen', component: lazy(() => import('./Limits.tsx')) },
  { id: 'mittel', label: 'Mittelverwendung', component: lazy(() => import('./Funds.tsx')) },
  { id: 'spenden', label: 'Spenden', component: lazy(() => import('./Donations.tsx')) },
  { id: 'mitglieder', label: 'Mitglieder', component: lazy(() => import('./Members.tsx')) },
  { id: 'ehrenamt', label: 'Ehrenamt', component: lazy(() => import('./Helpers.tsx')) },
  { id: 'erklaerung', label: 'Erklärung', component: lazy(() => import('./Gem.tsx')) },
]
