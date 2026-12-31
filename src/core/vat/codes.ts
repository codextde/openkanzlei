import type { ChartName } from '../ledger/types.ts'

type PerChart = Record<ChartName, string>

/**
 * out: we owe the tax (sales). in: input tax. both: the recipient owes and deducts (§ 13b, ig. Erwerb).
 * none: no tax, but the base is reported.
 */
export type VatDirection = 'out' | 'in' | 'both' | 'none'

export interface VatRule {
  code: VatCode
  label: string
  direction: VatDirection
  rate: number
  taxOut?: PerChart
  taxIn?: PerChart
  /** Tax on sales not yet paid (Ist-Versteuerung). */
  taxPending?: PerChart
  /** UStVA field of the base, and of the tax where the form asks for it separately. */
  kzBase?: string
  kzTax?: string
  kzIn?: string
  /** The tax is owed but not deductible: it becomes part of the cost. */
  noDeduct?: true
  /** Line type in the Zusammenfassende Meldung. */
  zm?: 'L' | 'S' | 'D'
}

const both = (skr03: string, skr04: string): PerChart => ({ skr03, skr04 })

const rules = {
  UST19: { label: 'Umsatzsteuer 19 %', direction: 'out', rate: 19, taxOut: both('1776', '3806'), taxPending: both('1766', '3816'), kzBase: '81' },
  UST7: { label: 'Umsatzsteuer 7 %', direction: 'out', rate: 7, taxOut: both('1771', '3801'), taxPending: both('1761', '3811'), kzBase: '86' },
  UST16: { label: 'Umsatzsteuer 16 %', direction: 'out', rate: 16, taxOut: both('1775', '3805'), taxPending: both('1765', '3815'), kzBase: '35', kzTax: '36' },
  UST5: { label: 'Umsatzsteuer 5 %', direction: 'out', rate: 5, taxOut: both('1773', '3803'), taxPending: both('1763', '3813'), kzBase: '35', kzTax: '36' },
  VST19: { label: 'Vorsteuer 19 %', direction: 'in', rate: 19, taxIn: both('1576', '1406'), kzIn: '66' },
  VST7: { label: 'Vorsteuer 7 %', direction: 'in', rate: 7, taxIn: both('1571', '1401'), kzIn: '66' },
  VST16: { label: 'Vorsteuer 16 %', direction: 'in', rate: 16, taxIn: both('1575', '1405'), kzIn: '66' },
  VST5: { label: 'Vorsteuer 5 %', direction: 'in', rate: 5, taxIn: both('1568', '1403'), kzIn: '66' },
  EUL: { label: 'Innergemeinschaftliche Lieferung', direction: 'none', rate: 0, kzBase: '41', zm: 'L' },
  DREI: { label: 'Dreiecksgeschäft, Lieferung des ersten Abnehmers', direction: 'none', rate: 0, kzBase: '42', zm: 'D' },
  DRITT: { label: 'Ausfuhr und andere steuerfreie Umsätze mit Vorsteuerabzug', direction: 'none', rate: 0, kzBase: '43' },
  SF: { label: 'Steuerfrei ohne Vorsteuerabzug', direction: 'none', rate: 0, kzBase: '48' },
  EUS: { label: 'Sonstige Leistung an EU-Unternehmer (§ 18b)', direction: 'none', rate: 0, kzBase: '21', zm: 'S' },
  RC13BAUS: { label: 'Umsatz, für den der Empfänger die Steuer schuldet (§ 13b)', direction: 'none', rate: 0, kzBase: '60' },
  NSTB: { label: 'Nicht steuerbarer Umsatz', direction: 'none', rate: 0, kzBase: '45' },
  OSS: { label: 'Fernverkauf über One-Stop-Shop', direction: 'none', rate: 0, kzBase: '45' },
  IOSS: { label: 'Fernverkauf aus einem Drittland über One-Stop-Shop (IOSS)', direction: 'none', rate: 0, kzBase: '45' },
  OSSN: { label: 'Leistung über One-Stop-Shop, Nicht-EU-Regelung', direction: 'none', rate: 0 },
  KU: { label: 'Kleinunternehmer (§ 19)', direction: 'none', rate: 0, kzBase: '48' },
  IGE19: { label: 'Innergemeinschaftlicher Erwerb 19 %', direction: 'both', rate: 19, taxOut: both('1774', '3804'), taxIn: both('1574', '1404'), kzBase: '89', kzIn: '61' },
  IGE7: { label: 'Innergemeinschaftlicher Erwerb 7 %', direction: 'both', rate: 7, taxOut: both('1772', '3802'), taxIn: both('1572', '1402'), kzBase: '93', kzIn: '61' },
  RC13BEU19: { label: '§ 13b sonstige Leistung aus der EU 19 %', direction: 'both', rate: 19, taxOut: both('1787', '3837'), taxIn: both('1577', '1407'), kzBase: '46', kzTax: '47', kzIn: '67' },
  RC13BEU7: { label: '§ 13b sonstige Leistung aus der EU 7 %', direction: 'both', rate: 7, taxOut: both('1785', '3835'), taxIn: both('1578', '1408'), kzBase: '46', kzTax: '47', kzIn: '67' },
  RC13B19: { label: '§ 13b andere Leistungen 19 %', direction: 'both', rate: 19, taxOut: both('1787', '3837'), taxIn: both('1577', '1407'), kzBase: '84', kzTax: '85', kzIn: '67' },
  RC13B7: { label: '§ 13b andere Leistungen 7 %', direction: 'both', rate: 7, taxOut: both('1785', '3835'), taxIn: both('1578', '1408'), kzBase: '84', kzTax: '85', kzIn: '67' },
  RC13BGR19: { label: '§ 13b Umsätze nach dem Grunderwerbsteuergesetz 19 %', direction: 'both', rate: 19, taxOut: both('1787', '3837'), taxIn: both('1577', '1407'), kzBase: '73', kzTax: '74', kzIn: '67' },
  RC13B16: { label: '§ 13b andere Leistungen 16 %', direction: 'both', rate: 16, taxOut: both('1785', '3838'), taxIn: both('1579', '1409'), kzBase: '84', kzTax: '85', kzIn: '67' },
  RC13B19NV: { label: '§ 13b andere Leistungen 19 %, ohne Vorsteuerabzug', direction: 'both', rate: 19, taxOut: both('1787', '3837'), kzBase: '84', kzTax: '85', noDeduct: true },
  RC13B7NV: { label: '§ 13b andere Leistungen 7 %, ohne Vorsteuerabzug', direction: 'both', rate: 7, taxOut: both('1785', '3835'), kzBase: '84', kzTax: '85', noDeduct: true },
  RC13B16NV: { label: '§ 13b andere Leistungen 16 %, ohne Vorsteuerabzug', direction: 'both', rate: 16, taxOut: both('1785', '3838'), kzBase: '84', kzTax: '85', noDeduct: true },
  RC13BEU19NV: { label: '§ 13b Leistung aus der EU 19 %, ohne Vorsteuerabzug', direction: 'both', rate: 19, taxOut: both('1787', '3837'), kzBase: '46', kzTax: '47', noDeduct: true },
  RC13BEU7NV: { label: '§ 13b Leistung aus der EU 7 %, ohne Vorsteuerabzug', direction: 'both', rate: 7, taxOut: both('1785', '3835'), kzBase: '46', kzTax: '47', noDeduct: true },
  IGE19NV: { label: 'Innergemeinschaftlicher Erwerb 19 %, ohne Vorsteuerabzug', direction: 'both', rate: 19, taxOut: both('1779', '3809'), kzBase: '89', noDeduct: true },
  IGE7NV: { label: 'Innergemeinschaftlicher Erwerb 7 %, ohne Vorsteuerabzug', direction: 'both', rate: 7, taxOut: both('1779', '3809'), kzBase: '93', noDeduct: true },
  IGE16: { label: 'Innergemeinschaftlicher Erwerb 16 %', direction: 'both', rate: 16, taxOut: both('1786', '3802'), taxIn: both('1589', '1402'), kzBase: '95', kzTax: '98', kzIn: '61' },
  IGE5: { label: 'Innergemeinschaftlicher Erwerb 5 %', direction: 'both', rate: 5, taxOut: both('1772', '3802'), taxIn: both('1572', '1402'), kzBase: '95', kzTax: '98', kzIn: '61' },
  IGE0: { label: 'Steuerfreier innergemeinschaftlicher Erwerb', direction: 'both', rate: 0, kzBase: '91' },
  IGENF: { label: 'Innergemeinschaftlicher Erwerb neuer Fahrzeuge', direction: 'both', rate: 19, taxOut: both('1784', '3834'), taxIn: both('1584', '1432'), kzBase: '94', kzTax: '96', kzIn: '61' },
  LAG19: { label: 'Auslagerung aus einem Umsatzsteuerlager 19 %', direction: 'both', rate: 19, taxOut: both('1769', '3839'), taxIn: both('1585', '1431'), kzTax: '69', kzIn: '66' },
  LAG7: { label: 'Auslagerung aus einem Umsatzsteuerlager 7 %', direction: 'both', rate: 7, taxOut: both('1769', '3839'), taxIn: both('1585', '1431'), kzTax: '69', kzIn: '66' },
  DREI2: { label: 'Dreiecksgeschäft, Erwerb des letzten Abnehmers 19 %', direction: 'both', rate: 19, taxOut: both('1794', '3819'), taxIn: both('1573', '1436'), kzTax: '69', kzIn: '66' },
  EULNF: { label: 'Lieferung neuer Fahrzeuge an Abnehmer ohne USt-IdNr.', direction: 'none', rate: 0, kzBase: '44' },
  UST0PV: { label: 'Nullsteuersatz (§ 12 Abs. 3)', direction: 'none', rate: 0, kzBase: '87' },
  UST19EU: { label: 'Im Inland steuerpflichtige EU-Lieferung 19 %', direction: 'out', rate: 19, taxOut: both('1778', '3808'), taxPending: both('1766', '3816'), kzBase: '81' },
  UST7EU: { label: 'Im Inland steuerpflichtige EU-Lieferung 7 %', direction: 'out', rate: 7, taxOut: both('1777', '3807'), taxPending: both('1761', '3811'), kzBase: '86' },
  LUF: { label: 'Land- und Forstwirtschaft (§ 24)', direction: 'none', rate: 0 },
} satisfies Record<string, Omit<VatRule, 'code'>>

export type VatCode = keyof typeof rules

export const vatRules = Object.fromEntries(Object.entries(rules).map(([code, rule]) => [code, { code, ...rule }])) as Record<VatCode, VatRule>

/** Sales with the tax of the customer's country, reported to the BZSt and not to the tax office. */
export const ossCodes = ['OSS', 'IOSS', 'OSSN'] as const satisfies VatCode[]
export const isOssCode = (code: VatCode | null | undefined): boolean => ossCodes.some((c) => c === code)

export const isVatCode = (value: string): value is VatCode => value in rules

/** Names used in the chart data that mean one of our rules. */
const aliases: Record<string, VatCode> = { UST16EU: 'UST16', UST5EU: 'UST5', DIFF19: 'UST19', UST0: 'DRITT', DREI1: 'DREI' }

/** Tax code of a chart account. § 13b accounts for EU services are told apart by their UStVA field 46. */
export function chartVatCode(auto: string | undefined, ustva: string | undefined): VatCode | undefined {
  if (!auto) return undefined
  const code = aliases[auto] ?? auto
  const eu = ustva === '46' ? code.replace(/^RC13B(?!EU|AUS)/, 'RC13BEU') : code
  return isVatCode(eu) ? eu : isVatCode(code) ? code : undefined
}
