import { useState } from 'react'
import { api, type Out } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { AccountInput, Button, DateInput, Details, Dialog, Field, Fields, Form, NumberInput, Segmented, Select, Switch, TextArea, TextInput } from '../../../kit/index.ts'

export type EstateObject = Out<'industry', 'estateObject'>

export function ObjectForm({ object: o, onClose }: { object?: EstateObject; onClose: (id?: number) => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState(() => ({
    kind: o?.kind ?? ('house' as EstateObject['kind']), name: o?.name ?? '', street: o?.street ?? '', zip: o?.zip ?? '', city: o?.city ?? '', cost1: o?.cost1 ?? '', bank: o?.bank ?? '', books: o ? Boolean(o.books) : true, heatShare: o?.heatShare ?? (70 as number | null),
    basis: o?.basis ?? ('degree' as EstateObject['basis']), shop: Boolean(o?.shop), limits: o?.limits ?? (0 as 0 | 1 | 2), since: o?.since ?? null, note: o?.note ?? '',
  }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.estateSaveObject.useMutation({ success: 'Objekt gespeichert', onSuccess: (r) => onClose(r.id) })
  return (
    <Dialog open size="lg" title={o ? `${o.name} ändern` : 'Objekt anlegen'} onClose={() => onClose()} footer={<><Button onClick={() => onClose()}>Abbrechen</Button><Button look="primary" type="submit" form="object" busy={save.isPending}>Speichern</Button></>}>
      <Form id="object" onSubmit={() => save.mutate({ clientId, id: o?.id, ...form, street: form.street || null, zip: form.zip || null, city: form.city || null, bank: form.bank || null, heatShare: form.heatShare ?? 0, note: form.note || null })}>
        {!o && <div className="mb-4"><Segmented label="Art" value={form.kind} onChange={(kind) => set({ kind })} items={[{ value: 'house', label: 'Mietshaus' }, { value: 'weg', label: 'Eigentümergemeinschaft' }]} /></div>}
        <Fields>
          <Field label="Bezeichnung"><TextInput value={form.name} onChange={(name) => set({ name })} autoFocus /></Field>
          <Field label="Straße"><TextInput value={form.street} onChange={(street) => set({ street })} /></Field>
          <Field label="Postleitzahl"><TextInput value={form.zip} onChange={(zip) => set({ zip })} /></Field>
          <Field label="Ort"><TextInput value={form.city} onChange={(city) => set({ city })} /></Field>
          <Field label="Kostenstelle" hint="Buchungen mit dieser Kostenstelle gehören zum Objekt"><TextInput value={form.cost1} onChange={(cost1) => set({ cost1 })} placeholder="Zum Beispiel L8" /></Field>
          <Field label="Eigenes Bankkonto" hint="Leer: kein Hauskonto"><AccountInput only="money" value={form.bank} onChange={(bank) => set({ bank })} /></Field>
          <Field label={form.kind === 'weg' ? 'Verwaltet seit' : 'Gekauft am'} hint="Zeiträume davor rechnet der Vorgänger ab. Leer: schon immer"><DateInput value={form.since} onChange={(since) => set({ since })} /></Field>
        </Fields>
        <div className="mt-4"><Switch checked={form.books} onChange={(books) => set({ books })} label="Hier gebucht" hint="Aus: Die Buchhaltung läuft woanders. Mieten und Kosten tragen Sie dann nur für die Abrechnung ein." /></div>
        <Details label="Heizung und CO2">
          <Fields>
            <Field label="Heizkosten nach Verbrauch in Prozent" hint="50 bis 70 %, der Rest nach Fläche (§ 7 HeizkostenV)"><NumberInput value={form.heatShare} digits={0} onChange={(heatShare) => set({ heatShare })} /></Field>
            <Field label="Fester Teil beim Mieterwechsel"><Select value={form.basis} onChange={(basis) => set({ basis })} options={{ degree: 'Nach Gradtagen', time: 'Nach Kalendertagen' }} /></Field>
            <Field label="Vorgaben gegen eine Sanierung" hint="Zum Beispiel Denkmalschutz (§ 9 CO2KostAufG)"><Select value={String(form.limits)} onChange={(v) => set({ limits: Number(v) as 0 | 1 | 2 })} options={{ 0: 'Keine', 1: 'Dämmung oder Heizung eingeschränkt', 2: 'Beides eingeschränkt' }} /></Field>
            <Field label="Gebäude"><Select value={form.shop ? 'shop' : 'home'} onChange={(v) => set({ shop: v === 'shop' })} options={{ home: 'Wohngebäude', shop: 'Kein Wohngebäude, CO2-Kosten je zur Hälfte' }} /></Field>
          </Fields>
          <Field label="Notiz" className="mt-3.5"><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
        </Details>
      </Form>
    </Dialog>
  )
}
