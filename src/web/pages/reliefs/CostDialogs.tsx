import { type ReactNode, useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import { SegmentField } from './PersonDialog.tsx'
import type { Data } from './shared.tsx'

interface FrameProps {
  title: string
  data: Data
  ready: boolean
  busy: boolean
  projectId: number | null
  onProject: (id: number) => void
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}
const Frame = ({ title, data, ready, busy, projectId, onProject, onSubmit, onClose, children }: FrameProps) => (
  <Dialog open size="lg" onClose={onClose} title={title} hint={`Wirtschaftsjahr ${data.period.name}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="research-cost" disabled={!ready || projectId === null} busy={busy}>Speichern</Button></>}>
    <Form id="research-cost" className="grid gap-4" onSubmit={() => ready && projectId !== null && onSubmit()}>
      <Field label="Vorhaben"><Select value={projectId} onChange={onProject} options={data.projects.map((p) => ({ value: p.id, label: p.title }))} /></Field>
      {children}
    </Form>
  </Dialog>
)
const useSave = (onClose: () => void) => api.reliefs.saveCost.useMutation({ success: 'Gespeichert', onSuccess: onClose })
const firstProject = (data: Data, id: number | null | undefined) => id ?? (data.projects.length === 1 ? data.projects[0]!.id : null)
const countries = Object.fromEntries(['DE', 'AT', 'BE', 'BG', 'CY', 'CZ', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'].map((code) => [code, new Intl.DisplayNames('de', { type: 'region' }).of(code)!]))

export function ContractDialog({ data, row, onClose }: { data: Data; row: Data['contracts'][number] | null; onClose: () => void }) {
  const client = useClient()
  const [projectId, setProject] = useState(firstProject(data, row?.projectId))
  const [form, setForm] = useState({ segment: row?.segment ?? data.segments.at(-1)!.from, name: row?.name ?? '', address: row?.address ?? '', country: row?.country ?? 'DE', taxNumber: row?.taxNumber ?? '', ordered: row?.ordered ?? null, fee: row?.fee ?? null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = useSave(onClose)
  return (
    <Frame title="Auftrag an Dritte" data={data} busy={save.isPending} ready={form.name.trim().length > 1 && form.ordered !== null && Boolean(form.fee)} projectId={projectId} onProject={setProject} onClose={onClose}
      onSubmit={() => save.mutate({ clientId: client.id, id: row?.id, fiscalEnd: data.period.end, projectId, cost: { kind: 'contract', ...form, ordered: form.ordered!, fee: form.fee! } })}>
      <Fields>
        <Field label="Auftragnehmer"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
        <Field label="Anschrift"><TextInput value={form.address} onChange={(address) => set({ address })} /></Field>
        <Field label="Land der Geschäftsleitung" hint="Nur EU und EWR sind begünstigt"><Select value={form.country} onChange={(country) => set({ country })} options={countries} /></Field>
        <Field label="Steuernummer"><TextInput value={form.taxNumber} onChange={(taxNumber) => set({ taxNumber })} /></Field>
        <Field label="Beauftragt am" hint="Bis 27.03.2024 zählen 60 %, danach 70 %"><DateInput value={form.ordered} onChange={(ordered) => set({ ordered })} /></Field>
        <Field label="Entgelt im Wirtschaftsjahr" hint="Ohne abziehbare Vorsteuer und ohne Unteraufträge"><MoneyInput value={form.fee} onChange={(fee) => set({ fee })} /></Field>
        <SegmentField data={data} value={form.segment} onChange={(segment) => set({ segment })} />
      </Fields>
    </Frame>
  )
}

export function AssetDialog({ data, row, onClose }: { data: Data; row: Data['assets'][number] | null; onClose: () => void }) {
  const client = useClient()
  const [projectId, setProject] = useState(firstProject(data, row?.projectId))
  const [form, setForm] = useState({ segment: row?.segment ?? data.segments.at(-1)!.from, name: row?.name ?? '', acquired: row?.acquired ?? null, opening: row?.opening ?? null, closing: row?.closing ?? 0, idle: row?.idle ?? 0, percent: row?.percent ?? 100 })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = useSave(onClose)
  const bought = form.acquired !== null && form.acquired >= data.period.start
  return (
    <Frame title="Gerät oder Maschine" data={data} busy={save.isPending} ready={form.name.trim().length > 1 && form.acquired !== null && Boolean(form.opening)} projectId={projectId} onProject={setProject} onClose={onClose}
      onSubmit={() => save.mutate({ clientId: client.id, id: row?.id, fiscalEnd: data.period.end, projectId, cost: { kind: 'asset', ...form, acquired: form.acquired!, opening: form.opening! } })}>
      <Fields>
        <Field label="Bezeichnung"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
        <Field label="Angeschafft am" hint="Zählt nur nach dem 27.03.2024"><DateInput value={form.acquired} onChange={(acquired) => set({ acquired })} /></Field>
        <Field label={bought ? 'Anschaffungskosten' : 'Buchwert am Anfang des Jahres'}><MoneyInput value={form.opening} onChange={(opening) => set({ opening })} /></Field>
        <Field label="Buchwert am Ende des Jahres" hint="Beim Verkauf der Buchwert an diesem Tag"><MoneyInput value={form.closing} onChange={(closing) => set({ closing: closing ?? 0 })} /></Field>
        <Field label="Nutzung im Vorhaben in Prozent"><NumberInput value={form.percent} onChange={(percent) => set({ percent: percent ?? 0 })} /></Field>
        <Field label="Volle Monate ohne Vorhaben" hint="Etwa nach dem Ende der Forschung"><NumberInput digits={0} value={form.idle} onChange={(idle) => set({ idle: idle ?? 0 })} /></Field>
        <SegmentField data={data} value={form.segment} onChange={(segment) => set({ segment })} />
      </Fields>
      <p className="text-sm text-muted">Geringwertige Wirtschaftsgüter und Sammelposten zählen nicht. Die BSFZ muss die Erforderlichkeit bescheinigt haben.</p>
    </Frame>
  )
}

export function FundingDialog({ data, row, onClose }: { data: Data; row: Data['fundings'][number] | null; onClose: () => void }) {
  const client = useClient()
  const [projectId, setProject] = useState(firstProject(data, row?.projectId))
  const [form, setForm] = useState({ segment: row?.segment ?? data.segments.at(-1)!.from, name: row?.name ?? '', granted: row?.granted ?? null, amount: row?.amount ?? null, covers: row?.covers ?? ('wages' as const), costs: row?.costs ?? null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = useSave(onClose)
  return (
    <Frame title="Andere Förderung" data={data} busy={save.isPending} ready={form.name.trim().length > 1 && form.granted !== null && form.costs !== null} projectId={projectId} onProject={setProject} onClose={onClose}
      onSubmit={() => save.mutate({ clientId: client.id, id: row?.id, fiscalEnd: data.period.end, projectId, cost: { kind: 'funding', ...form, granted: form.granted!, amount: form.amount ?? 0, costs: form.costs! } })}>
      <Fields>
        <Field label="Geber und Programm"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
        <Field label="Bewilligt am"><DateInput value={form.granted} onChange={(granted) => set({ granted })} /></Field>
        <Field label="Höhe der Förderung"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
        <Field label="Damit bezahlt"><Select value={form.covers} onChange={(covers) => set({ covers })} options={data.costKinds} /></Field>
        <Field label="Geförderte Aufwendungen in diesem Jahr" hint="Sie zählen bei der Forschungszulage nicht noch einmal (§ 7 Abs. 2 FZulG)"><MoneyInput value={form.costs} onChange={(costs) => set({ costs })} /></Field>
        <SegmentField data={data} value={form.segment} onChange={(segment) => set({ segment })} />
      </Fields>
    </Frame>
  )
}
