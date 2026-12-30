import rates from '../../../data/industry/health.json' with { type: 'json' }
import { healthAccounts } from '../health/accounts.ts'
import { pbvProfit, pharmacyReport, practiceReport } from '../health/reports.ts'
import type { Pack, Rate } from '../types.ts'

const both = <T>(make: (chart: 'skr03' | 'skr04') => T) => ({ skr03: make('skr03'), skr04: make('skr04') })

export const health: Pack = {
  id: 'health',
  name: 'Gesundheit und Pflege',
  text: 'Einnahmen nach Kasse und Privat, steuerfreie Leistungen, Pflege-Buchführung und Apotheken.',
  words: /arzt|ärzt|praxis|zahn|pflege|apotheke|heilprakt|physio|therap/i,
  accounts: both(healthAccounts),
  bwa: [
    {
      key: 'health', name: 'Praxis',
      detail: {
        umsatz: [
          { id: 'kv', label: 'Kassenärztliche Vereinigung', ranges: { skr03: '5500-5502', skr04: '8250-8252' } },
          { id: 'private', label: 'Privatpatienten', ranges: { skr03: '5505-5506', skr04: '8255-8256' } },
          { id: 'other', label: 'Selbstzahler und weitere Leistungen', ranges: { skr03: '5508-5528', skr04: '8258-8278' } },
        ],
        material: [
          { id: 'supplies', label: 'Praxisbedarf', ranges: { skr03: '5530', skr04: '8280' } },
          { id: 'lab', label: 'Labor', ranges: { skr03: '5531-5532', skr04: '8281-8282' } },
        ],
      },
    },
    {
      key: 'health.care', name: 'Pflegeeinrichtung',
      detail: {
        umsatz: [
          { id: 'care', label: 'Pflege und Betreuung', ranges: { skr03: '5540-5562, 5579', skr04: '8290-8312, 8329' } },
          { id: 'board', label: 'Unterkunft und Verpflegung', ranges: { skr03: '5563-5565', skr04: '8313-8315' } },
          { id: 'extra', label: 'Zusatzleistungen und Fahrten', ranges: { skr03: '5566-5568, 5574', skr04: '8316-8318, 8324' } },
          { id: 'investment', label: 'Investitionskosten', ranges: { skr03: '5570-5572', skr04: '8320-8322' } },
        ],
      },
    },
    {
      key: 'health.pharmacy', name: 'Apotheke',
      detail: {
        umsatz: [
          { id: 'prescription', label: 'Verschreibungspflichtige Arzneimittel', ranges: { skr03: '5610-5611', skr04: '8360-8361' } },
          { id: 'otc', label: 'Rezeptfreie Arzneimittel und Rezepturen', ranges: { skr03: '5612-5613', skr04: '8362-8363' } },
          { id: 'free', label: 'Freiwahl und Nahrungsmittel', ranges: { skr03: '5614-5615', skr04: '8364-8365' } },
        ],
      },
    },
  ],
  reports: [
    { name: 'Praxisauswertung', definition: both(practiceReport) },
    { name: 'Pflege: Gewinn- und Verlustrechnung nach PBV', definition: both(pbvProfit) },
    { name: 'Apotheke: Rohertrag nach Sortiment', definition: both(pharmacyReport) },
  ],
  rates: rates as Rate[],
}
