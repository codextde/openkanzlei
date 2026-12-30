import { isCountry } from '~/core/einvoice/ids.ts'
import { countryName } from '~/core/payroll/abroadKinds.ts'

const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
export const countryOptions = Object.fromEntries(
  letters.flatMap((a) => letters.map((b) => a + b)).filter((c) => c !== 'DE' && isCountry(c) && countryName(c) !== c).map((c) => [c, countryName(c)] as const).sort((a, b) => a[1].localeCompare(b[1], 'de')),
)
