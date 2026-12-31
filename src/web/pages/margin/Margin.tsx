import { useSearchParams } from 'wouter'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Callout, Page, Tabs } from '../../kit/index.ts'
import { useVatYear } from '../vat/parts.tsx'
import { Goods } from './Goods.tsx'
import { Trips } from './Trips.tsx'

/** Tax out of the margin: goods bought from private persons (§ 25a UStG) and trips (§ 25 UStG). */
export default function Margin() {
  const client = useClient()
  const year = useVatYear()
  const [params, setParams] = useSearchParams()
  const tab = params.get('ansicht') === 'reisen' ? 'trips' : 'goods'
  const { data: check } = api.margin.check.use({ clientId: client.id, year })
  const difference = check ? check.books - check.register : 0
  return (
    <Page title={`Differenzbesteuerung ${year}`} hint="Umsatzsteuer nur auf Ihre Marge">
      {client.vatMethod === 'none' && <Callout title="Kleinunternehmer">Für diesen Mandanten fällt keine Umsatzsteuer an, also auch keine auf die Differenz (§ 19 UStG). Für die Grenze zählt der volle Verkaufspreis.</Callout>}
      <Tabs value={tab} onChange={(t: 'goods' | 'trips') => setParams(t === 'trips' ? { ansicht: 'reisen' } : {}, { replace: true })} items={[{ value: 'goods', label: 'Waren (§ 25a UStG)' }, { value: 'trips', label: 'Reisen (§ 25 UStG)' }]} />
      {check && Math.abs(difference) > 5 && <Callout tone="warn" title={`Auf ${check.account} stehen ${formatEuro(difference)} ${difference > 0 ? 'mehr' : 'weniger'} als hier`}>Brutto gerechnet, mit den Anzahlungen auf Reisen. Meist wurde auf dem Konto von Hand gebucht. <a className="text-accent" href={`/konten/${check.account}`}>Konto {check.account} ansehen</a></Callout>}
      {tab === 'goods' ? <Goods year={year} /> : <Trips year={year} />}
    </Page>
  )
}
