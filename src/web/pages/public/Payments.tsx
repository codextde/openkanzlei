import { FileUp, Plus, Wallet } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import type { ImportResult } from '~/server/modules/public/payments.ts'
import { api, type ApiError, type Out, upload } from '../../api.ts'
import { useCan, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, DropZone, Empty, Facts, Field, Fields, Money, MoneyInput, SearchInput, Segmented, Sheet, Spacer, Table, TextInput, toast, Toolbar } from '../../kit/index.ts'
import { CashOnly, FormDialog, hasRole, LiquidInput, PersonInput, type PersonValue, Reference, type TownScope } from './shared.tsx'

type Payment = Out<'public', 'payments'>[number]
export function Payments(scope: TownScope) {
  const { clientId, info } = scope
  const { from, to } = usePeriod()
  const [which, setWhich] = useState<'unclear' | 'all'>('unclear')
  const { data } = api.public.payments.use({ clientId, from, to, unclear: which === 'unclear' })
  const [asking, setAsking] = useState<'file' | 'single' | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const may = useCan('bank:write') && hasRole(info, 'cash')
  const payment = data?.find((p) => p.id === shown)
  return (
    <>
      <CashOnly info={info} />
      <Toolbar>
        <Segmented value={which} onChange={setWhich} label="Auswahl" items={[{ value: 'unclear', label: 'Ungeklärt' }, { value: 'all', label: 'Alle im Zeitraum' }]} />
        <Spacer />
        {may && <><Button icon={Plus} onClick={() => setAsking('single')}>Einzelne Zahlung</Button><Button look="primary" icon={FileUp} onClick={() => setAsking('file')}>Kontoauszug einlesen</Button></>}
      </Toolbar>
      <Card flush>
        <Table<Payment>
          rows={data} rowKey={(p) => p.id} onRow={(p) => setShown(p.id)} height={640}
          columns={[{ key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'name', label: 'Von oder an', render: (p) => <span className="block py-1">{p.name || 'Ohne Namen'}<span className="block text-sm text-muted">{p.text}</span></span> }, { key: 'references', label: 'Kassenzeichen', wide: true, sortable: false, render: (p) => (p.references.length ? <span className="flex flex-col">{p.references.slice(0, 3).map((r) => <Reference key={r} nr={r} />)}</span> : '') }, { key: 'amount', label: 'Betrag', type: 'money', render: (p) => <Money cents={p.amount} signed /> }, { key: 'open', label: 'Stand', render: (p) => (p.open ? <Badge tone="warn">{p.open === p.amount ? 'Ungeklärt' : `${formatEuro(p.open)} ungeklärt`}</Badge> : <Badge tone="good">Zugeordnet</Badge>) }]}
          empty={<Empty icon={Wallet} title={which === 'unclear' ? 'Alles zugeordnet' : 'Keine Zahlungen in diesem Zeitraum'}>Zahlungen mit Kassenzeichen gleichen ihre Posten von selbst aus. Nur der Rest wartet hier.</Empty>}
        />
      </Card>
      {payment && <PaymentSheet scope={scope} payment={payment} may={may} onClose={() => setShown(null)} />}
      {asking === 'file' && <ImportDialog scope={scope} onClose={() => setAsking(null)} />}
      {asking === 'single' && <SingleDialog scope={scope} onClose={() => setAsking(null)} />}
    </>
  )
}

function PaymentSheet({ scope: { clientId }, payment: p, may, onClose }: { scope: TownScope; payment: Payment; may: boolean; onClose: () => void }) {
  const direction = p.amount > 0 ? 'in' : 'out'
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string | number>>(new Set(p.ideas.length === 1 ? [p.ideas[0]!.id] : []))
  const [back, setBack] = useState(false)
  const [person, setPerson] = useState<PersonValue>({ partnerId: null, person: null })
  const { data } = api.public.items.use(may && p.open && search.length >= 2 ? { clientId, direction } : false)
  const assign = api.public.assignPayment.useMutation({ success: (r) => `${formatEuro(Math.abs(r.amount))} zugeordnet`, onSuccess: onClose })
  const payBack = api.public.payBack.useMutation({ success: 'Zur Rückzahlung vorgemerkt', onSuccess: onClose })
  const found = search.length >= 2 ? (data ?? []).filter((i) => i.open > 0 && `${i.name} ${i.text} ${i.reference}`.toLowerCase().includes(search.toLowerCase())).slice(0, 50) : p.ideas
  return (
    <Sheet
      open size="lg" title={p.name || 'Zahlung'} hint={`${formatDate(p.date)}, ${formatEuro(p.amount)}`} onClose={onClose}
      footer={may && p.open !== 0 && <>{p.open > 0 && <Button onClick={() => setBack(true)}>Zurückzahlen</Button>}<Button look="primary" disabled={!selected.size} busy={assign.isPending} onClick={() => assign.mutate({ clientId, paymentId: p.id, itemIds: [...selected].map(Number), date: p.date })}>Zuordnen</Button></>}
    >
      <div className="flex flex-col gap-4">
        <Facts items={[['Verwendungszweck', p.text || 'Keiner'], ['IBAN', p.iban ?? 'Nicht bekannt'], ...(p.references.length ? [['Zugeordnet', <span key="r" className="flex flex-col">{p.references.map((r) => <Reference key={r} nr={r} />)}</span>] as [string, React.ReactNode]] : []), ['Noch ungeklärt', formatEuro(p.open)]]} />
        {p.open !== 0 && (
          <Card title={search.length >= 2 ? 'Gefunden' : 'Vorschläge'} flush actions={<SearchInput value={search} onChange={setSearch} placeholder="Name, Text, Kassenzeichen" />}>
            <Table rows={found} rowKey={(i) => i.id} height={360} selection={may ? { selected, onChange: setSelected } : undefined} columns={[{ key: 'name', label: 'Person' }, { key: 'text', label: 'Posten' }, { key: 'reference', label: 'Kassenzeichen', wide: true, render: (i) => <Reference nr={i.reference} /> }, { key: 'due', label: 'Fällig', type: 'date', wide: true }, { key: 'open', label: 'Offen', type: 'money' }]} empty={<Empty title="Kein passender Posten">Suchen Sie nach dem Namen oder dem Kassenzeichen.</Empty>} />
          </Card>
        )}
      </div>
      {back && <FormDialog size="sm" title="Zurückzahlen" action="Vormerken" busy={payBack.isPending} disabled={!person.partnerId} onClose={() => setBack(false)} onSubmit={() => payBack.mutate({ clientId, paymentId: p.id, partnerId: person.partnerId!, date: p.date })}><p className="text-muted">{formatEuro(p.open)} stehen danach unter den Auszahlungen und gehen mit dem nächsten Zahlungslauf zurück.</p><PersonInput value={person} onChange={setPerson} /></FormDialog>}
    </Sheet>
  )
}

function ImportDialog({ scope: { clientId, info }, onClose }: { scope: TownScope; onClose: () => void }) {
  const [account, setAccount] = useState(info.liquid[0]?.nr ?? '')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const read = async (files: File[]) => {
    setBusy(true)
    await upload<ImportResult>(`public/${clientId}/bank`, files.slice(0, 1), { account }).then(setResult, (e: ApiError) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <FormDialog title="Kontoauszug einlesen" action="Fertig" onClose={onClose} onSubmit={onClose}>
      <Field label="Bankkonto"><LiquidInput info={info} value={account} onChange={setAccount} /></Field>
      <DropZone accept=".xml,.sta,.mt940,.txt,.940" multiple={false} busy={busy} onFiles={(files) => void read(files)}>CAMT.053 oder MT940 wählen oder hierher ziehen</DropZone>
      {result && <Callout tone={result.unclear ? 'warn' : 'good'} title={`${result.lines} Umsätze gelesen`}>{[`${result.assigned} zugeordnet`, result.unclear && `${result.unclear} ungeklärt`, result.runs && `${result.runs} eigene Zahlungsläufe bestätigt`, result.returned && `${result.returned} Rücklastschriften`, result.known && `${result.known} schon bekannt`].filter(Boolean).join(', ')}.</Callout>}
    </FormDialog>
  )
}

function SingleDialog({ scope: { clientId, day, info }, onClose }: { scope: TownScope; onClose: () => void }) {
  const [form, setForm] = useState({ date: day as string | null, account: info.liquid[0]?.nr ?? '', amount: null as number | null, name: '', text: '', reference: '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.receive.useMutation({ success: (r) => (r.assigned ? 'Gebucht und zugeordnet' : 'Gebucht, noch ungeklärt'), onSuccess: onClose })
  return (
    <FormDialog title="Zahlung buchen" action="Buchen" busy={save.isPending} disabled={!form.date || !form.amount} onClose={onClose} onSubmit={() => save.mutate({ clientId, date: form.date!, account: form.account, amount: form.amount!, name: form.name || null, text: form.text, reference: form.reference || null })}>
      <Field label="Bankkonto oder Barkasse"><LiquidInput info={info} value={form.account} onChange={(account) => set({ account })} /></Field>
      <Fields>
        <Field label="Betrag" hint="Auszahlungen mit Minus"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
        <Field label="Datum"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
      </Fields>
      <Field label="Kassenzeichen"><TextInput value={form.reference} onChange={(reference) => set({ reference })} /></Field>
      <Field label="Name"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
      <Field label="Verwendungszweck"><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
    </FormDialog>
  )
}
