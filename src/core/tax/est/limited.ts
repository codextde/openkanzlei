import raw from '../../../data/steuer/est.json'
import type { Cents } from '../../money.ts'
import { type EstInput, type EstPerson, mulDiv } from '../est.ts'

const positive = (n: number) => Math.max(0, n)

/** § 50 Abs. 1 Satz 2 EStG: added to the taxable income before the tariff, so that the basic allowance is left for wages only. */
export const limitedAddition = (basicAllowance: Cents, wageIncome: Cents, wageDeductions: Cents): Cents => positive(basicAllowance - positive(wageIncome - wageDeductions))

/** § 50 Abs. 1 Satz 6 EStG */
export const byMonths = (amount: Cents, months = 12): Cents => mulDiv(amount, Math.min(12, Math.max(0, Math.ceil(months))), 12, 'up')

/** What § 50 Abs. 1 Satz 4, 5 and Abs. 2 Satz 1 EStG leave of a return: no personal relief, provision only for employees, no taxed-off capital income. */
export function limitedInput(input: EstInput): { input: EstInput; left: string[] } {
  const [person] = input.persons
  const left: string[] = []
  const drop = (dropped: unknown, text: string) => void (dropped && left.push(text))
  const { deductions = {}, credits = {}, burdens = {} } = input
  const wages = Boolean(person.employment?.wages || person.employment?.extraordinary || person.employment?.civilPensions?.length)
  const { insurance = {}, capital = {} } = person
  const certified = Boolean(capital.withheldTax)
  drop(input.children?.length, 'Kinder')
  drop(input.widowSplitting, 'Splittingtarif')
  drop(burdens.general || burdens.support?.length || burdens.careLevels?.length || person.disability || person.survivorLumpSum, 'außergewöhnliche Belastungen')
  drop(credits.minijob || credits.services || credits.craftsmen || credits.energy?.length, 'Handwerker, Haushalt und energetische Maßnahmen')
  drop(deductions.churchTaxPaid || deductions.maintenanceExSpouse || deductions.other || person.education, 'Kirchensteuer, Unterhalt, Ausgleichszahlungen und eigene Ausbildung')
  drop(insurance.basicPension || (insurance.other ?? 0) > 0 || (!wages && (insurance.health || insurance.longTermCare || insurance.pensionOwn)), 'Vorsorge, soweit sie nicht auf Arbeitslohn entfällt')
  drop(certified && (capital.other || capital.shares), 'Kapitalerträge mit Steuerabzug (abgegolten nach § 50 Abs. 2 EStG)')
  // § 49 Abs. 1 EStG names Nr. 1 to 5 of § 22 only.
  drop(person.usufruct, 'Ablösung eines Nießbrauchs')
  const kept: EstPerson = {
    ...person,
    church: null,
    disability: undefined,
    survivorLumpSum: undefined,
    education: undefined,
    usufruct: undefined,
    business: person.business?.map((b) => ({ ...b, saleAllowance: false })),
    capital: certified ? { tariffIncome: capital.tariffIncome } : person.capital,
    insurance: wages ? { pensionOwn: insurance.pensionOwn, pensionEmployer: insurance.pensionEmployer, health: insurance.health, sickPay: insurance.sickPay, longTermCare: insurance.longTermCare, reducedMaximum: insurance.reducedMaximum } : {},
  }
  return {
    input: {
      ...input,
      persons: [kept],
      widowSplitting: false,
      children: [],
      burdens: {},
      deductions: { donations: deductions.donations, turnoverAndWages: deductions.turnoverAndWages, partyDonations: deductions.partyDonations, monument: deductions.monument },
      credits: { foreignTax: credits.foreignTax, foreign: credits.foreign },
    },
    left,
  }
}

export interface RequestTest {
  /** Income taxed in Germany and income that is not, worldwide, by German rules. */
  german: Cents
  foreign: Cents
  basicAllowance: Cents
  /** Country group: quarters of the allowance (BMF, Ländergruppeneinteilung). */
  quarters?: number
  /** Two for spouses under § 1a Abs. 1 Nr. 2 EStG. */
  persons?: 1 | 2
}

/** § 1 Abs. 3 Satz 2, § 1a Abs. 1 Nr. 2 Satz 3 EStG: at least 90 % taxed in Germany, or the rest within the basic allowance. */
export function requestAllowed(t: RequestTest): { allowed: boolean; limit: Cents } {
  const limit = mulDiv(t.basicAllowance * (t.persons ?? 1), t.quarters ?? 4, 4, 'down')
  const all = t.german + t.foreign
  return { allowed: t.foreign <= limit || (all > 0 && t.german * 100 >= all * raw.annexes.requestSharePercent.value), limit }
}
