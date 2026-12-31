import { quartersOf } from '../../../core/tax/est/states.ts'
import type { LineRef } from './lines.ts'
import type { Person, Values } from './forms/types.ts'

interface Place {
  person: Person
  values: Values
  index: number
  year: number
}
/** Line, then Kennzahl for the first and the second person. */
type At = [line: number | string, first?: number, second?: number]
type Rule = At | ((p: Place) => At | null)

const byYear = (y2025: At, y2026: At): Rule => (p) => (p.year === 2025 ? y2025 : y2026)
const byKind = (fallback: string, rules: Record<string, At>): Rule => (p) => rules[String(p.values.kind ?? fallback)] ?? null
/** First and second pension of a person stand in two columns of the same line; the Kennzahl is 50 higher in the second one, 20 for foreign company pensions. */
const columns = (fallback: string, rules: Record<string, At>): Rule => (p) => {
  const rule = p.index > 1 ? null : rules[String(p.values.kind ?? fallback)]
  if (!rule) return null
  const [line, kz] = rule
  return [line, kz && kz + (p.index ? (kz > 720 ? 20 : 50) : 0)]
}
const fundKinds = { equity: 0, mixed: 1, property: 2, foreignProperty: 3, other: 4 } as const
const kindOf = (p: Place) => fundKinds[(p.values.kind ?? 'other') as keyof typeof fundKinds]
const funds = (line: number, kz: number): Rule => (p) => [line + kindOf(p), kz + kindOf(p), kz + 200 + kindOf(p)]
/** Lines 14 to 28: three lines for each kind of fund, 1 of them for protected units and 1 for the time before 2018. */
const fundGain = (offset: number): Rule => (p) => [14 + 3 * kindOf(p) + offset, 330 + 10 * kindOf(p) + offset, 530 + 10 * kindOf(p) + offset]
const flat = (p: Place) => (p.values.method ?? 'flat') === 'flat'
const pay = (rules: Record<string, At>) => columns('full', rules)
const abroad = (rules: Record<string, At>) => columns('statutory', rules)
const only2025 = (at: At): Rule => (p) => (p.year === 2025 ? at : null)

/** Annex AUS, page 2: one line for each state and kind. */
const thirdLine = (p: Place): At | null => (p.year === 2025 && p.index < 5 && !p.values.exempt ? [31 + p.index] : null)

/** Lines of the forms for 2025 and 2026. The commuter form of 2026 is not published yet. */
const rules: Record<string, Rule> = {
  'abroad.state': [4], 'abroad.basis': [5], 'abroad.employer': [11], 'abroad.gross': [32], 'abroad.untaxed': [33], 'abroad.certified': [34], 'abroad.domestic': [39], 'abroad.direct': [40],
  'abroad.days': (p) => (p.values.basis === 'decree' ? [48] : [43]), 'abroad.daysAbroad': (p) => (p.values.basis === 'decree' ? [49] : [44]), 'abroad.exempt': (p) => (p.values.basis === 'decree' ? [52] : p.values.basis === 'organisation' ? [56] : [47]),
  'abroad.costs': [57], 'abroad.shared': [58], 'abroad.extraordinary': [62],
  'border.country': only2025([4, 117, 117]), 'border.gross': only2025([6]), 'border.taxable': only2025([23, 116, 116]), 'border.extraordinary': only2025([24, 165, 165]), 'border.withheld': only2025([25, 135, 135]), 'border.pensionOwn': only2025([85, 300, 400]), 'border.pensionEmployer': only2025([88, 304, 404]), 'border.otherInsurance': only2025([82, 370, 470]), 'border.employer': only2025([89]),
  'mobility.claimed': [4, 240, 240], 'mobility.days': (p) => (p.person === 'A' ? [10] : [18]), 'mobility.km': (p) => (p.person === 'A' ? [10] : [18]),
  'foreignIncome.state': [4], 'foreignIncome.source': [6], 'foreignIncome.income': (p) => (p.index > 2 ? null : [7, 107 + 20 * p.index, 107 + 20 * p.index]), 'foreignIncome.tax': (p) => (p.index > 2 ? null : p.values.treat === 'deduct' ? [10, 113 + 20 * p.index, 113 + 20 * p.index] : [12, 109 + 20 * p.index, 109 + 20 * p.index]),
  'farm.name': [5], 'farm.method': [4], 'farm.endingShare': (p) => (flat(p) ? [9, 73, 74] : [7, 10, 11]), 'farm.beginningShare': (p) => (flat(p) ? [10, 75, 76] : [8, 12, 13]), 'farm.ending': (p) => (flat(p) ? [9] : [7]), 'farm.beginning': (p) => (flat(p) ? [10] : [8]), 'farm.saleGain': (p) => (p.values.saleAllowance ? [44, 18, 19] : [49, 60, 61]),
  'timber.allowedCut': [6], 'timber.hectares': [7], 'timber.forced': [8], 'timber.calamity': [13], 'timber.half': [41, 52], 'timber.quarter': [42, 51],
  'retained.kind': [4, 11], 'retained.name': [5, 10], 'retained.before': [7, 12], 'retained.profit': [8, 20], 'retained.excluded': [10, 22], 'retained.withdrawals': [12, 24], 'retained.deposits': [13, 25], 'retained.tradeTax': [14, 29], 'retained.wanted': [15, 26], 'retained.taxable': [16, 27],
  'retained.inheritance': [17, 30], 'retained.moved': [18, 31], 'retained.handed': [33, 203], 'retained.requested': [43, 33], 'retained.received': [44, 36], 'retained.ended': (p) => [{ sold: 34, company: 35, given: 36, cash: 37 }[String(p.values.ended)] ?? 34, 34],
  'thirdCountry.state': (p) => thirdLine(p), 'thirdCountry.kind': (p) => thirdLine(p), 'thirdCountry.before': (p) => thirdLine(p), 'thirdCountry.income': (p) => thirdLine(p),
  'withheld.tax': (p) => ('how' in p.values && p.values.how !== 'settled' ? [33, 147] : null), 'withheld.soli': (p) => ('how' in p.values && p.values.how !== 'settled' ? [34, 152] : null), 'withheld.income': (p) => ((p.values.how ?? 'settled') === 'settled' ? [42, 123] : null), 'withheld.how': (p) => (p.values.how === 'request' ? [47, 180] : null),
  'farmAverage.claimed': [4],
  'rental.daysOwn': byYear([9], [10]), 'rental.daysLet': byYear([9], [10]), 'rental.daysEmpty': byYear([9], [10]), 'rental.usualDays': byYear([10], [12]), 'rental.averageDays': (p) => (p.year === 2025 ? null : [12]), 'rental.ownUse': (p) => (p.year === 2025 ? [8] : p.values.ownUse === 'anytime' ? [9] : [8]),
  'otherRental.result': (p) => (p.values.kind === 'fund' ? [p.person === 'A' ? 13 : 26, 874, 875] : p.values.kind === 'sublet' ? [31, 866, 867] : p.values.kind === 'land' ? [32] : p.values.kind === 'things' ? [34] : p.values.kind === 'rights' ? [35] : [33]),
  'partnership.profit': (p) => (p.values.kind === 'rent' ? (p.index === 0 ? [p.person === 'A' ? 6 : 19, 856, 857] : p.index === 1 ? [p.person === 'A' ? 9 : 22, 858, 859] : [p.person === 'A' ? 10 : 23, 854, 855]) : null),
  'fund.isin': [30], 'fund.name': [31], 'fund.kind': [32], 'fund.distributions': funds(4, 310), 'fund.advance': funds(9, 320),
  'fundSale.gain': fundGain(0), 'fundSale.oldGain': fundGain(2), 'fundAllowance.certified': byYear([10, 219, 419], [9, 219, 419]),
  'sharedCapital.name': [4], 'sharedCapital.taxNumber': [5], 'sharedCapital.income': [8, 240, 440], 'sharedCapital.stocks': [9, 242, 442], 'sharedCapital.lossOther': byYear([12, 245, 445], [11, 245, 445]), 'sharedCapital.lossStocks': byYear([13, 246, 446], [12, 246, 446]),
  'sharedCapital.untaxed': byYear([16, 250, 450], [13, 250, 450]), 'sharedCapital.untaxedStocks': byYear([17, 252, 452], [14, 252, 452]), 'sharedCapital.tariff': byYear([25, 273, 473], [22, 273, 473]), 'sharedCapital.tax': byYear([29, 290, 490], [26, 290, 490]), 'sharedCapital.soli': byYear([30, 291, 491], [27, 291, 491]), 'sharedCapital.church': byYear([31, 292, 492], [28, 292, 492]), 'sharedCapital.foreign': byYear([33, 294, 494], [30, 294, 494]),
  'provisionPay.amount': pay({ full: [4, 500], fund: [5, 501], small: [9, 525], basic: [10, 505], life: [15, 507], term: [18, 509], lump: [21, 512], other: [21, 512] }), 'provisionPay.start': pay({ basic: [12, 506], life: [16, 508], term: [19, 510] }), 'provisionPay.end': pay({ term: [20, 511] }), 'provisionPay.base': pay({ fund: [6, 502] }), 'provisionPay.startYear': pay({ fund: [7, 524] }),
  'housing.reduction': [21, 512, 512], 'housing.account': byKind('yearly', { release: [22, 535, 535], moved: [23, 536, 536] }), 'housing.start': byKind('yearly', { moved: [24, 537, 537] }), 'housing.moved': [25, 538, 538],
  'foreignPension.amount': abroad({ statutory: [5, 351], private: [15, 381], term: [15, 381], company: [22, 721], companyOwn: [23, 722] }), 'foreignPension.start': abroad({ statutory: [7, 353], private: [16, 382], term: [16, 382], companyOwn: [24, 723] }), 'foreignPension.end': abroad({ term: [19, 383] }), 'foreignPension.adjusted': abroad({ statutory: [6, 352] }),
  // From the ELSTER help, which names no Kennzahl. A range where it does not say which of the lines.
  'residence.from': ['4–7'], 'residence.until': ['4–7'], 'residence.foreign': (p) => ({ part: ['4–7'], request: ['12–18'] } as Record<string, At>)[String(p.values.status)] ?? null, 'residence.foreignSpouse': (p) => ({ part: ['4–7'], request: ['12–18'] } as Record<string, At>)[String(p.values.status)] ?? null,
  'support.months': ['13–18'], 'support.paid': [15], 'support.state': (p) => (quartersOf(String(p.values.state ?? ''), p.year) < 4 ? [30] : null), 'support.country': (p) => (['1', '2', '3'].includes(String(p.values.country)) ? [30] : null), 'support.ownIncome': ['31–40'], 'support.grants': ['31–40'], 'support.insurance': ['41–44'],
  'costs.household': ['13–34'], 'child.share': ['39–44'], 'loss.forward': [17],
  'monument.address': [4], 'monument.deduction': (p) => (p.values.old ? [11, 71] : [12, 69]), 'monument.grants': [13],
}

/** Fields that stand on another annex than their neighbours. */
const elsewhere: Record<string, string> = { 'residence.from': 'WA-ESt', 'residence.until': 'WA-ESt', 'residence.foreign': 'WA-ESt', 'residence.foreignSpouse': 'WA-ESt', 'loss.forward': 'Sonstiges' }
const [prepaid, provider] = ['Vorauszahlungen gehören in keine Zeile: Das Finanzamt rechnet sie selbst an.', 'Riester-Beiträge meldet der Anbieter. In der Anlage AV stehen nur die Angaben zur Zulage.']
/** What Mein ELSTER does not ask for. */
export const notInForm: Record<string, string> = {
  'prepaid.incomeTax': prepaid, 'prepaid.soli': prepaid, 'prepaid.church': prepaid, 'riester.contribution': provider, 'riester.allowance': provider,
  'loss.back': 'Einen Verlustrücktrag trägt das Finanzamt selbst zurück. Eine Zeile gibt es nur für den Verzicht.',
  'loss.forward': 'Beim Verlustvortrag wird in Zeile 17 der Anlage Sonstiges nur das Kästchen angekreuzt. Der Betrag gehört in die Zusatzangaben zur Steuerberechnung.',
}

/** Main form ESt 1 C, for people without a home in Germany. */
const limited: Record<string, Rule> = { 'person.taxId': [6], 'person.birthDate': [6], 'person.lastName': [7], 'person.firstName': [8], 'person.occupation': [10], 'residence.country': [15] }

/** Line and Kennzahl on the annexes that forms.json does not list; undefined when it is up to that list. */
export function annexLine(name: string, place: Place, isLimited: boolean): LineRef | null | undefined {
  const own = isLimited ? limited[name] : undefined
  if (isLimited && !own && ['person', 'couple', 'residence', 'prepaid', 'replacement'].includes(name.split('.')[0]!)) return null
  const rule = own ?? rules[name]
  if (!rule) return undefined
  if (place.year !== 2025 && place.year !== 2026) return null
  const at = typeof rule === 'function' ? rule(place) : rule
  if (!at) return name.startsWith('partnership.') ? undefined : null
  const [line, first, second] = at
  const kz = place.person === 'B' ? (second ?? first) : first
  return { line: String(line), kz: kz === undefined ? null : String(kz), ...(elsewhere[name] && { form: elsewhere[name] }) }
}

/** For the test: every rule names a field of the return. */
export const annexFields = (): string[] => [...Object.keys(rules), ...Object.keys(limited)]
