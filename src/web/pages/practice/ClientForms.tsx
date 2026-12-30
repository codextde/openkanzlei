import { useEffect, useState } from 'react'
import { addMonths, formatDate, today } from '~/core/dates.ts'
import { consentWays, contactRoles, idKinds, idMethods, paperKinds, paperStates, risks } from '~/server/modules/practice/kinds.ts'
import { api } from '../../api.ts'
import { Button, Callout, confirm, DateInput, Dialog, Field, Fields, Form, NumberInput, Select, Switch, TextArea, TextInput } from '../../kit/index.ts'
import type { ClientFile } from './ClientSheet.tsx'
import { ClientInput } from './parts.tsx'

const list = <K extends string>(o: Record<K, string>) => Object.entries(o).map(([value, label]) => ({ value: value as K, label: label as string }))
type Problem = { field?: string; message: string } | null
/** Shows an error at its field, or on top when no field on the form fits. */
const problemOf = (error: Problem, fields: string[]) => ({ at: (field: string) => error?.field === field && error.message, top: error && !fields.includes(error.field ?? '') ? <Callout tone="bad">{error.message}</Callout> : null })

export function ContactForm({ clientId, contact: p, onClose }: { clientId: number; contact?: ClientFile['contacts'][number]; onClose: () => void }) {
  const [form, setForm] = useState({
    role: p?.role ?? ('contact' as keyof typeof contactRoles), name: p?.name ?? '', relatedClientId: p?.relatedClientId ?? null, share: p?.share ?? null, email: p?.email ?? '', phone: p?.phone ?? '', birthday: p?.birthday ?? null, street: p?.street ?? '', zip: p?.zip ?? '', city: p?.city ?? '', beneficial: Boolean(p?.beneficial), mailing: Boolean(p?.mailing), mailingAt: p?.mailing ? p.mailingAt : today(), mailingHow: p?.mailingHow ?? null, note: p?.note ?? '',
  })
  const [error, setError] = useState<Problem>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveContact.useMutation({ success: 'Gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.practice.removeContact.useMutation({ success: 'Entfernt.', onSuccess: onClose })
  const { at, top } = problemOf(error, ['name', 'share', 'relatedClientId', 'mailingAt'])
  const setShare = (share: number | null) => set({ share, beneficial: form.role === 'shareholder' && (share ?? 0) > 25 ? true : form.beneficial })
  return (
    <Dialog open onClose={onClose} title={p ? p.name : 'Person hinzufügen'} footer={<>{p && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: `${p.name} entfernen?`, action: 'Entfernen', danger: true })) && remove.mutate({ id: p.id })}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="contact" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="contact" className="grid gap-3.5" onSubmit={() => save.mutate({ id: p?.id, clientId, ...form })}>
        {top}
        <Fields>
          <Field label="Name" error={at('name')}><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Rolle"><Select value={form.role} onChange={(role) => set({ role })} options={list(contactRoles)} /></Field>
          {form.role === 'shareholder' && <Field label="Anteil in %" error={at('share')} hint="Über 25 % gilt als wirtschaftlich berechtigt (§ 3 GwG)."><NumberInput value={form.share} onChange={setShare} /></Field>}
          <Field label="Ist selbst Mandant" error={at('relatedClientId')}><ClientInput value={form.relatedClientId} onChange={(relatedClientId) => set({ relatedClientId })} none="Nein" /></Field>
          <Field label="Telefon"><TextInput value={form.phone} onChange={(phone) => set({ phone })} /></Field>
          <Field label="E-Mail"><TextInput type="email" value={form.email} onChange={(email) => set({ email })} /></Field>
          <Field label="Geburtstag"><DateInput value={form.birthday} onChange={(birthday) => set({ birthday })} /></Field>
          <Field label="Notiz"><TextInput value={form.note} onChange={(note) => set({ note })} /></Field>
        </Fields>
        <div>
          <Switch checked={form.beneficial} onChange={(beneficial) => set({ beneficial })} label="Wirtschaftlich berechtigt" />
          <Switch checked={form.mailing} onChange={(mailing) => set({ mailing })} label="Hat Neuigkeiten per E-Mail zugestimmt" hint={!form.mailing && p?.mailingOff ? `Abgemeldet am ${formatDate(p.mailingOff)}` : undefined} />
        </div>
        {form.mailing && <Fields><Field label="Zugestimmt am" error={at('mailingAt')}><DateInput value={form.mailingAt} onChange={(mailingAt) => set({ mailingAt })} /></Field><Field label="Wie?" hint="Die Kanzlei muss die Einwilligung nachweisen können."><Select value={form.mailingHow ?? undefined} empty="Nicht festgehalten" options={list(consentWays)} onChange={(v) => set({ mailingHow: v || null })} /></Field></Fields>}
      </Form>
    </Dialog>
  )
}

export function AmlForm({ data, onClose }: { data: ClientFile; onClose: () => void }) {
  const last = data.aml[0]
  const owners = data.contacts.filter((c) => c.beneficial).map((c) => `${c.name}${c.share ? ` (${c.share.toLocaleString('de-DE')} %)` : ''}`).join(', ')
  const [form, setForm] = useState({
    date: today() as string | null, person: last?.person ?? data.contacts.find((c) => c.role === 'managing')?.name ?? data.client.contact ?? '', idKind: last?.idKind ?? ('idcard' as keyof typeof idKinds), idNumber: '', idAuthority: last?.idAuthority ?? '', idExpires: null as string | null, method: 'person' as keyof typeof idMethods,
    owners: owners || (last?.owners ?? ''), registerDate: null as string | null, registerMatches: true, pep: Boolean(last?.pep), risk: last?.risk ?? ('normal' as keyof typeof risks), reason: last?.reason ?? '',
  })
  // A new client has written down the identity papers in the form; the firm still checks them.
  const given = api.clients.intakeIdentity.use(last ? false : { clientId: data.client.id }).data
  useEffect(() => {
    if (given) setForm((f) => ({ ...f, person: given.person, idKind: given.idKind, idNumber: given.idNumber ?? '', idAuthority: given.idAuthority ?? '', idExpires: given.idExpires, owners: given.owners || f.owners, pep: given.pep, risk: given.pep ? 'high' : f.risk }))
  }, [given])
  const [error, setError] = useState<Problem>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveAml.useMutation({ success: 'Prüfung festgehalten. Die nächste steht im Fristenbuch.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const { at, top } = problemOf(error, ['date', 'person', 'idNumber', 'idExpires', 'owners', 'risk', 'reason'])
  const years = { low: 5, normal: 3, high: 1 }[form.risk]
  return (
    <Dialog open size="lg" onClose={onClose} title="Prüfung nach dem Geldwäschegesetz" hint={data.client.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="aml" look="primary" busy={save.isPending}>Festhalten</Button></>}>
      <Form id="aml" className="grid gap-4" onSubmit={() => (form.date ? save.mutate({ clientId: data.client.id, ...form, date: form.date, registerMatches: form.registerDate ? form.registerMatches : null }) : setError({ field: 'date', message: 'Datum fehlt.' }))}>
        {top}
        <Fields columns={3}>
          <Field label="Identifizierte Person" error={at('person')}><TextInput autoFocus value={form.person} onChange={(person) => set({ person })} /></Field>
          <Field label="Nachweis"><Select value={form.idKind} onChange={(idKind) => set({ idKind })} options={list(idKinds)} /></Field>
          <Field label="Verfahren"><Select value={form.method} onChange={(method) => set({ method })} options={list(idMethods)} /></Field>
          <Field label={form.idKind === 'register' ? 'Registernummer' : 'Ausweisnummer'} error={at('idNumber')}><TextInput value={form.idNumber} onChange={(idNumber) => set({ idNumber })} /></Field>
          <Field label="Ausgestellt von"><TextInput value={form.idAuthority} onChange={(idAuthority) => set({ idAuthority })} /></Field>
          <Field label="Gültig bis" error={at('idExpires')}><DateInput value={form.idExpires} onChange={(idExpires) => set({ idExpires })} /></Field>
        </Fields>
        <Fields>
          <Field label="Wirtschaftlich Berechtigte" error={at('owners')} hint="Bei Gesellschaften alle mit mehr als 25 %"><TextInput value={form.owners} onChange={(owners) => set({ owners })} /></Field>
          <Field label="Transparenzregister eingesehen am"><DateInput value={form.registerDate} onChange={(registerDate) => set({ registerDate })} /></Field>
        </Fields>
        {form.registerDate && <Switch checked={form.registerMatches} onChange={(registerMatches) => set({ registerMatches })} label="Eintrag stimmt mit unseren Angaben überein" hint="Eine Abweichung ist dem Register zu melden (§ 23a GwG)." />}
        <Switch checked={form.pep} onChange={(pep) => set({ pep, risk: pep ? 'high' : form.risk })} label="Politisch exponierte Person" hint="Auch Angehörige und nahestehende Personen. Das Risiko ist dann immer erhöht." />
        <Fields>
          <Field label="Risiko" error={at('risk')} hint={`Nächste Prüfung nach ${years === 1 ? 'einem Jahr' : `${years} Jahren`}`}><Select value={form.risk} onChange={(risk) => set({ risk })} options={list(risks)} /></Field>
          <Field label="Geprüft am" error={at('date')}><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
        </Fields>
        <Field label="Begründung der Einstufung" error={at('reason')}><TextArea rows={2} value={form.reason} onChange={(reason) => set({ reason })} placeholder="Örtlicher Betrieb, seit Jahren bekannt, keine Bargeschäfte über 10.000 €" /></Field>
      </Form>
    </Dialog>
  )
}

export function PaperForm({ clientId, paper: p, onClose }: { clientId: number; paper?: ClientFile['papers'][number]; onClose: () => void }) {
  const [form, setForm] = useState({ kind: p?.kind ?? ('poa' as keyof typeof paperKinds), title: p?.title ?? paperKinds.poa as string, status: p?.status ?? ('signed' as keyof typeof paperStates), signedAt: p ? p.signedAt : today(), validUntil: p?.validUntil ?? null, scope: p?.scope ?? '', database: Boolean(p?.database), note: p?.note ?? '' })
  const [error, setError] = useState<Problem>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.savePaper.useMutation({ success: 'Gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const { at, top } = problemOf(error, ['title', 'signedAt', 'validUntil'])
  const names = Object.values(paperKinds) as string[]
  return (
    <Dialog open onClose={onClose} title={p ? p.title : 'Dokument eintragen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="paper" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="paper" className="grid gap-3.5" onSubmit={() => save.mutate({ id: p?.id, clientId, ...form })}>
        {top}
        <Fields>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind, title: names.includes(form.title) || !form.title ? paperKinds[kind] : form.title })} options={list(paperKinds)} /></Field>
          <Field label="Bezeichnung" error={at('title')}><TextInput value={form.title} onChange={(title) => set({ title })} /></Field>
          <Field label="Stand"><Select value={form.status} onChange={(status) => set({ status })} options={list(paperStates)} /></Field>
          <Field label="Unterschrieben am" error={at('signedAt')}><DateInput value={form.signedAt} onChange={(signedAt) => set({ signedAt })} /></Field>
          <Field label="Gültig bis" error={at('validUntil')} hint={form.validUntil ? undefined : <>Leer lassen für unbefristet, oder <button type="button" className="text-accent" onClick={() => set({ validUntil: addMonths(form.signedAt ?? today(), 36) })}>drei Jahre</button></>}><DateInput value={form.validUntil} onChange={(validUntil) => set({ validUntil })} /></Field>
          <Field label="Umfang"><TextInput value={form.scope} onChange={(scope) => set({ scope })} placeholder="Alle Steuerarten, mit Bekanntgabe" /></Field>
        </Fields>
        {form.kind === 'poa' && <Switch checked={form.database} onChange={(database) => set({ database })} label="In der Vollmachtsdatenbank der Kammer eingetragen" hint="Nur dann ruft die Kanzlei Steuerkonto und Bescheide elektronisch ab. Der Eintrag selbst geht nur über die Kammer." />}
      </Form>
    </Dialog>
  )
}
