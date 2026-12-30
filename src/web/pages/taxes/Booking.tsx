import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import type { BookingProposal } from '~/server/modules/taxes/posting.ts'
import { taxNames } from '~/server/modules/taxes/states.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Checkbox, Dialog, Table } from '../../kit/index.ts'

type Ledger = NonNullable<Out<'taxes', 'ledger'>>

export const bookable = (list: BookingProposal[]): boolean => list.length > 0 && list.every((p) => p.known || !p.problem)

/** What goes into the books: the entries, or the one that is already there. */
export function Entries({ proposals }: { proposals: BookingProposal[] }) {
  return (
    <div className="grid gap-1 text-sm">
      {proposals.map((p, i) => (p.known ? <p key={i} className="text-muted">Schon gebucht am {formatDate(p.known.date)}{p.known.text && `: ${p.known.text}`}. Die Buchung wird verknüpft.</p>
        : p.problem ? <p key={i} className="text-warn">{p.problem} Buchen geht deshalb nicht.</p>
        : p.entries.map((e, n) => (
            <div key={`${i}-${n}`} className="flex justify-between gap-4">
              <span className="min-w-0" title={e.text}>{e.debit} <span className="text-muted">{e.debitName}</span> an {e.credit} <span className="text-muted">{e.creditName}</span>{e.statement && <span className="block text-muted">Umsatz vom {formatDate(e.statement.date)}{e.statement.name && `, ${e.statement.name}`}, wartet auf dem Kontoauszug</span>}</span>
              <span className="tabular-nums whitespace-nowrap">{formatCents(e.amount)}</span>
            </div>
          ))))}
    </div>
  )
}

/** Asks whether the entry is wanted as well; says nothing to people who may not book. */
export function BookToo({ proposals, checked, onChange }: { proposals: BookingProposal[]; checked: boolean; onChange: (book: boolean) => void }) {
  if (!useCan('rewe:write') || !proposals.length) return null
  const possible = bookable(proposals)
  return (
    <div className="grid gap-2 rounded-md bg-sunken px-3 py-2.5">
      <Checkbox checked={possible && checked} disabled={!possible} onChange={onChange} label="Auch buchen" />
      {(checked || !possible) && <Entries proposals={proposals} />}
    </div>
  )
}

/** Tax account beside the books, and what is still to be booked. */
export function LedgerCard() {
  const client = useClient()
  const mayBook = useCan('rewe:write') && useCan('steuern:write')
  const { data } = api.taxes.ledger.use({ clientId: client.id })
  const [booking, setBooking] = useState(false)
  if (!data) return null
  const rows = data.rows.filter((r) => r.difference !== 0)
  if (!rows.length && !data.open.length) return data.rows.length ? <p className="text-sm text-muted">Steuerkonto und Buchführung stimmen überein.</p> : null
  return (
    <Card flush title="Abgleich mit der Buchführung" actions={mayBook && data.open.length > 0 && <Button size="sm" look="primary" onClick={() => setBooking(true)}>{data.open.length} buchen</Button>}>
      {rows.length > 0 && <Table rows={rows} rowKey={(r) => `${r.fiscalYear}-${r.tax}-${r.year}`} columns={[
        { key: 'fiscalYear', label: 'Gezahlt in', width: 110, render: (r) => <>{r.fiscalYear}{r.closed && <span className="block text-sm text-muted">abgeschlossen</span>}</> },
        { key: 'tax', label: 'Steuer', render: (r) => `${taxNames[r.tax]} ${r.tax === 'kapest' ? '' : Number(r.fiscalYear.slice(0, 4)) > r.year ? `bis ${r.year}` : r.year}` },
        { key: 'inTaxAccount', label: 'Steuerkonto', type: 'money', wide: true }, { key: 'inLedger', label: 'Gebucht', type: 'money', wide: true }, { key: 'difference', label: 'Unterschied', type: 'money', className: 'font-medium' },
      ]} />}
      {rows.length === 0 && <p className="px-4 pb-4 text-muted">Die Summen stimmen. {data.open.length === 1 ? 'Eine Zahlung ist' : `${data.open.length} Zahlungen sind`} noch nicht mit ihrer Buchung verknüpft.</p>}
      {booking && <BookDialog open={data.open} onClose={() => setBooking(false)} />}
    </Card>
  )
}

function BookDialog({ open, onClose }: { open: Ledger['open']; onClose: () => void }) {
  const client = useClient()
  const keyOf = (o: Ledger['open'][number]) => `${o.kind}-${o.id}`
  const ready = open.filter((o) => bookable(o.proposals))
  const [chosen, setChosen] = useState(new Set(ready.map(keyOf)))
  const save = api.taxes.bookOpen.useMutation({ success: (r) => `${r.count} gebucht`, onSuccess: onClose })
  const items = ready.filter((o) => chosen.has(keyOf(o)))
  const toggle = (key: string, on: boolean) => setChosen((old) => new Set(on ? [...old, key] : [...old].filter((k) => k !== key)))
  return (
    <Dialog open size="lg" onClose={onClose} title="Steuerzahlungen buchen" hint="Was der Kontoauszug schon gebucht hat, wird nur verknüpft." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!items.length} busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, items: items.map(({ kind, id }) => ({ kind, id })) })}>{items.length} buchen</Button></>}>
      <ul className="grid gap-4">
        {open.map((o) => (
          <li key={keyOf(o)} className="grid gap-1">
            <div className="flex items-center justify-between gap-4">
              <Checkbox checked={chosen.has(keyOf(o))} disabled={!bookable(o.proposals)} onChange={(on) => toggle(keyOf(o), on)} label={`${formatDate(o.date)}, ${o.title}`} />
              <span className="tabular-nums whitespace-nowrap font-medium">{formatEuro(o.amount)}</span>
            </div>
            <div className="pl-6"><Entries proposals={o.proposals} /></div>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
