import { useSearchParams } from 'wouter'
import { today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Tabs } from '../../kit/index.ts'

export type Detail = Out<'opos', 'account'>
export type DetailItem = Detail['items'][number]
export type Kind = 'customer' | 'supplier'

export const typeNames: Record<DetailItem['type'], string> = { invoice: 'Rechnung', credit: 'Gutschrift', payment: 'Zahlung', opening: 'Anfangsbestand' }
export const levelNames = ['keine Mahnung', 'erste Mahnung', 'zweite Mahnung', 'dritte Mahnung'] as const

/** End of the chosen month or year, but not in the future. */
export function useAsOf(): string {
  const { to, from } = usePeriod()
  const now = today()
  return to < now || from > now ? to : now
}

export const Level = ({ level }: { level: number }) => (level > 0 ? <Badge tone={level >= 3 ? 'bad' : 'warn'}>Mahnstufe {level}</Badge> : null)

export const query = (values: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(values).flatMap(([k, v]) => (v === undefined || v === '' ? [] : [[k, String(v)]]))).toString()

/** The two views of /op. */
export function OpenItemsTabs({ value }: { value: 'posten' | 'bestaetigungen' }) {
  const [, setParams] = useSearchParams()
  const letters = api.opos.confirmations.use({ clientId: useClient().id }).data
  return <Tabs value={value} onChange={(v) => setParams(v === 'posten' ? {} : { ansicht: v }, { replace: true })} items={[{ value: 'posten', label: 'Posten' }, { value: 'bestaetigungen', label: 'Saldenbestätigungen', count: letters?.length }]} />
}
