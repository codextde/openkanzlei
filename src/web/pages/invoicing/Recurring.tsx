import { useState } from 'react'
import { Play, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { addDays, addMonths, diffDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, confirm, DateInput, Empty, Field, Fields, Form, NumberInput, Page, Select, Sheet, Spinner, Stat, Stats, Switch, Table, TextInput } from '../../kit/index.ts'
import { Lines, Sums } from './Lines.tsx'
import { blankDoc, caseLabels, ConsumerHint, type Customer, type DocInput, euRatesOf, pathOf, suggestedCase, withCase, withCustomer } from './shared.tsx'
import { emptyLine, taxCaseInfo } from '~/core/einvoice/sales.ts'

type Row = Out<'invoicing', 'subscriptions'>[number]
const intervals: Record<number, string> = { 1: 'Monatlich', 2: 'Alle zwei Monate', 3: 'Vierteljährlich', 6: 'Halbjährlich', 12: 'Jährlich' }
const modes = { draft: 'nur Entwurf anlegen', final: 'fertigstellen und buchen', send: 'fertigstellen und senden' }

export default function Recurring() {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const list = api.invoicing.subscriptions.use({ clientId: client.id })
  const [open, setOpen] = useState<Row | 'new' | null>(null)
  const active = list.data?.filter((s) => s.active) ?? []
  return (
    <Page title="Wiederkehrende Rechnungen" hint="Verträge, Mieten, Abonnements: die Rechnung entsteht am Stichtag von selbst." actions={mayWrite && <Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Neue Vereinbarung</Button>}>
      {active.length > 0 && <Stats><Stat label="Laufende Vereinbarungen" value={active.length} /><Stat label="Netto im Jahr" value={formatEuro(active.reduce((n, s) => n + (s.net * 12) / s.months, 0))} /><Stat label="Nächste Rechnung" value={formatDate(active.map((s) => s.nextDate).sort()[0])} /></Stats>}
      {list.data?.filter((s) => s.lastError).map((s) => <Callout key={s.id} tone="warn" title={s.name}>{s.lastError}</Callout>)}
      <Card flush>
        <Table rows={list.data} rowKey={(s) => s.id} onRow={mayWrite ? setOpen : undefined} empty={<Empty icon={RefreshCw} title="Noch keine Vereinbarung" action={mayWrite && <Button icon={Plus} onClick={() => setOpen('new')}>Neue Vereinbarung</Button>}>Legen Sie Kunde, Positionen und Abstand einmal fest.</Empty>}
          columns={[
            { key: 'name', label: 'Vereinbarung', render: (s) => <>{s.name}{!s.active && <span className="ml-2"><Badge>beendet</Badge></span>}</> }, { key: 'customer', label: 'Kunde', wide: true }, { key: 'months', label: 'Abstand', width: 150, wide: true, render: (s) => intervals[s.months] },
            { key: 'nextDate', label: 'Nächste Rechnung', type: 'date', width: 150 }, { key: 'mode', label: 'Dann', wide: true, width: 150, render: (s) => <span className="text-muted">{{ draft: 'Entwurf', final: 'fertigstellen', send: 'senden' }[s.mode]}</span> }, { key: 'net', label: 'Netto', type: 'money', width: 120 },
          ]} />
      </Card>
      {open && <SubscriptionSheet row={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </Page>
  )
}

function SubscriptionSheet(props: { row: Row | null; onClose: () => void }) {
  const client = useClient()
  const settings = api.invoicing.settings.use({ clientId: client.id })
  const customers = api.invoicing.customers.use({ clientId: client.id })
  const articles = api.invoicing.articles.use({ clientId: client.id })
  const lists = api.invoicing.priceLists.use({ clientId: client.id })
  const ready = settings.data && customers.data && articles.data && lists.data
  return (
    <Sheet open size="lg" onClose={props.onClose} title={props.row?.name ?? 'Neue Vereinbarung'} footer={ready && <Footer {...props} />}>
      {ready ? <Editor {...props} settings={settings.data} customers={customers.data} articles={articles.data} lists={lists.data} /> : <Spinner />}
    </Sheet>
  )
}

function Footer({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const client = useClient()
  const [, navigate] = useLocation()
  const remove = api.invoicing.removeSubscription.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const run = api.invoicing.runSubscription.useMutation({ onSuccess: ({ id }) => navigate(pathOf('invoice', id)) })
  return (
    <>
      {row && <Button look="danger" icon={Trash2} aria-label="Vereinbarung löschen" className="mr-auto" onClick={async () => { if (await confirm({ title: 'Vereinbarung löschen?', text: 'Schon geschriebene Rechnungen bleiben.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: row.id }) }} />}
      {row && Boolean(row.active) && <Button icon={Play} busy={run.isPending} onClick={() => run.mutate({ clientId: client.id, id: row.id })}>Rechnung jetzt schreiben</Button>}
      <Button look="primary" type="submit" form="subscription">Speichern</Button>
    </>
  )
}

function Editor({ row, onClose, settings, customers, articles, lists }: { row: Row | null; onClose: () => void; settings: Parameters<typeof blankDoc>[1]; customers: Customer[]; articles: Parameters<typeof Lines>[0]['articles']; lists: NonNullable<Parameters<typeof Lines>[0]['priceList']>[] }) {
  const client = useClient()
  const [doc, setDoc] = useState<DocInput>(() => row?.template ?? { ...blankDoc('invoice', settings, today()), lines: [emptyLine()] })
  const [form, setForm] = useState(() => (row ? { name: row.name, months: row.months, nextDate: row.nextDate as string | null, endDate: row.endDate, period: row.period, mode: row.mode, active: Boolean(row.active) } : { name: '', months: 1, nextDate: addMonths(`${today().slice(0, 7)}-01`, 1) as string | null, endDate: null as string | null, period: 'current' as Row['period'], mode: 'draft' as Row['mode'], active: true }))
  const save = api.invoicing.saveSubscription.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const customer = customers.find((c) => c.id === doc.partnerId)
  // The tax follows the next invoice, not the day the agreement was written.
  const next = (d: DocInput): DocInput => ({ ...d, date: form.nextDate ?? d.date, deliveryDate: null, periodEnd: null })
  const rates = euRatesOf(settings, customer?.country)
  const suggestion = customer ? suggestedCase(customer, next(doc), settings, articles) : doc.taxCase
  const term = doc.dueDate ? diffDays(doc.date, doc.dueDate) : settings.termDays
  return (
    <Form id="subscription" className="grid gap-5" onSubmit={() => save.mutate({ clientId: client.id, id: row?.id, subscription: { ...form, months: form.months as 1, name: form.name.trim() || doc.lines[0]?.name || '', nextDate: form.nextDate ?? '', template: { ...doc, lines: doc.lines.filter((l) => l.name.trim()) } } })}>
      <Fields>
        <Field label="Name" hint="Nur für Sie, zum Beispiel „Wartung Hotel Adler“."><TextInput autoFocus={!row} value={form.name} onChange={(name) => set({ name })} /></Field>
        <Field label="Kunde"><Combobox value={customer?.name ?? ''} options={customers.map((c) => ({ value: String(c.id), label: c.name, note: c.city ?? undefined }))} onChange={(v) => { const c = customers.find((x) => x.id === Number(v)); if (c) setDoc(withCase(withCustomer(doc, c, settings, articles), suggestedCase(c, next(doc), settings, articles), euRatesOf(settings, c.country))) }} /></Field>
        <Field label="Umsatzsteuer"><Select value={doc.taxCase} options={caseLabels} onChange={(taxCase) => setDoc(withCase(doc, taxCase, rates))} /></Field>
      </Fields>
      {suggestion !== doc.taxCase && <Callout tone="warn" title={`Für diesen Kunden passt eher: ${taxCaseInfo[suggestion].label}`} actions={<Button size="sm" onClick={() => setDoc(withCase(doc, suggestion, rates))}>Übernehmen</Button>}>{taxCaseInfo[suggestion].hint}</Callout>}
      {customer && <ConsumerHint customer={customer} doc={next(doc)} settings={settings} />}
      <Lines doc={doc} onChange={(lines) => setDoc({ ...doc, lines })} articles={articles} priceList={lists.find((l) => l.id === customer?.priceListId) ?? null} grossMaster={settings.grossPrices} ossRates={rates} />
      <Sums doc={doc} />
      <p className="text-muted -mt-2">{'{Zeitraum}'} in einer Bezeichnung wird durch den Monat oder die Monate der Rechnung ersetzt.</p>
      <Fields columns={3}>
        <Field label="Abstand"><Select value={form.months} options={Object.entries(intervals).map(([value, label]) => ({ value: Number(value), label }))} onChange={(months) => set({ months })} /></Field>
        <Field label="Nächste Rechnung am"><DateInput value={form.nextDate} onChange={(nextDate) => set({ nextDate })} /></Field>
        <Field label="Letztmals am" hint="Leer: bis auf Weiteres"><DateInput value={form.endDate} onChange={(endDate) => set({ endDate })} /></Field>
        <Field label="Berechnet wird"><Select value={form.period} options={{ current: 'der beginnende Zeitraum', previous: 'der abgelaufene Zeitraum', none: 'ein einzelner Tag' }} onChange={(period) => set({ period })} /></Field>
        <Field label="Zahlungsziel in Tagen"><NumberInput digits={0} value={term} onChange={(v) => setDoc({ ...doc, dueDate: addDays(doc.date, v ?? 0) })} /></Field>
        <Field label="Am Stichtag"><Select value={form.mode} options={modes} onChange={(mode) => set({ mode })} /></Field>
      </Fields>
      {form.mode === 'send' && !settings.mail && <Callout tone="warn" title="Noch kein Postausgang">Ohne Postausgang der Kanzlei wird die Rechnung fertiggestellt, aber nicht versendet. Sie sehen dann hier einen Hinweis.</Callout>}
      <Switch label="Läuft" hint="Aus: es entstehen keine weiteren Rechnungen." checked={form.active} onChange={(active) => set({ active })} />
    </Form>
  )
}
