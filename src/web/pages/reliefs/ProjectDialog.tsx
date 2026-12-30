import { useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, DateInput, Dialog, Field, Fields, Form, MoneyInput, Select, TextArea, TextInput } from '../../kit/index.ts'
import type { Project } from './shared.tsx'

export function ProjectDialog({ row, onClose }: { row: Project | null; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({ title: row?.title ?? '', number: row?.number ?? '', mode: row?.mode ?? ('own' as const), start: row?.start ?? null, end: row?.end ?? null, appliedOn: row?.appliedOn ?? null, decidedOn: row?.decidedOn ?? null, certificate: row?.certificate ?? '', aid: row?.aid ?? 0, note: row?.note ?? '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.reliefs.saveProject.useMutation({ success: 'Vorhaben gespeichert', onSuccess: onClose, onError: (e) => Boolean(e.field) })
  const error = (field: string) => (save.error?.field === field ? save.error.message : undefined)
  const ready = form.title.trim().length > 2 && form.start !== null
  return (
    <Dialog open size="lg" onClose={onClose} title={row ? 'Vorhaben ändern' : 'Vorhaben anlegen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="research-project" disabled={!ready} busy={save.isPending}>Speichern</Button></>}>
      <Form id="research-project" className="grid gap-4" onSubmit={() => ready && save.mutate({ clientId: client.id, id: row?.id, ...form, start: form.start!, number: form.number || null, certificate: form.certificate || null, note: form.note || null })}>
        <Field label="Bezeichnung" error={error('title')}><TextInput value={form.title} onChange={(title) => set({ title })} /></Field>
        <Fields columns={3}>
          <Field label="Durchführung"><Select value={form.mode} onChange={(mode) => set({ mode })} options={{ own: 'Eigene Forschung', contract: 'Auftrag an Dritte', cooperation: 'Kooperation' }} /></Field>
          <Field label="Beginn der Arbeiten" error={error('start')}><DateInput value={form.start} onChange={(start) => set({ start })} /></Field>
          <Field label="Ende" error={error('end')}><DateInput value={form.end} onChange={(end) => set({ end })} /></Field>
        </Fields>
        <Fields columns={4}>
          <Field label="Bescheinigung beantragt"><DateInput value={form.appliedOn} onChange={(appliedOn) => set({ appliedOn })} /></Field>
          <Field label="Bescheinigung vom" error={error('decidedOn')}><DateInput value={form.decidedOn} onChange={(decidedOn) => set({ decidedOn })} /></Field>
          <Field label="Vorhabens-ID"><TextInput value={form.number} onChange={(number) => set({ number })} /></Field>
          <Field label="Aktenzeichen"><TextInput value={form.certificate} onChange={(certificate) => set({ certificate })} /></Field>
        </Fields>
        <p className="text-sm text-muted">Die Bescheinigung stellt die Bescheinigungsstelle Forschungszulage (BSFZ) aus, der Antrag läuft unter bescheinigung-forschungszulage.de.</p>
        <Field label="Bisherige staatliche Beihilfen für das Vorhaben" hint="Mit den Forschungszulagen früherer Jahre. Bis Ende 2025 sind höchstens 15 Mio. € erlaubt, seit 2026 höchstens 25 Mio. €."><MoneyInput value={form.aid} onChange={(aid) => set({ aid: aid ?? 0 })} /></Field>
        <Field label="Inhalt und technisches Risiko"><TextArea rows={3} value={form.note} onChange={(note) => set({ note })} /></Field>
      </Form>
    </Dialog>
  )
}
