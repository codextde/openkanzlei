import { Suspense } from 'react'
import { useSearchParams } from 'wouter'
import type { PackId } from '~/core/industry/types.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Page, Segmented, Spinner, Tabs } from '../../kit/index.ts'
import { Choose, Setup } from './Setup.tsx'
import { packTabs } from './tabs.ts'

const setup = 'einrichtung'
const choose = 'pakete'

export default function IndustryPage() {
  const client = useClient()
  const period = usePeriod()
  const [params, setParams] = useSearchParams()
  const { data } = api.industry.packs.use({ clientId: client.id })
  if (!data) return <Page title="Branche"><Spinner /></Page>
  const active = data.filter((p) => p.active)
  const asked = params.get('paket')
  const pack = asked === choose ? undefined : (active.find((p) => p.id === asked) ?? active[0])
  const open = (next: Record<string, string>) => setParams(new URLSearchParams(next), { replace: true })
  if (!pack) return <Page title="Branche" hint="Konten, Auswertungen, Prüfungen und Formulare für besondere Branchen"><Choose packs={data} onOpen={(id) => open({ paket: id })} /></Page>
  const tabs = packTabs[pack.id]
  const tab = tabs.find((t) => t.id === params.get('ansicht')) ?? (params.get('ansicht') === setup ? undefined : tabs[0])
  const View = tab?.component
  return (
    <Page
      title={pack.name} hint={period.label}
      actions={<Segmented label="Branchenpaket" value={pack.id as PackId | typeof choose} onChange={(id) => open({ paket: id })} items={[...(active.length > 1 ? active.map((p) => ({ value: p.id as PackId | typeof choose, label: p.name.split(' ')[0]! })) : [{ value: pack.id as PackId | typeof choose, label: 'Dieses Paket' }]), { value: choose, label: 'Alle Pakete' }]} />}
    >
      <Tabs value={tab?.id ?? setup} onChange={(id) => open({ paket: pack.id, ansicht: id })} items={[...tabs.map((t) => ({ value: t.id, label: t.label })), { value: setup, label: 'Konten und Sätze' }]} />
      {View ? <Suspense fallback={<Spinner />}><View /></Suspense> : <Setup pack={pack.id} />}
    </Page>
  )
}
