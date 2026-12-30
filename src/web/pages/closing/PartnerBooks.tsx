import { Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, cx, Empty, Money, Page, Segmented, Select, Spinner, Table } from '../../kit/index.ts'
import { type AssetForm, AssetDialog, type EntryForm, EntryDialog } from './PartnerDialogs.tsx'
import { ClosedBadge, Hint, useYear } from './parts.tsx'

export type PartnerData = Out<'closing', 'partnerBooks'>
type Book = PartnerData['books'][number]['special']
export type Kind = 'special' | 'supplement'

/** What belongs to one partner alone: his own assets and costs, and what his share cost beyond the books (§ 15 Abs. 1 Satz 1 Nr. 2 EStG). */
export function PartnerBooks({ tabs }: { tabs: ReactNode }) {
  const { key, year, may, open, books } = useYear()
  const { data, error } = api.closing.partnerBooks.use(key)
  const [person, setPerson] = useState<number | null>(null)
  const [kind, setKind] = useState<Kind>('special')
  const [entry, setEntry] = useState<EntryForm | null>(null)
  const [asset, setAsset] = useState<AssetForm | null>(null)
  if (error) return <Page title="Gesellschafter">{tabs}<Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  const current = data.books.find((b) => b.id === person) ?? data.books[0]
  if (!current) return <Page title="Gesellschafter">{tabs}<Empty title="Noch niemand erfasst">Bitte zuerst die Gesellschafter mit ihren Anteilen anlegen.</Empty></Page>
  const book: Book = current[kind]
  const base = { shareholderId: current.id, kind }
  const newEntry = () => setEntry({ ...base, date: year.end, debit: data.templates[kind][0]!.debit, credit: data.templates[kind][0]!.credit, amount: 0, opening: false, text: '' })
  const newAsset = () => setAsset({ ...base, account: kind === 'special' ? '0200' : '0100', name: '', acquired: year.start, cost: 0, months: null, rate: null, takenValue: null, leftOn: null, car: null })
  const name = (nr: string) => data.accounts[kind].find((a) => a.nr === nr)?.name ?? nr
  return (
    <Page title={<>Gesellschafter {!open && <ClosedBadge />}</>} actions={may && <><Button icon={Plus} onClick={newAsset}>{kind === 'special' ? 'Wirtschaftsgut' : 'Mehrwert'}</Button><Button look="primary" icon={Plus} onClick={newEntry}>Buchung</Button></>}>
      {tabs}
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-56"><Select aria-label="Gesellschafter" value={String(current.id)} onChange={(v) => setPerson(Number(v))} options={data.books.map((b) => ({ value: String(b.id), label: b.name }))} /></div>
        <Segmented label="Bilanz" value={kind} onChange={setKind} items={[{ value: 'special', label: 'Sonderbilanz' }, { value: 'supplement', label: 'Ergänzungsbilanz' }]} />
      </div>
      <Hint>{kind === 'special' ? 'Hier steht, was dem Gesellschafter selbst gehört und der Gesellschaft dient, zum Beispiel ein vermietetes Grundstück, dazu seine Vergütungen und eigenen Kosten.' : 'Hier steht, was der Gesellschafter für seinen Anteil mehr oder weniger bezahlt hat, als die Bilanz der Gesellschaft zeigt.'} Das Ergebnis geht in die Feststellungserklärung.</Hint>
      {book.entries.length === 0 && !book.rows.some((r) => r.start || r.end) ? (
        <Card><Empty title={`Noch keine ${kind === 'special' ? 'Sonderbilanz' : 'Ergänzungsbilanz'} ${year.name}`}>{may ? 'Bitte ein Wirtschaftsgut anlegen oder buchen.' : 'In diesem Jahr ist nichts erfasst.'}</Empty></Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2 items-start">
            <Card title={`${kind === 'special' ? 'Sonderbilanz' : 'Ergänzungsbilanz'} zum ${formatDate(year.end)}`}><Balance book={book} /></Card>
            <Card title={`Gewinn und Verlust ${year.name}`}><Result book={book} /></Card>
          </div>
          {book.goods.length > 0 && (
            <Card title={kind === 'special' ? 'Wirtschaftsgüter' : 'Mehr- und Minderwerte'} flush>
              <Table rows={book.goods} rowKey={(g) => g.id} onRow={may ? ({ year: _, use, car: _car, ...g }) => setAsset({ ...g, car: use?.terms ?? null }) : undefined} columns={[
                { key: 'name', label: 'Bezeichnung', render: (g) => <>{g.name} <span className="text-muted">{name(g.account)}</span> {g.leftOn && <Badge>Abgang {formatDate(g.leftOn)}</Badge>}</> }, { key: 'acquired', label: 'Zugang', type: 'date', width: 100, wide: true },
                { key: 'cost', label: 'Kosten', type: 'money', width: 116, wide: true }, { key: 'depreciation', label: 'Abschreibung', type: 'money', width: 116, value: (g) => g.year.depreciation, total: true }, { key: 'closing', label: 'Buchwert', type: 'money', width: 116, value: (g) => g.year.closing, total: true },
              ]} />
            </Card>
          )}
          <Card title="Buchungen" flush>
            <Table rows={book.entries} rowKey={(e) => e.id ?? `${e.debit}${e.credit}${e.text}`} onRow={may ? (e) => e.id && setEntry({ ...base, ...e, id: e.id }) : undefined} columns={[
              { key: 'date', label: 'Datum', type: 'date', width: 100 }, { key: 'text', label: 'Text', render: (e) => <>{e.text} {e.id === null && <Badge>automatisch</Badge>}</> },
              { key: 'debit', label: 'Soll', wide: true, render: (e) => name(e.debit) }, { key: 'credit', label: 'Haben', wide: true, render: (e) => name(e.credit) }, { key: 'amount', label: 'Betrag', type: 'money', width: 116 },
            ]} />
          </Card>
        </>
      )}
      {books && data.capital.some((r) => r.supplement || r.special) && (
        <Card title="Kapital aller Gesellschafter" flush>
          <Table rows={data.capital} rowKey={(r) => r.name} columns={[
            { key: 'name', label: 'Gesellschafter' }, { key: 'joint', label: 'Gesamthand', type: 'money', width: 130, total: true }, { key: 'supplement', label: 'Ergänzung', type: 'money', width: 120, total: true, wide: true }, { key: 'special', label: 'Sonder', type: 'money', width: 120, total: true, wide: true }, { key: 'total', label: 'Summe', type: 'money', width: 130, total: true },
          ]} />
        </Card>
      )}
      {entry && <EntryDialog item={entry} data={data} onClose={() => setEntry(null)} />}
      {asset && <AssetDialog item={asset} data={data} onClose={() => setAsset(null)} />}
    </Page>
  )
}

const Row = ({ label, now, before, strong }: { label: string; now: number; before?: number | null; strong?: boolean }) => (
  <tr className={cx('border-b border-line last:border-0', strong && 'font-semibold')}><td className="py-1.5 pr-3">{label}</td><td className="py-1.5 text-right"><Money cents={now} /></td>{before !== undefined && <td className="py-1.5 pl-4 text-right text-muted">{before !== null && <Money cents={before} />}</td>}</tr>
)

function Balance({ book }: { book: Book }) {
  const side = (name: 'asset' | 'debt') => book.rows.filter((r) => r.side === name && (r.start || r.end))
  const start = (name: 'asset' | 'debt') => side(name).reduce((n, r) => n + r.start, 0)
  const { capital: c } = book
  return (
    <table className="w-full tabular-nums">
      <thead><tr className="text-sm text-muted"><th /><th className="text-right font-medium">Ende</th><th className="text-right font-medium">Anfang</th></tr></thead>
      <tbody>
        {side('asset').map((r) => <Row key={r.nr} label={r.name} now={r.end} before={r.start} />)}
        <Row strong label="Summe Aktiva" now={book.assets} before={start('asset')} />
        <Row label="Kapital" now={c.closing} before={c.opening} />
        {side('debt').map((r) => <Row key={r.nr} label={r.name} now={r.end} before={r.start} />)}
        <Row strong label="Summe Passiva" now={c.closing + book.debts} before={c.opening + start('debt')} />
      </tbody>
    </table>
  )
}

function Result({ book }: { book: Book }) {
  const { capital: c } = book
  return (
    <table className="w-full tabular-nums"><tbody>
      {book.rows.filter((r) => (r.side === 'income' || r.side === 'cost') && r.end).map((r) => <Row key={r.nr} label={r.name} now={r.side === 'cost' ? -r.end : r.end} />)}
      <Row strong label="Ergebnis" now={book.result} />
      <Row label="Einlagen" now={c.deposits} /><Row label="Entnahmen" now={0 - c.withdrawals} />
      <Row strong label="Veränderung des Kapitals" now={c.closing - c.opening} />
    </tbody></table>
  )
}
