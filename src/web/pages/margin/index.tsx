import { Tags } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/differenzbesteuerung', title: 'Differenzbesteuerung', bar: 'year', icon: Tags, scope: 'client', group: 'steuern', hidden: true, order: 15, permission: 'rewe:read', words: '§ 25a Gebrauchtwagen Second-Hand Antiquitäten Kunst Sammler Marge Margenbesteuerung § 25 Reisen Reisebüro Reiseveranstalter Gesamtdifferenz', component: lazy(() => import('./Margin.tsx')) },
]
