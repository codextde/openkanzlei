import { useRef, useState } from 'react'
import { kindFor } from '~/core/legal/filing.ts'
import { gapIn } from '~/core/legal/textBlocks.ts'
import { api, type Out } from '../../api.ts'
import { Button, Callout, Checkbox, Combobox, Field, Fields, Form, Segmented, Select, Sheet, Spinner, Switch, TextArea, TextInput } from '../../kit/index.ts'
import type { MatterData } from './Matter.tsx'
import { useTextBlocks } from './TextBlocks.tsx'

type Draft = Out<'legal', 'messageDraft'>
const pairs = { claim: 'Kläger und Beklagter', application: 'Antragsteller und Antragsgegner', injunction: 'Verfügungskläger und Verfügungsbeklagter', appeal: 'Berufungskläger und Berufungsbeklagter', revision: 'Revisionskläger und Revisionsbeklagter', complaint: 'Beschwerdeführer und Beschwerdegegner', enforcement: 'Gläubiger und Schuldner', criminal: 'Beschuldigter und Staatsanwaltschaft' } satisfies Record<Draft['roles'], string>

export function MessageSheet({ matter, onClose }: { matter: MatterData; onClose: () => void }) {
  const draft = api.legal.messageDraft.use({ matterId: matter.id }, { keepPrevious: false })
  const courts = api.legal.courts.use()
  if (draft.data && courts.data) return <Editor matter={matter} draft={draft.data} courts={courts.data} onClose={onClose} />
  return <Sheet open size="lg" onClose={onClose} title="Nachricht vorbereiten">{draft.error ? <p className="text-bad">{draft.error.message}</p> : <Spinner />}</Sheet>
}

function Editor({ matter, draft, courts, onClose }: { matter: MatterData; draft: Draft; courts: Out<'legal', 'courts'>; onClose: () => void }) {
  const [form, setForm] = useState({ recipient: draft.court?.name ?? matter.court ?? '', safeId: '', reference: matter.courtRef ?? '', subject: '', body: '' })
  const [record, setRecord] = useState({ reference: draft.reference as 'number' | 'new' | 'unknown', area: draft.area, roles: draft.roles, answering: draft.answering, urgent: false, title: draft.title })
  const [persons, setPersons] = useState(draft.parties.filter((p) => p.person).map((p) => p.id))
  const [documents, setDocuments] = useState<number[]>([])
  /** Kinds somebody changed; 0 is the brief. */
  const [kinds, setKinds] = useState<Record<number, string>>({})
  const [error, setError] = useState<string | null>(null)
  const text = useRef<HTMLTextAreaElement>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const change = (next: Partial<typeof record>) => setRecord({ ...record, ...next })
  const blocks = useTextBlocks(matter, text, (body) => set({ body }))
  const faults = api.legal.checkPapers.use(documents.length ? { matterId: matter.id, ids: documents } : false)
  const court = courts.find((c) => c.name === form.recipient.trim())
  const titleOf = (id: number) => matter.documents.find((d) => d.id === id)?.title ?? matter.documents.find((d) => d.id === id)?.name ?? ''
  const kindOf = (id: number) => kinds[id] ?? (id ? kindFor(titleOf(id), '001') : kindFor(form.subject, '015'))
  const number = record.reference === 'number'
  const save = api.legal.saveMessage.useMutation({ success: 'Nachricht ist fertig. Jetzt die Dateien laden und über das beA senden.', onSuccess: onClose, onError: (e) => (setError(e.field === 'documents' ? e.message : null), e.field === 'documents') })
  const submit = () => save.mutate({
    matterId: matter.id, ...form, safeId: form.safeId || null, reference: (court && !number ? '' : form.reference) || null, documents,
    record: court ? { court: court.code, ...record, kinds: [0, ...documents].map(kindOf), personIds: persons.filter((id) => id > 0), clientIsPerson: persons.includes(0) } : null,
  })
  return (
    <Sheet open size="lg" onClose={onClose} title="Nachricht vorbereiten" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="message" busy={save.isPending} disabled={!form.recipient.trim() || !form.subject.trim() || form.body.trim().length < 10 || gapIn(form.body) !== null || Boolean(court && ((number && !form.reference.trim()) || !record.title.trim()))}>Erstellen</Button></>}>
      <Form id="message" onSubmit={submit} className="grid gap-5">
        <Fields>
          <Field label="Empfänger" hint={court ? 'Gericht aus der Liste der Justiz' : 'Gerichte bitte aus der Liste wählen, dann liegt der Strukturdatensatz bei'}><Combobox free value={form.recipient} onChange={(recipient) => set({ recipient })} options={courts.map((c) => ({ value: c.name, label: c.name }))} placeholder="Landgericht Stuttgart" /></Field>
          {(!court || number) && <Field label="Aktenzeichen"><TextInput value={form.reference} onChange={(reference) => set({ reference })} /></Field>}
          <Field label="Betreff" hint="wird der Name der Datei, z. B. Berufungsschrift"><TextInput value={form.subject} onChange={(subject) => set({ subject })} /></Field>
          <Field label="SAFE-ID" hint="aus dem Verzeichnis im beA, zum Kopieren"><TextInput value={form.safeId} onChange={(safeId) => set({ safeId })} /></Field>
        </Fields>
        <Field label="Schriftsatz" hint={gapIn(form.body) && <span className="text-warn">Noch eine Lücke: {gapIn(form.body)}</span>}><TextArea ref={text} rows={12} value={form.body} onChange={(body) => set({ body })} /></Field>
        {blocks.button}
        <section>
          <h3 className="font-semibold mb-1">Anlagen</h3>
          {matter.documents.length === 0 && <p className="text-muted">In der Akte liegen noch keine Dokumente.</p>}
          {matter.documents.filter((d) => d.mime !== 'application/zip').map((d) => (
            <div key={d.id} className="grid gap-x-4 sm:grid-cols-[minmax(0,1fr)_220px] items-center">
              <Checkbox checked={documents.includes(d.id)} onChange={(on) => setDocuments(on ? [...documents, d.id] : documents.filter((x) => x !== d.id))} label={d.title ?? d.name} />
              {court && documents.includes(d.id) && <Select aria-label={`Art von ${d.title ?? d.name}`} value={kindOf(d.id)} onChange={(kind) => setKinds({ ...kinds, [d.id]: kind })} options={draft.kinds} />}
              {documents.includes(d.id) && faults.data?.filter((f) => f.id === d.id).map((f) => <p key={f.text} className={`text-sm sm:col-span-2 ml-7 mb-1 ${f.stop ? 'text-bad' : 'text-warn'}`}>Die Datei {f.text}</p>)}
            </div>
          ))}
          {error && <p className="text-bad mt-1">{error}</p>}
        </section>
        {court && (
          <section className="grid gap-4 border-t border-line pt-5">
            <div><h3 className="font-semibold">Angaben für das Gericht</h3><p className="text-sm text-muted mt-1">Sie stehen im Strukturdatensatz xjustiz_nachricht.xml. Damit ordnet das Gericht die Nachricht ohne Abtippen zu (§ 2 Abs. 3 ERVV).</p></div>
            <Field label="Verfahren"><Segmented label="Verfahren" value={record.reference} onChange={(reference) => change({ reference })} items={[{ value: 'number', label: 'Mit Aktenzeichen' }, { value: 'new', label: 'Neues Verfahren' }, { value: 'unknown', label: 'Aktenzeichen unbekannt' }]} /></Field>
            <Fields>
              <Field label="Sachgebiet"><Select value={record.area} onChange={(area) => change({ area })} options={draft.areas} /></Field>
              <Field label="Art des Schriftsatzes"><Select value={kindOf(0)} onChange={(kind) => setKinds({ ...kinds, 0: kind })} options={draft.kinds} /></Field>
              <Field label="Bezeichnung der Parteien"><Select value={record.roles} onChange={(roles) => change({ roles })} options={pairs} /></Field>
              <Field label="Unser Mandant ist"><Select value={record.answering ? 'second' : 'first'} onChange={(v) => change({ answering: v === 'second' })} options={{ first: pairs[record.roles].split(' und ')[0]!, second: pairs[record.roles].split(' und ')[1]! }} /></Field>
              <div className="sm:col-span-2"><Field label="Kurzbezeichnung"><TextInput value={record.title} onChange={(title) => change({ title })} /></Field></div>
            </Fields>
            <div><p className="font-medium mb-1">Diese Beteiligten sind Personen, die anderen Unternehmen oder Behörden</p>{draft.parties.map((p) => <Checkbox key={p.id} checked={persons.includes(p.id)} onChange={(on) => setPersons(on ? [...persons, p.id] : persons.filter((x) => x !== p.id))} label={p.name} />)}</div>
            <Switch checked={record.urgent} onChange={(urgent) => change({ urgent })} label="Eilt" hint="Nur für Eilanträge und Schriftsätze, die das Gericht noch heute sehen muss" />
          </section>
        )}
        <Callout>Der Name unter dem Schriftsatz und Ihr eigenes beA ersetzen die Unterschrift (§ 130a Abs. 3 ZPO). Schickt jemand anderes die Nachricht ab, braucht es eine qualifizierte Signatur.</Callout>
      </Form>
      {blocks.dialog}
    </Sheet>
  )
}
