import { useState } from 'react'
import { MoreHorizontal, Plus } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api, documentUrl, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Checkbox, confirm, DateInput, Dialog, DropZone, Field, Fields, Form, Menu, NumberInput, Table, TextInput, toast } from '../../kit/index.ts'
import type { Party } from './List.tsx'

type Certificate = Party['certificates'][number]

const stateOf = (c: Certificate) => {
  const day = today()
  if (c.revokedOn && c.revokedOn <= day) return <Badge tone="bad">Widerrufen</Badge>
  if (c.validTo < day) return <Badge>Abgelaufen</Badge>
  return c.validFrom > day ? <Badge tone="accent">Ab {formatDate(c.validFrom)}</Badge> : <Badge tone="good">Gültig</Badge>
}

export function CertificatesDialog({ party, mayWrite, onClose }: { party: Party; mayWrite: boolean; onClose: () => void }) {
  const client = useClient()
  const [edit, setEdit] = useState<Certificate | 'new' | null>(null)
  const remove = api.withholding.removeCertificate.useMutation({ success: 'Bescheinigung gelöscht' })
  if (edit) return <CertificateDialog party={party} certificate={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />
  const foreign = party.kind === 'foreign'
  const drop = async (c: Certificate) => (await confirm({ title: 'Bescheinigung löschen?', text: 'Zahlungen in ihrem Zeitraum werden neu gerechnet. Die abgelegte Datei bleibt in den Dokumenten.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: c.id })
  return (
    <Dialog open size="lg" onClose={onClose} title={`Freistellungsbescheinigungen, ${party.name}`} footer={<>{mayWrite && <Button icon={Plus} onClick={() => setEdit('new')}>Bescheinigung</Button>}<Button look="primary" onClick={onClose}>Fertig</Button></>}>
      <Table rows={party.certificates} rowKey={(c) => c.id} empty={<p className="text-muted py-4">Es liegt keine Bescheinigung vor. {foreign ? 'Der Empfänger beantragt sie beim BZSt, ein öffentlich gefördertes Orchester beim Finanzamt des Mandanten.' : 'Das Unternehmen erhält sie von seinem Finanzamt.'}</p>} columns={[
        { key: 'number', label: 'Nummer', render: (c) => <>{c.number}{(c.onlyFor || c.id < 0) && <span className="block text-sm text-muted">{c.id < 0 ? 'Aus der Branchenlösung Bau' : `Nur für: ${c.onlyFor}`}</span>}</> },
        { key: 'validFrom', label: 'Von', type: 'date' }, { key: 'validTo', label: 'Bis', type: 'date' },
        ...(foreign ? [{ key: 'rate', label: 'Steuersatz', wide: true, render: (c: Certificate) => (c.orchestra ? 'Kulturorchester' : `${(c.rate / 100).toLocaleString('de-DE')} %`) }] : [{ key: 'checkedOn', label: 'Beim BZSt geprüft', type: 'date' as const, wide: true }]),
        { key: 'state', label: 'Stand', sortable: false, render: stateOf },
        { key: 'menu', label: '', width: 48, sortable: false, render: (c) => (c.id > 0 && (mayWrite || c.documentId) ? <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[
          c.documentId !== null && { label: 'Datei ansehen', href: documentUrl(client.id, c.documentId) }, mayWrite && { label: 'Ändern', onSelect: () => setEdit(c) }, mayWrite && { label: 'Löschen', danger: true, onSelect: () => void drop(c) },
        ]} /> : null) },
      ]} />
      {!foreign && <p className="mt-3 text-sm text-muted">Ob eine Bescheinigung echt und noch gültig ist, zeigt die Abfrage des BZSt unter <a className="text-accent" href="https://eibe.bff-online.de/eibe" target="_blank" rel="noreferrer">eibe.bff-online.de</a>. Bewahren Sie die Kopie auf.</p>}
    </Dialog>
  )
}

function CertificateDialog({ party, certificate, onClose }: { party: Party; certificate: Certificate | null; onClose: () => void }) {
  const client = useClient()
  const foreign = party.kind === 'foreign'
  const [form, setForm] = useState(() => ({ number: certificate?.number ?? '', validFrom: certificate?.validFrom ?? null as string | null, validTo: certificate?.validTo ?? null as string | null, receivedOn: certificate?.receivedOn ?? today() as string | null, onlyFor: certificate?.onlyFor ?? null as string | null, rate: certificate?.rate ?? 0, share: certificate?.share ?? null as number | null, earlier: Boolean(certificate?.earlier), checkedOn: certificate?.checkedOn ?? null as string | null, revokedOn: certificate?.revokedOn ?? null as string | null, orchestra: Boolean(certificate?.orchestra) }))
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const [file, setFile] = useState<File | null>(null)
  const save = api.withholding.saveCertificate.useMutation({
    success: 'Bescheinigung gespeichert',
    onSuccess: ({ id }) => {
      if (file) upload(`withholding/${client.id}/certificates/${id}/file`, [file]).catch((e: Error) => toast(e.message, 'bad'))
      onClose()
    },
  })
  const ready = Boolean(form.number && form.validFrom && form.validTo && form.receivedOn)
  return (
    <Dialog open onClose={onClose} title={certificate ? 'Bescheinigung ändern' : 'Neue Freistellungsbescheinigung'} hint={party.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="certificate" disabled={!ready} busy={save.isPending}>Speichern</Button></>}>
      <Form id="certificate" className="grid gap-4" onSubmit={() => ready && save.mutate({ clientId: client.id, id: certificate?.id, partyId: party.id, ...form, validFrom: form.validFrom!, validTo: form.validTo!, receivedOn: form.receivedOn! })}>
        <Fields>
          <Field label={foreign ? 'Nummer oder Aktenzeichen' : 'Sicherheitsnummer'}><TextInput value={form.number} onChange={(number) => set({ number })} /></Field>
          <Field label="Liegt vor seit" hint="Sie muss am Tag der Zahlung vorliegen."><DateInput value={form.receivedOn} onChange={(receivedOn) => set({ receivedOn })} /></Field>
          <Field label="Gültig von"><DateInput value={form.validFrom} onChange={(validFrom) => set({ validFrom })} /></Field>
          <Field label="Gültig bis"><DateInput value={form.validTo} onChange={(validTo) => set({ validTo })} /></Field>
          {foreign && !form.orchestra ? (
            <>
              <Field label="Verbleibender Steuersatz (%)" hint="0 bei voller Freistellung."><NumberInput digits={2} value={form.rate / 100} onChange={(n) => set({ rate: Math.round((n ?? 0) * 100) })} /></Field>
              <Field label="Freistellungssatz (%)" hint="Wie auf der Bescheinigung, für die Importdatei des BZSt."><NumberInput digits={2} value={form.share === null ? null : form.share / 100} onChange={(n) => set({ share: n === null ? null : Math.round(n * 100) })} /></Field>
            </>
          ) : !foreign && <Field label="Beim BZSt geprüft am"><DateInput value={form.checkedOn} onChange={(checkedOn) => set({ checkedOn })} /></Field>}
          <Field label="Widerrufen zum"><DateInput value={form.revokedOn} onChange={(revokedOn) => set({ revokedOn })} /></Field>
        </Fields>
        {foreign && party.form !== 'person' && <Checkbox checked={form.orchestra} onChange={(orchestra) => set({ orchestra })} label="Kulturorchestererlass (§ 50 Abs. 4 EStG), vom Finanzamt des Mandanten" />}
        {foreign ? (
          <Checkbox checked={form.earlier} onChange={(earlier) => set({ earlier })} label="Auch für Zahlungen vor dem Eingang anwenden" />
        ) : (
          <div>
            <Checkbox checked={form.onlyFor !== null} onChange={(on) => set({ onlyFor: on ? '' : null })} label="Gilt nur für eine bestimmte Bauleistung" />
            {form.onlyFor !== null && <Field label="Bauleistung" className="mt-2" hint="Bei der Zahlung wählen Sie diese Bescheinigung aus."><TextInput value={form.onlyFor} onChange={(onlyFor) => set({ onlyFor })} /></Field>}
          </div>
        )}
        {foreign && form.earlier && !form.orchestra && <Callout tone="plain">Eine frühere Anmeldung lässt sich nur berichtigen, wenn die Bescheinigung damals noch nicht erteilt war (§ 50c Abs. 2 Satz 3 EStG).</Callout>}
        <DropZone compact multiple={false} accept="application/pdf,image/*" onFiles={(files) => setFile(files[0] ?? null)}>{file ? file.name : certificate?.documentId ? 'Datei ersetzen' : 'Kopie der Bescheinigung ablegen'}</DropZone>
      </Form>
    </Dialog>
  )
}
