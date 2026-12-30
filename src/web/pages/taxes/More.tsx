import { type ComponentType, type LazyExoticComponent, Suspense } from 'react'
import { useCan, useClient } from '../../context.tsx'
import { Page, Spinner, Tabs } from '../../kit/index.ts'
import { useParam } from './shared.tsx'

export interface TaxTab {
  id: string
  title: string
  order: number
  /** For whom it makes sense; everybody when missing. */
  when?: (client: ReturnType<typeof useClient>) => boolean
  component: LazyExoticComponent<ComponentType>
}
const tabs = Object.values(import.meta.glob<{ tab: TaxTab }>('../*/taxTab.ts', { eager: true })).map((m) => m.tab).sort((a, b) => a.order - b.order)

/** Taxes that come up now and then, each on a tab of its own module. */
export default function More() {
  const client = useClient()
  const open = tabs.filter((t) => !t.when || t.when(client))
  const [view, setView] = useParam<string>('ansicht', open[0]?.id ?? '')
  const mayRead = useCan('steuern:read')
  const View = (open.find((t) => t.id === view) ?? open[0])?.component
  if (!View || !mayRead) return null
  return (
    <Page title="Weitere Steuern">
      <Tabs value={view} onChange={setView} items={open.map((t) => ({ value: t.id, label: t.title }))} />
      <Suspense fallback={<Spinner />}><View /></Suspense>
    </Page>
  )
}
