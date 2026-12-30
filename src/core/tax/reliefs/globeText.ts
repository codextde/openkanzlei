import type { Cents } from '../../money.ts'
import { type BlockResult, type GlobeResult, unitKinds } from './globe.ts'

export const reliefNames = { report: 'Test mit dem Länderbericht', small: 'Wesentlichkeitsgrenze', national: 'Nationale Ergänzungssteuer' } as const
export interface GlobeStep {
  label: string
  law: string
  /** Cents, or a rate as text. */
  value: Cents | string
}
const share = (rate: number) => `${(rate * 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`
export const blockName = (b: BlockResult): string => (b.kind === 'company' ? '' : `${unitKinds[b.kind].split(',')[0]}${b.name || (b.kind !== 'investment' && b.units.length === 1) ? `: ${b.name || b.units[0]!.unit.name}` : ''}`)
/** The way from the income of a state to its top-up amount, with the paragraphs of the MinStG. */
export function blockSteps(b: BlockResult): GlobeStep[] {
  const out: (GlobeStep | false)[] = [
    { label: b.income >= 0 ? 'Mindeststeuer-Gesamtgewinn' : 'Mindeststeuer-Gesamtverlust', law: '§ 53 Abs. 1', value: b.income }, { label: 'Angepasste erfasste Steuern', law: '§ 44', value: b.taxes },
    b.carryUsed > 0 && { label: 'darin verrechneter Vortrag negativer Steuern', law: '§ 46 Abs. 3', value: -b.carryUsed },
    b.rate !== null && { label: 'Effektiver Steuersatz', law: '§ 53 Abs. 1', value: share(b.rate) }, b.rate !== null && { label: 'Ergänzungssteuersatz', law: '§ 54 Abs. 3', value: share(b.topUpRate) },
    b.income > 0 && { label: 'Substanzbasierter Freibetrag', law: '§§ 58, 62', value: b.allowance }, b.income > 0 && { label: 'Übergewinn', law: '§ 54 Abs. 3', value: b.excess }, b.income > 0 && { label: 'Steuererhöhungsbetrag', law: '§ 54 Abs. 2', value: b.regular },
    b.recalculated > 0 && { label: 'Neuberechnung von Vorjahren', law: '§ 57 Abs. 1', value: b.recalculated }, b.additional > 0 && { label: 'Zusätzlicher Betrag bei Gesamtverlust', law: '§ 46', value: b.additional },
    b.national > 0 && { label: 'Nationale Ergänzungssteuer des Staats', law: '§ 54 Abs. 2', value: -b.national },
    b.relief !== null && { label: `${reliefNames[b.relief]}: Betrag wird null`, law: { report: '§ 84', small: '§ 56', national: '§ 81' }[b.relief], value: '' },
    { label: 'Steuererhöhungsbetrag des Staats', law: b.country === 'DE' ? '§ 90 Abs. 1' : '§ 54', value: b.topUp },
    b.carry > 0 && { label: 'Vortrag negativer Steuern in das nächste Jahr', law: '§ 46 Abs. 3', value: b.carry }, b.lossClaim !== null && { label: 'Latenter Anspruch aus dem Verlustwahlrecht am Jahresende', law: '§ 51', value: b.lossClaim },
  ]
  return out.filter((s) => s !== false)
}
export const groupSteps = (r: GlobeResult): GlobeStep[] => [
  { label: 'Nationale Ergänzungssteuer', law: '§ 90', value: r.national }, { label: 'Primärergänzungssteuer', law: '§§ 8 bis 10', value: r.primary },
  ...(r.rest > 0 ? [{ label: `Sekundärergänzungssteuer, ${share(r.quota)} Anteil Deutschlands`, law: '§§ 11, 12', value: r.secondary }] : [{ label: 'Sekundärergänzungssteuer', law: '§§ 11, 12', value: r.secondary }]),
  { label: 'Mindeststeuer der Gruppe', law: '§§ 2, 95', value: r.total },
]
