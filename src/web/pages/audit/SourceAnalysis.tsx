import { type ReactNode, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, confirm, Page, Spinner, Tabs } from '../../kit/index.ts'
import { DigitsTab } from './DigitsTab.tsx'
import { FindingsTab } from './FindingsTab.tsx'
import { count } from './shared.tsx'

/** Books of another program: read in under "Import und Export", looked at here, never booked. */
export function SourceAnalysis({ source, picker, onGone }: { source: Out<'audit', 'sources'>[number]; picker: ReactNode; onGone: () => void }) {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const [tab, setTab] = useState<'findings' | 'digits'>('findings')
  const { data, error } = api.audit.source.use({ clientId: client.id, id: source.id }, { keepPrevious: false })
  const remove = api.audit.removeSource.useMutation({ success: 'Daten gelöscht', onSuccess: onGone })
  const drop = async () => {
    if (await confirm({ title: 'Diese Daten löschen?', text: 'Die Auswertung und Ihre Vermerke dazu verschwinden. Die Buchführung bleibt, wie sie ist.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: source.id })
  }
  return (
    <Page title="Datenanalyse" hint={`${[source.supplier, source.name].filter(Boolean).join(', ')}, ${formatDate(source.start)} bis ${formatDate(source.end)}: ${count(source.entries, 'Buchung', 'Buchungen')}`}
      actions={<>{picker}{mayWrite && <Button icon={Trash2} busy={remove.isPending} onClick={() => void drop()}>Löschen</Button>}</>}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'findings', label: 'Auffälligkeiten', count: data?.findings.filter((f) => f.status === 'open').length }, { value: 'digits', label: 'Ziffern' }]} />
      {source.skipped > 0 && <Callout tone="warn">{count(source.skipped, 'Zeile war', 'Zeilen waren')} nicht lesbar und {source.skipped === 1 ? 'fehlt' : 'fehlen'} in der Auswertung.</Callout>}
      {tab === 'digits' ? <DigitsTab sourceId={source.id} /> : error ? <Callout tone="bad">{error.message}</Callout> : !data ? <Spinner /> : <FindingsTab data={data} source />}
      {tab === 'findings' && <p className="text-sm text-muted">Diese Daten stammen aus einem anderen Programm und sind nicht gebucht. Wer wann gebucht hat und ob ein Beleg da ist, steht nicht in ihnen und wird deshalb nicht geprüft.</p>}
    </Page>
  )
}
