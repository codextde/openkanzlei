import { CheckCheck, FileText, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro, sum } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, MoneyInput, Segmented, Select, Spinner, Stat, Stats, Table, TextInput, toast } from '../../kit/index.ts'

type Line = Out<'legal', 'trustLines'>[number]
type Waiting = Out<'legal', 'trustWaiting'>[number]

/** Lines of the trust account, each to its matter. */
export function TrustLines() {
  const [state, setState] = useState<'open' | 'all'>('open')
  const [line, setLine] = useState<Line | null>(null)
  const { data, error } = api.legal.trustLines.use({ state })
  if (error) return <Card><Empty title={error.message} /></Card>
  return (
    <Card title="Umsätze des Anderkontos" flush actions={<Segmented label="Auswahl" value={state} onChange={setState} items={[{ value: 'open', label: 'Offen' }, { value: 'all', label: 'Alle' }]} />}>
      <Table<Line> rows={data} rowKey={(l) => l.id} onRow={(l) => !l.booked && setLine(l)} empty={<Empty title={state === 'open' ? 'Alles zugeordnet' : 'Noch keine Umsätze'}>Kontoauszüge lesen Sie in der Bank der eigenen Bücher ein. Neue Umsätze erscheinen dann hier.</Empty>} columns={[
        { key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'name', label: 'Von, an', render: (l) => <span className="block py-1"><span className="font-medium">{l.name}</span><span className="block text-sm text-muted truncate max-w-[60ch]">{l.text}</span></span> },
        { key: 'matters', label: 'Akte', wide: true, render: (l) => (l.matters ? l.matters.split(',').map((m) => <Badge key={m} tone="good">{m}</Badge>) : l.booked ? <Badge tone="warn">gebucht ohne Akte</Badge> : <Badge>offen</Badge>) }, { key: 'amount', label: 'Betrag', type: 'money' },
      ]} />
      {line && <AssignDialog line={line} onClose={() => setLine(null)} />}
    </Card>
  )
}

interface Part {
  matterId: number | null
  amount: number | null
  purpose: string
  moneyId: number | null
}
function AssignDialog({ line, onClose }: { line: Line; onClose: () => void }) {
  const { data: matters } = api.legal.matters.use({ state: 'open' })
  const { data: waiting } = api.legal.trustWaiting.use()
  const [parts, setParts] = useState<Part[]>([{ matterId: null, amount: Math.abs(line.amount), purpose: line.amount > 0 ? 'Zahlung' : 'Weiterleitung', moneyId: null }])
  const [party, setParty] = useState(line.name ?? '')
  const assign = api.legal.assignTrust.useMutation({ success: 'Zugeordnet und gebucht', onSuccess: onClose })
  const fits = (waiting ?? []).filter((w) => w.amount === Math.abs(line.amount) && (w.direction === 'in') === line.amount > 0)
  const sign = line.amount > 0 ? 1 : -1
  const rest = Math.abs(line.amount) - sum(parts.map((p) => p.amount ?? 0))
  const change = (n: number, values: Partial<Part>) => setParts(parts.map((p, i) => (i === n ? { ...p, ...values } : p)))
  const take = (w: Waiting) => assign.mutate({ transactionId: line.id, parts: [{ matterId: w.matterId, amount: sign * w.amount, party: w.party, purpose: w.purpose, moneyId: w.id }] })
  const ready = rest === 0 && party.trim().length > 1 && parts.every((p) => p.matterId && p.amount && p.purpose.trim().length > 1)
  return (
    <Dialog open size="lg" onClose={onClose} title={`${formatEuro(line.amount)} vom ${formatDate(line.date)}`} hint={line.text} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={assign.isPending} disabled={!ready} onClick={() => assign.mutate({ transactionId: line.id, parts: parts.map((p) => ({ matterId: p.matterId!, amount: sign * p.amount!, party, purpose: p.purpose })) })}>Zuordnen</Button></>}>
      <div className="grid gap-4">
        {fits.length > 0 && <Card title="Steht schon in einer Akte" flush><Table<Waiting> rows={fits} rowKey={(w) => w.id} columns={[{ key: 'date', label: 'Datum', type: 'date' }, { key: 'number', label: 'Akte', value: (w) => `${w.number} ${w.title}` }, { key: 'purpose', label: 'Zweck', wide: true }, { key: 'do', label: '', sortable: false, width: 110, render: (w) => <Button size="sm" onClick={() => take(w)}>Das ist es</Button> }]} /></Card>}
        <Field label={line.amount > 0 ? 'Von' : 'An'}><TextInput value={party} onChange={setParty} /></Field>
        <div className="grid gap-2">
          {parts.map((p, n) => (
            <div key={n} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_120px_28px] items-center">
              <Select aria-label="Akte" value={p.matterId} empty="Akte wählen" onChange={(matterId: number) => change(n, { matterId: matterId || null })} options={(matters ?? []).map((m) => ({ value: m.id, label: `${m.number} ${m.title}` }))} />
              <TextInput aria-label="Zweck" value={p.purpose} onChange={(purpose) => change(n, { purpose })} />
              <MoneyInput aria-label="Betrag" value={p.amount} onChange={(amount) => change(n, { amount })} />
              {parts.length > 1 ? <Button look="quiet" size="sm" icon={X} aria-label="Zeile entfernen" onClick={() => setParts(parts.filter((_, i) => i !== n))} /> : <span />}
            </div>
          ))}
          <div className="flex items-center gap-3"><Button size="sm" icon={Plus} onClick={() => setParts([...parts, { matterId: null, amount: Math.max(0, rest) || null, purpose: parts[0]!.purpose, moneyId: null }])}>Auf weitere Akte aufteilen</Button>{rest !== 0 && <span className="text-warn">Noch {formatEuro(rest)} zu verteilen</span>}</div>
        </div>
      </div>
    </Dialog>
  )
}

/** Bank, books and files on one day. */
export function TrustReconcile() {
  const [date, setDate] = useState(today() as string)
  const { data, error } = api.legal.trustCheck.use({ date })
  const post = api.legal.postTrust.useMutation({ onSuccess: (r) => toast(r.failed.length ? `Nicht gebucht: ${r.failed.join('; ')}` : `${r.posted} gebucht`, r.failed.length ? 'bad' : 'plain') })
  if (error) return <Card><Empty title={error.message} /></Card>
  if (!data) return <Spinner />
  const same = data.bank === data.files && data.ledger === data.files && data.liability === data.files
  return (
    <>
      <div className="flex flex-wrap items-end gap-3"><div className="w-44"><Field label="Stand am"><DateInput value={date} onChange={(d) => d && setDate(d)} /></Field></div><Button icon={FileText} href={fileUrl(`legal/trust/pdf?date=${date}`)}>Liste mit Abstimmung</Button></div>
      <Stats>
        <Stat label="Laut Bank" value={data.bank === null ? 'kein Auszug' : formatEuro(data.bank)} delta={data.openLines ? `${data.openLines} ${data.openLines === 1 ? 'Umsatz' : 'Umsätze'} noch nicht zugeordnet` : undefined} /><Stat label="Konto Anderkonto" value={formatEuro(data.ledger)} /><Stat label="Konto Fremdgeld" value={formatEuro(data.liability)} /><Stat label="Summe der Akten" value={formatEuro(data.files)} tone={same ? 'good' : 'bad'} delta={same ? 'stimmt überein' : `Unterschied zur Bank ${data.bank === null ? 'unbekannt' : formatEuro(data.bank - data.files)}`} />
      </Stats>
      {data.unposted.length > 0 && <Callout tone="warn" title={`${data.unposted.length} Eintragungen aus Akten sind noch nicht gebucht`} actions={<Button size="sm" icon={CheckCheck} busy={post.isPending} onClick={() => post.mutate({})}>Jetzt buchen</Button>}>{data.unposted.slice(0, 5).map((u) => `${u.number}: ${formatCents(u.direction === 'in' ? u.amount : -u.amount)} €`).join(', ')}</Callout>}
      <Card title="Je Akte" flush>
        <Table rows={data.matters.filter((m) => m.file || m.ledger)} rowKey={(m) => m.matterId} empty={<Empty title="Kein Fremdgeld an diesem Tag" />} columns={[
          { key: 'number', label: 'Akte', width: 90 }, { key: 'title', label: 'Sache' }, { key: 'file', label: 'Laut Akte', type: 'money', total: true }, { key: 'ledger', label: 'Laut Büchern', type: 'money', total: true, wide: true }, { key: 'difference', label: 'Unterschied', type: 'money', value: (m) => m.file - m.ledger || null },
        ]} />
      </Card>
      {data.strange.length > 0 && <Card title="Auf dem Fremdgeldkonto gebucht, aber in keiner Akte" flush><Table rows={data.strange} rowKey={(s) => s.id} columns={[{ key: 'date', label: 'Datum', type: 'date' }, { key: 'doc1', label: 'Beleg', wide: true }, { key: 'text', label: 'Text' }, { key: 'amount', label: 'Betrag', type: 'money' }]} /></Card>}
      <p className="text-sm text-muted max-w-[90ch]">Fremdes Geld ist unverzüglich weiterzuleiten und bis dahin auf Anderkonten zu verwalten, in der Regel auf einem eigenen je Mandat. Bar erhaltene Beträge über 1.000 €, Geld aus Geschäften nach § 2 Abs. 1 Nr. 10 GwG und Überweisungen aus Drittstaaten mit hohem Risiko gehören nicht auf ein Sammelanderkonto (§ 4 Abs. 1 BORA).</p>
    </>
  )
}
