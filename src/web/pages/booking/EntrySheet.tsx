import { useState } from 'react'
import { Copy, FileText, Pencil, Undo2 } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Facts, Sheet, Spinner, Table } from '../../kit/index.ts'
import { EntryNotes } from './EntryNotes.tsx'
import { ReverseDialog } from './ReverseDialog.tsx'
import { AccountName, DocumentSheet, useAccountNames } from './shared.tsx'

type Step = Out<'booking', 'history'>[number]
const verbs: Record<Step['action'], string> = { create: 'Erfasst', update: 'Geändert', reverse: 'Storniert', commit: 'Festgeschrieben', delete: 'Gelöscht' }
const when = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' })
const books = { all: null, hgb: 'nur Handelsbilanz', tax: 'nur Steuerbilanz', calc: 'nur Kalkulation' }
const phases = { run: null, close: 'Abschlussbuchung', open: 'Eröffnungsbuchung' }

const shown = (field: string, value: string | number | null): string => {
  if (value === null) return 'leer'
  if (['amount', 'discount', 'fxAmount'].includes(field)) return formatCents(value as number)
  if (['date', 'dueDate', 'serviceDate'].includes(field)) return formatDate(value as string)
  return String(value)
}

/** Everything about one entry: fields, postings, who did what, and the way to correct it. */
export function EntrySheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const names = useAccountNames()
  const found = api.ledger.entry.use({ clientId: client.id, id }, { keepPrevious: false })
  const history = api.booking.history.use({ clientId: client.id, id }, { keepPrevious: false })
  const [reversing, setReversing] = useState(false)
  const [viewing, setViewing] = useState<number | null>(null)
  const data = found.data
  const e = data?.entry
  return (
    <Sheet open onClose={onClose} size="md" title={e ? `${formatEuro(e.reversal ? -e.amount : e.amount)} ${e.side === 'S' ? 'Soll' : 'Haben'}` : 'Buchung'} hint={e?.text}
      footer={e && (
        <>
          {e.documentId !== null && <Button icon={FileText} onClick={() => setViewing(e.documentId)}>Beleg</Button>}
          {mayWrite && !data.reversedBy && !e.reversalOf && <Button icon={Undo2} onClick={() => setReversing(true)}>Stornieren</Button>}
          {mayWrite && <Button icon={Copy} href={`/buchen?kopie=${e.id}`}>Kopieren</Button>}
          {mayWrite && e.journalNo === null && <Button look="primary" icon={Pencil} href={`/buchen?buchung=${e.id}`}>Ändern</Button>}
        </>
      )}>
      {!data || !e ? found.error ? <Callout tone="bad">{found.error.message}</Callout> : <Spinner /> : (
        <div className="grid gap-6">
          <Facts items={[
            ['Datum', formatDate(e.date)], ['Konto', <AccountName nr={e.account} name={names.get(e.account)} />], ['Gegenkonto', <AccountName nr={e.contra} name={names.get(e.contra)} />], ['Steuerschlüssel', e.taxKey], ['Belegfeld 1', e.doc1], ['Belegfeld 2', e.doc2],
            ['Fällig', formatDate(e.dueDate)], ['Skonto', e.discount ? formatEuro(e.discount) : null], ['Kostenstellen', [e.cost1, e.cost2].filter(Boolean).join(', ')], ['Menge', e.quantity?.toLocaleString('de-DE')], ['Leistungsdatum', formatDate(e.serviceDate)], ['USt-IdNr.', e.vatId],
            ['Fremdwährung', e.currency && e.fxAmount ? `${formatCents(e.fxAmount)} ${e.currency}, Kurs ${e.fxRate?.toLocaleString('de-DE', { maximumFractionDigits: 6 })}` : null], ['Buchungsart', phases[e.phase]], ['Bereich', books[e.book]],
            ['Journalnummer', e.journalNo ?? 'noch nicht festgeschrieben'], ['Storno', e.reversalOf ? 'hebt eine andere Buchung auf' : data.reversedBy ? 'durch eine Stornobuchung aufgehoben' : null],
          ]} />
          <EntryNotes entryId={e.id} />
          <section>
            <h3 className="font-semibold mb-1">Soll und Haben</h3>
            <div className="-mx-3">
              <Table rows={data.postings.map((p, i) => ({ ...p, i }))} rowKey={(p) => p.i} columns={[
                { key: 'account', label: 'Konto', render: (p) => <AccountName nr={p.account} name={names.get(p.account)} /> },
                { key: 'debit', label: 'Soll', type: 'money', width: 105, total: true, render: (p) => (p.debit ? formatCents(p.debit) : null) },
                { key: 'credit', label: 'Haben', type: 'money', width: 105, total: true, render: (p) => (p.credit ? formatCents(p.credit) : null) },
              ]} />
            </div>
          </section>
          <section>
            <h3 className="font-semibold mb-2">Verlauf</h3>
            <ol className="grid gap-2.5">
              {history.data?.map((s, i) => (
                <li key={i} className="grid gap-0.5">
                  <div className="flex justify-between gap-3"><span>{verbs[s.action]} {s.user ? `von ${s.user}` : '(automatisch)'}</span><span className="text-muted whitespace-nowrap">{when.format(new Date(s.at))}</span></div>
                  {s.changes.map((c) => <div key={c.field} className="text-sm text-muted">{c.label}: {shown(c.field, c.before)} → <span className="text-text">{shown(c.field, c.after)}</span></div>)}
                </li>
              ))}
            </ol>
          </section>
          {e.origin?.startsWith('recurring:') && <p className="text-muted text-sm">Entstanden aus einer wiederkehrenden Buchung für {formatMonth(e.origin.split(':')[2]!)}.</p>}
        </div>
      )}
      {reversing && e && <ReverseDialog entry={e} onClose={() => setReversing(false)} />}
      <DocumentSheet id={viewing} onClose={() => setViewing(null)} />
    </Sheet>
  )
}
