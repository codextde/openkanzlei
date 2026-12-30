import data from '../../../data/steuer/erbschaft-bewertung.json'
import { addMonths, formatDate, type IsoDate } from '../../dates.ts'
import type { Cents } from '../../money.ts'
import { type Plain, plainValue, useOf } from './land.ts'
import { discount, down, firstDate, german, multiplier, positive, type Step, up } from './params.ts'
import type { Property } from './property.ts'

export interface PropertyResult {
  /** null as long as something is missing. */
  value: Cents | null
  /** Before the proof of a lower value. */
  statutory: Cents | null
  land: Cents
  method: Plain['method']
  steps: Step[]
  notes: string[]
  missing: string[]
}
const fullYears = (from: IsoDate, to: IsoDate): number => {
  let n = 0
  while (addMonths(from, 12 * (n + 1)) <= to) n++
  return n
}

/** §§ 192 to 195 BewG: the right to build and the land under it, each a unit of its own. */
function withRight(p: Property, date: IsoDate, plain: Plain): Pick<PropertyResult, 'value' | 'steps' | 'notes' | 'missing'> {
  const l = p.lease
  const owner = p.right === 'leaseholdLand' || p.right === 'buildingLand'
  const foreign = p.right === 'building' || p.right === 'buildingLand'
  const law = foreign ? '§ 195' : owner ? '§ 194' : '§ 193'
  const steps: Step[] = []
  if (!l.forever && !l.ends) return { value: null, steps, notes: [], missing: ['Ende des Erbbaurechts oder Nutzungsrechts'] }
  if (l.coefficient !== null && !foreign) {
    const from = owner ? plain.land : plain.value
    if (from === null) return { value: null, steps, notes: [], missing: [] }
    const value = down(from * l.coefficient)
    steps.push({ label: `Koeffizient des Gutachterausschusses ${german(l.coefficient)}`, law: `${law} Abs. 1 BewG`, amount: value })
    return { value, steps, notes: [], missing: [] }
  }
  const rate = l.interest ?? data.leaseInterest[useOf(p)]
  const left = l.forever ? null : fullYears(date, l.ends!)
  const factor = multiplier(rate, left, date)
  const less = discount(rate, left)
  steps.push(
    { label: 'Restlaufzeit in vollen Jahren', law: `${law} Abs. ${foreign ? 3 : owner ? 5 : 4} BewG`, text: left === null ? 'ohne Ende' : `${left} Jahre` },
    { label: `Vervielfältiger bei ${german(rate)} %`, law: 'Anlage 21 BewG', text: german(factor, 2) },
  )
  // What the building is still worth at the end and is not paid for (§ 193 Abs. 5, § 195 Abs. 4 BewG)
  let remainder = 0
  const unpaid = (100 - l.compensation) / 100
  if (left !== null && unpaid > 0 && !l.removal && plain.life > left && p.kind !== 'undeveloped') {
    const at = plainValue(p, date, { less: left, high: !owner })
    if (at.value !== null) {
      const off = (owner ? down : up)((at.value - at.land) * less)
      remainder = (owner ? down : up)(off * unpaid)
      steps.push(
        { label: `Gebäudewert am Ende, Restnutzungsdauer ${german(plain.life - left)} Jahre`, law: `${law} Abs. ${foreign ? 4 : 5} BewG`, text: `${german((at.value - at.land) / 100)} €` },
        { label: `Abgezinst mit ${german(less, 4)}, nicht entschädigt ${german(unpaid * 100)} %`, law: 'Anlage 26 BewG', amount: owner ? remainder : -remainder },
      )
    }
  }
  let value: number
  if (owner) {
    const later = down(plain.land * less)
    const rent = down(l.rent * factor)
    steps.push({ label: `Bodenwert abgezinst mit ${german(less, 4)}`, law: `${law} Abs. ${foreign ? 6 : 4} BewG`, amount: later }, { label: foreign ? 'Kapitalisiertes Nutzungsentgelt' : 'Kapitalisierter Erbbauzins', law: `${law} Abs. ${foreign ? 7 : 5} BewG`, amount: rent })
    value = later + rent + remainder
  } else {
    if (plain.value === null) return { value: null, steps, notes: [], missing: [] }
    const fair = (plain.land * rate) / 100
    const difference = down((fair - l.rent) * factor)
    steps.push(
      { label: 'Wert ohne Belastung abzüglich Bodenwert', law: `${law} Abs. ${foreign ? 2 : 3} BewG`, amount: plain.value - plain.land },
      { label: `Angemessene Verzinsung des Bodens abzüglich ${foreign ? 'Nutzungsentgelt' : 'Erbbauzins'}, kapitalisiert`, law: `${law} Abs. ${foreign ? 3 : 4} BewG`, amount: difference },
    )
    value = plain.value - plain.land + difference - remainder
  }
  if (l.factor !== null && !foreign) {
    value = down(value * l.factor)
    steps.push({ label: `Faktor des Gutachterausschusses ${german(l.factor)}`, law: `${law} Abs. 2 BewG`, amount: value })
  }
  return { value: positive(value), steps, notes: value < 0 ? ['Der Wert darf nicht unter 0 € liegen (§§ 192, 195 Abs. 1 BewG).'] : [], missing: [] }
}

/** Grundbesitzwert of one property on the valuation date, §§ 157, 176 to 198 BewG. */
export function valueProperty(p: Property, date: IsoDate): PropertyResult {
  if (date < firstDate) return { value: null, statutory: null, land: 0, method: 'land', steps: [], notes: [], missing: [`Stichtag ab ${formatDate(firstDate)}: Ältere Fälle folgen anderen Regeln`] }
  const plain = plainValue(p, date)
  const steps = [...plain.steps]
  const notes = [...plain.notes]
  let missing = plain.missing
  let statutory = plain.value
  if (p.right !== 'none') {
    const owner = p.right === 'leaseholdLand' || p.right === 'buildingLand'
    if (owner) missing = missing.filter((m) => m === 'Grundstücksfläche' || m === 'Bodenrichtwert')
    const r = withRight(p, date, plain)
    if (statutory !== null) steps.push({ label: 'Wert ohne Belastung', law: '§ 193 Abs. 1 Satz 3, § 195 Abs. 2 BewG', text: `${german(statutory / 100)} €` })
    steps.push(...r.steps)
    notes.push(...r.notes)
    missing = [...missing, ...r.missing]
    statutory = missing.length ? null : r.value
  }
  if (statutory !== null) steps.push({ label: 'Grundbesitzwert', law: '§ 151 Abs. 1 Satz 1 Nr. 1, § 157 BewG', amount: statutory, strong: true })
  if (p.landValueDate && p.landValueDate > date) notes.push('Der Bodenrichtwert muss vor dem Bewertungsstichtag liegen (§ 179 Satz 3 BewG).')
  let value = statutory
  const low = p.lower
  if (low.proof !== 'none' && low.value > 0) {
    const inTime = low.proof === 'report' || (low.date !== null && low.date >= addMonths(date, -12) && low.date <= addMonths(date, 12))
    if (!inTime) notes.push('Ein Kaufpreis zählt nur, wenn er innerhalb eines Jahres vor oder nach dem Stichtag zustande kam (§ 198 Abs. 3 BewG).')
    else if (value === null || low.value < value) {
      value = low.value
      missing = []
      steps.push({ label: low.proof === 'report' ? 'Niedrigerer Wert nach Gutachten' : `Niedrigerer Wert nach Kaufpreis vom ${formatDate(low.date)}`, law: `§ 198 Abs. ${low.proof === 'report' ? 2 : 3} BewG`, amount: value, strong: true })
      if (low.burdened) notes.push('Nutzungsrechte haben diesen Wert schon gemindert und werden bei der Steuer nicht noch einmal abgezogen (§ 10 Abs. 6b ErbStG).')
    } else notes.push('Der nachgewiesene Wert ist nicht niedriger als der Wert nach dem Gesetz und bleibt ohne Folge (§ 198 BewG).')
  }
  return { value, statutory, land: plain.land, method: plain.method, steps, notes, missing }
}
