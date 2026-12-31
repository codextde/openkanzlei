import { FileText } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro, formatWhole } from '~/core/money.ts'
import { periodLabel } from '~/core/vat/periods.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, cx, Dialog, Field, Form, MoneyInput, Page, Segmented, Spinner, Stat, Stats, Table, Tabs, TextInput } from '../../kit/index.ts'
import { FilingSheet } from '../elster/FilingSheet.tsx'
import { Muted, StateBadge, useCheck, useVatYear } from './parts.tsx'

type View = Out<'vat', 'annual'>
type Tab = 'form' | 'compare' | 'accounts'

export default function Annual() {
  const client = useClient()
  const inBar = useVatYear()
  const thisYear = Number(today().slice(0, 4))
  // The return is about a finished year; the running one is only a preview.
  const [year, setYear] = useState(inBar >= thisYear ? thisYear - 1 : inBar)
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const [tab, setTab] = useState<Tab>('form')
  const [overrides, setOverrides] = useState<Record<string, number> | undefined>()
  const { data: d } = api.vat.annual.use({ clientId: client.id, year, overrides })
  const [filing, setFiling] = useState<number | null>(null)
  const [adding, setAdding] = useState<string | true | null>(null)
  const [preparing, setPreparing] = useState(false)
  const open = useCheck(client.id, setFiling)
  const prepare = api.vat.prepareAnnual.useMutation({ onSuccess: (r) => (setPreparing(false), setOverrides(undefined), open(r.filingId)) })
  const years = [thisYear - 2, thisYear - 1, thisYear].map(String)
  const off = d?.compare.filter((c) => Math.abs(c.difference) > 1200).length ?? 0
  const odd = d?.accounts.filter((a) => a.difference !== 0 || Math.abs(a.expected - a.booked) > 100).length ?? 0
  const change = (id: string, value: number | null) => {
    const next = { ...(overrides ?? d?.overrides) }
    if (value === null) delete next[id]
    else next[id] = value
    setOverrides(next)
    setAdding(null)
  }
  const start = (texts: { withDeduction?: string; without?: string } = {}) => prepare.mutate({ clientId: client.id, year, overrides: overrides ?? d?.overrides ?? {}, ...texts })
  const needsText = d?.rows.some((r) => ['43', '48'].includes(r.kz ?? '') && r.value !== 0)
  return (
    <Page title="Umsatzsteuererklärung" hint={d ? `Fällig am ${formatDate(d.due)}` : undefined}
      actions={<>
        <Segmented label="Jahr" value={String(year)} onChange={(v) => (setYear(Number(v)), setOverrides(undefined))} items={years.map((value) => ({ value, label: value }))} />
        <Button icon={FileText} href={fileUrl(`vat/${client.id}/annual/${year}/pdf`)}>Verprobung</Button>
        {d && !overrides && d.filingId && (d.state === 'filed' || d.state === 'corrected' || d.state === 'changed') && <Button onClick={() => setFiling(d.filingId)}>Übermittlung und Bescheid</Button>}
        {d && mayWrite && (d.state === 'prepared' && d.filingId && !overrides ? <Button look="primary" onClick={() => setFiling(d.filingId)}>Prüfen und abgeben</Button>
          : (d.state === 'ready' || d.state === 'changed' || overrides) && year < thisYear && <Button look="primary" busy={prepare.isPending} onClick={() => (needsText ? setPreparing(true) : start())}>{d.state === 'changed' ? 'Berichtigen' : 'Vorbereiten'}</Button>)}
      </>}>
      {!d ? <Spinner /> : (
        <>
          <Stats>
            <Stat label="Umsatzsteuer des Jahres" value={formatEuro(d.tax)} />
            <Stat label="Vorauszahlungen" value={formatEuro(d.prepaid)} delta={d.open.length && year < thisYear ? `${d.open.length} noch nicht abgegeben` : undefined} tone="warn" />
            <Stat label={d.balance < 0 ? 'Erstattung' : 'Abschlusszahlung'} value={formatEuro(Math.abs(d.balance))} />
            <Stat label="Stand" value={<StateBadge state={d.state} due={d.due} />} delta={d.filed ? `abgegeben am ${formatDate(d.filed.at)}` : undefined} />
          </Stats>
          {d.open.length > 0 && year < thisYear && <Callout tone="warn">Für {d.open.map(periodLabel).join(', ')} liegt keine abgegebene Voranmeldung vor. Gerechnet wird dort mit den Zahlen der Buchführung.</Callout>}
          <Tabs value={tab} onChange={setTab} items={[{ value: 'form', label: 'Erklärung' }, { value: 'compare', label: 'Abgleich mit Voranmeldungen', count: off || undefined }, { value: 'accounts', label: 'Erlöskonten', count: odd || undefined }]} />
          {tab === 'form' && <FormTab d={d} mayWrite={mayWrite} onAdd={() => setAdding(true)} onEdit={setAdding} />}
          {tab === 'compare' && <CompareTab d={d} />}
          {tab === 'accounts' && <AccountsTab d={d} />}
        </>
      )}
      {adding && d && <AmountDialog d={d} id={adding === true ? null : adding} onSave={change} onClose={() => setAdding(null)} />}
      {preparing && <TextsDialog busy={prepare.isPending} onStart={start} onClose={() => setPreparing(false)} />}
      {filing && <FilingSheet clientId={client.id} id={filing} onClose={() => setFiling(null)} />}
    </Page>
  )
}

function FormTab({ d, mayWrite, onAdd, onEdit }: { d: View; mayWrite: boolean; onAdd: () => void; onEdit: (id: string) => void }) {
  const editable = new Set(d.fields.map((f) => f.id))
  return (
    <Card flush className="overflow-hidden" title="USt 2 A" actions={mayWrite && <Button size="sm" onClick={onAdd}>Betrag ergänzen</Button>}>
      <Table rows={d.rows} rowKey={(r) => r.id} onRow={(r) => mayWrite && editable.has(r.id) && onEdit(r.id)} rowClass={(r) => (r.computed ? 'font-medium' : undefined)} empty={<p className="px-4 pb-4 text-muted">Für dieses Jahr sind keine Umsätze gebucht.</p>} columns={[
        { key: 'line', label: 'Zeile', width: 60, sortable: false, wide: true, render: (r) => <span className="text-muted tabular-nums">{r.line}</span> },
        { key: 'kz', label: 'Kz', width: 52, sortable: false },
        { key: 'label', label: 'Bezeichnung', sortable: false, render: (r) => <span className="flex items-center gap-2"><span className="line-clamp-1" title={r.label}>{r.label}</span>{r.overridden && <Badge>von Hand</Badge>}</span> },
        { key: 'value', label: 'Betrag', type: 'number', width: 130, sortable: false, className: 'tabular-nums', render: (r) => (r.type === 'base' ? formatWhole(r.value) : formatCents(r.value)) },
      ]} />
    </Card>
  )
}

function CompareTab({ d }: { d: View }) {
  const old = d.compare.reduce((t, c) => t + c.old, 0)
  return (
    <>
      <Card flush className="overflow-hidden">
        <Table rows={d.compare} rowKey={(c) => c.kz} columns={[
          { key: 'kz', label: 'Kz', width: 52, sortable: false }, { key: 'label', label: 'Bezeichnung', sortable: false, render: (c) => <span className="line-clamp-1" title={c.label}>{c.label}</span> },
          { key: 'declared', label: 'Angemeldet', type: 'money', width: 124, sortable: false, wide: true }, { key: 'books', label: 'Buchführung', type: 'money', width: 124, sortable: false, wide: true },
          { key: 'difference', label: 'Differenz', type: 'money', width: 110, sortable: false, render: (c) => <span className={cx(Math.abs(c.difference) > 1200 ? 'text-warn font-medium' : 'text-muted')}>{formatCents(c.difference)}</span> },
          { key: 'tax', label: 'Steuer', type: 'money', width: 100, sortable: false, total: true },
        ]} />
      </Card>
      <Muted>Bis zu einem Euro je Voranmeldung sind Rundung: Der Vordruck schneidet Cent ab, in jedem Zeitraum für sich. Größere Unterschiede stammen aus Buchungen nach der Abgabe.</Muted>
      {old > 0 && <Muted>In Kennzahl 45 fehlen {formatWhole(old)} €, weil das Programm bis Version 0.4.0 die ausländische Steuer im One-Stop-Shop bei Rechnungen doppelt abgezogen hat. Die Steuer ändert sich dadurch nicht. Die abgegebenen Voranmeldungen bleiben, die Jahreserklärung enthält den richtigen Betrag.</Muted>}
    </>
  )
}

function AccountsTab({ d }: { d: View }) {
  return (
    <>
      <Card flush className="overflow-hidden">
        <Table rows={d.accounts} rowKey={(a) => `${a.account}${a.code}`} columns={[
          { key: 'account', label: 'Konto', width: 70, render: (a) => <span className="tabular-nums">{a.account}</span> }, { key: 'name', label: 'Bezeichnung', render: (a) => <span title={a.label} className="line-clamp-1">{a.name}</span> }, { key: 'kz', label: 'Kz', width: 50, wide: true },
          { key: 'balance', label: 'Saldo', type: 'money', width: 120, total: true }, { key: 'base', label: 'Bemessung', type: 'money', width: 120, wide: true, total: true },
          { key: 'difference', label: 'Differenz', type: 'money', width: 104, total: true, render: (a) => <span className={cx(a.difference !== 0 && 'text-warn font-medium')}>{formatCents(a.difference)}</span> },
          { key: 'expected', label: 'Steuer soll', type: 'money', width: 108, wide: true, total: true }, { key: 'booked', label: 'Steuer ist', type: 'money', width: 108, wide: true, total: true },
        ]} />
      </Card>
      <Muted>Verprobt wird, ob jedes Erlöskonto genau das zur Umsatzsteuer beiträgt, was auf ihm steht. Eine Differenz heißt: Hier wurde ohne Steuerschlüssel oder mit einem fremden gebucht. Bei vereinnahmten Entgelten zählt die Bemessung erst mit der Zahlung.</Muted>
    </>
  )
}

/** For amounts the books do not know, such as special cases of the form. */
function AmountDialog({ d, id: given, onSave, onClose }: { d: View; id: string | null; onSave: (id: string, value: number | null) => void; onClose: () => void }) {
  const [id, setId] = useState(given ?? '')
  const row = d.rows.find((r) => r.id === id)
  const [value, setValue] = useState<number | null>(row?.value ?? null)
  const field = d.fields.find((f) => f.id === id)
  return (
    <Dialog open onClose={onClose} title={given ? 'Betrag ändern' : 'Betrag ergänzen'} hint={given && field ? `Zeile ${field.line}: ${field.label}` : 'Ersetzt den Betrag aus der Buchführung in dieser Zeile.'}
      footer={<>{row?.overridden && <Button className="mr-auto" onClick={() => onSave(id, null)}>Wieder aus der Buchführung</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="amount" disabled={!field || value === null}>Übernehmen</Button></>}>
      <Form id="amount" className="grid gap-4" onSubmit={() => field && value !== null && onSave(id, value)}>
        {!given && <Field label="Zeile"><Combobox value={id} onChange={setId} placeholder="Nummer oder Stichwort" options={d.fields.map((f) => ({ value: f.id, label: `${f.line}${f.kz ? ` (Kz ${f.kz})` : ''} ${f.label}` }))} /></Field>}
        <Field label="Betrag"><MoneyInput value={value} onChange={setValue} className="max-w-44" /></Field>
      </Form>
    </Dialog>
  )
}

/** The form asks what kind of tax-free sales these are. */
function TextsDialog({ busy, onStart, onClose }: { busy: boolean; onStart: (texts: { withDeduction?: string; without?: string }) => void; onClose: () => void }) {
  const [withDeduction, setWith] = useState('')
  const [without, setWithout] = useState('')
  return (
    <Dialog open onClose={onClose} title="Steuerfreie Umsätze benennen" hint="Der Vordruck fragt nach der Vorschrift." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="texts" busy={busy}>Vorbereiten</Button></>}>
      <Form id="texts" className="grid gap-4" onSubmit={() => onStart({ withDeduction: withDeduction || undefined, without: without || undefined })}>
        <Field label="Mit Vorsteuerabzug"><TextInput value={withDeduction} onChange={setWith} maxLength={40} placeholder="§ 4 Nr. 1a UStG, Ausfuhr" /></Field>
        <Field label="Ohne Vorsteuerabzug"><TextInput value={without} onChange={setWithout} maxLength={40} placeholder="§ 4 Nr. 12 UStG, Vermietung" /></Field>
      </Form>
    </Dialog>
  )
}
