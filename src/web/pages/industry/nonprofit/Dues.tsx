import { type ReactNode, useState } from 'react'
import { Euro, Plus, Repeat2 } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { type Interval, intervals } from '~/core/industry/nonprofit/dues.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { AccountInput, Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Money, MoneyInput, Select, Spacer, Spinner, Switch, Table, TextInput, Toolbar } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import type { MemberData } from './Members.tsx'
import { SettingsButton } from './shared.tsx'

type Fee = MemberData['fees'][number]
type Run = Out<'industry', 'npRuns'>[number]
const intervalNames = Object.fromEntries(Object.entries(intervals).map(([k, v]) => [k, v.label])) as Record<Interval, string>

/** Kinds of fees, and the runs that turned them into receivables. */
export function Dues({ data, tabs }: { data: MemberData; tabs: ReactNode }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const { data: runs } = api.industry.npRuns.use({ clientId })
  const [fee, setFee] = useState<Fee | 'new' | null>(null)
  const [running, setRunning] = useState(false)
  const undo = api.industry.npUndoRun.useMutation({ success: 'Beitragslauf zurückgenommen' })
  const ask = async (r: Run) => (await confirm({ title: `${r.name} zurücknehmen?`, text: `${r.members} Forderungen über ${formatEuro(r.amount)} werden zurückgenommen, dazu die Lastschriften, die noch nicht an die Bank gegangen sind. Eingegangene Zahlungen bleiben gebucht.`, action: 'Zurücknehmen', danger: true })) && undo.mutate({ clientId, id: r.id })
  const add = mayWrite && <Button size="sm" icon={Plus} onClick={() => setFee('new')}>Beitrag anlegen</Button>
  const payers = (id: number) => data.rows.filter((m) => m.active && m.feeId === id).length
  return (
    <>
      <Toolbar>{tabs}<Spacer /><SettingsButton />{mayWrite && data.fees.length > 0 && <Button look="primary" icon={Repeat2} onClick={() => setRunning(true)}>Beiträge erheben</Button>}</Toolbar>
      <Card flush title="Beitragsarten" actions={data.fees.length > 0 && add}>
        <Table<Fee>
          rows={data.fees} rowKey={(f) => f.id} onRow={mayWrite ? setFee : undefined}
          empty={<Empty icon={Euro} title="Noch keine Beiträge" action={add}>Legen Sie an, was Erwachsene, Jugendliche und Familien zahlen und wie oft. Danach ordnen Sie den Mitgliedern ihren Beitrag zu.</Empty>}
          columns={[
            { key: 'name', label: 'Name', render: (f) => <span className="inline-flex items-center gap-2">{f.name}{!f.active && <Badge>Ausgeschaltet</Badge>}</span> },
            { key: 'interval', label: 'Zahlweise', value: (f) => intervalNames[f.interval] },
            { key: 'prorated', label: 'Eintritt im Jahr', wide: true, value: (f) => (f.prorated ? 'anteilig nach Monaten' : 'voller Beitrag') },
            { key: 'members', label: 'Mitglieder', type: 'number', wide: true, value: (f) => payers(f.id) },
            { key: 'amount', label: 'Betrag', type: 'money' },
          ]}
        />
      </Card>
      <Card flush title="Beitragsläufe">
        <Table<Run>
          rows={runs} rowKey={(r) => r.id}
          empty={<Empty icon={Repeat2} title="Noch keine Beiträge erhoben">„Beiträge erheben“ bucht für jeden Zahler eine Forderung. Lastschriften gehen von dort in die Zahlungen, Rückstände in die Mahnungen.</Empty>}
          columns={[
            { key: 'name', label: 'Lauf' }, { key: 'dueDate', label: 'Fällig', type: 'date', wide: true, width: 110 }, { key: 'members', label: 'Beiträge', type: 'number', wide: true },
            { key: 'payments', label: 'Lastschriften', type: 'number', wide: true, render: (r) => (r.payments ? <a className="text-accent" href={`/m/${clientId}/zahlungen`}>{r.payments}</a> : <span className="text-faint">keine</span>) },
            { key: 'amount', label: 'Betrag', type: 'money' },
            ...(mayWrite ? [{ key: 'undo', label: '', sortable: false, width: 150, className: 'text-right', render: (r: Run) => <Button size="sm" look="quiet" busy={undo.isPending && undo.variables?.id === r.id} onClick={() => void ask(r)}>Zurücknehmen</Button> }] : []),
          ]}
        />
      </Card>
      {fee && <FeeDialog fee={fee === 'new' ? null : fee} onClose={() => setFee(null)} />}
      {running && <RunDialog onClose={() => setRunning(false)} />}
    </>
  )
}

function FeeDialog({ fee, onClose }: { fee: Fee | null; onClose: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState({ name: fee?.name ?? '', amount: fee?.amount ?? null, interval: fee?.interval ?? ('year' as Interval), prorated: fee ? Boolean(fee.prorated) : true, account: fee?.account ?? null, active: fee ? Boolean(fee.active) : true })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.npSaveFee.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.industry.npRemoveFee.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  return (
    <Dialog
      open title={fee ? 'Beitrag ändern' : 'Beitrag anlegen'} hint={fee ? 'Gilt für den nächsten Beitragslauf' : undefined} onClose={onClose}
      footer={<>{fee && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate({ clientId, id: fee.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="np-fee" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="np-fee" onSubmit={() => save.mutate({ clientId, id: fee?.id, ...form, amount: form.amount ?? 0 })}>
        <Fields>
          <Field label="Name" className="sm:col-span-2"><TextInput placeholder="Erwachsene" value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Betrag je Zahlung"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Zahlweise"><Select value={form.interval} onChange={(interval) => set({ interval })} options={intervalNames} /></Field>
          <Field label="Erlöskonto" className="sm:col-span-2" hint="Leer lassen für das Konto Mitgliedsbeiträge"><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account: account || null })} /></Field>
        </Fields>
        <div className="mt-3">
          <Switch checked={form.prorated} onChange={(prorated) => set({ prorated })} label="Bei Eintritt und Austritt nach Monaten" hint="Ausgeschaltet zahlt jeder den vollen Beitrag des Zeitraums." />
          <Switch checked={form.active} onChange={(active) => set({ active })} label="Wird erhoben" />
        </div>
      </Form>
    </Dialog>
  )
}

/** Shows what everybody owes for the period of a day, then books it. */
function RunDialog({ onClose }: { onClose: () => void }) {
  const { clientId } = useRange()
  const [day, setDay] = useState(today())
  const [dueDate, setDueDate] = useState<string | null>(addDays(today(), 14))
  const [name, setName] = useState<string | null>(null)
  const [collect, setCollect] = useState(true)
  const [wrong, setWrong] = useState<string | null>(null)
  const [done, setDone] = useState<Out<'industry', 'npRunDues'> | null>(null)
  const { data } = api.industry.npProposeDues.use({ clientId, day })
  const run = api.industry.npRunDues.useMutation({ onSuccess: setDone, onError: (e) => (setWrong(e.message), true) })
  const labels = [...new Set(data?.payers.flatMap((p) => p.lines.map((l) => l.label)))]
  const usual = `Beitrag ${labels.length === 1 ? labels[0] : day.slice(0, 4)}`
  const mandates = data?.payers.filter((p) => p.debit).length ?? 0
  const debits = collect && Boolean(data?.creditorId) && mandates > 0
  if (done) return (
    <Dialog open title="Beiträge erhoben" onClose={onClose} footer={<>{done.debits > 0 && <Button href={`/m/${clientId}/zahlungen`}>Lastschriften freigeben</Button>}<Button look="primary" onClick={onClose}>Fertig</Button></>}>
      <p>{done.count === 1 ? 'Eine Forderung' : `${done.count} Forderungen`} über {formatEuro(done.total)} sind gebucht. {done.debits > 0 ? `${done.debits === 1 ? 'Eine Lastschrift wartet' : `${done.debits} Lastschriften warten`} unter „Zahlungen“ auf die Freigabe.` : 'Zahlungseingänge ordnen Sie in der Bank zu.'}</p>
    </Dialog>
  )
  return (
    <Dialog
      open size="lg" title="Beiträge erheben" hint="Erhoben wird der Zeitraum, in dem der Stichtag liegt: Monat, Quartal, Halbjahr oder Jahr" onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="np-run" disabled={!data?.payers.length || !dueDate} busy={run.isPending}>{data?.payers.length ? `${formatEuro(data.total)} erheben` : 'Erheben'}</Button></>}
    >
      <Form id="np-run" onSubmit={() => dueDate && run.mutate({ clientId, name: name ?? usual, day, dueDate, collect: debits })}>
        <Fields columns={3}>
          <Field label="Stichtag"><DateInput value={day} onChange={(d) => d && setDay(d)} /></Field>
          <Field label="Fällig am"><DateInput value={dueDate} onChange={setDueDate} /></Field>
          <Field label="Bezeichnung" hint="Steht in der Buchung und beim Einzug"><TextInput value={name ?? usual} onChange={setName} /></Field>
        </Fields>
        <div className="mt-3"><Switch checked={debits} disabled={!data?.creditorId || !mandates} onChange={setCollect} label="Per Lastschrift einziehen" hint={!data ? undefined : !data.creditorId ? 'In den Stammdaten fehlt die Gläubiger-Identifikationsnummer.' : !mandates ? 'Kein Zahler hat IBAN und Mandat.' : `${mandates} von ${data.payers.length} Zahlern mit Mandat, zusammen ${formatEuro(data.debits)}. Kündigen Sie den Einzug mindestens 14 Tage vorher an, wenn nichts anderes vereinbart ist.`} /></div>
      </Form>
      {wrong && <div className="mt-3"><Callout tone="bad">{wrong}</Callout></div>}
      {data && data.missing.length > 0 && <div className="mt-3"><Callout tone="warn" title={`${data.missing.length === 1 ? 'Ein Mitglied wird' : `${data.missing.length} Mitglieder werden`} ausgelassen`}>{data.missing.slice(0, 6).map((m) => `${m.name}: ${m.reason}`).join('. ')}{data.missing.length > 6 && ' und weitere'}.</Callout></div>}
      <div className="mt-4">
        {!data ? <Spinner /> : (
          <Table
            rows={data.payers} rowKey={(p) => p.id} height={360}
            empty={<Empty title="Nichts zu erheben">Für die Zeiträume um den {formatDate(day)} sind alle Beiträge schon erhoben. Wählen Sie einen anderen Stichtag.</Empty>}
            columns={[
              { key: 'name', label: 'Zahler', render: (p) => <span className="block py-1">{p.name}{(p.lines.length > 1 || p.lines[0]!.name !== p.name) && <span className="block text-sm text-muted">für {p.lines.map((l) => l.name).join(', ')}</span>}</span> },
              { key: 'fee', label: 'Beitrag', wide: true, value: (p) => [...new Set(p.lines.map((l) => `${l.fee} ${l.label}`))].join(', ') },
              { key: 'debit', label: 'Zahlung', wide: true, value: (p) => (p.debit ? 'Lastschrift' : 'Überweisung') },
              { key: 'amount', label: 'Betrag', type: 'money', total: true, render: (p) => <Money cents={p.amount} /> },
            ]}
          />
        )}
      </div>
    </Dialog>
  )
}
