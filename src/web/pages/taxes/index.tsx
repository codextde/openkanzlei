import { Calculator, FileCheck2, FileSearch, FolderCheck, Landmark, Layers, ListChecks } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'

const base = { scope: 'client', group: 'steuern', permission: 'steuern:read', bar: 'none' } as const
export const pages: PageDef[] = [
  { ...base, path: '/steuern', title: 'Steuererklärungen', icon: FileCheck2, order: 20, words: 'Einkommensteuer Körperschaftsteuer Gewerbesteuer Feststellung ESt KSt GewSt Anlage N V KAP Verlustvortrag Ausschüttung Einlagekonto', component: lazy(() => import('./Returns.tsx')) },
  { ...base, path: '/steuern/:id', title: 'Steuererklärung', icon: FileCheck2, hidden: true, component: lazy(() => import('./Return.tsx')) },
  { ...base, group: 'start', path: '/meine-steuern', title: 'Meine Steuern', icon: FolderCheck, order: 1.5, only: 'outside', forms: ['privat', 'einzelunternehmen', 'freiberufler'], concerns: (c) => c.legalForm === 'privat', words: 'Belege sammeln Quittung Handwerker Spende Arzt Steuerjahr fotografieren', component: lazy(() => import('./Collect.tsx')) },
  { ...base, path: '/bescheide', title: 'Bescheide', icon: FileSearch, order: 21, words: 'Steuerbescheid Einspruch Aussetzung der Vollziehung AdV prüfen', component: lazy(() => import('./Assessments.tsx')) },
  { ...base, path: '/bescheide/neu', title: 'Bescheid erfassen', icon: FileSearch, hidden: true, only: 'staff', permission: 'steuern:write', component: lazy(() => import('./AssessmentForm.tsx')) },
  { ...base, path: '/bescheide/:id', title: 'Bescheid', icon: FileSearch, hidden: true, component: lazy(() => import('./Assessment.tsx')) },
  { ...base, path: '/steuerkonto', title: 'Steuerkonto', icon: Landmark, order: 22, words: 'Vorauszahlungen Nachzahlung Erstattung Finanzamt Säumnis', component: lazy(() => import('./Account.tsx')) },
  { ...base, path: '/steuerplanung', title: 'Steuerplanung', icon: Calculator, order: 23, words: 'Steuerbelastung vergleichen Was wäre wenn Hochrechnung Vorauszahlungen anpassen herabsetzen', component: lazy(() => import('./Planning.tsx')) },
  { ...base, path: '/weitere-steuern', title: 'Weitere Steuern', icon: Layers, order: 24, words: 'Grundsteuer Erbschaftsteuer Schenkungsteuer Steuerabzug § 50a Bauabzugsteuer Freistellungsbescheinigung Forschungszulage Stromsteuer Energiesteuer Country-by-Country DAC6 Zinsen Verspätungszuschlag Säumniszuschlag', component: lazy(() => import('./More.tsx')) },
  { path: '/steuererklaerungen', title: 'Steuererklärungen', icon: ListChecks, scope: 'firm', group: 'jahr', order: 2, permission: 'steuern:read', only: 'staff', words: 'Status Übersicht ESt KSt GewSt alle Mandanten', component: lazy(() => import('./Board.tsx')) },
]
export const cards: CardDef[] = [
  { scope: 'client', order: 40, permission: 'steuern:read', component: lazy(() => import('./ClientCard.tsx')) },
  { scope: 'firm', order: 42, permission: 'steuern:read', only: 'staff', component: lazy(() => import('./FirmCard.tsx')) },
]
