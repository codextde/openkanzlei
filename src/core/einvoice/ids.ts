import { compactNumber } from '../checks.ts'

/** Remainder modulo 97 with letters counted as A = 10 … Z = 35 (ISO 7064). */
function mod97(value: string): number {
  let rest = 0
  for (const char of value) rest = Number(`${rest}${Number.parseInt(char, 36)}`) % 97
  return rest
}

export const cleanIban = (iban: string): string => iban.replace(/[^0-9a-z]/gi, '').toUpperCase()
const sepa = new Set('AD AT BE BG CH CY CZ DE DK EE ES FI FR GB GI GR HR HU IE IS IT LI LT LU LV MC MT NL NO PL PT RO SE SI SK SM VA'.split(' '))
export const isSepaIban = (iban: string): boolean => sepa.has(cleanIban(iban).slice(0, 2))

/** Upper case without blanks and punctuation; Greek numbers get their proper prefix EL. */
export const cleanVatId = (vatId: string): string => compactNumber(vatId).replace(/^GR(?=\d)/, 'EL')

export const cleanLeitwegId = (value: string): string => value.replace(/\s/g, '').toUpperCase()
export const looksLikeLeitwegId = (value: string): boolean => /^\d{2,12}(-[A-Z0-9]{1,30})?-\d{2}$/.test(cleanLeitwegId(value))
export const isLeitwegId = (value: string): boolean => looksLikeLeitwegId(value) && mod97(cleanLeitwegId(value).replaceAll('-', '')) === 1

export function isCreditorId(value: string): boolean {
  const id = compactNumber(value)
  return /^[A-Z]{2}\d{2}[A-Z0-9]{3}[A-Z0-9]{1,28}$/.test(id) && mod97(id.slice(7) + id.slice(0, 4)) === 1
}

/** German tax number, printed by the tax office (10 or 11 digits) or in the federal form (13 digits). */
export const isTaxNumber = (value: string): boolean => [10, 11, 13].includes(value.replace(/\D/g, '').length)
export const isEmail = (value: string): boolean => /^[^@\s]+@([^@.\s]+\.)+[^@.\s]+$/.test(value.trim())

/** Country codes of the EN 16931 code list. */
const countryCodes = new Set((
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BL BJ BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF ' +
  'CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH ' +
  'GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW ' +
  'KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG ' +
  'NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN ' +
  'SO SR ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' '))
export const isCountry = (code: string): boolean => countryCodes.has(code)

/** EU members other than Germany; XI is Northern Ireland, which counts for goods only. */
export const euCountries = 'AT BE BG CY CZ DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK'.split(' ')
