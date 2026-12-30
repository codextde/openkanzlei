import { useState } from 'react'
import { ClipboardCheck, FileText, MoreHorizontal, Trash2 } from 'lucide-react'
import { type Purpose, purposes } from '~/core/audit/programme.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Field, Menu, Page, Select, Spinner, Tabs } from '../../kit/index.ts'
import { CorrectionsTab } from './CorrectionsTab.tsx'
import { FinishTab } from './FinishTab.tsx'
import { PlanTab } from './PlanTab.tsx'
import { ProgrammeTab } from './ProgrammeTab.tsx'
import { RequestsTab } from './RequestsTab.tsx'
import { SamplesTab } from './SamplesTab.tsx'

export type FileData = NonNullable<Out<'audit', 'file'>>
export interface TabProps {
  file: FileData
  /** May change it: right, and not finished. */
  edit: boolean
}
type Tab = 'plan' | 'programme' | 'samples' | 'requests' | 'corrections' | 'finish'

export default function AuditPage() {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('beratung:write')
  const { data: file, error, isPending } = api.audit.file.use({ clientId: client.id, fiscalYearId: year.id }, { keepPrevious: false })
  const [tab, setTab] = useState<Tab>('plan')
  const adapt = api.audit.savePlan.useMutation({ success: 'Programm angepasst' })
  const remove = api.audit.removeFile.useMutation({ success: 'Prüfung gelöscht' })
  const drop = async () => {
    if (file && (await confirm({ title: `Prüfung ${year.name} löschen?`, text: 'Planung, Vermerke und Stichproben sind danach weg.', action: 'Löschen', danger: true }))) remove.mutate({ clientId: client.id, id: file.id })
  }
  if (!file) return <Page title="Abschlussprüfung" hint={`Wirtschaftsjahr ${year.name}`}>{error ? <Callout tone="bad">{error.message}</Callout> : isPending ? <Spinner /> : <Start />}</Page>
  const edit = mayWrite && !file.finishedAt
  const steps = file.positions.flatMap((p) => p.steps).filter((s) => s.state === 'open').length
  return (
    <Page title={<span className="flex items-center gap-2.5">Abschlussprüfung {file.finishedAt && <Badge tone="good">Abgeschlossen</Badge>}</span>} hint={`Wirtschaftsjahr ${year.name}, ${purposes[file.plan.purpose]}`} actions={(
      <>
        <Button icon={FileText} href={fileUrl(`audit/${client.id}/file/${year.id}`)}>{file.cooperative ? 'Arbeitspapiere' : file.finishedAt ? 'Bericht' : 'Bericht im Entwurf'}</Button>
        {edit && <Menu trigger={(p) => <Button icon={MoreHorizontal} aria-label="Weitere Aktionen" {...p} />} items={[{ label: 'Prüfung löschen', icon: Trash2, danger: true, onSelect: () => void drop() }]} />}
      </>
    )}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'plan', label: 'Planung' }, { value: 'programme', label: 'Programm', count: steps }, { value: 'samples', label: 'Stichproben', count: file.samples.length }, { value: 'requests', label: 'Bestätigungen', count: file.requests.length }, { value: 'corrections', label: 'Korrekturen', count: file.corrections.length }, { value: 'finish', label: 'Abschluss' }]} />
      {file.stale && <Callout tone="warn" title="Programm passt nicht mehr zum Umfang der Prüfung" actions={edit && <Button size="sm" busy={adapt.isPending} onClick={() => adapt.mutate({ clientId: client.id, id: file.id, plan: { purpose: file.plan.purpose } })}>Programm anpassen</Button>}>Buchungen, Stammdaten oder das hinterlegte Recht haben sich geändert. Was schon bearbeitet ist, bleibt stehen.</Callout>}
      {tab === 'plan' ? <PlanTab file={file} edit={edit} /> : tab === 'programme' ? <ProgrammeTab file={file} edit={edit} /> : tab === 'samples' ? <SamplesTab file={file} edit={edit} /> : tab === 'requests' ? <RequestsTab file={file} edit={edit} /> : tab === 'corrections' ? <CorrectionsTab file={file} edit={edit} /> : <FinishTab file={file} edit={edit} />}
    </Page>
  )
}

function Start() {
  const client = useClient()
  const { year } = usePeriod()
  const me = useMe()
  const mayWrite = useCan('beratung:write')
  const [purpose, setPurpose] = useState<Purpose>('plausibility')
  const start = api.audit.startFile.useMutation()
  return (
    <Card>
      <Empty icon={ClipboardCheck} title={`Noch keine Prüfung für ${year.name}`}>
        Aus den Salden entsteht ein Vorschlag für Wesentlichkeit, Risiken und Prüfungsschritte. Alles lässt sich danach ändern.
      </Empty>
      {mayWrite && (
        <div className="grid gap-3 max-w-[340px] mx-auto pb-10 -mt-6">
          <Field label="Zweck"><Select value={purpose} onChange={setPurpose} options={(Object.keys(purposes) as Purpose[]).map((p) => ({ value: p, label: purposes[p] }))} /></Field>
          {purpose === 'statutory' && <Callout tone="warn">{client.legalForm === 'eg' ? 'Die Pflichtprüfung einer Genossenschaft führt der Prüfungsverband durch, dem sie angehört (§§ 54, 55 GenG).' : 'Gesetzliche Prüfungen dürfen nur Wirtschaftsprüfer durchführen, bei mittelgroßen GmbH auch vereidigte Buchprüfer (§ 319 Abs. 1 HGB).'}</Callout>}
          <Button look="primary" busy={start.isPending} onClick={() => start.mutate({ clientId: client.id, fiscalYearId: year.id, purpose })}>Prüfung anlegen</Button>
          <p className="text-sm text-muted text-center">Verantwortlich: {me.name}</p>
        </div>
      )}
    </Card>
  )
}
