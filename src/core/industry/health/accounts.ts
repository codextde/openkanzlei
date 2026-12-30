import type { ChartName } from '../../ledger/types.ts'
import type { PackAccount } from '../types.ts'
import { type CareType, careTypeIds } from './care.ts'
import type { IncomeKindId } from './kinds.ts'

type Props = PackAccount['props']
interface Own {
  /** Place inside the block of the pack: 5500 + n in SKR03, 8250 + n in SKR04. */
  n: number
  name: string
  like: Record<ChartName, string>
  props?: Props
  kind?: IncomeKindId
  /** Row of the annexes to the Pflege-Buchführungsverordnung. */
  pbv?: string
}
const pair = (skr03: string, skr04: string): Record<ChartName, string> => ({ skr03, skr04 })
const free = pair('8100', '4100')
const small = pair('8195', '4185')
const seven = pair('8300', '4300')
const full = pair('8400', '4400')
const materials = pair('3200', '5200')
const services = pair('3100', '5900')
const other = pair('4900', '6300')
const banking = pair('4970', '6855')
const claims = pair('1500', '1300')
const debts = pair('1700', '3500')
const reserves = pair('0930', '2980')
const grants = pair('2743', '4975')

const practice: Own[] = [
  { n: 0, name: 'Honorar der Kassenärztlichen Vereinigung', like: free, kind: 'kv' },
  { n: 1, name: 'Rest- und Nachzahlungen der Kassenärztlichen Vereinigung', like: free, kind: 'kv' },
  { n: 2, name: 'Direktverträge mit Krankenkassen', like: free, kind: 'direkt' },
  { n: 5, name: 'Privatpatienten, eigene Rechnung', like: free, kind: 'privat' },
  { n: 6, name: 'Privatpatienten über Abrechnungsstelle', like: free, kind: 'abrechnung' },
  { n: 8, name: 'Berufsgenossenschaften und Unfallkassen', like: free, kind: 'bg' },
  { n: 10, name: 'Selbstzahler, Heilbehandlung und Vorsorge', like: free, kind: 'igel' },
  { n: 12, name: 'Praxisvertretung und Notdienst', like: free, kind: 'notdienst' },
  { n: 20, name: 'Kosmetische Leistungen 19 % USt', like: full, kind: 'kosmetik' },
  { n: 21, name: 'Gutachten ohne Heilzweck 19 % USt', like: full, kind: 'gutachten' },
  { n: 22, name: 'Übrige Leistungen ohne Heilzweck 19 % USt', like: full, kind: 'uebrige' },
  { n: 23, name: 'Eigenes Praxislabor 7 % USt', like: seven, kind: 'labor' },
  { n: 24, name: 'Verkauf von Praxiswaren 19 % USt', like: full, kind: 'verkauf' },
  { n: 25, name: 'Kosmetische Leistungen als Kleinunternehmer', like: small, kind: 'kosmetik' },
  { n: 26, name: 'Gutachten als Kleinunternehmer', like: small, kind: 'gutachten' },
  { n: 27, name: 'Eigenes Praxislabor als Kleinunternehmer', like: small, kind: 'labor' },
  { n: 28, name: 'Übrige Umsätze als Kleinunternehmer', like: small, kind: 'uebrige' },
  { n: 30, name: 'Praxis- und Sprechstundenbedarf', like: materials },
  { n: 31, name: 'Zahntechnik von fremden Laboren', like: services },
  { n: 32, name: 'Material für das eigene Praxislabor', like: materials },
  { n: 35, name: 'Gebühren der Abrechnungsstelle', like: banking },
  { n: 36, name: 'Verwaltungskosten der Kassenärztlichen Vereinigung', like: other },
]

const roman = ['1', '2', '3', '4', '5']
const placeOf: Record<CareType, string> = { ambulant: 'Häusliche Pflege', teil: 'Tages- und Nachtpflege', voll: 'Heimpflege', kurz: 'Kurzzeitpflege' }
/** Income of nursing care by type and care grade: 40 to 59. */
export const careOffset = (type: CareType, grade: number): number => 40 + careTypeIds.indexOf(type) * 5 + grade - 1
export const careExtras = { betreuung: 60, unterkunft: 63, zusatz: 66, investition: 70 } as const
export type CareExtra = keyof typeof careExtras
export const careExtraNames: Record<CareExtra, string> = { betreuung: 'Zusätzliche Betreuung', unterkunft: 'Unterkunft und Verpflegung', zusatz: 'Zusatzleistungen', investition: 'Investitionskosten der Bewohner' }
export const careExtraRow: Record<CareExtra, string> = { betreuung: 'g1', unterkunft: 'g2', zusatz: 'g3', investition: 'g4' }
/** The three types with a place to stay: teil, voll, kurz. */
export const extraOffset = (extra: CareExtra, type: Exclude<CareType, 'ambulant'>): number => careExtras[extra] + careTypeIds.indexOf(type) - 1

const care: Own[] = [
  ...careTypeIds.flatMap((type) => roman.map((grade, i): Own => ({ n: careOffset(type, i + 1), name: `${placeOf[type]}, Pflegegrad ${grade}`, like: free, pbv: 'g1' }))),
  ...(Object.keys(careExtras) as CareExtra[]).flatMap((extra) => (['teil', 'voll', 'kurz'] as const).map((type): Own => ({ n: extraOffset(extra, type), name: `${careExtraNames[extra]}, ${placeOf[type]}`, like: free, pbv: careExtraRow[extra] }))),
  { n: 74, name: 'Transportleistungen für Pflegebedürftige', like: free, pbv: 'g3' },
  { n: 75, name: 'Zuschüsse zu den Betriebskosten', like: grants, pbv: 'g5' },
  { n: 76, name: 'Öffentliche Förderung von Investitionen', like: grants, pbv: 'g15' },
  { n: 77, name: 'Nicht-öffentliche Förderung von Investitionen', like: grants, pbv: 'g15' },
  { n: 78, name: 'Auflösung von Sonderposten der Investitionsförderung', like: grants, props: { eur: 'none' }, pbv: 'g16' },
  { n: 79, name: 'Entlastungsleistungen und übrige Pflegeerträge', like: free, pbv: 'g1' },
  { n: 80, name: 'Erträge der Hilfs- und Nebenbetriebe', like: pair('8200', '4200'), pbv: 'g4a' },
  { n: 81, name: 'Erstattung von Ausgleichsposten der Investitionsförderung', like: grants, props: { eur: 'none' }, pbv: 'g17' },
  { n: 85, name: 'Lebensmittel für Bewohner', like: materials, pbv: 'g10a' },
  { n: 86, name: 'Aufwand für Zusatzleistungen an Bewohner', like: materials, pbv: 'g10b' },
  { n: 87, name: 'Pflege- und Wirtschaftsbedarf', like: materials, pbv: 'g10d' },
  { n: 88, name: 'Zentrale Dienstleistungen des Trägers', like: other, pbv: 'g11' },
  { n: 89, name: 'Sachaufwand der Hilfs- und Nebenbetriebe', like: other, pbv: 'g13' },
  { n: 90, name: 'Zuführung von Fördermitteln zu Sonderposten', like: other, props: { eur: 'none' }, pbv: 'g18' },
  { n: 91, name: 'Zuführung zum Ausgleichsposten aus Darlehensförderung', like: other, props: { eur: 'none' }, pbv: 'g19' },
  { n: 95, name: 'Forderungen aus öffentlicher Förderung', like: claims, pbv: 'a.b2.5' },
  { n: 96, name: 'Forderungen aus nicht-öffentlicher Förderung', like: claims, pbv: 'a.b2.6' },
  { n: 97, name: 'Forderungen an den Träger der Einrichtung', like: claims, pbv: 'a.b2.2' },
  { n: 98, name: 'Sonderposten aus öffentlichen Fördermitteln', like: reserves, pbv: 'p.b1' },
  { n: 99, name: 'Sonderposten aus nicht-öffentlicher Förderung', like: reserves, pbv: 'p.b2' },
  { n: 100, name: 'Verbindlichkeiten aus öffentlichen Fördermitteln', like: debts, pbv: 'p.d7' },
  { n: 101, name: 'Verbindlichkeiten aus nicht-öffentlicher Förderung', like: debts, pbv: 'p.d8' },
  { n: 102, name: 'Verbindlichkeiten gegenüber dem Träger', like: debts, pbv: 'p.d4' },
  { n: 103, name: 'Verwahrgeld der Bewohner', like: debts, pbv: 'p.d10' },
  { n: 104, name: 'Ausgleichsposten aus Darlehensförderung, Aktivseite', like: claims, pbv: 'a.c1' },
  { n: 105, name: 'Ausgleichsposten für Eigenmittelförderung', like: claims, pbv: 'a.c2' },
  { n: 106, name: 'Ausgleichsposten aus Darlehensförderung, Passivseite', like: reserves, pbv: 'p.e' },
]

const pharmacy: Own[] = [
  { n: 110, name: 'Verschreibungspflichtige Arzneimittel, Kassenrezept 19 % USt', like: full },
  { n: 111, name: 'Verschreibungspflichtige Arzneimittel, Privatrezept 19 % USt', like: full },
  { n: 112, name: 'Rezeptfreie Arzneimittel 19 % USt', like: full },
  { n: 113, name: 'Rezepturen und Hilfsmittel 19 % USt', like: full },
  { n: 114, name: 'Freiwahl und Kosmetik 19 % USt', like: full },
  { n: 115, name: 'Nahrungsmittel und Ergänzungen 7 % USt', like: seven },
  { n: 116, name: 'Belieferung von Heimen und Praxen 19 % USt', like: full },
  { n: 118, name: 'Abschlag der Krankenkassen 19 % USt', like: pair('8720', '4720') },
  { n: 120, name: 'Einkauf verschreibungspflichtiger Arzneimittel 19 % VSt', like: pair('3400', '5400') },
  { n: 121, name: 'Einkauf rezeptfreier Arzneimittel 19 % VSt', like: pair('3400', '5400') },
  { n: 122, name: 'Einkauf Freiwahl und Kosmetik 19 % VSt', like: pair('3400', '5400') },
  { n: 123, name: 'Einkauf Nahrungsmittel und Ergänzungen 7 % VSt', like: pair('3300', '5300') },
  { n: 124, name: 'Boni und Rabatte des Großhandels 19 % VSt', like: pair('3760', '5760') },
  { n: 126, name: 'Gebühren der Rezeptabrechnung', like: banking },
  { n: 130, name: 'Forderungen an das Rezeptabrechnungszentrum', like: claims },
]

export const own: Own[] = [...practice, ...care, ...pharmacy]
const first: Record<ChartName, number> = { skr03: 5500, skr04: 8250 }
export const healthNr = (chart: ChartName, n: number): string => String(first[chart] + n)
export const healthAccounts = (chart: ChartName): PackAccount[] => own.map((a) => ({ nr: healthNr(chart, a.n), name: a.name, like: a.like[chart], ...(a.props ? { props: a.props } : {}) }))

const lookup = <T>(value: (a: Own) => T | undefined) => (chart: ChartName): Map<string, T> => new Map(own.flatMap((a) => (value(a) === undefined ? [] : [[healthNr(chart, a.n), value(a)!] as const])))
export const kindsByAccount = lookup((a) => a.kind)
export const pbvByAccount = lookup((a) => a.pbv)
