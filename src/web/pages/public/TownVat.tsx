import { Percent } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import type { PeriodState } from '~/server/modules/vat/returns.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, Empty, Field, Fields, Select, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import { StateBadge } from '../vat/parts.tsx'
import { FormDialog, ProductInput, type TownScope } from './shared.tsx'
import { VatKeys } from './VatKeys.tsx'

export type TownVatData = Out<'public', 'townVat'>
export type ReadyVat = Extract<TownVatData, { ready: true }>
type Part = ReadyVat['rows'][number]
type Period = ReadyVat['periods'][number]

/** The VAT of the municipality and all its businesses: one entrepreneur, one return. */
export function TownVat(scope: TownScope) {
  const { clientId, year } = scope
  const { data } = api.public.townVat.use({ clientId, year })
  const [setting, setSetting] = useState(false)
  const mayCommit = useCan('rewe:commit')
  if (!data) return <Spinner />
  if (!data.setup) return <Card><Empty icon={Percent} title="Dem eigenen Kontenrahmen fehlen die Konten der Umsatzsteuer">Tragen Sie sie unter „Eigener Rahmen“ in der Zuordnung ein. Danach richten Sie die Umsatzsteuer hier ein.</Empty></Card>
  const dialog = setting && <SetupDialog scope={scope} setup={data.setup} financeNames={data.financeNames} onClose={() => setSetting(false)} />
  if (!data.ready) return (
    <>
      <Card>
        <Empty icon={Percent} title="Die Gemeinde meldet noch keine Umsatzsteuer an" action={mayCommit && <Button look="primary" onClick={() => setSetting(true)}>Umsatzsteuer einrichten</Button>}>
          Gemeinde und Betriebe sind zusammen ein Unternehmer mit einer Erklärung (§ 2 Abs. 1 UStG). Danach teilt jede Anordnung Umsatzsteuer und Vorsteuer ab, und die Voranmeldung entsteht aus den Buchungen.
        </Empty>
      </Card>
      {dialog}
    </>
  )
  const parts: Part[] = [...data.rows, ...(data.rest.base || data.rest.output || data.rest.input ? [{ key: 'books', name: `Eigene Buchungen: ${data.businesses.join(', ')}`, books: true, ...data.rest }] : [])]
  const missing = !data.office || !data.taxNumber
  return (
    <>
      {missing && <Callout tone="warn" title="Finanzamt und Steuernummer fehlen" actions={<Button size="sm" href="/stammdaten">Stammdaten öffnen</Button>}>Ohne sie lassen sich keine Voranmeldungen abgeben und keine Zahlungen anordnen.</Callout>}
      <Stats>
        <Stat label={`Umsätze ${year} ohne Steuer`} value={formatEuro(data.all.base)} />
        <Stat label="Umsatzsteuer" value={formatEuro(data.all.output)} />
        <Stat label="Abziehbare Vorsteuer" value={formatEuro(data.all.input)} />
        <Stat label="Zahllast" value={formatEuro(data.all.output - data.all.input)} />
      </Stats>
      <Doubts data={data} />
      <Periods clientId={clientId} data={data} year={year} />
      <Card title="Woher die Steuer kommt" flush actions={mayCommit && <Button size="sm" onClick={() => setSetting(true)}>Einstellungen</Button>}>
        <Table<Part>
          rows={parts} rowKey={(r) => r.key}
          columns={[
            { key: 'name', label: 'Produkt', render: (r) => <span className="block py-1">{r.name}{r.books && <span className="block text-sm text-muted">In den Büchern der Betriebe erfasst</span>}</span> },
            { key: 'base', label: 'Umsatz', type: 'money', total: true, wide: true }, { key: 'output', label: 'Umsatzsteuer', type: 'money', total: true }, { key: 'input', label: 'Vorsteuer', type: 'money', total: true },
          ]}
          empty={<Empty title="Noch keine Steuer gebucht">Wählen Sie in der Anordnung unter „Umsatzsteuer“ den Satz. Das Programm teilt die Steuer ab.</Empty>}
        />
      </Card>
      <VatKeys scope={scope} data={data} />
      <Card title="Konten der Umsatzsteuer" flush>
        <Table rows={data.accounts} rowKey={(a) => a.nr} columns={[{ key: 'nr', label: 'Konto', width: 90 }, { key: 'name', label: 'Bezeichnung', render: (a) => <span className="block py-1">{a.name}</span> }, { key: 'balance', label: 'Stand', type: 'money' }]} />
        <p className="border-t border-line px-3 py-2 text-sm text-muted">Plus schuldet die Gemeinde dem Finanzamt, minus das Finanzamt der Gemeinde.</p>
      </Card>
      {dialog}
    </>
  )
}

function Doubts({ data }: { data: ReadyVat }) {
  if (!data.doubts.length) return null
  return (
    <Callout tone="warn" title="Tätigkeiten und Buchungen passen nicht zusammen">
      <ul className="list-disc pl-5">{data.doubts.map((d) => <li key={`${d.name}${d.kind}`}>{d.kind === 'missing' ? `${d.name}: Für ${formatEuro(d.amount)} Ertrag ist keine Umsatzsteuer gebucht, die Tätigkeit ist aber steuerpflichtig.` : `${d.name}: Für ${formatEuro(d.amount)} ist Umsatzsteuer gebucht, die Tätigkeit ist aber nicht steuerpflichtig.`}</li>)}</ul>
    </Callout>
  )
}

function Periods({ clientId, data, year }: { clientId: number; data: ReadyVat; year: number }) {
  const mayWrite = useCan('rewe:write')
  const settle = api.public.settleVat.useMutation({ success: (r) => (r.count ? `${r.count} Buchungen` : 'Alles ist schon verrechnet') })
  const order = api.public.orderVat.useMutation({ success: 'Anordnung geschrieben. Sie steht unter Gemeindekasse, Anordnungen.' })
  return (
    <Card title={`Voranmeldungen und Erklärung ${year}`} flush actions={<><Button size="sm" href="/umsatzsteuer">Voranmeldungen</Button><Button size="sm" href="/ust-erklaerung">Jahreserklärung</Button></>}>
      <Table<Period>
        rows={data.periods} rowKey={(p) => p.period}
        columns={[
          { key: 'label', label: 'Zeitraum', render: (p) => <span className="block py-1">{p.label}{p.due && <span className="block text-sm text-muted">Fällig {formatDate(p.due)}</span>}</span> },
          { key: 'state', label: 'Stand', wide: true, render: (p) => <StateBadge state={p.state as PeriodState} due={p.due || undefined} /> },
          { key: 'payable', label: 'Zahllast', type: 'money' },
          { key: 'next', label: '', sortable: false, width: 190, render: (p) => (
            <span className="flex flex-wrap gap-1 py-1">
              {p.order ? <Badge tone={p.order.status === 'approved' ? 'good' : 'plain'}>Anordnung {p.order.nr}</Badge> : mayWrite && p.owed !== 0 && <Button size="sm" look="primary" busy={order.isPending && order.variables?.period === p.period} onClick={() => order.mutate({ clientId, period: p.period })}>{p.owed > 0 ? 'Zahlung anordnen' : 'Erstattung anordnen'}</Button>}
              {mayWrite && p.toSettle && <Button size="sm" busy={settle.isPending && settle.variables?.period === p.period} onClick={() => settle.mutate({ clientId, period: p.period })}>Verrechnen</Button>}
            </span>
          ) },
        ]}
        empty={<Empty title="Noch kein abgelaufener Zeitraum">Sobald ein Monat oder Quartal vorbei ist, steht er hier.</Empty>}
      />
    </Card>
  )
}

function SetupDialog({ scope: { clientId, info }, setup, financeNames, onClose }: { scope: TownScope; setup: NonNullable<TownVatData['setup']>; financeNames: TownVatData['financeNames']; onClose: () => void }) {
  const [form, setForm] = useState({ ...setup, period: setup.period as 'month' | 'quarter' | 'none' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.setUpVat.useMutation({ success: 'Umsatzsteuer eingerichtet', onSuccess: onClose })
  const finance = (key: 'received' | 'refunded' | 'paid' | 'remitted') => {
    const starts = key === 'received' || key === 'refunded' ? info.classes.receipt : info.classes.payment
    return <Field key={key} label={financeNames[key]} hint={`Konto der Finanzrechnung, beginnt mit ${starts.join(', ')}`}><FinanceInput clientId={clientId} starts={starts} value={form[key]} onChange={(nr) => set({ [key]: nr })} /></Field>
  }
  return (
    <FormDialog size="lg" title="Umsatzsteuer der Gemeinde" hint="Gilt für die Gemeinde und alle ihre Betriebe" action="Speichern" busy={save.isPending} disabled={!form.product} onClose={onClose} onSubmit={() => save.mutate({ clientId, ...form })}>
      <Fields>
        <Field label="Besteuerung" hint={form.method === 'ist' ? 'Nur mit Genehmigung des Finanzamts (§ 20 UStG)' : 'Die Steuer entsteht mit der Leistung'}><Select value={form.method} onChange={(method) => set({ method })} options={{ soll: 'Nach vereinbarten Entgelten', ist: 'Nach vereinnahmten Entgelten' }} /></Field>
        <Field label="Voranmeldung" hint="Monatlich über 9.000 € Steuer im Vorjahr, sonst im Quartal"><Select value={form.period} onChange={(period) => set({ period })} options={{ month: 'Monatlich', quarter: 'Vierteljährlich', none: 'Nur Jahreserklärung' }} /></Field>
      </Fields>
      {form.period !== 'none' && <Checkbox checked={form.extension} onChange={(extension) => set({ extension })} label="Dauerfristverlängerung" />}
      <Field label="Produkt für Zahlungen und Rundung" hint="Meist die zentrale Verwaltung oder die Finanzverwaltung"><ProductInput info={info} value={form.product} onChange={(product) => set({ product })} /></Field>
      <Fields>{(['received', 'paid', 'refunded', 'remitted'] as const).map(finance)}</Fields>
    </FormDialog>
  )
}
function FinanceInput({ clientId, starts, value, onChange }: { clientId: number; starts: string[]; value: string; onChange: (nr: string) => void }) {
  const { data = [] } = api.ledger.accounts.use({ clientId })
  const options = data.filter((a) => starts.some((s) => a.nr.startsWith(s))).map((a) => ({ value: a.nr, label: `${a.nr} ${a.name}` }))
  return <Select value={value} onChange={onChange} options={options} />
}
