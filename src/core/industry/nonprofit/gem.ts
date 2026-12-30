import type { Cents } from '../../money.ts'
import { reserveKinds, type ReserveKind } from './funds.ts'

export interface GemRow {
  /** Line of the form as it was in the last guides we read; people compare it with the form of their year. */
  line: string
  label: string
  value: Cents | string | null
  kind: 'money' | 'text'
  /** The user has to look: missing, or a decision. */
  open?: boolean
  hint?: string
}
export interface GemPart { title: string; rows: GemRow[] }
export interface GemInput {
  years: { from: number; to: number }
  purposes: string
  statutes: string | null
  income: Cents
  /** Costs are not kept per business, so all of them stand together. */
  business: { names: string[]; income: Cents; costs: Cents } | null
  businessIncome: Cents
  allBusinessIncome: Cents
  limit: Cents
  purpose: { name: string; income: Cents }[]
  sports: { income: Cents; optOut: number | null; outside: Cents } | null
  reserves: { kind: ReserveKind; amount: Cents }[]
  toAssets: Cents
  passedOn: Cents
}
const money = (line: string, label: string, value: Cents, more: Partial<GemRow> = {}): GemRow => ({ line, label, value, kind: 'money', ...more })
const text = (line: string, label: string, value: string | null, more: Partial<GemRow> = {}): GemRow => ({ line, label, value, kind: 'text', open: value === null || value === '', ...more })

/** Entry aid for KSt 1 with Anlage Gem: what the books know, in the order of the form. */
export function gemParts(i: GemInput): GemPart[] {
  const of = (...kinds: ReserveKind[]) => i.reserves.filter((r) => kinds.includes(r.kind)).reduce((n, r) => n + r.amount, 0)
  /** Account names without their tax rate. */
  const named = (names: string[]) => [...new Set(names.map((n) => n.replace(/,? \d+ %.*$|, steuerfrei$/, '')))].join(', ')
  return [
    {
      title: 'Angaben zur Körperschaft', rows: [
        text('1', 'Angaben für die Jahre', i.years.from === i.years.to ? String(i.years.to) : `${i.years.from} bis ${i.years.to}`),
        text('2 bis 4', 'Steuerbegünstigte Zwecke', i.purposes),
        text('5', 'Satzung in der Fassung vom', i.statutes),
        text('6', 'Satzung liegt dem Finanzamt vor', null, { hint: 'Eine geänderte Satzung beifügen.' }),
      ],
    },
    {
      title: 'Einnahmen und Geschäftsbetriebe', rows: [
        money('9', 'Einnahmen insgesamt mit Umsatzsteuer', i.income),
        text('10', 'Einnahmen aller Geschäftsbetriebe mit Zweckbetrieben über der Grenze', i.allBusinessIncome > i.limit ? 'Ja' : 'Nein', { hint: 'Bei Nein entfallen die Angaben zu den einzelnen Betrieben, wenn insgesamt kein Verlust entsteht (§ 64 Abs. 3 Satz 2 AO).' }),
        ...(i.business ? [money('ab 11', 'Geschäftsbetriebe zusammen, Einnahmen ohne Umsatzsteuer', i.business.income, { hint: `${named(i.business.names)}. Im Vordruck je Betrieb getrennt angeben.` }), money('ab 11', 'Geschäftsbetriebe zusammen, Überschuss', i.business.income - i.business.costs)] : []),
        money('18 bis 24', 'Zweckbetriebe, Einnahmen mit Umsatzsteuer', i.purpose.reduce((n, p) => n + p.income, 0), i.purpose.length ? { hint: `${named(i.purpose.map((p) => p.name))}.` } : {}),
      ],
    },
    ...(i.sports ? [{
      title: 'Sportliche Veranstaltungen', rows: [
        money('39', 'Einnahmen aus sportlichen Veranstaltungen mit Umsatzsteuer', i.sports.income),
        text('40 bis 48', 'Verzicht auf § 67a Abs. 1 Satz 1 AO', i.sports.optOut === null ? 'Nein' : `Ja, ab ${i.sports.optOut}`),
        money('49', 'Davon kein Zweckbetrieb', i.sports.outside),
      ],
    }] : []),
    {
      title: 'Rücklagen und Vermögen', rows: [
        money('50 bis 62', `${reserveKinds.projekt.label} und Betriebsmittel, ${reserveKinds.projekt.law}`, of('projekt', 'betrieb'), of('projekt', 'betrieb') ? { hint: 'Vorhaben, Höhe und Zeitplan erläutern.' } : {}),
        money('50 bis 62', `${reserveKinds.ersatz.label}, ${reserveKinds.ersatz.law}`, of('ersatz')),
        money('50 bis 62', `${reserveKinds.frei.label}, ${reserveKinds.frei.law}`, of('frei')),
        money('50 bis 62', `${reserveKinds.beteiligung.label}, ${reserveKinds.beteiligung.law}`, of('beteiligung')),
        money('63', 'Zuführungen zum Vermögen, § 62 Abs. 3 und 4 AO', i.toAssets),
      ],
    },
    {
      title: 'Weitere Angaben', rows: [
        money('64, 65', 'Mittel an andere Körperschaften weitergegeben, § 58 Nr. 1 AO', i.passedOn, i.passedOn ? { hint: 'Empfänger und Beträge angeben.' } : {}),
        text('69, 70', 'Mittel von anderen Körperschaften erhalten', null, { hint: 'Geber und Beträge angeben, falls es welche gab.' }),
        text('74, 75', 'Zuwendungen außerhalb der Satzungszwecke, auch an Mitglieder', null, { hint: 'Üblich sind nur Annehmlichkeiten wie ein Blumenstrauß.' }),
      ],
    },
  ]
}
/** Annexes of the return besides KSt 1 and Gem. */
export const gemAnnexes = (i: { businessIncome: Cents; limit: Cents; profit: Cents; allowance: Cents }): string[] => (i.businessIncome > i.limit && i.profit > i.allowance ? ['Anlage GK', 'Anlage ZVE', 'Anlage WA, wenn Kapitalertragsteuer oder Vorauszahlungen anzurechnen sind'] : [])
