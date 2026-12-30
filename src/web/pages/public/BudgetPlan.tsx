import { Coins, Download, FileText, Gavel, Megaphone, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Empty, Field, Menu, MoneyInput, Segmented, Select, Spacer, Spinner, Stat, Stats, Table, TextArea, Toolbar } from '../../kit/index.ts'
import { LineDialog } from './LineDialog.tsx'
import { budgetStates, Export, FormDialog, ProductInput, type TownScope } from './shared.tsx'
import { StatementTable } from './StatementTable.tsx'

type BudgetData = NonNullable<Out<'public', 'budget'>>
export type PlanLine = BudgetData['lines'][number]
const euros = (cents: number) => `${formatWhole(cents)} €`

export function BudgetPlan(scope: TownScope) {
  const { clientId, year, info } = scope
  const [budgetId, setBudgetId] = useState<number | undefined>()
  const [view, setView] = useState<'lines' | 'result' | 'finance'>('lines')
  const [product, setProduct] = useState('')
  const [line, setLine] = useState<Partial<PlanLine> | null>(null)
  const [step, setStep] = useState<'adopt' | 'publish' | 'details' | null>(null)
  const mayWrite = useCan('rewe:write')
  const { data } = api.public.budget.use({ clientId, year, budgetId })
  const create = api.public.createBudget.useMutation({ success: 'Haushalt angelegt', onSuccess: (r) => setBudgetId(r.id) })
  const remove = api.public.removeBudget.useMutation({ success: 'Entwurf gelöscht', onSuccess: () => setBudgetId(undefined) })
  if (data === undefined) return <Spinner />
  if (!data?.budget) return (
    <Card><Empty icon={Coins} title={`Noch kein Haushalt für ${year}`} action={mayWrite && <div className="flex gap-2 justify-center"><Button look="primary" busy={create.isPending} onClick={() => create.mutate({ clientId, year })}>Leeren Haushalt beginnen</Button>{data?.previous && <Button onClick={() => create.mutate({ clientId, year, copy: true })}>Mit den Zahlen des Vorjahres beginnen</Button>}</div>}>Ein Haushalt hat Ansätze je Produkt und Konto, dazu die Planung der drei folgenden Jahre.</Empty></Card>
  )
  const { budget, lines, budgets } = data
  const totals = data.all!
  const draft = budget.status === 'draft' && mayWrite
  const name = budget.nr ? `${budget.nr}. Nachtrag` : 'Haushalt'
  const shown = lines.filter((l) => !product || l.product === product || info.products.find((p) => p.nr === l.product)?.area === product)
  const file = (part?: string) => `/api/public/${clientId}/budget/${budget.id}${part ? `?part=${part}` : ''}`
  return (
    <>
      <Toolbar>
        {budgets.length > 1 && <div className="w-44"><Select value={budget.id} onChange={(id) => setBudgetId(id ?? undefined)} options={budgets.map((x) => ({ value: x.id, label: x.nr ? `${x.nr}. Nachtrag` : 'Haushalt' }))} /></div>}
        <Badge tone={budget.status === 'draft' ? 'warn' : 'good'}>{budgetStates[budget.status]}{budget.adoptedOn ? ` am ${formatDate(budget.publishedOn ?? budget.adoptedOn)}` : ''}</Badge>
        <Spacer />
        <Menu trigger={(p) => <Button icon={Download} {...p}>Satzung und Plan</Button>} items={[{ label: budget.nr ? 'Nachtragssatzung' : info.texts.statute, icon: FileText, href: file() }, { label: 'Ganzer Haushaltsplan', icon: FileText, href: file('plan') }]} />
        {mayWrite && <Menu trigger={(p) => <Button {...p}>Mehr</Button>} items={[
          budget.status === 'draft' && { label: 'Höchstbeträge und Vorbericht', icon: Pencil, onSelect: () => setStep('details') },
          budget.status !== 'draft' && budgets.at(-1)!.id === budget.id && { label: 'Nachtrag beginnen', icon: Plus, onSelect: () => create.mutate({ clientId, year, supplement: true }) },
          budget.status === 'draft' && { label: 'Entwurf löschen', icon: Trash2, danger: true, onSelect: async () => { if (await confirm({ title: `${name} löschen?`, text: 'Alle Ansätze des Entwurfs gehen verloren.', action: 'Löschen', danger: true })) remove.mutate({ clientId, id: budget.id }) } },
        ]} />}
        {budget.status === 'draft' && mayWrite && lines.length > 0 && <Button icon={Gavel} onClick={() => setStep('adopt')}>Beschluss eintragen</Button>}
        {budget.status === 'adopted' && mayWrite && <Button icon={Megaphone} onClick={() => setStep('publish')}>Bekanntmachung eintragen</Button>}
      </Toolbar>
      <Stats>
        <Stat label="Erträge" value={euros(totals.income)} />
        <Stat label="Aufwendungen" value={euros(totals.expenses)} delta={totals.cut ? `abzüglich ${euros(totals.cut)} Minderaufwand` : undefined} />
        <Stat label="Jahresergebnis" value={euros(totals.result)} tone={totals.result < 0 ? 'warn' : 'good'} delta={totals.result < 0 ? 'Fehlbetrag' : 'Ausgeglichen'} />
        <Stat label="Investitionen" value={euros(totals.investOut)} delta={totals.loans ? `${euros(totals.loans)} Kredit` : 'Ohne Kredit'} />
        <Stat label="Änderung der Finanzmittel" value={euros(totals.change)} />
      </Stats>
      <Toolbar>
        <Segmented value={view} onChange={setView} label="Ansicht" items={[{ value: 'lines', label: 'Ansätze' }, { value: 'result', label: info.texts.resultPlan }, { value: 'finance', label: info.texts.financePlan }]} />
        <div className="w-64"><ProductInput info={info} value={product} onChange={setProduct} areas /></div>
        <Spacer />
        {view !== 'lines' && <Export kind={`plan-${view}`} params={{ product }} />}
        {view === 'lines' && draft && <Button look="primary" icon={Plus} onClick={() => setLine({ product: product.length > 2 ? product : '' })}>Ansatz eintragen</Button>}
      </Toolbar>
      {view === 'lines' ? (
        <Card flush>
          <Table<PlanLine>
            rows={shown} rowKey={(l) => l.id} onRow={draft ? setLine : undefined} height={620}
            columns={[
              { key: 'product', label: 'Produkt', width: 80 },
              { key: 'account', label: 'Konto', render: (l) => <span><span className="tabular-nums">{l.account}</span> {l.accountName}{l.measure && <span className="ml-2"><Badge>{l.measure}</Badge></span>}{l.note && <span className="block text-sm text-muted">{l.note}</span>}</span> },
              ...(budget.nr ? [] : [{ key: 'before', label: `Ansatz ${year - 1}`, type: 'money' as const, wide: true }]),
              { key: 'amount', label: budget.nr ? 'Änderung' : `Ansatz ${year}`, type: 'money' },
              { key: 'plan1', label: String(year + 1), type: 'money', wide: true }, { key: 'plan2', label: String(year + 2), type: 'money', wide: true }, { key: 'plan3', label: String(year + 3), type: 'money', wide: true },
              { key: 'commit', label: 'Verpflichtungen', type: 'money', wide: true, value: (l) => l.commit1 + l.commit2 + l.commit3, render: (l) => (l.commit1 + l.commit2 + l.commit3 ? formatEuro(l.commit1 + l.commit2 + l.commit3) : '') },
            ]}
            empty={<Empty icon={Coins} title="Noch keine Ansätze" action={draft && <Button onClick={() => setLine({})}>Ansatz eintragen</Button>}>{budget.nr ? 'Ein Nachtrag enthält nur, was sich ändert: wie viel mehr oder weniger als bisher.' : 'Tragen Sie Erträge und Aufwendungen ein. Die Zahlungen dazu entstehen von selbst, Investitionen und Kredite planen Sie auf den Konten 68, 69, 78 und 79.'}</Empty>}
          />
        </Card>
      ) : <PlanTable {...scope} kind={view} product={product} />}
      {line && <LineDialog scope={scope} budgetId={budget.id} supplement={budget.nr > 0} line={line} onClose={() => setLine(null)} />}
      {step === 'adopt' && <Adopt clientId={clientId} id={budget.id} name={name} onClose={() => setStep(null)} />}
      {step === 'publish' && <Publish clientId={clientId} id={budget.id} adoptedOn={budget.adoptedOn!} onClose={() => setStep(null)} />}
      {step === 'details' && <BudgetDetails clientId={clientId} budget={budget} limit={data.totals!.cutLimit} onClose={() => setStep(null)} />}
    </>
  )
}

function PlanTable({ clientId, year, kind, product }: TownScope & { kind: 'result' | 'finance'; product: string }) {
  const { data } = api.public.planTable.use({ clientId, year, kind, product })
  return data ? <StatementTable heads={data.heads} rows={data.rows} strong={2} narrow={[2]} /> : <Spinner />
}

function Adopt({ clientId, id, name, onClose }: { clientId: number; id: number; name: string; onClose: () => void }) {
  const [adoptedOn, setAdoptedOn] = useState<string | null>(today())
  const save = api.public.adoptBudget.useMutation({ success: 'Beschluss eingetragen', onSuccess: onClose })
  return (
    <FormDialog size="sm" title={`${name} beschlossen`} action="Beschluss eintragen" busy={save.isPending} disabled={!adoptedOn} onClose={onClose} onSubmit={() => save.mutate({ clientId, id, adoptedOn: adoptedOn! })}>
      <Field label="Tag des Beschlusses"><DateInput value={adoptedOn} onChange={setAdoptedOn} /></Field>
      <Callout>Ab jetzt stehen die Ansätze fest, und jede Buchung wird gegen die verfügbaren Mittel geprüft.</Callout>
    </FormDialog>
  )
}
function Publish({ clientId, id, adoptedOn, onClose }: { clientId: number; id: number; adoptedOn: string; onClose: () => void }) {
  const [notifiedOn, setNotifiedOn] = useState<string | null>(adoptedOn)
  const [publishedOn, setPublishedOn] = useState<string | null>(today())
  const save = api.public.publishBudget.useMutation({ success: 'Bekanntmachung eingetragen', onSuccess: onClose })
  return (
    <FormDialog size="sm" title="Bekanntmachung" action="Eintragen" busy={save.isPending} disabled={!notifiedOn || !publishedOn} onClose={onClose} onSubmit={() => save.mutate({ clientId, id, notifiedOn: notifiedOn!, publishedOn: publishedOn! })}>
      <Field label="Angezeigt bei der Aufsichtsbehörde am"><DateInput value={notifiedOn} onChange={setNotifiedOn} /></Field>
      <Field label="Öffentlich bekannt gemacht am"><DateInput value={publishedOn} onChange={setPublishedOn} /></Field>
    </FormDialog>
  )
}
function BudgetDetails({ clientId, budget, limit, onClose }: { clientId: number; budget: NonNullable<BudgetData['budget']>; limit: number; onClose: () => void }) {
  const [form, setForm] = useState({ cut: budget.cut, liquidityLimit: budget.liquidityLimit, concept: budget.concept ?? '', report: budget.report ?? '' })
  const save = api.public.saveBudget.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <FormDialog size="lg" title="Höchstbeträge und Vorbericht" action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, id: budget.id, ...form, concept: form.concept || null, report: form.report || null })}>
      {limit > 0 && <Field label="Globaler Minderaufwand" hint={`Höchstens ${formatEuro(limit)}`}><MoneyInput value={form.cut} onChange={(cut) => setForm({ ...form, cut: cut ?? 0 })} /></Field>}
      <Field label="Höchstbetrag der Liquiditätskredite"><MoneyInput value={form.liquidityLimit} onChange={(v) => setForm({ ...form, liquidityLimit: v ?? 0 })} /></Field>
      <Field label="Haushaltssicherungskonzept" hint="Leer: Die Satzung sagt, dass keines nötig ist."><TextArea rows={3} value={form.concept} onChange={(concept) => setForm({ ...form, concept })} /></Field>
      <Field label="Vorbericht" hint="Absätze trennt eine leere Zeile, Überschriften beginnen mit # und einem Leerzeichen."><TextArea rows={10} value={form.report} onChange={(report) => setForm({ ...form, report })} /></Field>
    </FormDialog>
  )
}
