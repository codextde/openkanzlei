import { abroad, border, foreignIncome, mobility, residence } from './estAbroad.ts'
import { burdens, home, more, special } from './estDeductions.ts'
import { farm, farmUse, timber } from './estFarm.ts'
import { fund, fundAllowance, fundSale, sharedCapital } from './estFunds.ts'
import { farmAverage, retained, thirdCountry, withheld } from './estSpecial.ts'
import { holidayFields, monument, otherRental } from './estHome.ts'
import { business, capital, laterPrice, others, rental, usufruct } from './estIncome.ts'
import { family, pensions, provision, work } from './estPeople.ts'
import { foreignPension, housing, provisionPay } from './estProvision.ts'
import type { FormDef, Group, Topic } from './types.ts'

const extend = (topic: Topic, groups: Group[], change: (group: Group) => Group = (g) => g): Topic => ({ ...topic, groups: [...topic.groups.map(change), ...groups] })
const after = (id: string, field: string, fields: Group['fields']) => (g: Group): Group => (g.id === id ? { ...g, fields: g.fields.flatMap((f) => (f.id === field ? [f, ...fields] : [f])) } : g)
/** Another annex for one kind of entry. */
const elsewhere = (id: string, kind: string, annex: string) => (g: Group): Group => (g.id === id ? { ...g, formOf: (v, around) => (v.kind === kind ? annex : (g.formOf?.(v, around) ?? g.form)) } : g)

export const estForm: FormDef = {
  kind: 'est',
  topics: [
    extend(family, [residence]), extend(work, [abroad, border, mobility]), extend(business, [laterPrice, retained, farm, farmUse, timber, farmAverage], elsewhere('partnership', 'rent', 'V-Sonstige')), extend(rental, [otherRental], after('rental', 'rentedShare', holidayFields)), extend(capital, [fund, fundSale, fundAllowance, sharedCapital]),
    extend(pensions, [provisionPay, housing, foreignPension], elsewhere('pension', 'full', 'R-AV')), extend(others, [usufruct]), provision, special, burdens, extend(home, [monument]), extend(more, [foreignIncome, thirdCountry, withheld]),
  ],
  forms: {
    ESt1A: 'Hauptvordruck ESt 1 A', N: 'Anlage N', 'N-AUS': 'Anlage N-AUS', 'N-Gre': 'Anlage N-Gre', 'N-DHF': 'Anlage N-Doppelte Haushaltsführung', G: 'Anlage G', S: 'Anlage S', L: 'Anlage L', '13a': 'Anlage 13a', '32c': 'Anlage 32c', '34a': 'Anlage 34a', '34b': 'Anlage 34b', V: 'Anlage V', 'V-FeWo': 'Anlage V-FeWo', 'V-Sonstige': 'Anlage V-Sonstige',
    KAP: 'Anlage KAP', 'KAP-INV': 'Anlage KAP-INV', 'KAP-BET': 'Anlage KAP-BET', R: 'Anlage R', 'R-AUS': 'Anlage R-AUS', 'R-AV': 'Anlage R-AV / bAV', SO: 'Anlage SO', Kind: 'Anlage Kind', VOR: 'Anlage Vorsorgeaufwand', AV: 'Anlage AV',
    SA: 'Anlage Sonderausgaben', AgB: 'Anlage Außergewöhnliche Belastungen', U: 'Anlage Unterhalt', HA35a: 'Anlage Haushaltsnahe Aufwendungen', EM: 'Anlage Energetische Maßnahmen', FW: 'Anlage FW', AUS: 'Anlage AUS', MP: 'Anlage Mobilitätsprämie', WA: 'Verlustabzug',
  },
}

const main = (annex: string) => (annex === 'ESt1A' ? 'ESt1C' : annex)
/** The same questions with the main form for people without a home in Germany. */
const limitedForm: FormDef = {
  ...estForm,
  topics: estForm.topics.map((t) => ({ ...t, groups: t.groups.map((g) => ({ ...g, form: main(g.form) })) })),
  forms: Object.fromEntries(Object.entries(estForm.forms).map(([id, title]) => (id === 'ESt1A' ? ['ESt1C', 'Hauptvordruck ESt 1 C'] : [id, title]))),
}
export const estFormFor = (data: Record<string, { values: Record<string, unknown> }[]>): FormDef => (data.residence?.[0]?.values.status === 'limited' ? limitedForm : estForm)
