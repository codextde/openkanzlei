import { ArrowLeftRight, CalendarCheck, FileCheck2, Globe, Landmark, Split } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'
import { FirmReturnsCard, NextReturnCard } from './cards.tsx'

const concerns: PageDef['concerns'] = (client) => client.vat
/** The strip on the page picks the month. Without regular returns the bar does. */
const returns: PageDef['bar'] = ({ vatPeriod }) => (vatPeriod === 'month' || vatPeriod === 'quarter' ? 'year' : 'month')

export const pages: PageDef[] = [
  { path: '/umsatzsteuer', title: 'Umsatzsteuer', bar: returns, icon: Landmark, scope: 'client', group: 'steuern', concerns, order: 10, permission: 'steuern:read', words: 'UStVA Voranmeldung Dauerfristverlängerung Sondervorauszahlung Zahllast Kennzahlen Kleinunternehmer', component: lazy(() => import('./Vat.tsx')) },
  { path: '/zm', title: 'Zusammenfassende Meldung', bar: 'year', icon: ArrowLeftRight, scope: 'client', group: 'steuern', concerns, order: 11, permission: 'steuern:read', words: 'ZM innergemeinschaftliche Lieferung USt-IdNr VIES eVatR BZSt Bestätigung', component: lazy(() => import('./Zm.tsx')) },
  { path: '/oss', title: 'One-Stop-Shop', bar: 'year', icon: Globe, scope: 'client', group: 'steuern', concerns, order: 12, permission: 'steuern:read', words: 'OSS IOSS Import Fernverkauf Privatkunden Ausland Drittland Nicht-EU Lieferschwelle BZSt', component: lazy(() => import('./Oss.tsx')) },
  { path: '/vorsteuer', title: 'Vorsteuer aufteilen', icon: Split, scope: 'client', group: 'steuern', concerns, order: 13, permission: 'steuern:read', words: 'Vorsteueraufteilung Berichtigung § 15a gemischt steuerfrei', component: lazy(() => import('./InputTax.tsx')) },
  { path: '/ust-erklaerung', title: 'Umsatzsteuererklärung', bar: 'year', icon: FileCheck2, scope: 'client', group: 'steuern', concerns, order: 14, permission: 'steuern:read', words: 'USt 2 A Jahreserklärung Verprobung Umsatzsteuerverprobung Abgleich', component: lazy(() => import('./Annual.tsx')) },
  { path: '/meldungen', title: 'Umsatzsteuer aller Mandanten', icon: CalendarCheck, scope: 'firm', group: 'monat', order: 1, permission: 'steuern:read', only: 'staff', words: 'Umsatzsteuer aller Mandanten UStVA Massenübermittlung ZM Sammeldatei USt-IdNr prüfen Bestätigung eVatR', component: lazy(() => import('./FirmMonth.tsx')) },
]
export const cards: CardDef[] = [
  { scope: 'client', order: 20, permission: 'steuern:read', component: NextReturnCard },
  { scope: 'firm', order: 20, permission: 'steuern:read', only: 'staff', component: FirmReturnsCard },
]
