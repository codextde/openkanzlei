import { useState } from 'react'
import { FileText, Plus, Trash2, X } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { formatMinutes } from '~/core/practice/schedule.ts'
import { api, type ApiError, fileUrl } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Combobox, confirm, Details, Facts, Field, Fields, Form, Menu, MoneyInput, NumberInput, Segmented, Select, Sheet, Spinner, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { CustomerSheet } from './CustomerForm.tsx'
import { type Project, useActivities } from './projectParts.tsx'
import { emptyPlan, type Plan, planFrom, ProjectPlan } from './ProjectPlan.tsx'
import { PriceInput } from './shared.tsx'

interface Rate {
  workerId: number | null
  articleId: number | null
  price: number | null
}

/** Master data of a project, its rates, and where it stands. */
export function ProjectSheet({ project, onClose }: { project: Project | null; onClose: () => void }) {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('auftrag:write')
  const customers = api.invoicing.customers.use({ clientId: client.id }).data ?? []
  const workers = api.invoicing.workers.use({ clientId: client.id }).data ?? []
  const costs = api.invoicing.costCenters.use({ clientId: client.id }).data ?? []
  const settings = api.invoicing.settings.use({ clientId: client.id }).data
  const activities = useActivities()
  const basis = settings?.grossPrices ? 'brutto' : 'netto'
  const [form, setForm] = useState({
    name: project?.name ?? '', partnerId: project?.partnerId ?? null, rate: project?.rate ?? null, billable: project ? Boolean(project.billable) : true, budgetMinutes: project?.budgetMinutes ?? null, budget: project?.budget ?? null, costCenter: project?.costCenter ?? null,
    note: project?.note ?? '', closed: Boolean(project?.closed),
  })
  const [rates, setRates] = useState<Rate[]>(project?.rates ?? [])
  const [reprice, setReprice] = useState(true)
  const view = api.invoicing.projectPlan.use(project && project.price !== null ? { clientId: client.id, id: project.id } : false).data ?? null
  /** What was changed here; until then the saved plan shows. */
  const [draft, setDraft] = useState<Plan | null>()
  const plan = draft === undefined ? view && planFrom(view) : draft
  const [includeOpen, setIncludeOpen] = useState(true)
  const [customerName, setCustomerName] = useState<string | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.invoicing.saveProject.useMutation({ success: project ? 'Gespeichert' : 'Projekt angelegt', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.invoicing.removeProject.useMutation({ success: 'Projekt gelöscht', onSuccess: onClose })
  const at = (field: string) => error?.field === field && error.message
  const dear = JSON.stringify([form.rate, rates]) !== JSON.stringify([project?.rate ?? null, project?.rates ?? []])
  const names = customers.map((c) => ({ value: c.name, label: c.name, note: c.city ?? undefined }))
  const submit = () => save.mutate({
    clientId: client.id, id: project?.id, project: { ...form, partnerId: form.partnerId!, note: form.note || null }, reprice: Boolean(project?.openMinutes) && dear && reprice,
    rates: rates.flatMap((r) => (r.price !== null && (r.workerId || r.articleId) ? [{ ...r, price: r.price }] : [])),
    ...(draft === undefined ? {} : { plan: draft && { ...draft, price: draft.price! } }), includeOpen: Boolean(draft && !view && project?.openMinutes) && includeOpen,
  })
  const choose = (fixed: boolean) => (setDraft(fixed ? (view ? undefined : emptyPlan) : view ? null : undefined), set({ billable: !fixed }))
  const change = (i: number, patch: Partial<Rate>) => (setRates(rates.map((r, n) => (n === i ? { ...r, ...patch } : r))), setError(null))
  return (
    <Sheet open size="lg" title={project?.name ?? 'Neues Projekt'} hint={project?.customer} onClose={onClose} footer={mayWrite && <>
      {project && <Button look="danger" icon={Trash2} aria-label="Projekt löschen" className="mr-auto" onClick={async () => { if (await confirm({ title: 'Projekt löschen?', text: 'Das geht, solange nichts darauf erfasst ist.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: project.id }) }} />}
      <Button look="primary" type="submit" form="project" busy={save.isPending} disabled={!form.name.trim() || !form.partnerId || (plan !== null && !plan.price)}>Speichern</Button>
    </>}>
      <Form id="project" onSubmit={submit} className="grid gap-5">
        {project && <div className="grid gap-3">
          <Facts columns={2} items={[['Erfasst', formatMinutes(project.minutes)], project.price === null ? ['Wert mit Auslagen', formatEuro(project.value)] : ['Aufwand mit Auslagen', formatEuro(project.effort)], ['Abgerechnet', formatEuro(project.billed)], ['Offen', formatEuro(project.value - project.billed)]]} />
          <div><Menu align="start" trigger={(p) => <Button size="sm" icon={FileText} {...p}>Stundennachweis</Button>} items={[
            { label: period.label, href: fileUrl(`invoicing/${client.id}/sheet/${project.id}?from=${period.from}&to=${period.to}`) }, { label: 'Ganzes Projekt', href: fileUrl(`invoicing/${client.id}/sheet/${project.id}`) },
          ]} /></div>
        </div>}
        <Fields>
          <Field label="Name" error={at('name')}><TextInput autoFocus={!project} value={form.name} onChange={(name) => set({ name })} placeholder="Umbau Empfang" /></Field>
          <Field label="Kunde" error={at('partnerId')}><Combobox value={customers.find((c) => c.id === form.partnerId)?.name ?? ''} options={names} placeholder="Name suchen oder neu eintippen" free={(text) => !names.some((n) => n.label.toLowerCase().includes(text.toLowerCase()))}
            onChange={(name) => { const found = customers.find((c) => c.name === name); if (found || !name) set({ partnerId: found?.id ?? null }); else setCustomerName(name) }} /></Field>
        </Fields>
        <div className="grid gap-3">
          <Field label="Abrechnung"><Segmented value={plan || project?.price != null && draft === undefined ? 'fixed' : 'time'} onChange={(v) => choose(v === 'fixed')} items={[{ value: 'time', label: 'Nach Aufwand' }, { value: 'fixed', label: 'Festpreis' }]} /></Field>
          {plan ? <ProjectPlan projectId={project?.id} partnerId={form.partnerId} plan={plan} view={view} touched={draft !== undefined} error={at('plan')} onChange={(p) => (setDraft(p), setError(null))} /> : project?.price != null && draft === undefined && <Spinner />}
          {draft && !view && Boolean(project?.openMinutes) && <Switch label="Die offenen Zeiten gehören zum Festpreis" hint={`${formatMinutes(project!.openMinutes)} Stunden kommen dann auf keine eigene Rechnung.`} checked={includeOpen} onChange={setIncludeOpen} />}
        </div>
        <Fields>
          <Field label={`Stundensatz ${basis}`} hint="Leer: Satz der Person, sonst Preis der Leistung."><PriceInput value={form.rate} onChange={(rate) => set({ rate })} /></Field>
          <Field label="Budget in Stunden"><NumberInput value={form.budgetMinutes && form.budgetMinutes / 60} onChange={(v) => set({ budgetMinutes: v ? Math.round(v * 60) : null })} /></Field>
          <Field label={`Budget in Euro ${basis}`}><MoneyInput value={form.budget} onChange={(v) => set({ budget: v || null })} /></Field>
          <Field label="Kostenstelle"><Combobox free value={form.costCenter} options={costs.map((c) => ({ value: c.nr, label: c.name }))} onChange={(v) => set({ costCenter: v || null })} /></Field>
        </Fields>
        <div className="grid gap-2">
          <h3 className="font-semibold">Andere Sätze für Personen oder Leistungen</h3>
          {rates.map((r, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_96px_auto] gap-2">
              <Select aria-label="Person" value={r.workerId ?? 0} options={[{ value: 0, label: 'Alle Personen' }, ...workers.map((w) => ({ value: w.id, label: w.name }))]} onChange={(id) => change(i, { workerId: id || null })} />
              <Select aria-label="Leistung" value={r.articleId ?? 0} options={[{ value: 0, label: 'Jede Leistung' }, ...activities.map((a) => ({ value: a.id, label: a.name }))]} onChange={(id) => change(i, { articleId: id || null })} />
              <PriceInput aria-label="Satz je Stunde" value={r.price} onChange={(price) => change(i, { price })} />
              <Button look="quiet" icon={X} aria-label="Satz entfernen" onClick={() => setRates(rates.filter((_, n) => n !== i))} />
            </div>
          ))}
          {at('rates') && <p className="text-sm text-bad">{at('rates')}</p>}
          <div><Button size="sm" icon={Plus} onClick={() => setRates([...rates, { workerId: null, articleId: null, price: null }])}>Satz hinzufügen</Button></div>
          {Boolean(project?.openMinutes) && dear && <Switch label="Auch für die offenen Zeiten" hint={`${formatMinutes(project!.openMinutes)} Stunden sind noch nicht abgerechnet.`} checked={reprice} onChange={setReprice} />}
        </div>
        <Switch label="Zeiten kommen auf die Rechnung" hint={plan ? 'Nur für Arbeit, die im Festpreis nicht enthalten ist. Bei jeder Zeit lässt es sich umstellen.' : 'Aus: Sie sehen den Aufwand, berechnen ihn aber nicht.'} checked={form.billable} onChange={(billable) => set({ billable })} />
        {project && <Switch label="Abgeschlossen" hint="Neue Zeiten und Auslagen sind dann nicht mehr möglich." checked={form.closed} onChange={(closed) => set({ closed })} />}
        <Details label="Notiz" open={Boolean(form.note)}><TextArea aria-label="Notiz" rows={3} value={form.note} onChange={(note) => set({ note })} /></Details>
        {error && !['name', 'partnerId', 'rates', 'plan'].includes(error.field ?? '') && <p className="text-bad">{error.message}</p>}
      </Form>
      {customerName !== null && <CustomerSheet customer={null} name={customerName} onClose={() => setCustomerName(null)} onSaved={(partnerId) => set({ partnerId })} />}
    </Sheet>
  )
}
