import { useState } from 'react'
import { type Trade, trades } from '~/core/industry/developer/plan.ts'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { AccountInput, Button, Checkbox, confirm, DateInput, Details, Dialog, Field, Fields, Form, MoneyInput, Switch, TextArea, TextInput } from '../../../kit/index.ts'
import type { SiteRow } from './shared.tsx'

export function SiteForm({ site: s, onClose }: { site: SiteRow | null; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState(() => ({
    nr: s?.nr ?? '', name: s?.name ?? '', street: s?.street ?? null, zip: s?.zip ?? null, city: s?.city ?? null, leasehold: Boolean(s?.leasehold), missing: s?.missing ?? ([] as Trade[]), permitOn: s?.permitOn ?? null,
    estimate: s?.estimate || (null as number | null), openTax: s?.openTax || (null as number | null), costBefore: s?.costBefore || (null as number | null), escrow: s?.escrow ?? null, note: s?.note ?? null,
  }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.devSaveSite.useMutation({ success: 'Bauvorhaben gespeichert', onSuccess: () => onClose() })
  const remove = api.industry.devRemoveSite.useMutation({ success: 'Bauvorhaben gelöscht', onSuccess: () => onClose() })
  return (
    <Dialog
      open size="lg" title={s ? `Bauvorhaben ${s.nr} ändern` : 'Bauvorhaben anlegen'} onClose={onClose}
      footer={
        <>
          {s && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: `Bauvorhaben ${s.nr} löschen?`, text: 'Einheiten und Ratenpläne gehen verloren. Der Kostenträger und alle Buchungen bleiben.', action: 'Löschen' })) && remove.mutate({ clientId, id: s.id })}>Löschen</Button>}
          <Button onClick={onClose}>Abbrechen</Button>
          <Button look="primary" type="submit" form="site" busy={save.isPending}>Speichern</Button>
        </>
      }
    >
      <Form id="site" onSubmit={() => save.mutate({ clientId, id: s?.id, ...form, street: form.street || null, zip: form.zip || null, city: form.city || null, escrow: form.escrow || null, note: form.note || null, estimate: form.estimate ?? 0, openTax: form.openTax ?? 0, costBefore: form.costBefore ?? 0 })}>
        <Fields>
          <Field label="Nummer" hint="Der Kostenträger, auf den Sie alle Kosten buchen"><TextInput value={form.nr} disabled={Boolean(s)} placeholder="Zum Beispiel BV-01" onChange={(nr) => set({ nr })} /></Field>
          <Field label="Bezeichnung"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Straße"><TextInput value={form.street} onChange={(street) => set({ street })} /></Field>
          <Fields>
            <Field label="PLZ"><TextInput value={form.zip} onChange={(zip) => set({ zip })} /></Field>
            <Field label="Ort"><TextInput value={form.city} onChange={(city) => set({ city })} /></Field>
          </Fields>
          <Field label="Baugenehmigung vom" hint="Ohne sie dürfen Käufer noch nichts zahlen"><DateInput value={form.permitOn} onChange={(permitOn) => set({ permitOn })} /></Field>
          <Field label="Geplante Kosten mit Grundstück" hint="Daraus ergibt sich ein drohender Verlust"><MoneyInput value={form.estimate} onChange={(estimate) => set({ estimate })} /></Field>
        </Fields>
        <Details label="Grundstück, Gewerke und Sonderkonto" open={Boolean(s && (s.leasehold || s.missing.length || s.escrow || s.openTax || s.costBefore || s.note))}>
          <Switch checked={form.leasehold} onChange={(leasehold) => set({ leasehold })} label="Erbbaurecht" hint="Die erste Rate beträgt dann 20 statt 30 % (§ 3 Abs. 2 MaBV)" />
          <p className="font-medium mt-4 mb-1">Welche Gewerke fallen an?</p>
          <p className="text-muted mb-2">Fehlt eines, verteilt sich sein Anteil auf die anderen Raten.</p>
          <div className="grid gap-1 sm:grid-cols-2">
            {(Object.entries(trades) as [Trade, string][]).map(([key, label]) => <Checkbox key={key} checked={!form.missing.includes(key)} label={label} onChange={(on) => set({ missing: on ? form.missing.filter((m) => m !== key) : [...form.missing, key] })} />)}
          </div>
          <div className="mt-4">
            <Fields>
              <Field label="Sonderkonto für Kundengelder" hint="Nur nötig, wenn Käufer mehr zahlen als die Raten (§ 6 MaBV)"><AccountInput only="money" value={form.escrow} onChange={(escrow) => set({ escrow })} /></Field>
              <Field label="Nicht abgezogene Vorsteuer" hint="Umsatzsteuer der Baurechnungen, die in den Kosten steckt"><MoneyInput value={form.openTax} onChange={(openTax) => set({ openTax })} /></Field>
              <Field label="Kosten vor Beginn dieser Buchführung" hint="Zählen zum Bestand dazu"><MoneyInput value={form.costBefore} onChange={(costBefore) => set({ costBefore })} /></Field>
            </Fields>
          </div>
          <Field label="Notiz" className="mt-3.5"><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
        </Details>
      </Form>
    </Dialog>
  )
}
