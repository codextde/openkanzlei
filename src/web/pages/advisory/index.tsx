import { Calculator, Gift, HandCoins, Landmark, PiggyBank, Scale } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

const Calculators = lazy(() => import('./Calculators.tsx'))
const words = 'Berechnung Taschenrechner Minijob Midijob Abfindung Krankengeld Kurzarbeit Pfändung Firmenwagen Pendlerpauschale Verzugszinsen Fristen Tage Mehrwertsteuer Annuität Grunderwerbsteuer Spekulationsfrist Gebäude AfA 15a'

export const pages: PageDef[] = [
  { path: '/rechtsform', title: 'Rechtsformvergleich', bar: 'none', icon: Scale, scope: 'client', group: 'beratung', order: 30, permission: 'beratung:read', words: 'Steuerbelastung GmbH Einzelunternehmen Personengesellschaft Option Thesaurierung Break-even', component: lazy(() => import('./LegalForm.tsx')) },
  { path: '/bewertung', title: 'Unternehmenswert', bar: 'none', icon: Landmark, scope: 'client', group: 'beratung', order: 31, permission: 'beratung:read', words: 'Unternehmensbewertung Ertragswert DCF Substanzwert vereinfachtes Verfahren Multiplikator Kaufpreis', component: lazy(() => import('./Valuation.tsx')) },
  { path: '/finanzierung', title: 'Finanzierung', bar: 'none', icon: HandCoins, scope: 'client', group: 'beratung', order: 32, permission: 'beratung:read', words: 'Kreditvergleich Effektivzins Leasing Kauf Investition Kapitalwert Rating Bank Krise Insolvenz Zahlungsunfähigkeit Überschuldung StaRUG Liquiditätsstatus Förderung Fördermittel Zuschuss KfW BAFA', component: lazy(() => import('./Finance.tsx')) },
  { path: '/nachfolge', title: 'Schenkung und Erbe', bar: 'none', icon: Gift, scope: 'client', group: 'beratung', order: 33, permission: 'beratung:read', words: 'Erbschaftsteuer Schenkungsteuer Nießbrauch Freibetrag Erbfolge Pflichtteil Nachfolge', component: lazy(() => import('./Gifts.tsx')) },
  { path: '/vermoegen', title: 'Privatvermögen', bar: 'none', icon: PiggyBank, scope: 'client', group: 'beratung', order: 34, permission: 'beratung:read', words: 'Vermögensübersicht Haushalt Rentenlücke Ruhestand Versicherungen', component: lazy(() => import('./Wealth.tsx')) },
  { path: '/rechner', title: 'Rechner', bar: 'none', icon: Calculator, scope: 'client', group: 'beratung', order: 40, permission: 'beratung:read', words, component: Calculators },
  { path: '/rechner', title: 'Rechner', icon: Calculator, scope: 'firm', group: 'kanzlei', order: 60, only: 'staff', words, component: Calculators },
]
