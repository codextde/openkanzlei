import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { Callout } from '../../kit/index.ts'

/** What is left before the amount, and whether it is enough. */
export function FundsHint({ clientId, year, product, account, measure, amount }: { clientId: number; year: number; product: string; account: string; measure: string; amount: number }) {
  const ready = product.length >= 3 && account.length === 4
  const { data } = api.public.funds.use(ready ? { clientId, year, product, account, measure } : false)
  if (!ready || !data?.checked) return null
  if (!data.status || data.status === 'draft') return <Callout tone="warn">Der Haushalt {year} ist noch nicht beschlossen. Bitte prüfen Sie, ob die Ausgabe in der vorläufigen Haushaltsführung erlaubt ist.</Callout>
  const left = data.available - amount
  return <Callout tone={left < 0 ? 'bad' : 'good'} title={data.name}>{left < 0 ? `Verfügbar sind ${formatEuro(data.available)}, es fehlen ${formatEuro(-left)}.` : `Verfügbar sind ${formatEuro(data.available)}, danach bleiben ${formatEuro(left)}.`}</Callout>
}
