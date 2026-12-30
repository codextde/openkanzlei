import type { PeriodState } from '~/server/modules/vat/returns.ts'

const urgent: PeriodState[] = ['unclear', 'ready', 'changed', 'prepared']
/** The period chosen in the bar on top, then the one in view, otherwise the one with something to do. Preparing or handing in changes the states, so without `shown` the page would jump to another month. */
export const chooseItem = (items: { period: string; state: PeriodState }[], inBar: string | null, shown: string | null): string | null =>
  (items.find((i) => i.period === inBar) ??
    items.find((i) => i.period === shown) ??
    urgent.flatMap((s) => items.find((i) => i.state === s) ?? [])[0] ??
    items.findLast((i) => i.state !== 'none' && i.state !== 'open') ?? items[0])?.period ?? null
