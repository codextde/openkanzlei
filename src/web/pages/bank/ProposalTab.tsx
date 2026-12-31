import { CircleCheck } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'wouter'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, type Column, cx, DateInput, Empty, Money, MoneyInput, Segmented, Spacer, Switch, Table, toast, Toolbar } from '../../kit/index.ts'
import { inCurrency, sumsText } from './parts.tsx'

type Row = Out<'bank', 'suggestions'>[number]
const reasons: Record<Row['why'], React.ReactNode> = { overdue: <Badge tone="warn">überfällig</Badge>, due: <Badge tone="accent">fällig</Badge>, discount: <Badge tone="good">Skonto nutzen</Badge>, credit: <Badge>Gutschrift</Badge>, later: <Badge>später</Badge> }

/** What has to go out until the next run, with every cash discount that is still possible. */
export function ProposalTab({ onAdded }: { onAdded: () => void }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const [kind, setKind] = useState<'supplier' | 'customer'>('supplier')
  const [date, setDate] = useState<string | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const { data: settings } = api.bank.settings.use({ clientId: client.id })
  const day = date ?? (kind === 'supplier' ? settings?.earliest.transfer : settings?.earliest.debit) ?? today()
  const until = next ?? addDays(day, 7)
  const [perPartner, setPerPartner] = useState(true)
  const { data: rows } = api.bank.suggestions.use({ clientId: client.id, kind, date: day, next: until < day ? day : until })
  const [selected, setSelected] = useState(new Set<string | number>())
  /** Amounts changed by hand; a smaller one is a part payment without discount. */
  const [amounts, setAmounts] = useState<Record<number, number>>({})
  const allowed = (r: Row) => !r.pending && !r.blocked && (r.fx ? kind === 'supplier' : Boolean(r.iban))
  const currencyOf = (r: Row) => r.fx?.currency ?? 'EUR'
  /** What is open and what the discount is worth, in the currency that is paid. */
  const openOf = (r: Row) => r.fx?.open ?? r.open
  const offOf = (r: Row) => (r.fx ? Math.round((r.fx.open * r.discount) / r.open) : r.discount)
  const loaded = `${kind}:${day}:${until}:${rows?.map((r) => r.entryId).join()}`
  useEffect(() => {
    if (!rows) return
    // A credit note goes along only with invoices of the same supplier that are larger.
    const due = rows.filter((r) => allowed(r) && r.why !== 'later' && r.why !== 'credit')
    const credits = rows.filter((r) => allowed(r) && r.why === 'credit' && sum(due.filter((d) => d.account === r.account && currencyOf(d) === currencyOf(r)).map((d) => d.open)) > -r.open)
    setSelected(new Set([...due, ...credits].map((r) => r.entryId)))
    setAmounts({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])
  const add = api.bank.payItems.useMutation({ onSuccess: (r) => (toast(r.ids.length === 1 ? 'Eine Zahlung steht in der Zahlungsliste.' : `${r.ids.length} Zahlungen stehen in der Zahlungsliste.`), onAdded()) })
  const amountOf = (r: Row) => amounts[r.entryId] ?? openOf(r) - offOf(r)
  const discountOf = (r: Row) => (amountOf(r) === openOf(r) - offOf(r) ? offOf(r) : 0)
  const chosen = useMemo(() => rows?.filter((r) => selected.has(r.entryId)) ?? [], [rows, selected])
  const saved = sum(chosen.map((r) => (discountOf(r) ? r.discount : 0)))
  const supplier = kind === 'supplier'
  const columns: Column<Row>[] = [
    { key: 'name', label: supplier ? 'Lieferant' : 'Kunde', render: (r) => <span className="flex max-md:flex-wrap max-md:py-1 items-center gap-x-2 min-w-0 max-md:max-w-[20ch]"><span className="truncate">{r.name}</span>{r.blocked && <Badge tone="bad">Zahlsperre</Badge>}{r.fx && <span title={supplier ? 'Wird als Auslandszahlung in dieser Währung überwiesen.' : 'Lastschriften gehen nur in Euro.'}><Badge>{inCurrency(r.fx.open, r.fx.currency)}</Badge></span>}{!r.iban && !r.fx && <Link href={`/adressen?art=${supplier ? 'kreditoren' : 'debitoren'}&adresse=${r.partnerId}`} title="In der Adresse eintragen"><Badge tone="warn">IBAN fehlt</Badge></Link>}{r.pending && <Badge>in der Liste</Badge>}</span> },
    { key: 'doc1', label: 'Rechnung', wide: true, render: (r) => (r.documentId ? <a className="text-accent" href={documentUrl(client.id, r.documentId)} target="_blank" rel="noreferrer">{r.doc1 ?? 'Beleg'}</a> : r.doc1) },
    { key: 'dueDate', label: 'Fällig', type: 'date', width: 96, wide: true },
    { key: 'why', label: '', width: 126, wide: true, sortable: false, render: (r) => reasons[r.why] },
    { key: 'open', label: 'Offen', type: 'money', width: 112, wide: true },
    { key: 'discount', label: 'Skonto', type: 'money', width: 150, wide: true, render: (r) => (r.discount ? <span title={`bis ${formatDate(r.discountUntil)}${r.rate ? `, entspricht ${r.rate.toLocaleString('de-DE')} % Zinsen im Jahr` : ''}`} className={cx(discountOf(r) === 0 && 'line-through text-faint')}><Money cents={r.discount} /> <span className="text-faint text-sm">bis {formatDate(r.discountUntil).slice(0, 6)}</span></span> : null) },
    { key: 'pay', label: 'Zahlbetrag', type: 'money', width: 124, value: amountOf, render: (r) => (selected.has(r.entryId) && r.open > 0 ? <MoneyInput aria-label={`Zahlbetrag ${r.name}`} className="h-7!" min={1} max={openOf(r)} value={amountOf(r)} onChange={(v) => setAmounts({ ...amounts, [r.entryId]: v ?? openOf(r) })} /> : <span className={cx('tabular-nums whitespace-nowrap', !selected.has(r.entryId) && 'text-faint')}>{r.fx ? inCurrency(amountOf(r), r.fx.currency) : <Money cents={amountOf(r)} />}</span>) },
  ]
  return (
    <>
      <Toolbar>
        <Segmented label="Art" value={kind} onChange={(v) => (setKind(v), setDate(null), setNext(null))} items={[{ value: 'supplier', label: 'Lieferanten zahlen' }, { value: 'customer', label: 'Von Kunden einziehen' }]} />
        <Spacer />
        <label className="flex items-center gap-2 text-muted">{supplier ? 'Zahlen am' : 'Einziehen am'} <DateInput className="w-32!" value={day} onChange={setDate} /></label>
        <label className="flex items-center gap-2 text-muted">Nächster Lauf <DateInput className="w-32!" value={until} onChange={setNext} /></label>
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={(r) => r.entryId} columns={columns} height="calc(100dvh - 330px)" selection={mayWrite ? { selected, onChange: setSelected, disabled: (r) => !allowed(r) } : undefined} rowClass={(r) => (r.why === 'later' && !selected.has(r.entryId) ? 'text-muted' : undefined)}
          empty={<Empty icon={CircleCheck} title={supplier ? 'Keine offene Rechnung' : 'Nichts einzuziehen'}>{supplier ? 'Eingangsrechnungen erscheinen hier, sobald sie auf einen Kreditor gebucht sind.' : 'Hier stehen offene Rechnungen von Kunden mit SEPA-Mandat.'}</Empty>} />
      </Card>
      {rows && rows.length > 0 && mayWrite && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Switch checked={perPartner} onChange={setPerPartner} label={supplier ? 'Eine Zahlung je Lieferant' : 'Ein Einzug je Kunde'} />
          <Spacer />
          <span className="text-muted">{chosen.length} von {rows.length} gewählt{saved > 0 && `, ${formatEuro(saved)} Skonto`}</span>
          <span className="font-semibold">{sumsText(chosen.map((r) => ({ amount: amountOf(r), currency: currencyOf(r) })))}</span>
          <Button look="primary" disabled={chosen.length === 0} busy={add.isPending} onClick={() => add.mutate({ clientId: client.id, kind, date: day, perPartner, items: chosen.map((r) => ({ entryId: r.entryId, amount: amountOf(r), discount: discountOf(r) })) })}>In die Zahlungsliste</Button>
        </div>
      )}
    </>
  )
}
