import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Combobox, confirm, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, Switch, TextArea, TextInput } from '../../kit/index.ts'

type Center = Out<'costing', 'centers'>[number]
const blank = { nr: '', name: '', active: true, parent: null, area: 'none', type: null, groupName: null, responsible: null, space: null, staff: null, start: null, end: null, partnerId: null, planRevenue: null, planCost: null, status: null, note: null }
const areas = [{ value: 'none', label: 'Ohne Bereich' }, { value: 'general', label: 'Allgemein (wird umgelegt)' }, { value: 'material', label: 'Material' }, { value: 'production', label: 'Fertigung' }, { value: 'admin', label: 'Verwaltung' }, { value: 'sales', label: 'Vertrieb' }]

export function CenterForm({ dimension, center, onClose, onRemoved }: { dimension: 1 | 2; center?: Center; onClose: () => void; onRemoved?: () => void }) {
  const client = useClient()
  const word = dimension === 1 ? 'Kostenstelle' : 'Kostenträger'
  const [form, setForm] = useState(() => ({ ...blank, ...(center && { ...center, active: Boolean(center.active) }) }) as Omit<Center, 'active'> & { active: boolean })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(null)
  const others = api.costing.centers.use({ clientId: client.id, dimension })
  const partners = api.ledger.partners.use(dimension === 2 ? { clientId: client.id, kind: 'customer' } : false)
  const save = api.costing.saveCenter.useMutation({ success: `${word} gespeichert`, onSuccess: onClose, onError: (e) => (setWrong({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.costing.removeCenter.useMutation({ success: `${word} gelöscht`, onSuccess: () => (onClose(), onRemoved?.()) })
  const error = (field: string) => (wrong?.field === field ? wrong.text : undefined)
  const submit = () => {
    const { nr, name, active, parent, area, type, groupName, responsible, space, staff, start, end, partnerId, planRevenue, planCost, status, note } = form
    save.mutate({ clientId: client.id, dimension, nr, name, active, parent: parent || null, area, type: type || null, groupName: groupName || null, responsible: responsible || null, space, staff, start, end, partnerId, planRevenue, planCost, status: status || null, note: note || null })
  }
  return (
    <Dialog
      open size="lg" onClose={onClose} title={center ? `${word} ${center.nr}` : `${word} anlegen`}
      footer={
        <>
          {center?.id && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: `${word} ${center.nr} löschen?`, text: 'Das geht nur, wenn noch nichts darauf gebucht ist.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, dimension, nr: center.nr })}>Löschen</Button>}
          <Button onClick={onClose}>Abbrechen</Button>
          <Button look="primary" type="submit" form="center" busy={save.isPending}>Speichern</Button>
        </>
      }
    >
      <Form id="center" onSubmit={submit}>
        <Fields columns={2}>
          <Field label="Nummer" error={error('nr')}><TextInput value={form.nr} onChange={(nr) => set({ nr })} disabled={Boolean(center)} autoFocus={!center} /></Field>
          <Field label="Bezeichnung" error={error('name')}><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          {dimension === 1 && <Field label="Bereich" hint="Bestimmt den Zuschlagssatz im BAB."><Select value={form.area} onChange={(area) => set({ area })} options={areas as { value: Center['area']; label: string }[]} /></Field>}
          <Field label="Übergeordnet" error={error('parent')}><Combobox value={form.parent} onChange={(parent) => set({ parent })} placeholder="Keine" options={(others.data ?? []).filter((o) => o.nr !== form.nr).map((o) => ({ value: o.nr, label: o.name }))} /></Field>
          {dimension === 1 ? (
            <>
              <Field label="Art"><TextInput value={form.type} onChange={(type) => set({ type })} placeholder="Hilfs- oder Hauptkostenstelle" /></Field>
              <Field label="Verantwortlich"><TextInput value={form.responsible} onChange={(responsible) => set({ responsible })} /></Field>
              <Field label="Fläche in m²"><NumberInput value={form.space} onChange={(space) => set({ space })} /></Field>
              <Field label="Mitarbeiter"><NumberInput value={form.staff} onChange={(staff) => set({ staff })} /></Field>
            </>
          ) : (
            <>
              <Field label="Kunde" error={error('partnerId')}>
                <Combobox value={partners.data?.find((p) => p.id === form.partnerId)?.account} placeholder="Kein Kunde" options={(partners.data ?? []).map((p) => ({ value: p.account, label: p.name }))} onChange={(account) => set({ partnerId: partners.data?.find((p) => p.account === account)?.id ?? null })} />
              </Field>
              <Field label="Stand"><Select value={form.status} onChange={(status) => set({ status })} empty="Ohne Angabe" options={[{ value: 'angeboten', label: 'Angeboten' }, { value: 'laufend', label: 'Laufend' }, { value: 'abgeschlossen', label: 'Abgeschlossen' }]} /></Field>
              <Field label="Geplanter Erlös"><MoneyInput value={form.planRevenue} onChange={(planRevenue) => set({ planRevenue })} /></Field>
              <Field label="Geplante Kosten"><MoneyInput value={form.planCost} onChange={(planCost) => set({ planCost })} /></Field>
              <Field label="Beginn"><DateInput value={form.start} onChange={(start) => set({ start })} /></Field>
              <Field label="Ende"><DateInput value={form.end} onChange={(end) => set({ end })} /></Field>
              <Field label="Verantwortlich"><TextInput value={form.responsible} onChange={(responsible) => set({ responsible })} /></Field>
            </>
          )}
          <Field label="Gruppe"><TextInput value={form.groupName} onChange={(groupName) => set({ groupName })} /></Field>
          <Field label="Notiz" className="sm:col-span-2"><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
        </Fields>
        {center && <div className="mt-3"><Switch checked={form.active} onChange={(active) => set({ active })} label="Aktiv" hint="Nicht aktive Nummern fehlen in der Auswahl beim Buchen." /></div>}
      </Form>
    </Dialog>
  )
}
