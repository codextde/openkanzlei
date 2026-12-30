import type { ChartName } from '../ledger/types.ts'
import type { StateProfile } from '../public/state.ts'
import { payrollAccounts } from './posting.ts'
import { standardWageTypes } from './wagetypes.ts'

/** What an account of the wage posting is for, in the words of a municipal chart. */
type Role = 'pay' | 'insurance' | 'pension' | 'officialPay' | 'officialPension' | 'officialAid' | 'other' | 'travel' | 'wages' | 'tax' | 'social' | 'claims' | 'people' | 'agency'

/** Groups 501, 502 and 503 by the Finanzstatistische Zuordnungsvorschriften (IT.NRW, July 2026); only Hesse, Rhineland-Palatinate and Mecklenburg-Western Pomerania number them in their own way. */
const accounts: Record<string, Partial<Record<Role, string>>> = {
  NW: { officialPension: '5121', travel: '5412', wages: '3711', tax: '3712', social: '3712', people: '1791' },
  BY: { wages: '3750', tax: '3732', social: '3740', people: '1770' },
  BB: { wages: '3791', people: '1792' },
  BW: { wages: '2799', people: '1691' },
  NI: { wages: '2791', tax: '2722', social: '2723', people: '1691' },
  SN: { wages: '2760', tax: '2772', social: '2780', people: '1691' },
  ST: { wages: '3793', tax: '3791', social: '3792', people: '1792' },
  RP: { pay: '5022', insurance: '5042', pension: '5032', officialPay: '5021', officialPension: '5031', officialAid: '5051', other: '5614', travel: '5613', wages: '3762', tax: '3797', social: '3798', people: '1762' },
  MV: { pay: '5022', insurance: '5042', pension: '5032', officialPay: '5021', officialPension: '5031', officialAid: '5051', other: '5614', travel: '5613', wages: '3762', tax: '3797', social: '3798', people: '1762' },
  HE: { pay: '6200', insurance: '6400', pension: '6470', officialPay: '6300', officialPension: '6450', officialAid: '6490', other: '6590', travel: '6850', wages: '4850', tax: '4830', social: '4840', people: '2650', agency: '2640' },
}
export function municipalAccounts(profile: StateProfile): Record<Role, string> {
  const own: Partial<Record<Role, string>> = profile.payroll ?? (profile.own ? {} : accounts[profile.state]) ?? {}
  const expense = profile.classes.expense[0]!
  const [other, wages] = [`${expense}411`, own.wages ?? profile.accounts.payable!]
  return { pay: `${expense}012`, insurance: `${expense}032`, pension: `${expense}022`, officialPay: `${expense}011`, officialPension: `${expense}021`, officialAid: `${expense}041`, other, travel: own.other ?? other, tax: wages, social: wages, claims: wages, people: profile.accounts.receivablePrivate!, agency: profile.accounts.receivablePublic!, wages, ...own }
}

const collective: Record<keyof (typeof payrollAccounts)['skr03'], Role> = {
  clearing: 'wages', wages: 'wages', tax: 'tax', social: 'social', fund: 'claims', agency: 'agency', authority: 'agency', claims: 'claims', people: 'people', socialCost: 'insurance', miniCost: 'insurance', miniTax: 'pay', flatTax: 'pay', flatTaxShort: 'pay', pensionCost: 'pension',
  // The value of a benefit is pay and its own counter-entry: nothing is left to post.
  taxKept: 'pension', car: 'pay', inKind: 'pay', food: 'pay', benefits: 'pay',
}
const ofWageType: [RegExp, Role][] = [[/^(1500|1520)/, 'agency'], [/^1750/, 'claims'], [/^(1590|4139|4653)/, 'other'], [/^(4130|4138|4141|4144|4155)/, 'insurance'], [/^416[05]/, 'pension'], [/^(466|4985)/, 'travel'], [/^4/, 'pay']]
const rolesOf = (chart: ChartName): Map<string, Role> => new Map([
  ...standardWageTypes.flatMap((w): [string, Role][] => ofWageType.filter(([pattern]) => pattern.test(w.accounts.skr03)).slice(0, 1).map(([, role]) => [w.accounts[chart], role])),
  ...(Object.entries(collective) as [keyof typeof collective, Role][]).map(([key, role]): [string, Role] => [payrollAccounts[chart][key], role]),
])
const roles = { skr03: rolesOf('skr03'), skr04: rolesOf('skr04') }

const ofOfficials: Partial<Record<Role, Role>> = { pay: 'officialPay', pension: 'officialPension', insurance: 'officialAid' }

/** Account of the municipal chart that does the work of an account of the wage posting; null for a number somebody typed. */
export function municipalAccount(profile: StateProfile, chart: ChartName, nr: string, official = false): string | null {
  const role = roles[chart].get(nr)
  return role ? municipalAccounts(profile)[(official && ofOfficials[role]) || role] : null
}
