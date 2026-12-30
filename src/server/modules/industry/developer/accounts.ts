import type { Client } from '../../../module.ts'
import { packAccount } from '../store.ts'

const numbers = {
  land: { skr03: '6450', skr04: '8750' },
  stock: { skr03: '6451', skr04: '8751' },
  finished: { skr03: '6452', skr04: '8752' },
  change: { skr03: '6453', skr04: '8753' },
  provision: { skr03: '6454', skr04: '8754' },
  provisionCost: { skr03: '6455', skr04: '8755' },
  claim: { skr03: '6456', skr04: '8756' },
} as const
export const devAccount = (client: Pick<Client, 'chart' | 'accountLength'>, key: keyof typeof numbers): string => packAccount(client, numbers[key])
