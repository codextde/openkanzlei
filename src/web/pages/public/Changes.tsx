import { ArrowLeftRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, Card, Empty, Facts, Field, Fields, MoneyInput, Select, Sheet, Spacer, Table, TextArea, Toolbar } from '../../kit/index.ts'
import { formatEuro } from '~/core/money.ts'
import { under } from '~/core/public/accounts.ts'
import { FormDialog, hasRole, MeasureInput, ProductInput, requestStates, type TownScope } from './shared.tsx'

type Change = Out<'public', 'changes'>[number]
const kinds = { transfer: 'Umschichtung', over: 'Überplanmäßig', extra: 'Außerplanmäßig', carry: 'Übertragung aus dem Vorjahr', lock: 'Sperre' } as const

export function Changes(scope: TownScope) {
  const { clientId, year, info } = scope
  const { data } = api.public.changes.use({ clientId, year })
  const [adding, setAdding] = useState(false)
  const [shown, setShown] = useState<number | null>(null)
  const mayWrite = useCan('rewe:write')
  const change = data?.find((c) => c.id === shown)
  return (
    <>
      <Toolbar><Spacer />{mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Änderung beantragen</Button>}</Toolbar>
      <Card flush>
        <Table<Change>
          rows={data} rowKey={(c) => c.id} onRow={(c) => setShown(c.id)}
          columns={[{ key: 'kind', label: 'Art', value: (c) => kinds[c.kind] }, { key: 'account', label: 'Für', render: (c) => <span>{c.product}, {c.account} {c.accountName} {c.measure && <Badge>{c.measure}</Badge>}</span> }, { key: 'cover', label: 'Deckung', wide: true, value: (c) => (c.coverAccount ? `${c.coverProduct}, ${c.coverAccount} ${c.coverName}` : '') }, { key: 'amount', label: 'Betrag', type: 'money' }, { key: 'status', label: 'Stand', render: (c) => requestStates[c.status] }]}
          empty={<Empty icon={ArrowLeftRight} title="Noch keine Änderungen">Reicht ein Ansatz nicht, beantragen Sie hier eine Umschichtung oder eine über- oder außerplanmäßige Bewilligung. Auch Sperren und Übertragungen aus dem Vorjahr stehen hier.</Empty>}
        />
      </Card>
      {adding && <ChangeDialog scope={scope} onClose={() => setAdding(false)} />}
      {change && <ChangeSheet scope={scope} change={change} mayDecide={hasRole(info, 'order')} onClose={() => setShown(null)} />}
    </>
  )
}

function ChangeSheet({ scope: { clientId, info }, change: c, mayDecide, onClose }: { scope: TownScope; change: Change; mayDecide: boolean; onClose: () => void }) {
  const decide = api.public.decideChange.useMutation({ success: (_, i) => (i.approved ? 'Bewilligt' : 'Abgelehnt') })
  const lift = api.public.liftLock.useMutation({ success: 'Sperre aufgehoben' })
  const open = c.status === 'requested'
  return (
    <Sheet open size="sm" title={kinds[c.kind]} onClose={onClose} footer={open && mayDecide ? <><Button onClick={() => decide.mutate({ clientId, id: c.id, approved: false })}>Ablehnen</Button><Button look="primary" busy={decide.isPending} onClick={() => decide.mutate({ clientId, id: c.id, approved: true })}>Bewilligen</Button></> : c.kind === 'lock' && c.status === 'approved' && mayDecide ? <Button busy={lift.isPending} onClick={() => lift.mutate({ clientId, id: c.id })}>Sperre aufheben</Button> : undefined}>
      <div className="flex flex-col gap-4">
        <Facts items={[['Stand', requestStates[c.status]], ['Betrag', formatEuro(c.amount)], ['Für', `${c.product}, ${c.account} ${c.accountName}`], ...(c.measure ? [['Maßnahme', c.measure] as [string, string]] : []), ...(c.coverAccount ? [['Deckung', `${c.coverProduct}, ${c.coverAccount} ${c.coverName}${c.coverIncome ? ' (Mehrerträge)' : ''}`] as [string, string]] : []), ['Beantragt von', `${c.requestedName}, ${formatDate(c.requestedAt.slice(0, 10))}`], ...(c.decidedAt ? [['Entschieden von', `${c.decidedName}, ${formatDate(c.decidedAt.slice(0, 10))}`] as [string, string]] : [])]} />
        <p>{c.reason}</p>
        {Boolean(c.council) && <Callout tone="warn">Der Betrag ist erheblich. Bitte holen Sie vorher die Zustimmung {info.texts.councilOf} ein.</Callout>}
        {open && !mayDecide && <Callout>Entscheiden kann eine Person mit Anordnungsbefugnis, die den Antrag nicht selbst gestellt hat.</Callout>}
      </div>
    </Sheet>
  )
}

function ChangeDialog({ scope: { clientId, year, info }, onClose }: { scope: TownScope; onClose: () => void }) {
  const [form, setForm] = useState({ kind: 'transfer' as keyof typeof kinds, product: '', account: '', measure: '', amount: null as number | null, coverProduct: '', coverAccount: '', reason: '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.requestChange.useMutation({ success: 'Beantragt', onSuccess: onClose })
  const covered = form.kind === 'transfer' || form.kind === 'over' || form.kind === 'extra'
  const hints = { transfer: 'Mittel von einem Ansatz zum anderen', over: `Mehr als geplant (${info.texts.overLaw})`, extra: `Ohne Ansatz im Plan (${info.texts.overLaw})`, carry: `Nicht verbrauchte Mittel aus ${year - 1} (${info.texts.carryLaw})`, lock: `Hält Mittel zurück (${info.texts.lockLaw})` }
  return (
    <FormDialog title="Änderung beantragen" action="Beantragen" busy={save.isPending} disabled={!form.product || !form.account || !form.amount} onClose={onClose} onSubmit={() => save.mutate({ clientId, year, ...form, amount: form.amount!, coverProduct: covered ? form.coverProduct : null, coverAccount: covered ? form.coverAccount : null })}>
      <Field label="Art" hint={hints[form.kind]}><Select value={form.kind} onChange={(kind) => set({ kind: kind ?? 'transfer' })} options={kinds} /></Field>
      <Fields>
        <Field label={form.kind === 'lock' ? 'Gesperrt bei Produkt' : 'Für Produkt'}><ProductInput info={info} value={form.product} onChange={(product) => set({ product })} /></Field>
        <Field label="Konto" hint={`Aufwand beginnt mit ${info.classes.expense.join(', ')}, Investitionen mit ${info.invest.out.join(', ')}`}><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account })} /></Field>
      </Fields>
      {under(info.invest.out, form.account) && <Field label="Maßnahme"><MeasureInput info={info} value={form.measure} onChange={(measure) => set({ measure })} /></Field>}
      <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
      {covered && (
        <Fields>
          <Field label="Deckung aus Produkt"><ProductInput info={info} value={form.coverProduct} onChange={(coverProduct) => set({ coverProduct })} /></Field>
          <Field label="Konto der Deckung" hint={form.kind === 'transfer' ? 'Der Ansatz, der weniger wird' : `Weniger Aufwand oder Mehrerträge, die mit ${info.classes.income.join(', ')} beginnen`}><AccountInput only="ledger" value={form.coverAccount} onChange={(coverAccount) => set({ coverAccount })} /></Field>
        </Fields>
      )}
      <Field label="Begründung"><TextArea rows={3} value={form.reason} onChange={(reason) => set({ reason })} /></Field>
    </FormDialog>
  )
}
