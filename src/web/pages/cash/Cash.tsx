import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, BookOpen, Coins, FileSpreadsheet, FileText, FileUp, ListChecks, MoreHorizontal, Paperclip, Plus, Scale, Settings2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, type Column, Dialog, Empty, Menu, Money, Page, Select, Spinner, Stat, Stats, Table, Tabs, toast } from '../../kit/index.ts'
import { Archive } from './Archive.tsx'
import { BookSheet, TemplatesDialog } from './BookSheet.tsx'
import { Cards } from './Cards.tsx'
import { Closings } from './Closings.tsx'
import { CountDialog } from './CountDialog.tsx'
import { DutyNotice } from './Duty.tsx'
import { EntrySheet, LineSheet } from './EntrySheet.tsx'
import { ImportDialog } from './Import.tsx'
import { LimitNotice } from './Limit.tsx'
import { Reports } from './Reports.tsx'
import { type Book, type Line, useNarrow } from './shared.ts'
import { Tills } from './Tills.tsx'

type Tab = 'lines' | 'closings' | 'reports' | 'cards' | 'archive' | 'tills'
type Open = 'in' | 'out' | 'count' | 'settings' | 'new' | 'templates' | 'import' | 'duties' | Line | null

export default function Cash() {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const books = api.cash.books.use({ clientId: client.id })
  const duty = api.cash.duty.use(books.data?.length === 0 && { clientId: client.id })
  const [chosen, setChosen] = useState<number | null>(null)
  const [setup, setSetup] = useState(false)
  if (!books.data) return <Spinner />
  const book = books.data.find((b) => b.id === chosen) ?? books.data[0]
  if (book) return <CashBook key={book.id} book={book} books={books.data} onBook={setChosen} />
  return (
    <Page title="Kasse">
      <LimitNotice />
      <Card><Empty icon={Coins} title="Noch kein Kassenbuch" action={mayWrite && <Button look="primary" icon={Plus} onClick={() => setSetup(true)}>Kasse einrichten</Button>}>Wer Bargeld einnimmt oder ausgibt, hält es täglich fest. Eine Minute am Abend genügt, die Buchführung entsteht dabei von selbst.</Empty></Card>
      {duty.data && <Tills />}
      <Archive book={null} />
      {setup && <BookSheet book={null} onClose={() => setSetup(false)} onCreated={setChosen} />}
    </Page>
  )
}

function CashBook({ book, books, onBook }: { book: Book; books: Book[]; onBook: (id: number) => void }) {
  const client = useClient()
  const period = usePeriod()
  const narrow = useNarrow()
  const mayWrite = useCan('bank:write') && Boolean(book.active)
  const [tab, setTab] = useState<Tab>('lines')
  const [open, setOpen] = useState<Open>(null)
  const close = () => setOpen(null)
  useEffect(() => {
    if (!new URLSearchParams(location.search).has('neu') || !mayWrite) return
    setOpen('out')
    history.replaceState(null, '', location.pathname)
  }, [mayWrite])
  const transfer = api.cash.transfer.useMutation({ onSuccess: (r) => toast(r.error ?? (r.lines ? `${r.lines} Zeilen gebucht${r.unassigned ? `, ${r.unassigned} brauchen noch ein Konto` : ''}` : `${r.unassigned} Zeilen brauchen noch ein Konto`), r.error || r.unassigned ? 'bad' : undefined) })
  const file = (kind: 'pdf' | 'csv') => `${fileUrl(`cash/${client.id}/${book.id}/${kind}`)}?from=${period.from}&to=${period.to < today() ? period.to : today()}`
  const late = book.openFrom && book.openFrom < today()

  return (
    <Page title={books.length > 1 ? <span className="flex items-center gap-3">Kasse<span className="text-md font-normal w-48"><Select aria-label="Kasse" value={book.id} options={books.map((b) => ({ value: b.id, label: b.active ? b.name : `${b.name} (stillgelegt)` }))} onChange={onBook} /></span></span> : book.name} actions={<>
      {mayWrite && <><Button icon={ArrowDownLeft} onClick={() => setOpen('in')}>Einnahme</Button><Button icon={ArrowUpRight} onClick={() => setOpen('out')}>Ausgabe</Button><Button look="primary" icon={ListChecks} onClick={() => setOpen('count')}>Zählen und abschließen</Button></>}
      <Menu trigger={(p) => <Button icon={MoreHorizontal} aria-label="Mehr" {...p} />} items={[
        { label: `Kassenbuch ${period.label} als PDF`, icon: FileText, href: file('pdf') }, { label: 'Als CSV', icon: FileSpreadsheet, href: file('csv') }, mayWrite && { label: 'Kassendaten einlesen', icon: FileUp, onSelect: () => setOpen('import') },
        mayWrite && { label: 'Vorlagen', icon: BookOpen, onSelect: () => setOpen('templates') }, mayWrite && { label: 'Einstellungen', icon: Settings2, onSelect: () => setOpen('settings') }, mayWrite && { label: 'Weitere Kasse', icon: Plus, onSelect: () => setOpen('new') }, { label: 'Was das Gesetz verlangt', icon: Scale, onSelect: () => setOpen('duties') },
      ]} /></>}>
      <Stats>
        <Stat label="Bestand heute" value={formatEuro(book.balance)} />
        <Stat label="Abgeschlossen bis" value={book.closedTo ? formatDate(book.closedTo) : 'noch nie'} tone={late ? 'warn' : 'plain'} delta={book.openLines ? `${book.openLines} offene ${book.openLines === 1 ? 'Zeile' : 'Zeilen'}` : 'nichts offen'} />
        {(!narrow || Boolean(book.compare?.difference)) && <Stat label="Buchführung" value={!book.compare ? 'noch leer' : book.compare.difference ? formatEuro(book.compare.difference) : 'stimmt'} tone={book.compare?.difference ? 'bad' : 'plain'} delta={!book.compare ? 'folgt nach dem ersten Abschluss' : book.compare.difference ? `Abweichung auf Konto ${book.account}` : `Konto ${book.account}`} />}
      </Stats>
      {late && mayWrite && <Callout tone="warn" title={`Offen seit ${formatDate(book.openFrom)}`} actions={<Button size="sm" onClick={() => setOpen('count')}>Abschließen</Button>}>Kasseneinträge sind täglich abzuschließen, damit der Bestand jederzeit nachgezählt werden kann.</Callout>}
      {book.waiting > 0 && mayWrite && <Callout title={book.unassigned === book.waiting ? `${book.waiting === 1 ? 'Eine Zeile braucht' : `${book.waiting} Zeilen brauchen`} noch ein Konto` : `${book.waiting} ${book.waiting === 1 ? 'Zeile wartet' : 'Zeilen warten'} auf die Buchführung`} actions={book.unassigned < book.waiting && <Button size="sm" busy={transfer.isPending} onClick={() => transfer.mutate({ clientId: client.id, bookId: book.id })}>Jetzt buchen</Button>}>{book.unassigned > 0 && 'Öffnen Sie die Zeile mit dem Hinweis „Konto fehlt“ und tragen Sie das Konto ein.'}</Callout>}
      {Boolean(book.compare?.difference) && <Callout tone="bad" title="Kassenbuch und Buchführung weichen ab">Am {formatDate(book.closedTo)} stehen auf Konto {book.account} {formatEuro(book.compare!.ledger)}, nach dem Kassenbuch müssten es {formatEuro(book.compare!.expected)} sein. Meist wurde direkt auf das Kassenkonto gebucht oder eine Buchung gelöscht.</Callout>}
      <LimitNotice />
      {tab !== 'tills' && <DutyNotice />}
      <Tabs value={tab} onChange={setTab} items={[{ value: 'lines', label: 'Kassenbuch' }, { value: 'closings', label: 'Abschlüsse' }, { value: 'reports', label: 'Z-Berichte' }, ...(book.cardAccount ? [{ value: 'cards' as const, label: 'Kartenzahlungen' }] : []), { value: 'archive', label: 'Kassenarchiv' }, { value: 'tills', label: 'Kassensysteme' }]} />
      {tab === 'lines' && <Lines book={book} onLine={setOpen} onNew={mayWrite ? () => setOpen('in') : undefined} />}
      {tab === 'closings' && <Closings book={book} />}
      {tab === 'reports' && <Reports book={book} />}
      {tab === 'cards' && <Cards book={book} />}
      {tab === 'archive' && <Archive book={book} />}
      {tab === 'tills' && <Tills />}

      {(open === 'in' || open === 'out') && <EntrySheet book={book} way={open} onClose={close} />}
      {typeof open === 'object' && open && (!open.closingId && open.kind === 'entry' && mayWrite ? <EntrySheet book={book} line={open} onClose={close} /> : <LineSheet book={book} line={open} onClose={close} />)}
      {open === 'count' && <CountDialog book={book} onClose={close} />}
      {(open === 'settings' || open === 'new') && <BookSheet book={open === 'new' ? null : book} onClose={close} onCreated={onBook} />}
      {open === 'templates' && <TemplatesDialog onClose={close} />}
      {open === 'import' && <ImportDialog book={book} onClose={close} />}
      {open === 'duties' && <Duties onClose={close} />}
    </Page>
  )
}

function Lines({ book, onLine, onNew }: { book: Book; onLine: (line: Line) => void; onNew?: () => void }) {
  const client = useClient()
  const period = usePeriod()
  const narrow = useNarrow()
  const { data } = api.cash.lines.use({ clientId: client.id, bookId: book.id, from: period.from, to: period.to })
  const about = (l: Line) => (l.splits.length > 1 ? l.splits.map((s) => s.text || s.name || 'offen').join(', ') : l.splits[0]?.account ? `${l.splits[0].account} ${l.splits[0].name}` : '')
  const text: Column<Line> = { key: 'text', label: 'Text', render: (l) => (
    <div className="min-w-0 py-1">
      <span className={l.reversed ? 'line-through text-muted' : ''}>{l.text}</span>
      {l.documentId && <Paperclip size={13} className="inline ml-1.5 text-faint" aria-label="mit Beleg" />}
      {l.splits.some((s) => !s.account) && <span className="ml-2"><Badge tone="warn">Konto fehlt</Badge></span>}
      {!l.closingId && <span className="ml-2"><Badge>offen</Badge></span>}
      {!narrow && <div className="text-sm text-muted truncate max-w-[520px]">{about(l)}</div>}
    </div>
  ) }
  const columns: Column<Line>[] = narrow
    ? [{ key: 'date', label: 'Tag', width: 56, render: (l) => formatDate(l.date).slice(0, 6) }, text, { key: 'amount', label: 'Betrag', type: 'money', width: 92, render: (l) => <Money cents={l.amount} signed /> }]
    : [
        { key: 'number', label: 'Nr.', type: 'number', width: 60, render: (l) => l.number }, { key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'receipt', label: 'Beleg', width: 100 }, text,
        { key: 'in', label: 'Einnahme', type: 'money', width: 120, total: true, value: (l) => (l.amount > 0 ? l.amount : null) }, { key: 'out', label: 'Ausgabe', type: 'money', width: 120, total: true, value: (l) => (l.amount <= 0 ? -l.amount : null) }, { key: 'balance', label: 'Bestand', type: 'money', width: 120, sortable: false },
      ]
  return (
    <Card flush>
      <Table rows={data?.lines.toReversed()} rowKey={(l) => l.id} onRow={onLine} height="calc(100dvh - 300px)" columns={columns} empty={<Empty icon={Coins} title={`Keine Einträge ${period.month ? 'im' : ''} ${period.label}`} action={onNew && <Button icon={Plus} onClick={onNew}>Einnahme eintragen</Button>}>{data ? `Bestand zu Beginn: ${formatEuro(data.opening)}` : ''}</Empty>} />
    </Card>
  )
}

const duties: [title: string, text: string][] = [
  ['Jeden Tag eintragen', 'Einnahmen und Ausgaben in bar gehören noch am selben Tag ins Kassenbuch (§ 146 Abs. 1 Satz 2 AO).'],
  ['Der Bestand muss stimmen', 'Ein Prüfer darf jederzeit nachzählen und mit dem Buch vergleichen. Deshalb lehnt die Kasse Ausgaben ab, für die kein Geld da war.'],
  ['Einzeln aufzeichnen', 'Grundsätzlich zählt jeder Verkauf einzeln. Ausnahme: Wer Waren bar an viele unbekannte Kunden verkauft und keine elektronische Kasse nutzt, darf die Tageseinnahme in einer Summe erfassen und zählt dafür täglich (§ 146 Abs. 1 Satz 3 und 4 AO).'],
  ['Nichts überschreiben', 'Nach dem Tagesabschluss bleibt jede Zeile stehen. Fehler werden storniert und neu eingetragen, mit Grund.'],
  ['Nur Bargeld', 'Kartenzahlungen sind kein Bargeld. Aus Z-Berichten nimmt das Programm sie sofort wieder heraus und führt sie getrennt.'],
  ['Elektronische Kassen', 'Sie brauchen eine TSE, geben für jeden Verkauf einen Beleg aus und sind dem Finanzamt innerhalb eines Monats zu melden (§ 146a AO). OpenKanzlei ist keine Registrierkasse und enthält keine TSE.'],
  ['Kassenpflicht ab 2028', 'Wer im Jahr mehr als 100.000 € Gesamtumsatz und mindestens 12.000 € Umsatz in bar hat, muss eine elektronische Kasse mit TSE nutzen. Waren die Grenzen 2026 überschritten, gilt das ab dem 1. Januar 2028. Kommt das erstmals 2027 oder später vor, gilt es ab dem 1. Juli des folgenden Jahres (§ 146b AO, Art. 101a EGAO).'],
  ['Höchstens 10.000 € bar ab Juli 2027', 'Wer mit Waren handelt oder Leistungen erbringt, darf ab dem 10. Juli 2027 höchstens 10.000 € in bar zahlen oder annehmen, auch in Teilbeträgen (Art. 80 der Verordnung (EU) 2024/1624). Aufwand, der darüber bar bezahlt wird, ist nicht abziehbar (§ 4 Abs. 5 Satz 1 Nr. 14 EStG). Das Programm weist beim Eintragen darauf hin und bereitet die Umbuchung im Jahresabschluss vor.'],
  ['Unangekündigter Besuch', 'Bei einer Kassennachschau (§ 146d AO, bis Ende 2026 § 146b AO) genügen das Kassenbuch als PDF und der letzte DSFinV-K-Export Ihrer Kasse.'],
]
const Duties = ({ onClose }: { onClose: () => void }) => (
  <Dialog open title="Was das Gesetz bei Bargeld verlangt" onClose={onClose} footer={<Button look="primary" onClick={onClose}>Schließen</Button>}>
    <dl className="grid gap-3.5">{duties.map(([title, text]) => <div key={title}><dt className="font-semibold">{title}</dt><dd className="text-muted">{text}</dd></div>)}</dl>
  </Dialog>
)
