import { useState } from 'react'
import { Printer } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { coins, countPieces, notes, type Pieces } from '~/core/cash/lines.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Button, Callout, cx, DateInput, Dialog, Field, Fields, MoneyInput, NumberInput, Select, TextInput, toast } from '../../kit/index.ts'
import type { Book } from './shared.ts'

/** Count protocol and closing of the day in one step. */
export function CountDialog({ book, onClose }: { book: Book; onClose: () => void }) {
  const client = useClient()
  const me = useMe()
  const [date, setDate] = useState<string | null>(today())
  const [pieces, setPieces] = useState<Pieces>({})
  const [name, setName] = useState(me.name)
  const [note, setNote] = useState('')
  const [choice, setChoice] = useState<'book' | 'takings' | 'keep'>(book.kind === 'drawer' ? 'takings' : 'book')
  const [template, setTemplate] = useState<number | null>(null)
  const [second, setSecond] = useState<{ template: number | null; amount: number | null }>({ template: null, amount: null })
  const [done, setDone] = useState<string | null>(null)
  const { data } = api.cash.expected.use(date ? { clientId: client.id, bookId: book.id, date } : false, { keepPrevious: false })
  const templates = api.cash.templates.use({ clientId: client.id }).data?.filter((t) => t.direction === 'in') ?? []
  const count = api.cash.count.useMutation()
  const close = api.cash.close.useMutation({
    success: (r) => `${r.days === 1 ? 'Tag abgeschlossen' : `${r.days} Tage abgeschlossen`}${r.lines ? `, ${r.lines} Zeilen gebucht` : ''}`,
    onSuccess: (r, i) => {
      if (r.error) toast(`Nicht alles steht in der Buchführung. ${r.error}`, 'bad')
      setDone(i.date)
    },
  })

  const total = countPieces(pieces)
  const counted = Object.values(pieces).some((n) => n > 0)
  const difference = data ? total - data.expected : 0
  const kind = difference < 0 && choice === 'takings' ? 'book' : choice
  const main = templates.find((t) => t.id === template) ?? templates[0]
  const other = templates.find((t) => t.id === second.template)
  const takings = main ? [{ account: main.account, taxKey: main.taxKey, amount: difference - (other ? (second.amount ?? 0) : 0), text: main.name }, ...(other && second.amount ? [{ account: other.account, taxKey: other.taxKey, amount: second.amount, text: other.name }] : [])] : []
  const saveCount = () => count.mutateAsync({ clientId: client.id, bookId: book.id, date: date!, pieces, note: note || null, countedBy: name, difference: difference === 0 || closed ? 'keep' : kind, takings: kind === 'takings' ? takings : [] })
  const run = async (closing: boolean) => {
    if (!date) return
    try {
      if (counted) await saveCount()
    } catch {
      return // The toast has said why.
    }
    if (closing) close.mutate({ clientId: client.id, bookId: book.id, date })
    else (toast('Zählung gespeichert'), onClose())
  }
  const busy = count.isPending || close.isPending
  const closed = date !== null && book.closedTo !== null && date <= book.closedTo

  if (done) return (
    <Dialog open size="sm" title="Kasse abgeschlossen" onClose={onClose} footer={<><Button icon={Printer} href={`${fileUrl(`cash/${client.id}/${book.id}/pdf`)}?from=${done}&to=${done}`}>Kassenbericht</Button><Button look="primary" onClick={onClose}>Fertig</Button></>}>
      <p>Alle Zeilen bis {formatDate(done)} sind nummeriert und gesperrt. Fehler berichtigen Sie ab jetzt mit einem Storno.</p>
    </Dialog>
  )
  const column = (title: string, values: readonly number[]) => (
    <div className="grid gap-1.5 content-start">
      <div className="text-sm font-medium text-muted">{title}</div>
      {values.map((v) => (
        <div key={v} className="grid grid-cols-[52px_minmax(0,1fr)_72px] gap-2 items-center">
          <span className="text-right">{v >= 100 ? `${v / 100} €` : `${v} ct`}</span>
          <NumberInput aria-label={`Anzahl ${formatEuro(v)}`} inputMode="numeric" digits={0} min={0} value={pieces[v] || null} onChange={(n) => setPieces({ ...pieces, [v]: n ?? 0 })} />
          <span className={cx('text-right tabular-nums', !pieces[v] && 'text-faint')}>{formatCents(v * (pieces[v] ?? 0))}</span>
        </div>
      ))}
    </div>
  )
  return (
    <Dialog open size="lg" title="Kasse zählen und abschließen" hint={`${book.name}${date ? `, ${formatDate(date)}` : ''}`} onClose={onClose} footer={<>
      {counted && <Button disabled={!date} busy={busy} onClick={() => void run(false)}>Nur Zählung speichern</Button>}
      <Button look="primary" disabled={!date || closed} busy={busy} onClick={() => void run(true)}>{counted ? 'Tag abschließen' : 'Ohne Zählung abschließen'}</Button></>}>
      <div className="grid gap-5">
        <div className="grid sm:grid-cols-2 gap-x-8 gap-y-4">{column('Scheine', notes)}{column('Münzen', coins)}</div>
        <Fields columns={3}>
          <Field label="Tag" hint={book.closedTo ? `Abgeschlossen bis ${formatDate(book.closedTo)}` : undefined}><DateInput value={date} onChange={setDate} /></Field>
          <Field label="Gezählt von"><TextInput value={name} onChange={setName} /></Field>
          <Field label="Bemerkung"><TextInput value={note} onChange={setNote} /></Field>
        </Fields>
        <div className="grid grid-cols-3 gap-3 rounded-lg bg-sunken px-4 py-3">
          {([['Gezählt', total, ''], ['Laut Kassenbuch', data?.expected ?? 0, ''], ['Differenz', counted ? difference : 0, !counted || difference === 0 ? '' : difference < 0 ? 'text-bad' : 'text-warn']] as const).map(([label, cents, tone]) => <div key={label}><div className="text-sm text-muted">{label}</div><div className={cx('text-lg font-semibold tabular-nums', tone)}>{formatEuro(cents)}</div></div>)}
        </div>
        {counted && difference !== 0 && !closed && (
          <div className="grid gap-3">
            <Field label="Was ist mit der Differenz?"><Select value={kind} onChange={setChoice} options={[
              ...(difference > 0 ? [{ value: 'takings' as const, label: 'Das ist die Tageseinnahme, sie steht noch nicht im Buch' }] : []),
              { value: 'book' as const, label: difference > 0 ? 'Kassenüberschuss buchen' : 'Kassenfehlbetrag buchen' }, { value: 'keep' as const, label: 'Nur im Protokoll festhalten' }]} /></Field>
            {kind === 'takings' && <Fields columns={3}>
              <Field label={`Einnahme ${formatEuro(takings[0]?.amount ?? 0)}`}><Select value={main?.id} options={templates.map((t) => ({ value: t.id, label: t.name }))} onChange={setTemplate} /></Field>
              <Field label="Davon anderer Satz"><Select value={second.template} empty="nichts" options={templates.filter((t) => t.id !== main?.id).map((t) => ({ value: t.id, label: t.name }))} onChange={(id) => setSecond({ ...second, template: Number(id) || null })} /></Field>
              {other && <Field label={`Betrag ${other.name}`}><MoneyInput value={second.amount} onChange={(amount) => setSecond({ ...second, amount })} /></Field>}
            </Fields>}
          </div>
        )}
        {book.kind === 'drawer' && !counted && <Callout title="Offene Ladenkasse">Ohne Registrierkasse ergibt sich die Tageseinnahme aus der Zählung: Endbestand plus Ausgaben und Einzahlungen, minus Anfangsbestand und Einlagen. Zählen Sie deshalb jeden Tag, an dem Bargeld hereinkommt.</Callout>}
        <p className="text-muted">{closed ? `Der ${formatDate(date)} ist schon abgeschlossen. Eine weitere Zählung können Sie im Protokoll festhalten.` : <>Der Abschluss sperrt {data?.lines ? `${data.lines} offene ${data.lines === 1 ? 'Zeile' : 'Zeilen'}` : 'den Tag'}. Danach lässt sich nichts mehr ändern, nur noch stornieren.</>}</p>
      </div>
    </Dialog>
  )
}
