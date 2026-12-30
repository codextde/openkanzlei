import { FileText, Unlink } from 'lucide-react'
import { useState } from 'react'
import { diffDays, formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { vatRules } from '~/core/vat/codes.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, confirm, DateInput, Facts, Field, Fields, Form, Select, Sheet, Spinner, Switch, Table, TextArea } from '../../kit/index.ts'
import { type DetailItem, levelNames, typeNames } from './parts.tsx'

type Match = Out<'opos', 'matches'>[number]

/** One item: what settled it, and what we agreed about it. */
export function ItemSheet({ item, customer, asOf, onClose }: { item: DetailItem; customer: boolean; asOf: string; onClose: () => void }) {
  const client = useClient()
  const mayBook = useCan('rewe:write')
  const mayDun = useCan('bank:write')
  const { data: matches } = api.opos.matches.use({ clientId: client.id, itemId: item.id })
  const undo = api.opos.unclear.useMutation({ success: 'Der Ausgleich ist gelöst.' })
  const release = async (m: Match) => {
    const text = m.manual ? 'Alle Posten dieses Ausgleichs sind danach wieder offen. Eine dabei gebuchte Differenz wird gelöscht oder, wenn sie festgeschrieben ist, storniert.' : 'Beide Posten sind danach wieder offen und werden nicht noch einmal von selbst ausgeglichen.'
    if (!(await confirm({ title: 'Ausgleich lösen?', text, action: 'Ausgleich lösen' }))) return
    // The item itself may go with the clearing (a discount booked with it), so the sheet closes first.
    onClose()
    undo.mutate({ clientId: client.id, matchId: m.id })
  }
  const waits = item.open > 0 ? diffDays(item.dueDate, asOf) : 0
  return (
    <Sheet open onClose={onClose} size="lg" title={item.doc1 ? `${typeNames[item.type]} ${item.doc1}` : typeNames[item.type]} hint={item.text}
      footer={item.documentId ? <Button icon={FileText} href={documentUrl(client.id, item.documentId)}>Beleg öffnen</Button> : undefined}>
      <div className="grid gap-6">
        <Facts columns={2} items={[
          ['Betrag', formatEuro(item.amount)], ['Datum', formatDate(item.date)],
          ['Ausgeglichen', formatEuro(item.paid)], ['Fällig', item.amount > 0 ? `${formatDate(item.dueDate)}${waits > 0 ? `, seit ${waits} Tagen` : ''}` : null],
          ['Offen', <strong key="open">{formatEuro(item.open)}</strong>], ['Skonto', item.discount > 0 ? `${formatEuro(item.discount)} bis ${formatDate(item.discountUntil)}` : null],
          ['Steuer', item.tax.map((t) => `${vatRules[t.code].label}`).join(', ')], ['Mahnstufe', item.dunningLevel ? levelNames[item.dunningLevel] : null],
          ['An Inkasso oder Anwalt', item.collectionAt && formatDate(item.collectionAt)],
        ]} />
        <section>
          <h3 className="font-semibold mb-1">{item.amount > 0 ? 'Zahlungen und Ausgleich' : 'Verwendet für'}</h3>
          {!matches ? <Spinner /> : matches.length === 0 ? <p className="text-muted">Noch nichts zugeordnet.</p> : (
            <Table rows={matches} rowKey={(m) => m.id} rowClass={(m) => (m.until ? 'text-faint line-through' : undefined)} columns={[
              { key: 'posted', label: 'Datum', type: 'date', width: 100 },
              { key: 'text', label: 'Buchung', render: (m) => (
                <span className="flex items-center gap-2 min-w-0">
                  <span className="truncate">{[m.doc1, m.text].filter(Boolean).join(' · ') || typeNames[m.type]}</span>
                  {m.manual && <Badge>von Hand</Badge>}
                  {m.discount ? <Badge>{formatEuro(m.discount)} Skonto</Badge> : null}
                </span>
              ) },
              { key: 'amount', label: 'Betrag', type: 'money', width: 110 },
              { key: 'undo', label: '', width: 48, sortable: false, render: (m) => mayBook && !m.until && <Button size="sm" look="quiet" icon={Unlink} aria-label="Ausgleich lösen" onClick={() => void release(m)} /> },
            ]} />
          )}
        </section>
        {customer && item.open > 0 && mayDun && <Agreement item={item} />}
      </div>
    </Sheet>
  )
}

function Agreement({ item }: { item: DetailItem }) {
  const client = useClient()
  const [deferredTo, setDeferredTo] = useState<string | null>(item.deferred ? item.dueDate : null)
  const [blocked, setBlocked] = useState(item.dunningBlocked)
  const [level, setLevel] = useState(item.dunningLevel)
  const [note, setNote] = useState(item.note ?? '')
  const save = api.opos.saveItem.useMutation({ success: 'Gespeichert.' })
  return (
    <section>
      <h3 className="font-semibold mb-2">Absprachen</h3>
      <Form className="grid gap-3" onSubmit={() => save.mutate({ clientId: client.id, id: item.id, deferredTo, dunningBlocked: blocked, dunningLevel: level, note: note || null })}>
        <Fields>
          <Field label="Gestundet bis" hint="Gilt statt der Fälligkeit"><DateInput value={deferredTo} onChange={setDeferredTo} /></Field>
          <Field label="Mahnstufe"><Select value={level} onChange={setLevel} options={levelNames.map((label, value) => ({ value, label }))} /></Field>
        </Fields>
        <Switch checked={blocked} onChange={setBlocked} label="Nicht mahnen" hint="Der Posten bleibt im Mahnlauf außen vor." />
        <Field label="Notiz"><TextArea rows={2} maxLength={500} value={note} onChange={setNote} /></Field>
        <Button type="submit" className="justify-self-start" busy={save.isPending}>Absprachen speichern</Button>
      </Form>
    </section>
  )
}
