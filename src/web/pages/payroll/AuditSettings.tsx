import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, DateInput, Dialog, Field, Fields, Form, Select, TextInput } from '../../kit/index.ts'

type Audit = Out<'payroll', 'audit'>
export const reasons = [{ value: 1 as const, label: 'Betriebsprüfung ist angekündigt' }, { value: 2 as const, label: 'Wechsel des Lohnprogramms' }, { value: 3 as const, label: 'Wechsel des Dienstleisters' }]
const credits = [{ value: 3 as const, label: 'Nein' }, { value: 1 as const, label: 'Ja, geführt im Lohnprogramm' }, { value: 2 as const, label: 'Ja, geführt bei jemand anderem' }]

/** What the files for the audit of the pension insurance need beside the pay slips and the books. */
export function AuditSettings({ audit, onClose, onSaved }: { audit: Audit; onClose: () => void; onSaved: () => void }) {
  const client = useClient()
  const [v, setV] = useState(audit.settings)
  const [own, setOwn] = useState(audit.companyNumber)
  const set = (change: Partial<typeof v>) => setV({ ...v, ...change })
  const contact = (change: Partial<typeof v.contact>) => set({ contact: { ...v.contact, ...change } })
  const save = api.payroll.saveAudit.useMutation({ success: 'Gespeichert', onSuccess: () => (onSaved(), onClose()) })
  const digits = (text: string) => text.replace(/\s/g, '')
  return (
    <Dialog open onClose={onClose} title="Angaben zur Betriebsprüfung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="audit-settings" busy={save.isPending}>Speichern</Button></>}>
      <Form id="audit-settings" onSubmit={() => save.mutate({ clientId: client.id, settings: v, companyNumber: own })} className="flex flex-col gap-4">
        <Fields>
          <Field label="Anlass"><Select value={v.reason} onChange={(reason) => set({ reason })} options={reasons} /></Field>
          {v.reason === 1 && <Field label="Schreiben vom" hint="Datum der Prüfankündigung"><DateInput value={v.announced} onChange={(announced) => set({ announced })} /></Field>}
          {v.reason === 1 && <Field label="Prüfzeitraum von" hint="Leer: fünf Kalenderjahre vor dem Schreiben"><DateInput value={v.from} onChange={(from) => set({ from })} /></Field>}
          {v.reason === 1 && <Field label="Prüfzeitraum bis"><DateInput value={v.to} onChange={(to) => set({ to })} /></Field>}
          {(v.reason === 2 || v.reason === 3) && <Field label="Tag des Wechsels" hint="Letzter Tag mit dem bisherigen Programm oder Dienstleister"><DateInput value={v.changed} onChange={(changed) => set({ changed })} /></Field>}
          <Field label="Betriebsnummer des Mandanten"><TextInput value={own} maxLength={8} inputMode="numeric" onChange={(t) => setOwn(digits(t))} /></Field>
          <Field label="Betriebsnummer der Kanzlei" hint="Leer: Der Mandant ist selbst Absender."><TextInput value={v.sender} maxLength={8} inputMode="numeric" onChange={(t) => set({ sender: digits(t) })} /></Field>
          <Field label="Gesonderte Absendernummer" hint="Nur wenn die ITSG eine vergeben hat. Sie beginnt mit A."><TextInput value={v.senderNumber} maxLength={8} onChange={(t) => set({ senderNumber: digits(t).toUpperCase() })} /></Field>
          <Field label="Ansprechpartner"><TextInput value={v.contact.name} maxLength={30} onChange={(name) => contact({ name })} /></Field>
          <Field label="Anrede"><Select value={v.contact.sex} onChange={(sex) => contact({ sex })} options={{ W: 'Frau', M: 'Herr' }} /></Field>
          <Field label="Telefon"><TextInput value={v.contact.phone} maxLength={20} onChange={(phone) => contact({ phone })} /></Field>
          <Field label="E-Mail"><TextInput value={v.contact.email} type="email" maxLength={70} onChange={(email) => contact({ email })} /></Field>
        </Fields>
        <Fields>
          <Field label="Ergebnis der Prüfung elektronisch" hint="Muss beantwortet sein. Mit Ja kommt der Bescheid nicht mehr per Post."><Select value={v.electronic === null ? null : v.electronic ? 'yes' : 'no'} onChange={(x) => set({ electronic: x === 'yes' })} options={{ yes: 'Ja', no: 'Nein, per Post' }} /></Field>
          {v.electronic && <Field label="E-Mail für das Ergebnis"><TextInput value={v.resultMail} type="email" maxLength={70} onChange={(resultMail) => set({ resultMail })} /></Field>}
        </Fields>
        <Checkbox checked={v.questions !== null} onChange={(on) => set({ questions: on ? { wageTaxAudit: false, family: false } : null })} label="Fragebogen der Prüfung gleich mit beantworten (freiwillig)" />
        {v.questions && (
          <div className="pl-7 flex flex-col gap-2">
            <Checkbox checked={v.questions.wageTaxAudit} onChange={(wageTaxAudit) => set({ questions: { ...v.questions!, wageTaxAudit } })} label="Seit Beginn des Prüfzeitraums lief eine Lohnsteuer-Außenprüfung" />
            <Checkbox checked={v.questions.family} onChange={(family) => set({ questions: { ...v.questions!, family } })} label="Ehegatte, Lebenspartner, Kinder oder Enkel arbeiten mit, ohne gemeldet zu sein und ohne Bescheid über ihren Status (nur Einzelunternehmen)" />
            <Field label="Wertguthaben nach § 7b SGB IV" hint="Leer: nach den Vereinbarungen bei den Mitarbeitern"><Select value={v.questions.credits ?? null} onChange={(c) => set({ questions: { ...v.questions!, credits: c } })} options={credits} empty="Aus den Mitarbeiterdaten" /></Field>
          </div>
        )}
      </Form>
    </Dialog>
  )
}
