import { Building2, Coins, FileSpreadsheet, HandCoins, Landmark, ReceiptText, TreePine } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'

/** Only municipalities and public bodies see these pages. */
const forms: PageDef['forms'] = ['kommune']
const base = { scope: 'client', group: 'kommunal', forms } as const

export const pages: PageDef[] = [
  { ...base, path: '/kommunal', title: 'Gemeinde', bar: 'year', icon: Landmark, order: 1, permission: 'rewe:read', words: 'Kommune NKF Doppik Produkte Zuständigkeiten Einrichtung Kontenrahmen', component: lazy(() => import('./Overview.tsx')) },
  { ...base, path: '/haushalt', title: 'Haushalt', bar: 'year', icon: Coins, order: 2, permission: 'rewe:read', words: 'Haushaltsplan Haushaltssatzung Ansatz Nachtrag Budget Mittelbindung Verpflichtungsermächtigung Übertragung Sperre Investition', component: lazy(() => import('./Budget.tsx')) },
  { ...base, path: '/abgaben', title: 'Veranlagung', bar: 'year', icon: ReceiptText, order: 3, permission: 'steuern:read', words: 'Abgaben Grundsteuer Gewerbesteuer Hundesteuer Gebühren Hebesatz Messbetrag Wasser Abfall Kassenzeichen', component: lazy(() => import('./Levies.tsx')) },
  { ...base, path: '/gemeindekasse', replaces: ['/bank', '/zahlungen', '/kasse', '/op', '/mahnungen', '/wertberichtigung'], title: 'Gemeindekasse', icon: HandCoins, order: 4, permission: 'bank:read', words: 'Anordnung Annahmeanordnung Auszahlungsanordnung Tagesabschluss Mahnung Vollstreckung Stundung Niederschlagung Erlass Säumniszuschlag', component: lazy(() => import('./Cash.tsx')) },
  { ...base, path: '/jahresrechnung', replaces: ['/abschluss', '/abschluss/buchungen', '/abschluss/bericht', '/abschluss/schliessen', '/abschluss/salden', '/anlage-euer', '/e-bilanz', '/offenlegung', '/gesellschafter', '/bwa', '/bilanz', '/euer', '/kennzahlen', '/kapitalfluss'], title: 'Jahresrechnung', icon: FileSpreadsheet, order: 5, permission: 'rewe:read', words: 'Ergebnisrechnung Finanzrechnung Vermögensrechnung Bilanz Teilrechnung Anlagenspiegel Forderungsspiegel Jahresabschluss Drei-Komponenten', component: lazy(() => import('./Statements.tsx')) },
  { ...base, path: '/gemeindevermoegen', replaces: ['/anlagen', '/anlagen/erfassen', '/anlagen/abschreibung', '/anlagen/auswertungen', '/anlagen/7g', '/anlagen/kaufpreis', '/anlagen/inventur'], title: 'Vermögen und Gebühren', icon: TreePine, order: 6, permission: 'rewe:read', words: 'Anlagen Sonderposten Zuwendung Beitrag Nutzungsdauer Abschreibung Gebührenkalkulation KAG', component: lazy(() => import('./Property.tsx')) },
  { ...base, path: '/gesamtabschluss', title: 'Gesamtabschluss', bar: 'year', icon: Building2, order: 7, permission: 'abschluss:read', words: 'Konzern Kommunalkonzern Beteiligungen Beteiligungsbericht Eigenbetrieb Stadtwerke Zweckverband Aufgabenträger Konsolidierung', component: lazy(() => import('./Group.tsx')) },
]
export const cards: CardDef[] = [{ scope: 'client', order: 5, permission: 'rewe:read', forms, component: lazy(() => import('./TownCard.tsx')) }]
