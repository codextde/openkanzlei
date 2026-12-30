import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { api, type Out } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Button, Combobox, DateInput, Details, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Switch, TextArea, TextInput } from '../../../kit/index.ts'
import { PartnerInput } from './shared.tsx'

type Project = Out<'industry', 'buildProject'>
type Unit = Out<'industry', 'buildProjects'>['units'][number]

export function ProjectForm({ project: p, units = [], onClose }: { project?: Project; units?: Unit[]; onClose: (id?: number) => void }) {
  const client = useClient()
  const [form, setForm] = useState(() => ({
    nr: p?.nr ?? '', name: p?.name ?? '', partnerId: p?.partnerId ?? null, contract: p?.contract ?? (null as number | null), estimate: p?.estimate || (null as number | null), percentDone: p?.percentDone ?? (null as number | null), reverse: Boolean(p?.reverse), consumer: Boolean(p?.consumer),
    retentionPercent: p?.retentionPercent ?? (0 as number | null), warrantyMonths: p?.warrantyMonths ?? (60 as number | null), acceptedOn: p?.acceptedOn ?? null, finalDoc1: p?.finalDoc1 ?? null, start: p ? p.start : today(), note: p?.note ?? null,
  }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.buildSaveProject.useMutation({ success: 'Projekt gespeichert', onSuccess: (r) => onClose(r.id) })
  const take = (nr: string) => {
    const unit = units.find((u) => u.nr === nr)
    set({ nr, ...(unit ? { name: unit.name, contract: form.contract ?? unit.planRevenue, estimate: form.estimate ?? unit.planCost } : {}) })
  }
  return (
    <Dialog
      open size="lg" title={p ? `Projekt ${p.nr} ändern` : 'Projekt anlegen'} onClose={() => onClose()}
      footer={<><Button onClick={() => onClose()}>Abbrechen</Button><Button look="primary" type="submit" form="project" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="project" onSubmit={() => save.mutate({ clientId: client.id, id: p?.id, ...form, contract: form.contract ?? 0, estimate: form.estimate ?? 0, retentionPercent: form.retentionPercent ?? 0, warrantyMonths: form.warrantyMonths ?? 0, finalDoc1: form.finalDoc1 || null, note: form.note || null })}>
        <Fields>
          <Field label="Nummer" hint={p ? undefined : 'Der Kostenträger, auf den Sie die Kosten buchen'}>{p ? <TextInput value={form.nr} disabled onChange={() => {}} /> : <Combobox free value={form.nr} options={units.map((u) => ({ value: u.nr, label: u.name }))} onChange={take} placeholder="Zum Beispiel B-301" />}</Field>
          <Field label="Bezeichnung"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Kunde"><PartnerInput kind="customer" value={form.partnerId} onChange={(partnerId) => set({ partnerId })} /></Field>
          <Field label="Beginn"><DateInput value={form.start} onChange={(start) => set({ start })} /></Field>
          <Field label="Auftragssumme ohne Umsatzsteuer"><MoneyInput value={form.contract} onChange={(contract) => set({ contract })} /></Field>
          <Field label="Geplante Kosten mit Gemeinkosten" hint="Daraus ergibt sich, wie weit das Projekt ist"><MoneyInput value={form.estimate} onChange={(estimate) => set({ estimate })} /></Field>
          <Field label="Abgenommen am" hint="Mit der Abnahme wird die Schlussrechnung fällig"><DateInput value={form.acceptedOn} onChange={(acceptedOn) => set({ acceptedOn })} /></Field>
          <Field label="Fertig in Prozent" hint="Leer: nach den Kosten gerechnet"><NumberInput value={form.percentDone} onChange={(percentDone) => set({ percentDone })} /></Field>
        </Fields>
        <div className="grid gap-1 mt-4">
          <Switch checked={form.consumer} onChange={(consumer) => set({ consumer, reverse: consumer ? false : form.reverse })} label="Privatkunde" hint="Abschläge höchstens 90 % (§ 650m BGB), Bescheinigung für die Steuererklärung" />
          <Switch checked={form.reverse} onChange={(reverse) => set({ reverse, consumer: reverse ? false : form.consumer })} label="Kunde ist selbst Bauunternehmer" hint="Er schuldet die Umsatzsteuer (§ 13b UStG), Ihre Rechnung geht ohne Steuer raus" />
        </div>
        <Details label="Einbehalt, Schlussrechnung und Notiz" open={Boolean(p?.finalDoc1 || p?.note)}>
          <Fields>
            <Field label="Sicherheitseinbehalt in Prozent"><NumberInput value={form.retentionPercent} onChange={(retentionPercent) => set({ retentionPercent })} /></Field>
            <Field label="Gewährleistung in Monaten" hint="60 nach BGB für Bauwerke, 48 nach VOB/B"><NumberInput value={form.warrantyMonths} digits={0} onChange={(warrantyMonths) => set({ warrantyMonths })} /></Field>
            {!p?.finalDocId && <Field label="Nummer der Schlussrechnung" hint="Nur wenn sie aus einem anderen Programm kommt"><TextInput value={form.finalDoc1} onChange={(finalDoc1) => set({ finalDoc1 })} /></Field>}
          </Fields>
          <Field label="Notiz" className="mt-3.5"><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
        </Details>
      </Form>
    </Dialog>
  )
}
