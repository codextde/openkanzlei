import { Eye, FileText, Send } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Checkbox, Dialog, Empty, Field, Form, Menu, Page, Segmented, Select, Spinner, Table, Tabs, TextArea, TextInput } from '../../kit/index.ts'
import { Declaration } from './Declaration.tsx'
import { Notes, type NoteKind } from './Notes.tsx'
import { ClosedBadge, Hint, useYear } from './parts.tsx'

type Data = Out<'closing', 'report'>
type VersionKind = 'accounts' | 'bank' | 'declaration'
type Tab = 'parts' | NoteKind

/** The printed accounts: which parts, their texts, and every version that left the house. */
export default function Report() {
  const { key, year, open, books } = useYear()
  const [tab, setTab] = useState<Tab>('parts')
  const [creating, setCreating] = useState(false)
  const { data, error } = api.closing.report.use(key)
  if (error) return <Page title="Bericht"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  const on = (part: string) => data.parts.some((p) => p.key === part && p.on)
  const tabs: { value: Tab; label: string }[] = [
    { value: 'parts', label: 'Zusammenstellung' }, ...(on('anhang') ? [{ value: 'anhang' as const, label: 'Anhang' }] : []), ...(on('unterBilanz') ? [{ value: 'unterBilanz' as const, label: 'Angaben unter der Bilanz' }] : []), ...(on('anlage') ? [{ value: 'anlage' as const, label: 'Anlage zur Bilanz' }] : []),
    ...(books ? [{ value: 'bericht' as const, label: 'Erstellungsbericht' }] : []), ...(on('lage') ? [{ value: 'lage' as const, label: 'Lagebericht' }] : []), ...(on('bescheinigung') && books ? [{ value: 'bescheinigung' as const, label: 'Bescheinigung' }] : []), { value: 'erklaerung', label: 'Vollständigkeitserklärung' },
  ]
  const preview = (kind: VersionKind) => fileUrl(`closing/${key.clientId}/${key.fiscalYearId}/pdf/${kind}`)
  return (
    <Page title={<>{books ? 'Bericht und Anhang' : 'Gewinnermittlung'} {year.name} {!open && <ClosedBadge />}</>}
      actions={<>
        <Menu trigger={(p) => <Button icon={Eye} {...p}>Vorschau</Button>} items={[{ label: books ? 'Jahresabschluss' : 'Gewinnermittlung', href: preview('accounts') }, { label: 'Fassung für die Bank', href: preview('bank') }, { label: 'Vollständigkeitserklärung', href: preview('declaration') }]} />
        <Button look="primary" onClick={() => setCreating(true)}>Fassung erstellen</Button>
      </>}>
      <Tabs value={tab} onChange={setTab} items={tabs} />
      {tab === 'erklaerung' && <Declaration signed={data.declaration} />}
      {tab === 'parts' ? <Parts data={data} onText={setTab} /> : <Notes key={tab} kind={tab} />}
      {creating && <CreateVersion data={data} onClose={() => setCreating(false)} />}
    </Page>
  )
}

const textOf: Partial<Record<string, Tab>> = { anhang: 'anhang', anlage: 'anlage', unterBilanz: 'unterBilanz', bericht: 'bericht', lage: 'lage', bescheinigung: 'bescheinigung' }
function Parts({ data, onText }: { data: Data; onText: (tab: Tab) => void }) {
  const { key, may, books } = useYear()
  const save = api.closing.saveReport.useMutation()
  const { settings } = data
  const put = (change: Partial<Data['settings']>) => save.mutate({ ...key, ...settings, ...change })
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
      <Card title="Bestandteile">
        <div className="grid gap-2.5">
          {data.parts.filter((p) => p.key !== 'bescheinigung').map((p) => (
            <div key={p.key} className="flex items-center justify-between gap-3">
              <Checkbox disabled={!may || p.must} checked={p.on} onChange={(on) => put({ parts: { ...settings.parts, [p.key]: on } })} label={<>{p.name} {p.must && <span className="text-sm text-muted">Pflicht</span>}</>} />
              {p.on && textOf[p.key] && books && <Button size="sm" look="quiet" onClick={() => onText(textOf[p.key]!)}>Text</Button>}
            </div>
          ))}
        </div>
        {books && (
          <div className="grid gap-3 mt-4 pt-4 border-t border-line">
            <Field label="Bescheinigung der Kanzlei"><Select disabled={!may} value={settings.assurance} onChange={(assurance) => put({ assurance })} options={data.assurances} /></Field>
            <div><Segmented label="Gewinn- und Verlustrechnung" value={settings.method} onChange={(method) => may && put({ method })} items={[{ value: 'gkv', label: 'Gesamtkosten' }, { value: 'ukv', label: 'Umsatzkosten' }]} /></div>
            {(data.size === 'klein' || data.size === 'mittel') && <Checkbox disabled={!may} checked={settings.gross} onChange={(gross) => put({ gross })} label="Mit Rohergebnis zusammenfassen (§ 276 HGB)" />}
            {data.size !== null && <Checkbox disabled={!may} checked={settings.full} onChange={(full) => put({ full })} label="Alle Posten zeigen, auch wenn die Größenklasse weniger verlangt" />}
          </div>
        )}
      </Card>
      <div className="grid gap-4">
        {data.gaps.length > 0 && <Callout tone="warn" title={`${data.gaps.length} ${data.gaps.length === 1 ? 'Angabe fehlt' : 'Angaben fehlen'} in den Texten`}>{data.gaps.join(', ')}</Callout>}
        {data.certificate.length > 0 && <Callout tone="warn" title="Die Bescheinigung sagt mehr, als festgehalten ist">Noch zu erledigen: {data.certificate.join(', ')}. Bis dahin gibt es nur Entwürfe.</Callout>}
        {data.unproven.length > 0 && <Callout tone="accent" title="Im Erstellungsbericht noch weggelassen">{data.unproven.map((u) => u.text).join('. ')}.</Callout>}
        <Versions data={data} />
      </div>
    </div>
  )
}

function Versions({ data }: { data: Data }) {
  const { client, mayWork } = useYear()
  const [releasing, setReleasing] = useState(false)
  const final = data.versions.find((v) => v.kind === 'accounts' && !v.draft)
  const { approval } = data
  return (
    <>
      <Card title="Fassungen" flush actions={mayWork && final && approval?.status !== 'approved' && <Button size="sm" icon={Send} onClick={() => setReleasing(true)}>{approval?.status === 'open' ? 'Erneut vorlegen' : 'Zur Freigabe vorlegen'}</Button>}>
        <Table rows={data.versions} rowKey={(v) => v.id} onRow={(v) => window.open(documentUrl(client.id, v.documentId), '_blank', 'noreferrer')} empty={<Empty icon={FileText} title="Noch keine Fassung">Eine Fassung hält das PDF und die Zahlen fest. Spätere Änderungen zeigt der Jahresabschluss an.</Empty>} columns={[
          { key: 'name', label: 'Dokument', render: (v) => <>{v.name} <span className="text-muted">{v.version}</span> {Boolean(v.draft) && <Badge>Entwurf</Badge>}{v.note && <div className="text-sm text-muted">{v.note}</div>}</> },
          { key: 'createdAt', label: 'Erstellt', width: 210, render: (v) => <span className="text-muted">{formatDate(v.createdAt.slice(0, 10))}<span className="max-md:hidden"> {v.createdName}</span></span> },
        ]} />
      </Card>
      {approval && (
        <Callout tone={approval.status === 'approved' ? 'good' : approval.status === 'rejected' ? 'warn' : 'accent'} title={approval.status === 'approved' ? `Freigegeben von ${approval.answeredBy}` : approval.status === 'rejected' ? `Nicht freigegeben von ${approval.answeredBy}` : 'Liegt dem Mandanten zur Freigabe vor'}>
          {approval.answeredAt && formatDate(approval.answeredAt.slice(0, 10))}{approval.comment && `, ${approval.comment}`}
        </Callout>
      )}
      <Hint>Für den Digitalen Finanzbericht (DiFin) braucht eine Kanzlei einen Vertrag mit dem Betreiber und dessen Zertifikat. Beides hat OpenKanzlei nicht. Geben Sie der Bank die Fassung für Kreditinstitute als PDF, sie enthält keine privaten Angaben.</Hint>
      {releasing && <Release name={`${final!.name}, Fassung ${final!.version}`} onClose={() => setReleasing(false)} />}
    </>
  )
}

function Release({ name, onClose }: { name: string; onClose: () => void }) {
  const { key } = useYear()
  const [message, setMessage] = useState('')
  const release = api.closing.release.useMutation({ success: 'Liegt jetzt im Portal des Mandanten', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Zur Freigabe vorlegen" hint={name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="release" busy={release.isPending}>Vorlegen</Button></>}>
      <Form id="release" onSubmit={() => release.mutate({ ...key, message })}><Field label="Nachricht" hint="Leer: eine kurze Bitte um Prüfung und Freigabe."><TextArea rows={5} value={message} onChange={setMessage} /></Field></Form>
    </Dialog>
  )
}

function CreateVersion({ data, onClose }: { data: Data; onClose: () => void }) {
  const { key, books } = useYear()
  const [form, setForm] = useState<{ kind: VersionKind; draft: boolean; note: string }>({ kind: 'accounts', draft: data.gaps.length + data.certificate.length > 0, note: '' })
  const save = api.closing.createVersion.useMutation({ success: 'Fassung erstellt und bei den Dokumenten abgelegt', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Fassung erstellen" size="sm" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="version" busy={save.isPending}>Erstellen</Button></>}>
      <Form id="version" onSubmit={() => save.mutate({ ...key, ...form })} className="grid gap-3">
        <Field label="Dokument"><Select value={form.kind} onChange={(kind) => setForm({ ...form, kind })} options={[{ value: 'accounts', label: books ? 'Jahresabschluss' : 'Gewinnermittlung' }, { value: 'bank', label: 'Fassung für Kreditinstitute' }, { value: 'declaration', label: 'Vollständigkeitserklärung' }]} /></Field>
        {form.kind !== 'declaration' && <Checkbox checked={form.draft} onChange={(draft) => setForm({ ...form, draft })} label="Entwurf mit Wasserzeichen" />}
        <Field label="Notiz"><TextInput value={form.note} onChange={(note) => setForm({ ...form, note })} placeholder="nach Besprechung" /></Field>
      </Form>
    </Dialog>
  )
}
