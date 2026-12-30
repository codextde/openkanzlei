import { useState } from 'react'
import { Download, MoreHorizontal, Undo2 } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Empty, Field, Fields, Form, Menu, Money, NumberInput, Spinner, Switch, Table } from '../../kit/index.ts'
import { count, dayOf, Notes, size, startDownload } from './shared.tsx'

type Content = 'bookings' | 'partners' | 'accounts' | 'terms' | 'recurring' | 'texts'
const contents: Record<Content, string> = { bookings: 'Buchungen', partners: 'Debitoren und Kreditoren', accounts: 'Kontenbeschriftungen', terms: 'Zahlungsbedingungen', recurring: 'Wiederkehrende Buchungen', texts: 'Buchungstexte' }

export function ExportTab() {
  const client = useClient()
  const { data } = api.exchange.settings.use({ clientId: client.id })
  if (!data) return <Spinner />
  return data.consultantUsed && data.clientNumber ? <Exports /> : <><FirstNumbers settings={data} /><ExportList kinds={['datev', 'documents']} /></>
}

/** Asked once, before the first file goes out: by these numbers the other program finds the books. */
function FirstNumbers({ settings }: { settings: Out<'exchange', 'settings'> }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [consultant, setConsultant] = useState(settings.consultantUsed)
  const [clientNumber, setClientNumber] = useState(settings.clientNumber)
  const { lock, vatTransfers } = settings
  const save = api.exchange.saveSettings.useMutation({ success: 'Gespeichert' })
  return (
    <Card title="Nummern beim Empfänger" className="max-w-[680px]">
      <Form className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, lock, vatTransfers, clientNumber, consultant: consultant === settings.consultantUsed ? settings.consultant : consultant })}>
        <p className="text-muted">Beide Nummern stehen in jeder Datei. Nach ihnen ordnet das andere Programm die Daten einem Mandanten zu. Fragen Sie den Empfänger, bevor Sie zum ersten Mal übergeben.</p>
        <Fields>
          <Field label="Beraternummer" hint={settings.consultantUsed ? 'Aus den Kanzleidaten' : <>Für alle Mandanten gilt sie, wenn sie in den <Link className="text-accent" href="~/verwaltung/kanzlei">Kanzleidaten</Link> steht</>}><NumberInput digits={0} value={consultant} disabled={!mayWrite} onChange={setConsultant} required /></Field>
          <Field label="Mandantennummer" hint={`Hier hat ${client.name} die Nummer ${client.number}`}><NumberInput digits={0} value={clientNumber} disabled={!mayWrite} onChange={setClientNumber} required /></Field>
        </Fields>
        {mayWrite && <div><Button type="submit" look="primary" busy={save.isPending} disabled={!consultant || !clientNumber}>Speichern</Button></div>}
      </Form>
    </Card>
  )
}

function Exports() {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [range, setRange] = useState<{ from: string; to: string } | null>(null)
  const [content, setContent] = useState<Content[]>(['bookings', 'partners', 'accounts', 'terms'])
  const [onlyNew, setOnlyNew] = useState(true)
  const inYear = range && range.from >= period.year.start && range.to <= period.year.end
  const { from, to } = inYear ? range : period
  const input = { clientId: client.id, fiscalYearId: period.year.id, from, to, content, onlyNew }
  const plan = api.exchange.exportPreview.use(content.length > 0 && to >= from && input)
  const run = api.exchange.runExport.useMutation({ success: (r) => `${r.name} ist fertig`, onSuccess: (r) => startDownload(fileUrl(`exchange/${client.id}/export/${r.id}`)) })
  const files = plan.data?.files ?? []
  const nothing = plan.data && files.length === 0
  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] items-start">
        <Card title="Auswahl">
          <div className="grid gap-4">
            <Fields>
              <Field label="Von"><DateInput value={from} reference={period.year.end} onChange={(d) => d && setRange({ from: d, to })} /></Field>
              <Field label="Bis"><DateInput value={to} reference={period.year.end} onChange={(d) => d && setRange({ from, to: d })} /></Field>
            </Fields>
            <div>{(Object.keys(contents) as Content[]).map((c) => <Checkbox key={c} label={contents[c]} checked={content.includes(c)} onChange={(on) => setContent(on ? [...content, c] : content.filter((x) => x !== c))} />)}</div>
            <Switch label="Nur Neues und Geändertes" hint="Was schon übergeben ist, bleibt weg" checked={onlyNew} onChange={setOnlyNew} />
            {mayWrite && <Button look="primary" icon={Download} busy={run.isPending} disabled={!files.length || Boolean(plan.error)} onClick={() => run.mutate(input)}>Übergabe erstellen</Button>}
          </div>
        </Card>
        <Card title="Vorschau" actions={plan.data && plan.data.skipped > 0 && <span className="text-sm text-muted">{count(plan.data.skipped, 'Buchung', 'Buchungen')} schon übergeben</span>}>
          <div className="grid gap-3">
            {plan.error ? <Callout tone="warn">{plan.error.message}</Callout> : content.length === 0 ? <p className="text-muted">Bitte wählen, was übergeben werden soll.</p> : nothing ? <Empty title="Nichts zu übergeben">{plan.data!.skipped ? 'Seit der letzten Übergabe hat sich nichts geändert.' : 'In diesem Zeitraum gibt es keine Daten.'}</Empty> : (
              <>
                <Notes notes={plan.data?.notes ?? []} />
                <div className="-mx-4 border-t border-line">
                  <Table rows={plan.data && files} rowKey={(f) => f.name} height={420} columns={[
                    { key: 'title', label: 'Inhalt', render: (f) => <><div>{f.title}</div><div className="text-sm text-faint break-all">{f.name}</div></> },
                    { key: 'kind', label: 'Kategorie', wide: true },
                    { key: 'rows', label: 'Zeilen', type: 'number', width: 80 },
                    { key: 'total', label: 'Summe Umsatz', type: 'money', width: 140, render: (f) => <Money cents={f.total} blankZero />, total: true },
                  ]} />
                </div>
              </>
            )}
          </div>
        </Card>
      </div>
      <DocumentsCard from={from} to={to} />
      <ExportList kinds={['datev', 'documents']} />
    </>
  )
}

function DocumentsCard({ from, to }: { from: string; to: string }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [onlyNew, setOnlyNew] = useState(true)
  const input = { clientId: client.id, from, to, onlyNew }
  const plan = api.exchange.documentsPreview.use(to >= from && input).data
  const run = api.exchange.runDocuments.useMutation({ success: (r) => (r.parts > 1 ? `Das Belegpaket hat ${r.parts} Teile, sie stehen in der Liste` : 'Das Belegpaket ist fertig'), onSuccess: (r) => r.parts === 1 && startDownload(fileUrl(`exchange/${client.id}/export/${r.id}?part=0`)) })
  return (
    <Card title="Belege" actions={mayWrite && <Button icon={Download} disabled={!plan?.documents} busy={run.isPending} onClick={() => run.mutate(input)}>Belege packen</Button>}>
      <div className="grid gap-3">
        <p className="text-muted">
          ZIP mit document.xml für die XML-Schnittstelle online, Rechnungen mit Buchungsvorschlag. Die Buchungen verweisen mit derselben Kennung auf den Beleg.
        </p>
        {plan && <p>{plan.documents ? `${count(plan.documents, 'Beleg', 'Belege')} (${size(plan.bytes)}), davon ${plan.proposals.toLocaleString('de-DE')} mit Buchungsvorschlag${plan.parts > 1 ? `, in ${plan.parts} Teilen` : ''}` : 'In diesem Zeitraum gibt es keine Belege, die noch zu übergeben sind.'}</p>}
        <Notes notes={plan?.notes ?? []} />
        <Checkbox label="Nur Belege, die noch nicht übergeben sind" checked={onlyNew} onChange={setOnlyNew} />
      </div>
    </Card>
  )
}

type Export = Out<'exchange', 'exports'>[number]
export function ExportList({ kinds, title = 'Bisherige Übergaben' }: { kinds: Export['kind'][]; title?: string }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const rows = api.exchange.exports.use({ clientId: client.id, kinds }).data
  const cancel = api.exchange.cancelExport.useMutation({ success: 'Diese Daten gelten wieder als nicht übergeben' })
  const url = (x: Export, part = 0) => fileUrl(`exchange/${client.id}/export/${x.id}?part=${part}`)
  const drop = async (x: Export) => {
    if (await confirm({ title: 'Übergabe verwerfen?', text: 'Für Dateien, die nie angekommen sind: Buchungen und Belege daraus gehen beim nächsten Mal wieder mit.', action: 'Verwerfen' })) cancel.mutate({ clientId: client.id, id: x.id })
  }
  if (!rows?.length) return null
  return (
    <Card title={title} flush>
      <Table rows={rows} rowKey={(x) => x.id} columns={[
        { key: 'createdAt', label: 'Erstellt', width: 110, render: (x) => dayOf(x.createdAt) },
        { key: 'name', label: 'Datei', render: (x) => <><div className="break-all">{x.name}</div><div className="text-sm text-muted">{formatDate(x.from)} bis {formatDate(x.to)}{x.onlyNew ? ', nur Neues' : ''}{x.by ? `, ${x.by}` : ''}</div></> },
        { key: 'count', label: 'Inhalt', type: 'number', width: 130, wide: true, render: (x) => (x.kind === 'documents' ? count(x.count, 'Beleg', 'Belege') : `${x.count.toLocaleString('de-DE')} Zeilen`) },
        { key: 'total', label: 'Summe', type: 'money', width: 130, wide: true, render: (x) => <Money cents={x.total} blankZero /> },
        { key: 'state', label: '', width: 110, wide: true, render: (x) => x.cancelledAt && <Badge>Verworfen</Badge> },
        { key: 'menu', label: '', width: 90, render: (x) => (
          <div className="flex justify-end gap-1">
            {(x.kind !== 'documents' || x.files.length === 1) && <Button look="quiet" size="sm" icon={Download} aria-label="Herunterladen" href={url(x)} />}
            {((mayWrite && !x.cancelledAt && x.kind !== 'z3') || x.files.length > 1) && (
              <Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label="Weitere Aktionen" {...p} />} items={[
                ...(x.kind === 'documents' && x.files.length > 1 ? x.files.map((f, i) => ({ label: `Teil ${i + 1} (${size(f.bytes ?? 0)})`, icon: Download, href: url(x, i) })) : []),
                mayWrite && !x.cancelledAt && x.kind !== 'z3' && { label: 'Verwerfen', icon: Undo2, onSelect: () => void drop(x) },
              ]} />
            )}
          </div>
        ) },
      ]} />
    </Card>
  )
}
