import type { ChartName } from '../../ledger/types.ts'

/** What an amount is for; each has an account in the settings of the client. */
export const roles = {
  lodging: 'Übernachtung 7 %',
  food7: 'Speisen im Haus 7 %',
  food19: 'Speisen im Haus 19 % (bis 2025)',
  away: 'Speisen zum Mitnehmen 7 %',
  drinks: 'Getränke 19 %',
  breakfast7: 'Frühstück 7 %',
  breakfast19: 'Frühstück 19 %',
  service: 'Weitere Leistungen 19 %',
} as const
export type Role = keyof typeof roles
export type RoleAccounts = Record<Role, string>

export const roleAccounts: Record<ChartName, RoleAccounts> = {
  skr03: { lodging: '5900', food7: '5901', food19: '5902', away: '5903', drinks: '5904', breakfast7: '5905', breakfast19: '5906', service: '5907' },
  skr04: { lodging: '8450', food7: '8451', food19: '8452', away: '8453', drinks: '8454', breakfast7: '8455', breakfast19: '8456', service: '8457' },
}
export const isFood = (r: Role): boolean => r === 'food7' || r === 'food19' || r === 'away' || r === 'breakfast7'
export const isDrinks = (r: Role): boolean => r === 'drinks' || r === 'breakfast19'

export const goodsAccounts: Record<ChartName, { food: string[]; drinks: string[] }> = {
  skr03: { food: ['5950', '5951', '3300'], drinks: ['5952', '5953', '3400'] },
  skr04: { food: ['8480', '8481', '5300'], drinks: ['8482', '8483', '5400'] },
}
export const otherAccounts = {
  skr03: { cityTax: '5970', cityTaxCost: '5965', money: '1000', staffCost: '4152', staff7: '8591', staff19: '8595', private: '1880', own7: '8915', own19: '8910' },
  skr04: { cityTax: '8500', cityTaxCost: '8495', money: '1600', staffCost: '6072', staff7: '4941', staff19: '4945', private: '2130', own7: '4610', own19: '4620' },
} as const
