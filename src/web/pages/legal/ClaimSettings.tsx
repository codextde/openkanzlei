import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { titleKinds } from '~/core/legal/labels.ts'
import { limitationEnd, limitationKinds, type LimitationKind, type Suspension } from '~/core/legal/periods.ts'
import dunning from '~/data/recht/mahnung.json'
import { api, type ApiError } from '../../api.ts'
import { Button, Combobox, DateInput, Field, Fields, Form, Select, Sheet, TextInput } from '../../kit/index.ts'
import { EditRows } from '../advisory/shared.tsx'
import type { ClaimData } from './MatterClaims.tsx'

const catalogue = dunning.catalogue.map(([no, label]) => ({ value: String(no), label: String(label) })).sort((a, b) => a.label.localeCompare(b.label, 'de'))

export function ClaimSettings({ claim, onClose }: { claim: ClaimData; onClose: () => void }) {
  const { title, debtorId, reason, creditOrder, limitation, limitationFrom, suspensions, orderRef, orderServed, titleKind, titleDate, titleRef, titleCourt } = claim
  const [form, setForm] = useState({ title, debtorId, reason, creditOrder, limitation, limitationFrom, suspensions, orderRef, orderServed, titleKind, titleDate, titleRef, titleCourt, catalogue: claim.catalogue })
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.legal.saveClaim.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  const { end } = limitationEnd(form.limitation, form.limitationFrom, form.suspensions)
  return (
    <Sheet open size="lg" onClose={onClose} title="Grundlage der Forderung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="basis" busy={save.isPending} disabled={!form.title.trim()}>Speichern</Button></>}>
      <Form id="basis" onSubmit={() => save.mutate({ id: claim.id, ...form })} className="grid gap-6">
        <Fields>
          <Field label="Bezeichnung"><TextInput value={form.title} onChange={(v) => set({ title: v })} /></Field>
          <Field label="Schuldner" error={error?.field === 'debtorId' ? error.message : undefined}><Select value={form.debtorId} onChange={(id) => set({ debtorId: Number(id) || null })} options={claim.debtors.map((d) => ({ value: d.id, label: d.name }))} /></Field>
          <Field label="Grund"><TextInput value={form.reason} onChange={(v) => set({ reason: v || null })} /></Field>
          <Field label="Katalognummer für den Mahnbescheid" hint="Katalog der Mahngerichte von 2009; im Online-Mahnantrag prüfen"><Combobox options={catalogue} value={form.catalogue === null ? '' : String(form.catalogue)} onChange={(v) => set({ catalogue: Number(v) || null })} placeholder="Suchen, z. B. Werkvertrag" /></Field>
          <Field label="Anrechnung von Zahlungen"><Select value={form.creditOrder} onChange={(v) => set({ creditOrder: v })} options={{ law: 'Kosten, Zinsen, Hauptforderung (§ 367 BGB)', loan: 'Verbraucherdarlehen (§ 497 BGB)' }} /></Field>
        </Fields>
        <section>
          <h3 className="font-semibold mb-3">Verjährung</h3>
          <Fields>
            <Field label="Frist"><Select value={form.limitation} onChange={(v) => set({ limitation: v })} options={Object.fromEntries(Object.entries(limitationKinds).map(([k, v]) => [k, v.label])) as Record<LimitationKind, string>} /></Field>
            <Field label={limitationKinds[form.limitation].start}><DateInput value={form.limitationFrom} onChange={(d) => d && set({ limitationFrom: d })} /></Field>
          </Fields>
          <p className="my-3">{end ? <>Verjährt am <span className="font-semibold">{formatDate(end)}</span></> : 'Gehemmt, solange kein Ende der Hemmung eingetragen ist'} <span className="text-muted">({limitationKinds[form.limitation].law})</span></p>
          <EditRows<Suspension> rows={form.suspensions} onChange={(v) => set({ suspensions: v })} create={() => ({ from: today(), to: null })} add="Hemmung" empty="Keine Hemmung. Verhandlungen, Mahnbescheid und Klage halten die Frist an (§§ 203, 204 BGB)."
            columns={[{ label: 'Gehemmt von', width: '1fr', cell: (r, change) => <DateInput value={r.from} onChange={(d) => d && change({ from: d })} /> }, { label: 'bis', width: '1fr', cell: (r, change) => <DateInput placeholder="läuft noch" value={r.to} onChange={(to) => change({ to })} /> }]} />
        </section>
        {!form.titleKind && (
          <section>
            <h3 className="font-semibold mb-3">Mahnbescheid</h3>
            <Fields><Field label="Zugestellt am" hint="Danach laufen sechs Monate für den Vollstreckungsbescheid; die Frist kommt ins Fristenbuch"><DateInput value={form.orderServed} onChange={(d) => set({ orderServed: d })} /></Field><Field label="Geschäftsnummer des Mahngerichts"><TextInput value={form.orderRef} onChange={(v) => set({ orderRef: v || null })} /></Field></Fields>
          </section>
        )}
        <section>
          <h3 className="font-semibold mb-3">Titel</h3>
          <Fields>
            <Field label="Art"><Select value={form.titleKind ?? undefined} empty="Noch kein Titel" onChange={(v) => set({ titleKind: v || null })} options={titleKinds} /></Field>
            {form.titleKind && <><Field label="Vom"><DateInput value={form.titleDate} onChange={(d) => set({ titleDate: d })} /></Field><Field label="Gericht oder Notar"><TextInput value={form.titleCourt} onChange={(v) => set({ titleCourt: v || null })} /></Field><Field label="Aktenzeichen"><TextInput value={form.titleRef} onChange={(v) => set({ titleRef: v || null })} /></Field></>}
          </Fields>
          {form.titleKind && form.limitation !== 'titled' && <p className="mt-3"><Button size="sm" onClick={() => set({ limitation: 'titled', limitationFrom: form.titleDate ?? form.limitationFrom, suspensions: [] })}>Verjährung auf 30 Jahre ab Titel stellen</Button></p>}
        </section>
      </Form>
    </Sheet>
  )
}
