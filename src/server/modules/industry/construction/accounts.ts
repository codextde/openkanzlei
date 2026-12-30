import type { Client } from '../../../module.ts'
import { packAccount } from '../store.ts'

const numbers = {
  customerPerformance: { skr03: '6400', skr04: '8700' },
  customerWarranty: { skr03: '6401', skr04: '8701' },
  supplierPerformance: { skr03: '6405', skr04: '8705' },
  supplierWarranty: { skr03: '6406', skr04: '8706' },
  stock: { skr03: '6410', skr04: '8710' },
  stockChange: { skr03: '6411', skr04: '8711' },
  provision: { skr03: '6415', skr04: '8715' },
  provisionCost: { skr03: '6416', skr04: '8716' },
} as const
export const buildAccount = (client: Pick<Client, 'chart' | 'accountLength'>, key: keyof typeof numbers): string => packAccount(client, numbers[key])
