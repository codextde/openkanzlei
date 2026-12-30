import { useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, FileText, Undo2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatIban } from '~/core/checks.ts'
import type { MoneyRow } from '~/server/modules/legal/moneyData.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type ApiError, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, cx, DateInput, Dialog, Empty, Field, Fields, Form, MoneyInput, Page, Select, Spinner, Stat, Stats, Table, Tabs, TextInput, toast } from '../../kit/index.ts'
import { useParam } from '../practice/parts.tsx'
import { TrustLines, TrustReconcile } from './TrustBook.tsx'

type Line = Out<'legal', 'clientMoney'>['lines'][number]

const views = { akten: 'Akten', auszug: 'Kontoauszug', abstimmung: 'Abstimmung' } as const
type View = keyof typeof views

export default function ClientMoney() {
  const [param, setParam] = useParam('ansicht')
  const view: View = param && param in views ? (param as View) : 'akten'
  const { data, error } = api.legal.clientMoney.use()
  if (error) return <Page title="Fremdgeld"><Card><Empty title={error.message} /></Card></Page>
  if (!data) return <Spinner />
  return (
    <Page title="Fremdgeld" hint={data.iban ? `Anderkonto ${formatIban(data.iban)}, ${data.bank}` : 'Das Anderkonto steht noch nicht in den Einstellungen.'}>
      <Tabs value={view} onChange={(v) => setParam(v === 'akten' ? null : v)} items={(Object.keys(views) as View[]).map((v) => ({ value: v, label: views[v] }))} />
      {view === 'akten' ? <Files data={data} /> : !data.connected ? <Card><Empty title="Noch nicht mit den Büchern der Kanzlei verbunden" action={<Button href="/verwaltung/rechtsberatung">Zu den Einstellungen</Button>}>Danach bucht OpenKanzlei Fremdgeld selbst, ordnet Umsätze des Anderkontos den Akten zu und stimmt Bank, Bücher und Akten ab.</Empty></Card> : view === 'auszug' ? <TrustLines /> : <TrustReconcile />}
    </Page>
  )
}

function Files({ data }: { data: Out<'legal', 'clientMoney'> }) {
  const [, navigate] = useLocation()
  const late = data.lines.filter((l) => l.late)
  return (
    <>
      <Stats>
        <Stat label="Auf dem Anderkonto" value={formatEuro(data.balance)} delta="muss zum Kontoauszug passen" />
        <Stat label="Akten mit Geld" value={data.lines.filter((l) => l.balance > 0).length} />
        <Stat label="Überfällig" value={late.length} tone={late.length ? 'bad' : 'plain'} delta={`länger als ${data.days} Tage`} />
      </Stats>
      {late.length > 0 && <Callout tone="warn" title="Bitte weiterleiten">Fremdes Geld ist unverzüglich an den Empfänger zu zahlen (§ 43a Abs. 7 BRAO). Das betrifft: {late.map((l) => `${l.number} (${formatEuro(l.balance)})`).join(', ')}.</Callout>}
      <Card flush>
        <Table<Line> rows={data.lines} rowKey={(l) => l.matterId} onRow={(l) => navigate(`/akten/${l.matterId}?bereich=geld`)} empty={<Empty title="Kein Fremdgeld">Eingänge und Auszahlungen tragen Sie in der Akte ein.</Empty>}
          columns={[
            { key: 'number', label: 'Akte', width: 90 }, { key: 'title', label: 'Sache', render: (l) => <span className="block py-1"><span className="font-medium">{l.title}</span><span className="block text-sm text-muted">{l.clientName}</span></span> },
            { key: 'received', label: 'Eingegangen', type: 'money', wide: true }, { key: 'paid', label: 'Ausgezahlt', type: 'money', wide: true }, { key: 'balance', label: 'Liegt noch da', type: 'money', total: true },
            { key: 'since', label: 'Seit', render: (l) => l.since && <span className="inline-flex items-center gap-2">{formatDate(l.since)}{l.late && <Badge tone="bad">{l.days} Tage</Badge>}</span> },
          ]} />
      </Card>
    </>
  )
}

/** Client money of one matter. */
export function MoneyCard({ matter, mayWrite }: { matter: Out<'legal', 'matter'>; mayWrite: boolean }) {
  const [adding, setAdding] = useState<'in' | 'out' | null>(null)
  const [cancelling, setCancelling] = useState<MoneyRow | null>(null)
  const { entries, balance } = matter.money
  const taken = new Set(entries.flatMap((e) => (e.cancels ? [e.cancels] : [])))
  let sum = 0
  const rows = entries.map((e) => ({ ...e, balance: (sum += e.direction === 'in' ? e.amount : -e.amount) }))
  return (
    <>
      <Card title="Fremdgeld" flush actions={<>{entries.length > 0 && <Button size="sm" icon={FileText} href={fileUrl(`legal/matters/${matter.id}/money/pdf`)}>Abrechnung</Button>}{mayWrite && <Button size="sm" icon={ArrowDownLeft} onClick={() => setAdding('in')}>Eingang</Button>}{mayWrite && <Button size="sm" icon={ArrowUpRight} disabled={balance <= 0} onClick={() => setAdding('out')}>Auszahlung</Button>}</>}>
        <Table<(typeof rows)[number]> rows={rows} rowKey={(e) => e.id} rowClass={(e) => (e.cancels || taken.has(e.id) ? 'text-faint' : undefined)} empty={<Empty title="Kein Fremdgeld in dieser Akte" />}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', sortable: false }, { key: 'party', label: 'Von, an', sortable: false }, { key: 'purpose', label: 'Zweck', sortable: false, wide: true, render: (e) => <span className={cx(taken.has(e.id) && 'line-through')}>{e.purpose}</span> },
            { key: 'in', label: 'Eingang', type: 'money', sortable: false, value: (e) => (e.direction === 'in' ? e.amount : null) }, { key: 'out', label: 'Auszahlung', type: 'money', sortable: false, value: (e) => (e.direction === 'out' ? e.amount : null) }, { key: 'balance', label: 'Stand', type: 'money', sortable: false },
            { key: 'cancel', label: '', width: 44, sortable: false, render: (e) => mayWrite && !e.cancels && !taken.has(e.id) && <Button look="quiet" size="sm" icon={Undo2} aria-label="Stornieren" onClick={() => setCancelling(e)} /> },
          ]} />
      </Card>
      {adding && <MoneyForm matter={matter} direction={adding} onClose={() => setAdding(null)} />}
      {cancelling && <CancelForm row={cancelling} hasClaims={matter.claims.length > 0} onClose={() => setCancelling(null)} />}
    </>
  )
}

function MoneyForm({ matter, direction, onClose }: { matter: Out<'legal', 'matter'>; direction: 'in' | 'out'; onClose: () => void }) {
  const [form, setForm] = useState({ date: today(), amount: direction === 'out' ? matter.money.balance : null as number | null, party: direction === 'out' ? matter.clientName : (matter.opponent ?? ''), purpose: direction === 'out' ? 'Weiterleitung' : '' })
  const claims = direction === 'in' ? matter.claims.filter((c) => c.status === 'open') : []
  const [claimId, setClaimId] = useState<number | null>(claims.length === 1 ? claims[0]!.id : null)
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.legal.addMoney.useMutation({ success: direction === 'in' ? 'Eingang eingetragen' : 'Auszahlung eingetragen', onSuccess: (r) => (r.notPosted && toast(`In den Büchern der Kanzlei noch nicht gebucht: ${r.notPosted}`, 'bad'), onClose()), onError: (e) => (setError(e), Boolean(e.field)) })
  const wrong = (field: string) => (error?.field === field ? error.message : undefined)
  return (
    <Dialog open onClose={onClose} title={direction === 'in' ? 'Eingang auf dem Anderkonto' : 'Auszahlung vom Anderkonto'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="money" busy={save.isPending}>Eintragen</Button></>}>
      <Form id="money" onSubmit={() => save.mutate({ matterId: matter.id, direction, date: form.date, amount: form.amount ?? 0, party: form.party, purpose: form.purpose, claimId: claimId ?? undefined })}>
        <Fields>
          <Field label="Betrag" error={wrong('amount')}><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Datum" error={wrong('date')}><DateInput value={form.date} onChange={(d) => d && set({ date: d })} /></Field>
          <Field label={direction === 'in' ? 'Von' : 'An'} error={wrong('party')}><TextInput value={form.party} onChange={(party) => set({ party })} /></Field>
          <Field label="Zweck" error={wrong('purpose')}><TextInput value={form.purpose} onChange={(purpose) => set({ purpose })} /></Field>
          {claims.length > 0 && <Field label="Zahlung auf die Forderung" error={wrong('claimId')}><Select value={claimId ?? undefined} empty="Keine" onChange={(id) => setClaimId(Number(id) || null)} options={claims.map((c) => ({ value: c.id, label: c.title }))} /></Field>}
        </Fields>
      </Form>
    </Dialog>
  )
}

function CancelForm({ row, hasClaims, onClose }: { row: MoneyRow; hasClaims: boolean; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const cancel = api.legal.cancelMoney.useMutation({ success: 'Storniert', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title={`${formatEuro(row.amount)} stornieren?`} hint={`Beide Buchungen bleiben sichtbar.${hasClaims && row.direction === 'in' ? ' Steht die Zahlung auch auf dem Forderungskonto, bitte dort löschen.' : ''}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="danger" type="submit" form="cancel" busy={cancel.isPending} disabled={reason.trim().length < 3}>Stornieren</Button></>}>
      <Form id="cancel" onSubmit={() => cancel.mutate({ id: row.id, reason })}><Field label="Grund"><TextInput value={reason} onChange={setReason} /></Field></Form>
    </Dialog>
  )
}
