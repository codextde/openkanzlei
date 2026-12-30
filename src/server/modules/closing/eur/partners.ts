import { type Cents, formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { masterExtras } from '../ebilanz.ts'
import { type PartnerBooks, partnerBooks } from '../partnerBooks.ts'
import type { FormAnnex } from './form.ts'
import type { InterestPerson, OverdrawnInterest } from './interest.ts'
import { assetSections, specialSections, supplementSections, type Who } from './partnerForms.ts'
import { isCar, paidMoves, partsOf, resultOf } from './partnerParts.ts'
import type { EurFinding } from './return.ts'

export interface PartnerAnnexes {
  annexes: FormAnnex[]
  findings: EurFinding[]
  /** For the record of the filing. */
  results: [label: string, amount: Cents][]
}

function ofPartner(b: PartnerBooks, who: Who, person: InterestPerson | undefined, fy: FiscalYear, year: string, formYear: string): PartnerAnnexes {
  const { id } = b.shareholder
  const list: PartnerAnnexes = { annexes: [], findings: [], results: [] }
  const hint = (text: string) => void list.findings.push({ level: 'hint', href: '/gesellschafter', text })
  const add = (kind: 'se' | 'avse' | 'er', sections: FormAnnex['sections']) => void list.annexes.push({ id: `${kind}:${id}`, title: `Anlage ${kind.toUpperCase()}, ${b.name}`, person: { id, name: b.name }, sections })

  const special = paidMoves('special', b.special)
  const supplement = paidMoves('supplement', b.supplement)
  const [assets, values] = [partsOf('special', b.special, fy.start), partsOf('supplement', b.supplement, fy.start)]
  const added = person?.result.special ?? 0
  const interest = person ? (person.own.interest ?? person.booked.interest) : 0
  if (special.moves.length || added || assets.some((p) => p.left)) {
    add('se', specialSections(who, special.moves, assets, { open: interest, added }, sum(b.special.goods.map((g) => g.use?.result.commute ?? 0)), year, formYear))
    list.results.push([`Sonderberechnung ${b.name}`, resultOf(special.moves) + added])
  }
  if (assets.length) add('avse', assetSections(who, assets, year))
  if (values.length) {
    add('er', supplementSections(who, values))
    list.results.push([`Ergänzungsrechnung ${b.name}`, resultOf(supplement.moves)])
  }

  const unpaid = special.unpaid + supplement.unpaid
  if (unpaid) hint(`${b.name}: ${formatEuro(unpaid)} sind in der Sonder- oder Ergänzungsbilanz gebucht, aber nicht bezahlt. Hier zählen Einnahmen und Ausgaben erst bei Zahlung (§ 11 EStG).`)
  if (special.settled) hint(`${b.name}: Zahlungen von ${formatEuro(special.settled)} auf Forderungen und Schulden stehen in keiner Zeile der Anlage SE. Einnahmen und Ausgaben buchen Sie bitte bei Zahlung auf ihr eigenes Konto.`)
  if (person?.own.interest && person.own.interest > person.booked.interest) hint(`${b.name}: Bei den Schuldzinsen sind ${formatEuro(person.own.interest)} eingetragen, in der Sonderbilanz stehen ${formatEuro(person.booked.interest)}. Der Unterschied fehlt in der Anlage SE.`)
  if (assets.some((p) => p.account === '0300' && isCar(p.name) && !p.drive)) hint(`${b.name}: Beim Fahrzeug der Sonderbilanz fehlen Antrieb und private Nutzung. Davon hängen Zeile 50 der Anlage AVSE und die Zeile „Private Kfz-Nutzung“ ab.`)
  for (const g of b.special.goods) if (g.use) for (const note of g.use.result.notes) hint(`${b.name}, ${g.name}: ${note}`)
  return list
}

/** The annexes SE, AVSE and ER, one set for each partner who has entries of that kind. */
export function partnerAnnexes(db: Db, client: Client, fy: FiscalYear, year: string, formYear: string, interest: OverdrawnInterest | null): PartnerAnnexes {
  const { businessId } = masterExtras(client)
  const all = partnerBooks(db, client, fy).map((b) => ofPartner(b, { client, businessId, shareholder: b.shareholder, name: b.name }, interest?.people.find((p) => p.id === String(b.shareholder.id)), fy, year, formYear))
  return { annexes: all.flatMap((x) => x.annexes), findings: all.flatMap((x) => x.findings), results: all.flatMap((x) => x.results) }
}
