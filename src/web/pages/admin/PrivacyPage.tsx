import { useState } from 'react'
import { Download, FileText, Lock, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Dialog, Empty, Facts, Field, Form, NumberInput, Page, SearchInput, Sheet, Table, Tabs, TextInput, toast } from '../../kit/index.ts'
import { fileSize, when } from '../portal/parts.tsx'
import { ExportButtons } from './ExportButtons.tsx'
import { ImportClient } from './ImportClient.tsx'
import { MergeClients } from './MergeClients.tsx'

type Row = Out<'system', 'retentions'>[number]

export default function PrivacyPage() {
  const [tab, setTab] = useState<'clients' | 'import' | 'merge' | 'proofs' | 'list'>('clients')
  const [text, setText] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const rows = api.system.retentions.use()
  const proofs = api.system.deletions.use()
  const words = text.toLowerCase()
  const due = rows.data?.filter((r) => r.reasons.length === 0 && r.until) ?? []
  const chosen = rows.data?.find((r) => r.id === open)
  return (
    <Page title="Datenschutz" hint="Auszug, Umzug, Aufbewahrung und Löschen von Mandantendaten">
      <Tabs value={tab} onChange={setTab} items={[{ value: 'clients', label: 'Mandanten' }, { value: 'import', label: 'Einlesen' }, { value: 'merge', label: 'Zusammenführen' }, { value: 'proofs', label: 'Löschnachweise', count: proofs.data?.length }, { value: 'list', label: 'Verarbeitungsverzeichnis' }]} />
      {tab === 'clients' && (
        <>
          {due.length > 0 && <Callout tone="warn" title={due.length === 1 ? 'Bei einem Mandanten ist die Aufbewahrung abgelaufen' : `Bei ${due.length} Mandanten ist die Aufbewahrung abgelaufen`}>Diese Daten dürfen Sie nicht länger ohne Grund behalten. Wenn noch ein Verfahren läuft, setzen Sie eine Löschsperre.</Callout>}
          <SearchInput value={text} onChange={setText} placeholder="Mandant" />
          <Card flush>
            <Table rows={rows.data?.filter((r) => `${r.number} ${r.name}`.toLowerCase().includes(words))} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} columns={[
              { key: 'number', label: 'Nummer', width: 90 },
              { key: 'name', label: 'Name' },
              { key: 'documents', label: 'Belege', type: 'number', width: 90, wide: true },
              { key: 'size', label: 'Umfang', width: 100, type: 'number', wide: true, render: (r) => (r.size ? fileSize(r.size) : '') },
              { key: 'end', label: 'Mandat bis', type: 'date', width: 110, wide: true },
              { key: 'until', label: 'Aufbewahren bis', width: 170, render: (r) => (r.hold ? <Badge tone="warn">Löschsperre</Badge> : r.reasons.length === 0 ? <Badge tone="accent">kann gelöscht werden</Badge> : formatDate(r.until) || <span className="text-muted">Mandat läuft</span>) },
            ]} />
          </Card>
        </>
      )}
      {tab === 'import' && <ImportClient />}
      {tab === 'merge' && <MergeClients />}
      {tab === 'proofs' && (
        <Card flush>
          <Table rows={proofs.data} rowKey={(d) => d.id} empty={<Empty icon={FileText} title="Noch nichts gelöscht">Für jede Löschung entsteht ein Nachweis ohne Namen und Inhalte. Er lässt sich nicht ändern.</Empty>} columns={[
            { key: 'id', label: 'Nachweis', width: 90 },
            { key: 'at', label: 'Gelöscht am', render: (d) => when(d.at, true) },
            { key: 'clientNumber', label: 'Mandantennummer' },
            { key: 'user', label: 'Durch', wide: true },
            { key: 'valid', label: 'Nachweiskette', wide: true, render: (d) => (d.valid ? <Badge tone="good">unverändert</Badge> : <Badge tone="bad">verändert</Badge>) },
            { key: 'pdf', label: '', width: 110, render: (d) => <Button size="sm" icon={FileText} href={`/api/system/deletions/${d.id}`}>PDF</Button> },
          ]} />
        </Card>
      )}
      {tab === 'list' && (
        <Card title="Verzeichnis von Verarbeitungstätigkeiten (Art. 30 DSGVO)">
          <p className="max-w-[70ch]">Die Vorlage enthält die üblichen Tätigkeiten einer Steuerkanzlei mit Zweck, Rechtsgrundlage, Empfängern und Löschfristen, dazu Ihre Kanzleidaten und den Stand von Sicherung und Anmeldung in dieser Anwendung. Bitte prüfen Sie sie und ergänzen Sie, was Sie außerhalb von OpenKanzlei tun.</p>
          <div className="mt-4"><Button look="primary" icon={Download} href="/api/system/activities.pdf">Verzeichnis als PDF</Button></div>
        </Card>
      )}
      {chosen && <RetentionSheet row={chosen} onClose={() => setOpen(null)} />}
    </Page>
  )
}

function RetentionSheet({ row, onClose }: { row: Row; onClose: () => void }) {
  const [hold, setHold] = useState(row.hold)
  const [deleting, setDeleting] = useState(false)
  const save = api.system.setHold.useMutation({ success: 'Gespeichert' })
  const allowed = row.reasons.length === 0
  return (
    <Sheet open title={row.name} hint={`Mandant ${row.number}`} onClose={onClose}>
      <div className="grid gap-6">
        <section>
          <Facts items={[['Belege', `${row.documents.toLocaleString('de-DE')}, ${fileSize(row.size)}`], ['Mandat bis', formatDate(row.end) || 'läuft'], ['Aufbewahren bis', formatDate(row.until) || 'keine Frist']]} />
          {row.because && <p className="text-sm text-muted mt-2">{row.because}</p>}
        </section>
        <section className="grid gap-2"><h3 className="font-semibold">Datenauszug</h3><p className="text-muted">Alle Tabellen als CSV und alle Belege im Original, auch Internes der Kanzlei. Zur Weitergabe laden Mandanten mit Zugang ihren eigenen Auszug herunter, darin fehlt das Interne. Eine andere Installation von OpenKanzlei liest beide unter „Einlesen“ ein.</p><ExportButtons clientId={row.id} /></section>
        <section className="grid gap-2">
          <h3 className="font-semibold">Löschsperre</h3>
          <div className="flex items-end gap-2"><Field className="flex-1" label="Grund, zum Beispiel ein laufendes Verfahren"><TextInput value={hold} onChange={setHold} /></Field><Button icon={Lock} busy={save.isPending} disabled={hold === row.hold} onClick={() => save.mutate({ clientId: row.id, hold })}>{hold ? 'Sperren' : 'Aufheben'}</Button></div>
        </section>
        <section className="grid gap-3">
          <h3 className="font-semibold">Endgültig löschen</h3>
          {!allowed && <Callout tone="plain" title="Noch nicht möglich"><ul className="list-disc pl-4">{row.reasons.map((r) => <li key={r}>{r}</li>)}</ul></Callout>}
          <div><Button look="danger" icon={Trash2} disabled={!allowed} onClick={() => setDeleting(true)}>Alle Daten löschen</Button></div>
        </section>
      </div>
      {deleting && <DeleteDialog row={row} onClose={() => setDeleting(false)} onDone={onClose} />}
    </Sheet>
  )
}

function DeleteDialog({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const [number, setNumber] = useState<number | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<{ field?: string; text: string }>()
  const remove = api.system.deleteClient.useMutation({ onSuccess: (r) => (toast('Gelöscht. Der Nachweis steht unter „Löschnachweise“.'), window.open(`/api/system/deletions/${r.proof}`, '_blank', 'noopener'), onDone()), onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  return (
    <Dialog open size="sm" title={`${row.name} endgültig löschen?`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="danger" type="submit" form="delete" busy={remove.isPending}>Endgültig löschen</Button></>}>
      <Form id="delete" className="grid gap-3.5" onSubmit={() => (setError(undefined), remove.mutate({ clientId: row.id, number: number ?? 0, password }))}>
        <p className="text-muted">Buchungen, Belege, Löhne, Nachrichten und Zugänge dieses Mandanten verschwinden. Das lässt sich nicht rückgängig machen. In Sicherungen stehen sie, bis diese ablaufen.</p>
        <Field label="Ihr Passwort" error={error?.field === 'password' && error.text}><TextInput type="password" autoComplete="current-password" value={password} onChange={setPassword} /></Field>
        <Field label={`Zur Sicherheit die Mandantennummer (${row.number})`} error={error?.field === 'number' && error.text}><NumberInput digits={0} value={number} onChange={setNumber} /></Field>
        {error && !['number', 'password'].includes(error.field ?? '') && <Callout tone="bad">{error.text}</Callout>}
      </Form>
    </Dialog>
  )
}
