import { useState } from 'react'
import { BellRing, Landmark, RefreshCw } from 'lucide-react'
import { useLocation } from 'wouter'
import { addBankDays } from '~/core/bank/target.ts'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Empty, Field, Fields, Form, NumberInput, Spacer, Spinner, Switch, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { ClientInput, ClientName } from './parts.tsx'

const levels = ['', 'Zahlungserinnerung', 'Mahnung', 'Letzte Mahnung']

export function Dunning() {
  const mayWrite = useCan('kanzlei:write')
  const [, navigate] = useLocation()
  const { data } = api.practice.dunning.use()
  const settings = api.practice.feeSettings.use()
  const [until, setUntil] = useState<string | null>(addDays(today(), 10))
  const [without, setWithout] = useState(new Set<string | number>())
  const ready = data?.filter((d) => !d.blocked) ?? []
  const selected = new Set(ready.filter((d) => !without.has(d.clientId)).map((d) => d.clientId as string | number))
  const dun = api.practice.dunClients.useMutation({ success: (o) => `${o.postIds.length} ${o.postIds.length === 1 ? 'Brief liegt' : 'Briefe liegen'} im Postausgang.`, onSuccess: () => navigate('/post?ansicht=ausgang') })
  const sync = api.practice.syncPayments.useMutation({ success: (o) => (o.found ? `${o.found} Zahlungen übernommen.` : 'Keine neuen Zahlungen.') })
  return (
    <>
      <Toolbar>
        <Field label="Zahlen bis"><DateInput className="w-32!" value={until} onChange={setUntil} /></Field>
        {settings.data?.ownClientId && <Field label="Vorher"><Button icon={RefreshCw} busy={sync.isPending} onClick={() => sync.mutate({})}>Zahlungen aus der Buchhaltung holen</Button></Field>}
        <Spacer />
        {mayWrite && <Button look="primary" busy={dun.isPending} disabled={selected.size === 0 || !until} onClick={() => dun.mutate({ clientIds: [...selected].map(Number), until: until! })}>{selected.size === 1 ? 'Einen Brief erstellen' : `${selected.size} Briefe erstellen`}</Button>}
      </Toolbar>
      <Card flush>
        <Table rows={data} rowKey={(d) => d.clientId} selection={mayWrite ? { selected, disabled: (d) => d.blocked, onChange: (next) => setWithout(new Set(ready.filter((d) => !next.has(d.clientId)).map((d) => d.clientId))) } : undefined}
          empty={<Empty icon={BellRing} title="Niemand ist zu mahnen">Überfällige Rechnungen erscheinen hier, die nächste Stufe frühestens zehn Tage nach dem letzten Brief.</Empty>}
          columns={[
            { key: 'name', label: 'Mandant', render: (d) => <ClientName name={d.name} number={d.number} /> }, { key: 'invoices', label: 'Rechnungen', sortable: false, wide: true, render: (d) => <span className="text-muted">{d.invoices.map((i) => `${i.number} (${formatDate(i.due)})`).join(', ')}</span> },
            { key: 'open', label: 'Offen', type: 'money', total: true }, { key: 'interest', label: 'Zinsen', type: 'money', wide: true }, { key: 'level', label: 'Schritt', width: 180, render: (d) => (d.blocked ? <Badge>Mahnsperre</Badge> : <Badge tone={d.level === 3 ? 'bad' : 'warn'}>{levels[d.level]}</Badge>) },
          ]} />
      </Card>
    </>
  )
}

export function Debits() {
  const mayCollect = useCan('kanzlei:commit')
  const { data } = api.practice.debits.use()
  const [date, setDate] = useState<string | null>(addBankDays(today(), 3))
  const [without, setWithout] = useState(new Set<string | number>())
  const [result, setResult] = useState<Out<'practice', 'collect'> | null>(null)
  const ready = data?.rows.filter((r) => !r.problem) ?? []
  const selected = new Set(ready.filter((r) => !without.has(r.id)).map((r) => r.id as string | number))
  const collect = api.practice.collect.useMutation({ onSuccess: setResult })
  if (!data) return <Spinner />
  return (
    <>
      {!data.ready && <Callout tone="warn" title="Noch ohne Gläubiger-ID">Die Kanzlei beantragt sie bei der Deutschen Bundesbank und trägt sie unter Einstellungen ein. Bis dahin zahlen Mandanten per Überweisung.</Callout>}
      {result && (result.file ? <Callout tone="good" title={`${result.count} Lastschriften zum ${formatDate(result.date)}`} actions={<Button size="sm" href={fileUrl(result.file)}>Datei für die Bank</Button>}>Laden Sie die Datei (pain.008) im Online-Banking hoch. Die Zahlung tragen Sie ein, sobald das Geld da ist.</Callout> : <Callout tone="good" title={`${result.count} Lastschriften zum ${formatDate(result.date)}`}>Sie stehen in der Zahlungsliste der Kanzlei und werden dort freigegeben.</Callout>)}
      <Toolbar>
        <Field label="Einzug am"><DateInput className="w-32!" value={date} onChange={setDate} /></Field>
        <Spacer />
        {mayCollect && data.rows.length > 0 && <Button look="primary" busy={collect.isPending} disabled={!data.ready || selected.size === 0 || !date} onClick={() => collect.mutate({ ids: [...selected].map(Number), date: date! })}>{selected.size} einziehen, {formatEuro(ready.filter((r) => selected.has(r.id)).reduce((n, r) => n + r.open, 0))}</Button>}
      </Toolbar>
      <Card flush>
        <Table rows={data.rows} rowKey={(r) => r.id} selection={mayCollect ? { selected, disabled: (r) => r.problem !== null, onChange: (next) => setWithout(new Set(ready.filter((r) => !next.has(r.id)).map((r) => r.id))) } : undefined}
          empty={<Empty icon={Landmark} title="Nichts einzuziehen">Rechnungen von Mandanten mit Lastschriftmandat erscheinen hier. Das Mandat steht beim Mandanten unter Abrechnung.</Empty>}
          columns={[{ key: 'number', label: 'Nummer', width: 130 }, { key: 'clientName', label: 'Mandant' }, { key: 'due', label: 'Fällig', type: 'date' }, { key: 'open', label: 'Offen', type: 'money', total: true }, { key: 'problem', label: '', sortable: false, className: 'text-muted' }]} />
      </Card>
    </>
  )
}

export function FeeSettings() {
  const { data } = api.practice.feeSettings.use()
  if (!data) return <Spinner />
  return <SettingsForm initial={data} />
}
function SettingsForm({ initial }: { initial: Out<'practice', 'feeSettings'> }) {
  const [form, setForm] = useState(initial)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveFeeSettings.useMutation({ success: 'Einstellungen gespeichert.', onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  const now = today()
  const sample = (pattern: string) => `Zum Beispiel ${pattern.replace('{JJJJ}', now.slice(0, 4)).replace('{JJ}', now.slice(2, 4)).replace('{MM}', now.slice(5, 7)).replace(/\{(N+)\}/, (_, n: string) => '1'.padStart(n.length, '0'))}`
  return (
    <Form className="max-w-[860px] grid gap-4" onSubmit={() => save.mutate(form)}>
      {error && !['pattern', 'creditPattern', 'creditorId', 'termDays'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
      <Card title="Rechnungen">
        <Fields>
          <Field label="Nummern der Rechnungen" error={wrong('pattern')} hint={sample(form.pattern)}><TextInput value={form.pattern} onChange={(pattern) => set({ pattern })} /></Field>
          <Field label="Nummern der Korrekturen" error={wrong('creditPattern')} hint={sample(form.creditPattern)}><TextInput value={form.creditPattern} onChange={(creditPattern) => set({ creditPattern })} /></Field>
          <Field label="Zahlungsziel in Tagen" error={wrong('termDays')}><NumberInput digits={0} value={form.termDays} onChange={(v) => set({ termDays: v ?? 14 })} /></Field>
          <Field label="Umsatzsteuer in %" hint="0 für Kleinunternehmer (§ 19 UStG)"><NumberInput value={form.vatRate} onChange={(v) => set({ vatRate: v ?? 0 })} /></Field>
          <Field label="Anfang des Schreibens"><TextArea rows={2} value={form.intro} onChange={(intro) => set({ intro })} /></Field>
          <Field label="Schluss des Schreibens"><TextArea rows={2} value={form.closing} onChange={(closing) => set({ closing })} /></Field>
        </Fields>
      </Card>
      <Card title="Geld">
        <Fields>
          <Field label="Gläubiger-ID für Lastschriften" error={wrong('creditorId')}><TextInput value={form.creditorId} onChange={(creditorId) => set({ creditorId })} placeholder="DE98ZZZ09999999999" /></Field>
          <Field label="Eigene Buchführung der Kanzlei" hint="Wenn die Kanzlei hier selbst als Mandant angelegt ist: Rechnungen werden dort gebucht, Zahlungen kommen von dort zurück."><ClientInput value={form.ownClientId} onChange={(ownClientId) => set({ ownClientId })} none="Nicht verbunden" /></Field>
        </Fields>
        <div className="mt-3"><Switch checked={form.interest} onChange={(interest) => set({ interest })} label="Verzugszinsen berechnen" hint="Ab der zweiten Stufe: neun Prozentpunkte über dem Basiszins, bei Privatpersonen fünf (§ 288 BGB)." /></div>
      </Card>
      <div><Button type="submit" look="primary" busy={save.isPending}>Speichern</Button></div>
    </Form>
  )
}
