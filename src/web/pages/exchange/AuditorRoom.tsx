import { useState } from 'react'
import { ChevronLeft, ChevronRight, FileText, Landmark } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, type ApiError, fileUrl, type Out } from '../../api.ts'
import { allPages, Button, Callout, Card, DateInput, downloadCsv, Empty, Money, Output, Page, Saldo, SearchInput, Select, Sheet, Spacer, Spinner, Table, Tabs, toast, Toolbar } from '../../kit/index.ts'
import { dayOf } from './shared.tsx'

type Room = Out<'exchange', 'room'>

/** Read-only view of a tax auditor: one client, one period. */
export default function AuditorRoom() {
  const rooms = api.exchange.rooms.use()
  const [chosen, setChosen] = useState<number | null>(null)
  const id = chosen ?? rooms.data?.[0]?.id
  const room = api.exchange.room.use(id !== undefined && { id })
  if (!rooms.data) return <Spinner />
  if (id === undefined) return <Empty icon={Landmark} title="Für Ihren Zugang ist nichts freigegeben">Bitte wenden Sie sich an die Kanzlei, von der Sie die Einladung haben.</Empty>
  if (room.error) return <Page title="Außenprüfung"><Callout tone="bad">{room.error.message}</Callout></Page>
  if (!room.data) return <Spinner />
  const r = room.data
  return (
    <Page title={r.client.name} hint={`Prüfungszeitraum ${formatDate(r.start)} bis ${formatDate(r.end)}, Zugang bis ${formatDate(r.validUntil)}, nur Lesen`} actions={rooms.data.length > 1 && <div className="w-64"><Select aria-label="Unternehmen" value={id} onChange={setChosen} options={rooms.data.map((x) => ({ value: x.id, label: x.client }))} /></div>}>
      <Views key={r.id} room={r} />
    </Page>
  )
}

function Views({ room }: { room: Room }) {
  const [tab, setTab] = useState<'journal' | 'accounts' | 'partners' | 'documents'>('journal')
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'journal', label: 'Journal' }, { value: 'accounts', label: 'Konten und Salden' }, { value: 'partners', label: 'Debitoren und Kreditoren' }, ...(room.documents ? [{ value: 'documents' as const, label: 'Belege' }] : [])]} />
      {tab === 'journal' ? <Journal room={room} /> : tab === 'accounts' ? <Accounts room={room} /> : tab === 'partners' ? <Partners room={room} /> : <Documents room={room} />}
    </>
  )
}
const Paper = ({ room, id }: { room: Room; id: number | null }) => id && <Button look="quiet" size="sm" icon={FileText} aria-label="Beleg öffnen" href={fileUrl(`exchange/room/${room.id}/document/${id}`)} />
const Account = ({ nr, name }: { nr: string; name: string }) => <div title={name} className="lg:w-52 truncate">{nr}<span className="text-faint max-lg:hidden"> {name}</span></div>
const pageSize = 200

function Journal({ room }: { room: Room }) {
  const [from, setFrom] = useState(room.start)
  const [to, setTo] = useState(room.end)
  const [search, setSearch] = useState('')
  const [account, setAccount] = useState('')
  const [offset, setOffset] = useState(0)
  const filter = { id: room.id, from, to, search: search || undefined, account: account || undefined }
  const { data } = api.exchange.roomJournal.use({ ...filter, offset, limit: pageSize })
  const change = <T,>(set: (v: T) => void) => (v: T) => (set(v), setOffset(0))
  const save = async () => {
    const all = await api.exchange.roomJournal.call({ ...filter, offset: 0, limit: 5000 }).catch((e: ApiError) => toast(e.message, 'bad'))
    if (all) downloadCsv(`Journal ${from} ${to}.csv`, ['Journal-Nr.', 'Datum', 'Betrag', 'S/H', 'Konto', 'Gegenkonto', 'BU', 'Beleg', 'Text', 'Erfasst am', 'Erfasst von', 'Herkunft'], all.rows.map((r) => [r.journalNo, formatDate(r.date), (r.reversal ? -r.amount : r.amount) / 100, r.side, r.account, r.contra, r.taxKey, r.doc1, r.text, dayOf(r.createdAt), r.by, r.origin]))
  }
  return (
    <>
      <Toolbar>
        <div className="w-32"><DateInput aria-label="Von" value={from} onChange={(d) => d && change(setFrom)(d)} /></div>
        <div className="w-32"><DateInput aria-label="Bis" value={to} onChange={(d) => d && change(setTo)(d)} /></div>
        <div className="w-28"><input className="control" aria-label="Konto" placeholder="Konto" inputMode="numeric" value={account} onChange={(e) => change(setAccount)(e.target.value.replace(/\D/g, ''))} /></div>
        <SearchInput value={search} onChange={change(setSearch)} placeholder="Text oder Belegnummer" />
        <Spacer />
        <Output files={[{ label: 'CSV', onSelect: () => void save() }]} />
      </Toolbar>
      <Card flush>
        <Table rows={data?.rows} all={() => allPages(async (from) => { const r = await api.exchange.roomJournal.call({ ...filter, offset: from, limit: 5000 }); return { rows: r.rows, count: r.total } })} rowKey={(r) => r.id} empty={<Empty title="Keine Buchungen" />} height="calc(100dvh - 330px)" columns={[
          { key: 'journalNo', label: 'Nr.', type: 'number', width: 60, wide: true }, { key: 'date', label: 'Datum', type: 'date', width: 100 }, { key: 'doc1', label: 'Beleg', width: 130, className: 'whitespace-nowrap' }, { key: 'text', label: 'Text', wide: true },
          { key: 'account', label: 'Konto', render: (r) => <Account nr={r.account} name={r.accountName} /> }, { key: 'contra', label: 'Gegenkonto', render: (r) => <Account nr={r.contra} name={r.contraName} /> },
          { key: 'taxKey', label: 'BU', width: 50, wide: true }, { key: 'amount', label: 'Betrag', type: 'money', width: 130, render: (r) => <Saldo cents={(r.side === 'S' ? 1 : -1) * (r.reversal ? -r.amount : r.amount)} /> }, { key: 'documentId', label: '', width: 44, render: (r) => <Paper room={room} id={r.documentId} /> },
        ]} />
      </Card>
      {data && data.total > pageSize && (
        <div className="flex items-center justify-end gap-2 text-muted">
          {(offset + 1).toLocaleString('de-DE')} bis {Math.min(data.total, offset + pageSize).toLocaleString('de-DE')} von {data.total.toLocaleString('de-DE')}
          <Button size="sm" icon={ChevronLeft} aria-label="Zurück" disabled={offset === 0} onClick={() => setOffset(offset - pageSize)} />
          <Button size="sm" icon={ChevronRight} aria-label="Weiter" disabled={offset + pageSize >= data.total} onClick={() => setOffset(offset + pageSize)} />
        </div>
      )}
    </>
  )
}

function Accounts({ room }: { room: Room }) {
  const [yearId, setYear] = useState(room.years[0]!.id)
  const [search, setSearch] = useState('')
  const [account, setAccount] = useState<string | null>(null)
  const { data } = api.exchange.roomAccounts.use({ id: room.id, yearId })
  const rows = data?.filter((a) => !search || `${a.account} ${a.name}`.toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      <Toolbar>
        <div className="w-40"><Select aria-label="Jahr" value={yearId} onChange={setYear} options={room.years.map((y) => ({ value: y.id, label: y.name }))} /></div>
        <SearchInput value={search} onChange={setSearch} placeholder="Konto oder Name" />
        <Spacer />
        <Output disabled={!data} files={[{ label: 'CSV', onSelect: () => downloadCsv('Summen und Salden.csv', ['Konto', 'Bezeichnung', 'Anfang', 'Soll', 'Haben', 'Saldo'], data!.map((a) => [a.account, a.name, a.opening / 100, a.debit / 100, a.credit / 100, a.balance / 100])) }]} />
      </Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(a) => a.account} onRow={(a) => setAccount(a.account)} height="calc(100dvh - 290px)" empty={<Empty title="Keine Konten" />} columns={[
          { key: 'account', label: 'Konto', width: 80 }, { key: 'name', label: 'Bezeichnung' }, { key: 'opening', label: 'Anfang', type: 'money', wide: true, render: (a) => <Saldo cents={a.opening} /> }, { key: 'debit', label: 'Soll', type: 'money', wide: true }, { key: 'credit', label: 'Haben', type: 'money', wide: true }, { key: 'balance', label: 'Saldo', type: 'money', render: (a) => <Saldo cents={a.balance} /> },
        ]} />
      </Card>
      {account && <AccountSheet room={room} yearId={yearId} account={account} onClose={() => setAccount(null)} />}
    </>
  )
}

function AccountSheet({ room, yearId, account, onClose }: { room: Room; yearId: number; account: string; onClose: () => void }) {
  const { data } = api.exchange.roomSheet.use({ id: room.id, yearId, account })
  return (
    <Sheet open onClose={onClose} size="xl" title={`${account} ${data?.name ?? ''}`} hint={data && <>Anfang <Saldo cents={data.opening} />, Ende <Saldo cents={data.balance} /></>}>
      <Table rows={data?.rows} rowKey={(r) => r.id} height="calc(100dvh - 150px)" empty={<Empty title="Keine Bewegung im Zeitraum" />} columns={[
        { key: 'date', label: 'Datum', type: 'date', width: 100 }, { key: 'doc1', label: 'Beleg', width: 130 }, { key: 'text', label: 'Text', wide: true }, { key: 'contra', label: 'Gegenkonto', width: 90 },
        { key: 'debit', label: 'Soll', type: 'money', render: (r) => <Money cents={r.debit} blankZero /> }, { key: 'credit', label: 'Haben', type: 'money', render: (r) => <Money cents={r.credit} blankZero /> }, { key: 'balance', label: 'Saldo', type: 'money', wide: true, render: (r) => <Saldo cents={r.balance} /> }, { key: 'documentId', label: '', width: 44, render: (r) => <Paper room={room} id={r.documentId} /> },
      ]} />
    </Sheet>
  )
}

function Partners({ room }: { room: Room }) {
  const { data } = api.exchange.roomPartners.use({ id: room.id })
  return (
    <Card flush>
      <Table rows={data} rowKey={(p) => p.account} height="calc(100dvh - 240px)" empty={<Empty title="Keine Debitoren oder Kreditoren" />} columns={[
        { key: 'account', label: 'Konto', width: 80 }, { key: 'name', label: 'Name' }, { key: 'address', label: 'Anschrift', wide: true }, { key: 'vatId', label: 'USt-IdNr.', width: 130, wide: true }, { key: 'iban', label: 'IBAN', width: 210, wide: true }, { key: 'open', label: `Offen am ${formatDate(room.end)}`, type: 'money' },
      ]} />
    </Card>
  )
}

function Documents({ room }: { room: Room }) {
  const { data } = api.exchange.roomDocuments.use({ id: room.id })
  return (
    <Card flush>
      <Table rows={data} rowKey={(d) => d.id} height="calc(100dvh - 240px)" empty={<Empty title="Keine Belege">Im Prüfungszeitraum hängt an keiner Buchung ein Beleg.</Empty>} columns={[
        { key: 'date', label: 'Datum', type: 'date', width: 100 }, { key: 'kind', label: 'Art', width: 150, wide: true }, { key: 'partnerName', label: 'Partner' }, { key: 'number', label: 'Nummer', width: 140 }, { key: 'amount', label: 'Betrag', type: 'money', width: 120 }, { key: 'id', label: '', width: 44, render: (d) => <Paper room={room} id={d.id} /> },
      ]} />
    </Card>
  )
}
