import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, LineChart, Plus, RefreshCw, Trash2 } from 'lucide-react'
import type { ScenarioName } from '~/core/costing/plan.ts'
import { api, type ApiError } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Dialog, Empty, Field, Fields, Form, Menu, Page, Segmented, Select, Spacer, Spinner, Tabs, TextInput, toast, Toolbar } from '../../kit/index.ts'
import { ExportMenu } from './shared.tsx'
import { PlanCompare } from './PlanCompare.tsx'
import { PlanLists } from './PlanLists.tsx'
import { PlanBalance, PlanMoney } from './PlanMoney.tsx'
import { PlanOverview } from './PlanOverview.tsx'
import { PlanRows } from './PlanRows.tsx'
import { compute, type Draft, type PlanView, scenarioNames, yearsOf } from './planState.ts'

type Tab = 'overview' | 'rows' | 'lists' | 'money' | 'balance' | 'compare'

export default function PlanPage() {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('beratung:write')
  const plans = api.costing.plans.use({ clientId: client.id })
  const [chosen, setChosen] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const list = plans.data
  const current = list?.find((p) => p.id === chosen) ?? list?.find((p) => p.active && p.fiscalYearId === period.year.id) ?? list?.find((p) => p.active) ?? list?.[0]
  if (!list) return <Spinner />
  return (
    <>
      {current ? (
        <Editor key={current.id} id={current.id} plans={list} onChoose={setChosen} onCreate={() => setCreating(true)} />
      ) : (
        <Page title="Planung">
          <Card><Empty icon={LineChart} title="Noch keine Planung" action={mayWrite && <Button look="primary" icon={Plus} onClick={() => setCreating(true)}>Planung anlegen</Button>}>Aus den Zahlen des Vorjahres entsteht ein Plan für Ergebnis, Bilanz und Liquidität. Sie ändern nur, was sich ändern soll.</Empty></Card>
        </Page>
      )}
      {creating && <CreatePlan current={current?.id} onClose={() => setCreating(false)} onCreated={(id) => (setCreating(false), setChosen(id))} />}
    </>
  )
}

function Editor({ id, plans, onChoose, onCreate }: { id: number; plans: { id: number; name: string; year: string; active: number }[]; onChoose: (id: number | null) => void; onCreate: () => void }) {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const { data: plan, error } = api.costing.plan.use({ clientId: client.id, id }, { keepPrevious: false })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saved, setSaved] = useState<{ text: string; updatedAt: string } | null>(null)
  const [tab, setTab] = useState<Tab>('overview')
  const [shown, setShown] = useState<ScenarioName>('base')
  const [year, setYear] = useState(0)
  useEffect(() => {
    if (!plan || draft) return
    const next = { name: plan.name, note: plan.note, scenario: plan.scenario, data: plan.data }
    setDraft(next)
    setShown(plan.scenario)
    setSaved({ text: JSON.stringify(next), updatedAt: plan.updatedAt })
  }, [plan, draft])
  const dirty = draft !== null && JSON.stringify(draft) !== saved?.text
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])
  const save = api.costing.savePlanData.useMutation({ success: 'Planung gespeichert', onSuccess: (r, sent) => setSaved({ text: JSON.stringify({ name: sent.name, note: sent.note, scenario: sent.scenario, data: sent.data }), updatedAt: r.updatedAt }) })
  const activate = api.costing.activatePlan.useMutation({ success: 'Diese Planung gilt jetzt für das Jahr' })
  const remove = api.costing.removePlan.useMutation({ success: 'Planung gelöscht', onSuccess: () => onChoose(null) })
  const result = useMemo(() => (plan && draft ? compute(plan, draft.data, shown) : null), [plan, draft, shown])
  if (error) return <Page title="Planung"><Card><Empty title={error.message} /></Card></Page>
  if (!plan || !draft || !result || !saved) return <Spinner />
  const store = () => save.mutate({ clientId: client.id, id, ...draft, updatedAt: saved.updatedAt })
  const years = yearsOf(plan, draft.data, result.months)
  const view: PlanView = {
    plan, draft, result, shown, years, year: Math.min(year, years.length - 1), mayWrite,
    set: (change) => setDraft({ ...draft, ...change }),
    setData: (change) => setDraft({ ...draft, data: { ...draft.data, ...change } }),
  }
  const refresh = async () => {
    if (!(await confirm({ title: 'Vorjahr und Anfangsbilanz neu laden?', text: 'Die Zahlen kommen dann aus dem heutigen Stand der Buchführung. Ihre Annahmen bleiben.', action: 'Neu laden' }))) return
    const fresh = await api.costing.freshBase.call({ clientId: client.id, id }).catch((e: ApiError) => toast(e.message, 'bad'))
    if (!fresh) return
    view.setData(fresh)
    toast('Zahlen neu geladen. Bitte die Planung speichern.')
  }
  const active = plans.find((p) => p.id === id)?.active
  return (
    <Page
      title={draft.name}
      hint={<span className="inline-flex items-center gap-2">Beginn {plan.year.name}{draft.data.years > 1 ? `, ${draft.data.years} Jahre` : ''}{active ? <Badge tone="good">Gilt als Plan</Badge> : <Badge>Entwurf</Badge>}</span>}
      actions={
        <>
          {plans.length > 1 && <div className="w-56"><Select aria-label="Planung wählen" value={id} onChange={onChoose} options={plans.map((p) => ({ value: p.id, label: `${p.name}${p.active ? '' : ' (Entwurf)'}` }))} /></div>}
          {tab !== 'compare' && <ExportMenu base={`costing/${client.id}/planung`} params={{ id }} />}
          {mayWrite && (
            <Menu
              trigger={(p) => <Button {...p}>Mehr</Button>}
              items={[
                { label: 'Neue Planung', icon: Plus, onSelect: onCreate },
                !active && { label: 'Als Plan verwenden', icon: CheckCircle2, onSelect: () => activate.mutate({ clientId: client.id, id }) },
                { label: 'Vorjahr neu laden', icon: RefreshCw, onSelect: () => void refresh() },
                { label: 'Planung löschen', icon: Trash2, danger: true, onSelect: async () => (await confirm({ title: `${draft.name} löschen?`, text: 'Die Planung lässt sich danach nicht zurückholen.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id }) },
              ]}
            />
          )}
          {mayWrite && <Button look="primary" disabled={!dirty} busy={save.isPending} onClick={store}>Speichern</Button>}
        </>
      }
    >
      <Tabs value={tab} onChange={setTab} items={[{ value: 'overview', label: 'Überblick' }, { value: 'rows', label: 'Ergebnis' }, { value: 'lists', label: 'Personal, Investitionen, Kredite' }, { value: 'money', label: 'Liquidität' }, { value: 'balance', label: 'Bilanz' }, { value: 'compare', label: 'Plan und Ist' }]} />
      {tab !== 'compare' && (
        <Toolbar>
          <Segmented label="Szenario" value={shown} onChange={setShown} items={(['worse', 'base', 'better'] as const).map((s) => ({ value: s, label: scenarioNames[s] }))} />
          <Spacer />
          {years.length > 1 && tab !== 'lists' && <Segmented label="Jahr" value={String(view.year)} onChange={(v) => setYear(Number(v))} items={years.map((y, i) => ({ value: String(i), label: y.name }))} />}
        </Toolbar>
      )}
      {tab === 'overview' && <PlanOverview view={view} />}
      {tab === 'rows' && <PlanRows view={view} />}
      {tab === 'lists' && <PlanLists view={view} />}
      {tab === 'money' && <PlanMoney view={view} />}
      {tab === 'balance' && <PlanBalance view={view} />}
      {tab === 'compare' && (dirty ? <Callout tone="warn" actions={mayWrite && <Button busy={save.isPending} onClick={store}>Speichern</Button>}>Der Vergleich rechnet mit dem gespeicherten Stand. Bitte zuerst speichern.</Callout> : <PlanCompare plan={plan} />)}
    </Page>
  )
}

function CreatePlan({ current, onClose, onCreated }: { current?: number; onClose: () => void; onCreated: (id: number) => void }) {
  const client = useClient()
  const period = usePeriod()
  const next = String(Number(client.fiscalYears[0]?.name.slice(0, 4) ?? 0) + 1)
  const [form, setForm] = useState({ year: String(period.year.id), name: `Planung ${period.year.name}`, years: '1', source: 'actual' as 'actual' | 'forecast' | 'copy' })
  const copy = api.costing.plan.use(current ? { clientId: client.id, id: current } : false)
  const sameYear = copy.data && String(copy.data.year.id) === form.year
  const save = api.costing.createPlan.useMutation({ success: 'Planung angelegt', onSuccess: (r) => onCreated(r.id) })
  const label = (year: string) => (year === 'next' ? next : client.fiscalYears.find((y) => String(y.id) === year)!.name)
  return (
    <Dialog open title="Planung anlegen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="create-plan" busy={save.isPending}>Planung anlegen</Button></>}>
      <Form id="create-plan" onSubmit={() => save.mutate({ clientId: client.id, fiscalYearId: form.year === 'next' ? null : Number(form.year), name: form.name, years: Number(form.years), basis: form.source === 'forecast' ? 'forecast' : 'actual', ...(form.source === 'copy' && sameYear ? { copyFrom: current } : {}) })}>
        <Fields>
          <Field label="Erstes Jahr" hint={form.year === 'next' ? 'Das Wirtschaftsjahr wird dabei angelegt.' : undefined}><Select value={form.year} onChange={(year) => setForm({ ...form, year, name: `Planung ${label(year)}`, source: year === 'next' ? 'forecast' : 'actual' })} options={[{ value: 'next', label: next }, ...client.fiscalYears.map((y) => ({ value: String(y.id), label: y.name }))]} /></Field>
          <Field label="Zeitraum"><Select value={form.years} onChange={(years) => setForm({ ...form, years })} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 1 ? 'Ein Jahr' : `${n} Jahre` }))} /></Field>
          <Field label="Name"><TextInput value={form.name} onChange={(name) => setForm({ ...form, name })} /></Field>
          <Field label="Ausgangszahlen">
            <Select value={form.source} onChange={(source) => setForm({ ...form, source })} options={[{ value: 'actual', label: 'Vorjahr laut Buchführung' }, { value: 'forecast', label: 'Vorjahr hochgerechnet mit seinem Plan' }, ...(sameYear ? [{ value: 'copy' as const, label: 'Kopie der offenen Planung' }] : [])]} />
          </Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
