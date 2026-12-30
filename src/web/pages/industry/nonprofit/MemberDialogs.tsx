import { useState } from 'react'
import { fromBytes } from '~/core/exchange/text.ts'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../../api.ts'
import { Button, Callout, confirm, DateInput, Dialog, DropZone, Field, Fields, Form, NumberInput, Select, Table, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import type { MemberData, MemberRow } from './Members.tsx'

const blank = { nr: null as number | null, name: '', born: null as string | null, street: null as string | null, zip: null as string | null, city: null as string | null, email: null as string | null, phone: null as string | null, joined: today() as string | null, left: null as string | null, feeId: null as number | null, payerId: null as number | null, groupName: null as string | null, note: null as string | null, iban: null as string | null, mandateRef: null as string | null, mandateDate: null as string | null }
type Values = typeof blank

export function MemberDialog({ member: m, data, onClose }: { member: MemberRow | null; data: MemberData; onClose: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState<Values>(m ? (Object.fromEntries(Object.keys(blank).map((k) => [k, m[k as keyof Values]])) as Values) : blank)
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(null)
  const set = (change: Partial<Values>) => setForm({ ...form, ...change })
  const save = api.industry.npSaveMember.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setWrong({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.industry.npRemoveMember.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const error = (field: string) => (wrong?.field === field ? wrong.text : undefined)
  const payers = data.rows.filter((r) => r.id !== m?.id && !r.payerId && (r.active || r.id === form.payerId))
  const drop = async () => (await confirm({ title: `${m!.name} löschen?`, text: 'Das geht nur, solange kein Beitrag erhoben wurde. Tragen Sie sonst den Austritt ein.', action: 'Löschen', danger: true })) && remove.mutate({ clientId, id: m!.id })
  const text = (key: 'street' | 'zip' | 'city' | 'email' | 'phone' | 'groupName' | 'note' | 'iban' | 'mandateRef') => ({ value: form[key], onChange: (v: string) => set({ [key]: v || null }) })
  return (
    <Dialog
      open size="lg" title={m ? m.name : 'Mitglied aufnehmen'} hint={m?.account ? `Konto ${m.account} für offene Posten` : undefined} onClose={onClose}
      footer={<>{m && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => void drop()}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="np-member" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="np-member" onSubmit={() => (form.joined ? save.mutate({ clientId, id: m?.id, ...form, joined: form.joined }) : setWrong({ field: 'joined', text: 'Geben Sie den Tag des Eintritts an.' }))}>
        <Fields>
          <Field label="Name" error={error('name')}><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Mitgliedsnummer" hint={m ? undefined : 'Leer lassen für die nächste freie'} error={error('nr')}><NumberInput digits={0} value={form.nr} onChange={(nr) => set({ nr })} /></Field>
          <Field label="Straße und Hausnummer"><TextInput {...text('street')} /></Field>
          <div className="grid grid-cols-[96px_1fr] gap-3"><Field label="PLZ"><TextInput inputMode="numeric" {...text('zip')} /></Field><Field label="Ort"><TextInput {...text('city')} /></Field></div>
          <Field label="E-Mail"><TextInput type="email" {...text('email')} /></Field>
          <Field label="Telefon"><TextInput type="tel" {...text('phone')} /></Field>
          <Field label="Geburtsdatum"><DateInput value={form.born} onChange={(born) => set({ born })} /></Field>
          <Field label="Abteilung"><TextInput {...text('groupName')} /></Field>
          <Field label="Eintritt" error={error('joined')}><DateInput value={form.joined} onChange={(joined) => set({ joined })} /></Field>
          <Field label="Austritt" error={error('left')}><DateInput value={form.left} onChange={(left) => set({ left })} /></Field>
        </Fields>
        <h3 className="font-semibold mt-6 mb-2">Beitrag und Zahlung</h3>
        <Fields>
          <Field label="Beitrag" hint={data.fees.length ? undefined : 'Legen Sie Beiträge in der Ansicht „Beiträge“ an'} error={error('feeId')}><Select value={form.feeId ?? 0} onChange={(id) => set({ feeId: id || null })} options={[{ value: 0, label: 'Kein Beitrag' }, ...data.fees.filter((f) => f.active || f.id === form.feeId).map((f) => ({ value: f.id, label: f.name }))]} /></Field>
          <Field label="Wer zahlt" hint="In Familien zahlt meist eine Person für alle" error={error('payerId')}><Select value={form.payerId ?? 0} onChange={(id) => set({ payerId: id || null })} options={[{ value: 0, label: 'Das Mitglied selbst' }, ...payers.map((p) => ({ value: p.id, label: `${p.name}, Nr. ${p.nr}` }))]} /></Field>
          {!form.payerId && (
            <>
              <Field label="IBAN" error={error('iban')}><TextInput {...text('iban')} /></Field>
              <div className="grid grid-cols-2 gap-3"><Field label="Mandat vom" hint={form.iban && !form.mandateDate ? 'Ohne Datum kein Einzug' : undefined}><DateInput value={form.mandateDate} onChange={(mandateDate) => set({ mandateDate })} /></Field><Field label="Mandatsreferenz"><TextInput placeholder={form.nr ? `M${form.nr}` : 'M und Nummer'} {...text('mandateRef')} /></Field></div>
            </>
          )}
          <Field label="Bemerkung" className="sm:col-span-2"><TextInput {...text('note')} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

/** Reads the list another program wrote, shows what was understood, then takes it over. */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { clientId } = useRange()
  const [text, setText] = useState('')
  const [file, setFile] = useState<Out<'industry', 'npReadMembers'> | null>(null)
  const read = api.industry.npReadMembers.useMutation({ onSuccess: setFile })
  const take = api.industry.npImportMembers.useMutation({ success: (r) => `${r.added} aufgenommen, ${r.updated} aktualisiert${r.fees.length ? `. Unbekannte Beiträge: ${r.fees.join(', ')}` : ''}`, onSuccess: onClose })
  const choose = async (chosen: File | undefined) => {
    if (!chosen) return
    const content = fromBytes(new Uint8Array(await chosen.arrayBuffer()))
    setText(content)
    read.mutate({ clientId, text: content })
  }
  return (
    <Dialog
      open size="lg" title="Mitgliederliste einlesen" hint="CSV-Datei aus Excel oder dem bisherigen Vereinsprogramm" onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!file?.rows.length} busy={take.isPending} onClick={() => take.mutate({ clientId, text })}>{!file?.rows.length ? 'Übernehmen' : file.rows.length === 1 ? 'Ein Mitglied übernehmen' : `${file.rows.length} Mitglieder übernehmen`}</Button></>}
    >
      <DropZone accept=".csv,.txt" multiple={false} compact busy={read.isPending} onFiles={([f]) => void choose(f)} />
      {!file && <p className="mt-3 text-muted">Die erste Zeile braucht Überschriften. Nötig sind Name und Eintritt. Erkannt werden auch Nummer, Vorname, Geburtsdatum, Anschrift, E-Mail, Telefon, Austritt, Beitrag, Abteilung, IBAN und Mandat. Wer mit seiner Nummer schon da ist, wird aktualisiert.</p>}
      {file && file.errors.length > 0 && <div className="mt-3"><Callout tone="warn" title={file.rows.length ? 'Diese Zeilen fehlen dann' : 'So lässt sich die Datei nicht lesen'}>{file.errors.join(' ')}</Callout></div>}
      {file && file.rows.length > 0 && (
        <div className="mt-4">
          <Table
            rows={file.rows.slice(0, 8)} rowKey={(r) => r.line}
            columns={[
              { key: 'nr', label: 'Nr.', width: 60 }, { key: 'name', label: 'Name' }, { key: 'born', label: 'Geboren', type: 'date', wide: true }, { key: 'city', label: 'Ort', wide: true }, { key: 'joined', label: 'Eintritt', type: 'date', render: (r) => formatDate(r.joined) },
              { key: 'fee', label: 'Beitrag', wide: true }, { key: 'iban', label: 'IBAN', wide: true, value: (r) => (r.iban ? 'ja' : '') },
            ]}
          />
          <p className="mt-2 text-sm text-muted">{file.rows.length > 8 && `Die ersten 8 von ${file.rows.length}. `}Gefundene Spalten: {file.found.join(', ')}.</p>
        </div>
      )}
    </Dialog>
  )
}
