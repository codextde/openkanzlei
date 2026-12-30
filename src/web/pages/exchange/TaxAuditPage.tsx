import { useState } from 'react'
import { Copy, Download, Link2, LogOut, MoreHorizontal, UserPlus } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import type { AuditArea } from '~/server/modules/exchange/auditTables.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Menu, Page, Switch, Table, TextInput, toast } from '../../kit/index.ts'
import { ExportList } from './ExportTab.tsx'
import { Notes, startDownload } from './shared.tsx'

const areas: Record<AuditArea, string> = { books: 'Buchungen, Konten und Salden', partners: 'Debitoren und Kreditoren', items: 'Offene Posten', assets: 'Anlagen', cash: 'Kassenbuch', documents: 'Belegliste', payroll: 'Lohnabrechnungen und Lohnkonten (DLS)', log: 'Änderungsprotokoll' }

export default function TaxAuditPage() {
  const mayPayroll = useCan('lohn:read')
  return (
    <Page title="Betriebsprüfung" hint="Daten und Zugriff für das Finanzamt nach § 147 Abs. 6 AO">
      <PackageCard />
      {mayPayroll && <WageTaxCard />}
      <ExportList kinds={['z3']} title="Bisherige Pakete" />
      {mayPayroll && <Card title="Prüfung der Rentenversicherung (euBP)" actions={<Button href="/lohn-auswertungen?ansicht=pruefung">Öffnen</Button>}><p className="text-muted">Lohn und Buchführung in den Dateien der Rentenversicherung, die Buchführung auch für Mandanten ohne Lohn in diesem Programm.</p></Card>}
      <Auditors />
    </Page>
  )
}

function PackageCard() {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const mayPayroll = useCan('lohn:read')
  const [chosen, setChosen] = useState<AuditArea[]>(['books', 'partners', 'items', 'assets', 'cash', 'documents', 'log'])
  const [files, setFiles] = useState(false)
  const input = { clientId: client.id, fiscalYearId: period.year.id, from: period.from, to: period.to, areas: chosen, files }
  const plan = api.exchange.auditPreview.use(chosen.length > 0 && input)
  const run = api.exchange.runAudit.useMutation({ success: 'Das Paket ist fertig', onSuccess: (r) => startDownload(fileUrl(`exchange/${client.id}/export/${r.id}`)) })
  const bad = plan.data?.notes.some((n) => n.level === 'bad')
  return (
    <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] items-start">
      <Card title="Datenüberlassung (Z3)">
        <div className="grid gap-3">
          <p className="text-muted">Zeitraum: {formatDate(period.from)} bis {formatDate(period.to)}. Ändern oben in der Leiste.</p>
          <div>{(Object.keys(areas) as AuditArea[]).filter((a) => a !== 'payroll' || mayPayroll).map((a) => <Checkbox key={a} label={areas[a]} checked={chosen.includes(a)} onChange={(on) => setChosen(on ? [...chosen, a] : chosen.filter((x) => x !== a))} />)}</div>
          <Switch label="Belege als Dateien beilegen" checked={files} onChange={setFiles} />
          {mayWrite && <Button look="primary" icon={Download} busy={run.isPending} disabled={!plan.data?.tables.length || bad} onClick={() => run.mutate(input)}>Paket erstellen</Button>}
        </div>
      </Card>
      <Card title="Inhalt">
        <div className="grid gap-3">
          {plan.error ? <Callout tone="warn">{plan.error.message}</Callout> : <Notes notes={plan.data?.notes ?? []} />}
          <div className="-mx-4 border-t border-line">
            <Table rows={chosen.length ? plan.data?.tables : []} rowKey={(t) => t.file} empty={<Empty title="Keine Daten gewählt" />} columns={[
              { key: 'name', label: 'Tabelle', render: (t) => <><div>{t.name}</div><div className="text-sm text-muted">{t.about}</div></> },
              { key: 'rows', label: 'Zeilen', type: 'number', width: 90 },
            ]} />
          </div>
          <p className="text-sm text-muted">Das ZIP enthält CSV-Tabellen und eine index.xml nach dem Beschreibungsstandard der Finanzverwaltung. Prüfprogramme wie IDEA lesen es ohne weitere Angaben ein.</p>
        </div>
      </Card>
    </div>
  )
}

/** Digitale LohnSchnittstelle on its own: the wage tax audit looks at whole calendar years. */
function WageTaxCard() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const years = api.exchange.dlsYears.use({ clientId: client.id })
  const [picked, setPicked] = useState<number[] | null>(null)
  const chosen = picked ?? years.data?.slice(0, 1) ?? []
  const plan = api.exchange.dlsPreview.use(chosen.length > 0 && { clientId: client.id, years: chosen })
  const run = api.exchange.runDls.useMutation({ success: 'Die Lohndaten sind fertig', onSuccess: (r) => startDownload(fileUrl(`exchange/${client.id}/export/${r.id}`)) })
  if (years.data?.length === 0) return null
  const names = [...new Set(plan.data?.flatMap((p) => p.tables.map((t) => t.name)))]
  return (
    <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] items-start">
      <Card title="Lohnsteuer-Außenprüfung (DLS)">
        <div className="grid gap-3">
          <p className="text-muted">Lohnkonten ganzer Kalenderjahre nach der Digitalen LohnSchnittstelle.</p>
          <div>{years.data?.map((y) => <Checkbox key={y} label={String(y)} checked={chosen.includes(y)} onChange={(on) => setPicked(on ? [...chosen, y] : chosen.filter((x) => x !== y))} />)}</div>
          {mayWrite && <Button icon={Download} busy={run.isPending} disabled={!chosen.length || !plan.data?.length} onClick={() => run.mutate({ clientId: client.id, years: chosen })}>Lohndaten erstellen</Button>}
        </div>
      </Card>
      <Card title="Inhalt">
        <div className="grid gap-3">
          <Notes notes={plan.data?.flatMap((p) => p.notes) ?? []} />
          <div className="-mx-4 border-t border-line">
            <Table rows={chosen.length ? names : []} rowKey={(n) => n} empty={<Empty title="Kein Jahr gewählt" />} columns={[
              { key: 'name', label: 'Tabelle', render: (n) => n },
              ...(plan.data ?? []).map((p) => ({ key: String(p.year), label: String(p.year), type: 'number' as const, width: 90, render: (n: string) => (p.tables.find((t) => t.name === n)?.rows ?? 0).toLocaleString('de-DE') })),
            ]} />
          </div>
          <p className="text-sm text-muted">Format des Bundeszentralamts für Steuern, Fassung 2027.1, je Jahr ein Ordner mit eigener index.xml (§ 41 Abs. 1 Satz 7 EStG). Korrekturen stehen mit dem Unterschied zur ersten Abrechnung darin.</p>
        </div>
      </Card>
    </div>
  )
}

type Auditor = Out<'exchange', 'auditors'>['rows'][number]
function Auditors() {
  const client = useClient()
  const { data } = api.exchange.auditors.use({ clientId: client.id })
  const [adding, setAdding] = useState(false)
  const [link, setLink] = useState<{ link: string; name: string } | null>(null)
  const end = api.exchange.endAuditor.useMutation({ success: 'Zugang beendet' })
  const renew = api.exchange.auditorLink.useMutation()
  const stop = async (a: Auditor) => {
    if (await confirm({ title: `Zugang von ${a.name} beenden?`, text: a.waiting ? 'Die Einladung gilt dann nicht mehr.' : 'Die Person ist sofort abgemeldet.', action: 'Beenden', danger: true })) end.mutate({ clientId: client.id, id: a.id, waiting: a.waiting })
  }
  return (
    <Card title="Zugang für die Prüfung (Z1)" flush actions={data?.canEdit && <Button icon={UserPlus} onClick={() => setAdding(true)}>Zugang anlegen</Button>}>
      <Table rows={data?.rows} rowKey={(a) => `${a.waiting}${a.id}`} empty={<p className="px-4 pb-4 text-muted">Eine Prüferin oder ein Prüfer meldet sich selbst an und liest Journal, Konten, Salden und Belege des Prüfungszeitraums. Ändern lässt sich mit diesem Zugang nichts, und er endet von selbst.</p>} columns={[
        { key: 'name', label: 'Person', render: (a) => <><div>{a.name}</div><div className="text-sm text-muted">{[a.office, a.email].filter(Boolean).join(', ')}</div></> },
        { key: 'start', label: 'Prüfungszeitraum', wide: true, render: (a) => `${formatDate(a.start)} bis ${formatDate(a.end)}` },
        { key: 'validUntil', label: 'Gilt bis', type: 'date', width: 110 },
        { key: 'visits', label: 'Genutzt', wide: true, render: (a) => (a.visits ? `an ${a.visits} ${a.visits === 1 ? 'Tag' : 'Tagen'}, ${a.downloads} ${a.downloads === 1 ? 'Beleg' : 'Belege'} geöffnet` : 'noch nicht') },
        { key: 'live', label: '', width: 160, render: (a) => (a.live ? <Badge tone={a.invited ? 'warn' : 'good'}>{a.waiting ? 'Noch nicht bestätigt' : a.invited ? 'Eingeladen' : 'Aktiv'}</Badge> : <Badge>Beendet</Badge>) },
        { key: 'menu', label: '', width: 50, render: (a) => a.live && data?.canEdit && (
          <Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label="Aktionen" {...p} />} items={[
            a.canLink && { label: 'Neuer Einladungslink', icon: Link2, onSelect: () => renew.mutate({ clientId: client.id, id: a.id, origin: location.origin }, { onSuccess: (r) => setLink({ link: r.link, name: a.name }) }) },
            { label: 'Zugang beenden', icon: LogOut, danger: true, onSelect: () => void stop(a) },
          ]} />
        ) },
      ]} />
      {adding && <AuditorDialog onClose={() => setAdding(false)} onLink={setLink} />}
      {link && <LinkDialog {...link} onClose={() => setLink(null)} />}
    </Card>
  )
}

function AuditorDialog({ onClose, onLink }: { onClose: () => void; onLink: (l: { link: string; name: string }) => void }) {
  const client = useClient()
  const years = client.fiscalYears
  const past = years.filter((y) => y.end < today())
  const [draft, setDraft] = useState({ name: '', email: '', office: '', start: (past.at(-1) ?? years.at(-1)!).start as string | null, end: (past[0] ?? years[0]!).end as string | null, validUntil: addDays(today(), 60) as string | null, documents: true })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const add = api.exchange.addAuditor.useMutation({
    onSuccess: (r) => (onClose(), r.link ? onLink({ link: r.link, name: draft.name }) : toast(r.waiting ? `Zu ${draft.email} gibt es schon einen Zugang. Ein Link ist per E-Mail dorthin unterwegs. Diese Prüfung öffnet sich, sobald die Person ihn benutzt hat.` : 'Der bestehende Zugang gilt jetzt auch für diese Prüfung.')),
    onError: (e) => (setError({ field: e.field, message: e.message }), Boolean(e.field)),
  })
  const set = <K extends keyof typeof draft>(key: K) => (value: (typeof draft)[K]) => setDraft({ ...draft, [key]: value })
  const fault = (field: string) => (error?.field === field ? error.message : undefined)
  const ready = draft.name.trim() && draft.email.trim() && draft.start && draft.end && draft.validUntil
  return (
    <Dialog open onClose={onClose} title="Zugang für die Prüfung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="auditor" disabled={!ready} busy={add.isPending}>Anlegen</Button></>}>
      <Form id="auditor" className="grid gap-3.5" onSubmit={() => ready && add.mutate({ clientId: client.id, ...draft, start: draft.start!, end: draft.end!, validFrom: today(), validUntil: draft.validUntil!, origin: location.origin })}>
        <Fields><Field label="Name" error={fault('name')}><TextInput value={draft.name} onChange={set('name')} /></Field><Field label="Finanzamt"><TextInput value={draft.office} onChange={set('office')} /></Field></Fields>
        <Field label="E-Mail" error={fault('email')} hint="Dient als Anmeldename"><TextInput type="email" value={draft.email} onChange={set('email')} /></Field>
        <Fields><Field label="Prüfungszeitraum von" error={fault('start')}><DateInput value={draft.start} onChange={set('start')} /></Field><Field label="bis" error={fault('end')}><DateInput value={draft.end} onChange={set('end')} /></Field></Fields>
        <Field label="Zugang endet am" error={fault('validUntil')} hint="Danach ist die Anmeldung gesperrt"><DateInput value={draft.validUntil} onChange={set('validUntil')} /></Field>
        <Switch label="Belege zu den Buchungen zeigen" hint="Verträge, Steuerakten und Lohn bleiben immer verborgen" checked={draft.documents} onChange={set('documents')} />
      </Form>
    </Dialog>
  )
}

const LinkDialog = ({ link, name, onClose }: { link: string; name: string; onClose: () => void }) => (
  <Dialog open onClose={onClose} title="Einladungslink" hint={`Für ${name}, gilt 14 Tage und nur einmal`} footer={<><Button onClick={onClose}>Schließen</Button><Button look="primary" icon={Copy} onClick={() => void navigator.clipboard.writeText(link).then(() => toast('Kopiert'))}>Kopieren</Button></>}>
    <TextInput readOnly value={link} onChange={() => {}} aria-label="Einladungslink" />
  </Dialog>
)
