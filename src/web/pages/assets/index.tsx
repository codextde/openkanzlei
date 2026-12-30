import { Boxes, HandCoins } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'

const base = { icon: Boxes, scope: 'client', group: 'rewe', permission: 'rewe:read' } as const
export const pages: PageDef[] = [
  { ...base, path: '/anlagen', title: 'Anlagen', order: 20, words: 'Anlagenbuchhaltung Anlageverzeichnis Inventar AfA Maschinen Fahrzeuge Nutzungsdauer Denkmal § 7i § 7h § 7b', component: lazy(() => import('./Register.tsx')) },
  { ...base, path: '/anlagen/erfassen', title: 'Anlagen erfassen', hidden: true, words: 'Zugang aus Buchung Anlagen im Bau Abstimmung', component: lazy(() => import('./Capture.tsx')) },
  { ...base, path: '/anlagen/abschreibung', title: 'Abschreibung buchen', hidden: true, words: 'AfA Lauf GWG Sammelposten Jahresabschreibung', component: lazy(() => import('./Runs.tsx')) },
  { ...base, path: '/anlagen/auswertungen', title: 'Anlagenspiegel', bar: 'year', hidden: true, words: 'Inventarverzeichnis AVEÜR Zugänge Abgänge Versicherungswerte Vorschau Wahlrechte IFRS Überleitung', component: lazy(() => import('./Reports.tsx')) },
  { ...base, path: '/anlagen/7g', title: 'Investitionsabzugsbetrag und Rücklagen', bar: 'year', hidden: true, words: 'IAB § 7g § 6b Rücklage Ersatzbeschaffung R 6.6 stille Reserven Zuschuss Sonderposten Fördermittel', component: lazy(() => import('./Support.tsx')) },
  { ...base, path: '/anlagen/kaufpreis', title: 'Kaufpreisaufteilung', bar: 'none', hidden: true, words: 'Grund und Boden Gebäude Immobilie Bodenrichtwert Ertragswert Sachwert', component: lazy(() => import('./PriceSplits.tsx')) },
  { ...base, path: '/anlagen/inventur', title: 'Inventur der Anlagen', bar: 'year', hidden: true, words: 'Etiketten QR Zählung Inventurprotokoll', component: lazy(() => import('./Counts.tsx')) },
  { ...base, path: '/darlehen', icon: HandCoins, title: 'Darlehen und Leasing', bar: 'year', order: 21, words: 'Kredit Tilgungsplan Zinsen Annuität Leasingvertrag IFRS 16 Restlaufzeit', component: lazy(() => import('./Finance.tsx')) },
]
export const cards: CardDef[] = [{ scope: 'client', order: 60, permission: 'rewe:read', only: 'staff', component: lazy(() => import('./AssetsCard.tsx')) }]
