import { useState } from 'react'
import { ShieldCheck, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, upload } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, confirm, Dialog, DropZone, Field, Form, Table, TextInput, toast } from '../../kit/index.ts'
import { Remarks } from './Archive.tsx'
import type { TillFile } from './shared.ts'

/** Whether the TSE is one of a known authority and whether its certificate was revoked. */
export function TseTrust({ file }: { file: TillFile & { device: NonNullable<TillFile['device']> } }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const admin = useMe().role === 'admin'
  const [open, setOpen] = useState<'root' | 'roots' | 'lists' | null>(null)
  const { trust, root, revocation } = file.device
  const said = (r: { revoked: number; open: number }) => toast(r.revoked ? 'Ein Zertifikat ist gesperrt' : r.open ? 'Nicht alle Zertifikate ließen sich prüfen' : 'Kein Zertifikat ist gesperrt', r.revoked ? 'bad' : undefined)
  const check = api.cash.checkRevocation.useMutation({ onSuccess: said })
  if (!root) return null
  return (
    <div>
      <h3 className="font-semibold mb-2">Zertifikate der TSE</h3>
      <Remarks items={trust} />
      {root.ask && root.fingerprint && <p className="mt-2 text-sm text-muted break-all">Fingerabdruck (SHA-256): {root.fingerprint}</p>}
      {mayWrite && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" icon={ShieldCheck} busy={check.isPending} onClick={() => check.mutate({ clientId: client.id, id: file.id })}>{revocation ? 'Sperrung erneut prüfen' : 'Sperrung prüfen'}</Button>
          <Button size="sm" onClick={() => setOpen('lists')}>Sperrliste als Datei</Button>
          {root.ask && admin && <Button size="sm" onClick={() => setOpen('root')}>Wurzelzertifikat vergleichen</Button>}
        </div>
      )}
      <p className="mt-2 text-sm text-muted">
        {revocation ? `Zuletzt geprüft am ${formatDate(revocation.checkedAt.slice(0, 10))}${revocation.how === 'file' ? ' mit einer Datei' : ''}. ` : 'Für die Prüfung lädt Ihr Server die Sperrlisten der Herausgeber. Angaben über den Mandanten gehen nicht hinaus. '}
        <button type="button" className="text-accent hover:underline" onClick={() => setOpen('roots')}>Bekannte Herausgeber</button>
      </p>
      {root.ask && !admin && <p className="mt-1 text-sm text-muted">Ein Wurzelzertifikat hinterlegt die Administration.</p>}
      {open === 'root' && <RootDialog file={file} onClose={() => setOpen(null)} />}
      {open === 'roots' && <RootsDialog admin={admin} onClose={() => setOpen(null)} />}
      {open === 'lists' && <ListsDialog file={file} onDone={said} onClose={() => setOpen(null)} />}
    </div>
  )
}

function ListsDialog({ file, onDone, onClose }: { file: TillFile; onDone: (r: { revoked: number; open: number }) => void; onClose: () => void }) {
  const client = useClient()
  const [busy, setBusy] = useState(false)
  const send = async (files: File[]) => {
    setBusy(true)
    await upload<{ revoked: number; open: number }>(`cash/${client.id}/archive/${file.id}/lists`, files).then((r) => (onDone(r), onClose())).catch((e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <Dialog open title="Sperrliste als Datei" hint="Wenn Ihr Server nicht ins Internet darf: Laden Sie die Sperrlisten (CRL) im Browser von der Seite des Herausgebers." onClose={onClose} footer={<Button onClick={onClose}>Abbrechen</Button>}>
      <DropZone busy={busy} accept=".crl,.pem,.der" onFiles={(files) => void send(files)}>Sperrlisten hierher ziehen oder auswählen</DropZone>
      <p className="mt-3 text-muted">Wählen Sie die Liste der Zertifizierungsstelle und die des Wurzelzertifikats zusammen aus.</p>
    </Dialog>
  )
}

function RootDialog({ file, onClose }: { file: TillFile & { device: NonNullable<TillFile['device']> }; onClose: () => void }) {
  const client = useClient()
  const root = file.device.root!
  const [form, setForm] = useState({ operator: '', page: '', printed: '' })
  const [chosen, setChosen] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const missing = !root.complete && !chosen
  const send = async () => {
    setBusy(true)
    await upload(`cash/${client.id}/archive/${file.id}/root`, chosen ? [chosen] : [], form).then(() => (toast('Wurzelzertifikat hinterlegt'), onClose())).catch((e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <Dialog open title="Wurzelzertifikat vergleichen" hint={`„${root.name}“`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="root" disabled={missing || !form.operator || !form.page || !form.printed} busy={busy}>Vergleichen und hinterlegen</Button></>}>
      <Form id="root" className="grid gap-4" onSubmit={() => void send()}>
        <p>Suchen Sie auf der Seite des Herstellers oder seiner Zertifizierungsstelle nach dem Fingerabdruck und tragen Sie ihn hier ein. Bitte nicht aus dem Export abschreiben, sonst vergleicht er sich mit sich selbst.</p>
        {!root.complete && <DropZone compact multiple={false} accept=".cer,.crt,.pem,.der" onFiles={(files) => setChosen(files[0] ?? null)}>{chosen ? chosen.name : 'Wurzelzertifikat von der Seite des Betreibers auswählen'}</DropZone>}
        <Field label="Betreiber"><TextInput value={form.operator} onChange={(operator) => setForm({ ...form, operator })} maxLength={100} /></Field>
        <Field label="Adresse der Seite" hint="Wo der Fingerabdruck steht"><TextInput value={form.page} onChange={(page) => setForm({ ...form, page })} placeholder="https://" maxLength={500} /></Field>
        <Field label="Fingerabdruck von dieser Seite" hint="SHA-256 oder SHA-1, mit oder ohne Doppelpunkte"><TextInput value={form.printed} onChange={(printed) => setForm({ ...form, printed })} maxLength={200} /></Field>
      </Form>
    </Dialog>
  )
}

function RootsDialog({ admin, onClose }: { admin: boolean; onClose: () => void }) {
  const { data } = api.cash.roots.use({})
  const remove = api.cash.removeRoot.useMutation({ success: 'Entfernt' })
  const ask = async (id: number, name: string) => (await confirm({ title: `„${name}“ entfernen?`, text: 'Exporte mit diesem Wurzelzertifikat gelten danach wieder als ungeprüft.', action: 'Entfernen', danger: true })) && remove.mutate({ id })
  return (
    <Dialog open size="lg" title="Bekannte Herausgeber" hint={data && `Wurzelzertifikate der Zertifizierungsstellen, verglichen am ${formatDate(data.comparedOn)}`} onClose={onClose} footer={<Button onClick={onClose}>Schließen</Button>}>
      <Table rows={data?.rows} rowKey={(r) => r.fingerprint} columns={[
        { key: 'name', label: 'Wurzelzertifikat', render: (r) => <div className="py-1.5 min-w-0"><div className="font-medium">{r.name}</div><div className="text-sm text-muted break-all">{r.fingerprint}</div></div> },
        { key: 'operator', label: 'Betreiber', width: 190, render: (r) => <a className="text-accent hover:underline" href={r.page} target="_blank" rel="noreferrer">{r.operator}</a> },
        { key: 'until', label: 'Gültig bis', type: 'date', width: 110, wide: true },
        { key: 'id', label: '', width: 48, sortable: false, render: (r) => r.id !== null && admin && <Button size="sm" look="quiet" icon={Trash2} aria-label="Entfernen" onClick={() => void ask(r.id!, r.name)} /> },
      ]} />
    </Dialog>
  )
}
