import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, FileText, Lock, MessageCircleQuestion, StickyNote } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { AccountInput, Button, Callout, Card, type Column, Empty, Output, Page, SearchInput, Segmented, Select, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { EntrySheet } from './EntrySheet.tsx'
import { OpenNotes } from './OpenNotes.tsx'
import { AccountName, entryCount, StateBadge, Turnover, useAccountNames } from './shared.tsx'

type State = 'all' | 'open' | 'locked'
type Row = Out<'booking', 'journal'>['rows'][number]

export default function Journal() {
  const staff = useMe().kind === 'staff'
  return staff ? <WithNotes /> : <List />
}

function WithNotes() {
  const client = useClient()
  const [params, setParams] = useSearchParams()
  const { data } = api.booking.openNotes.use({ clientId: client.id })
  const notes = params.get('ansicht') === 'fragen'
  const tabs = <Tabs value={notes ? 'notes' : 'entries'} onChange={(v) => setParams(v === 'notes' ? { ansicht: 'fragen' } : {}, { replace: true })} items={[{ value: 'entries', label: 'Buchungen' }, { value: 'notes', label: 'Fragen und Aufgaben', count: data?.length || undefined }]} />
  return notes ? <Page title="Journal" hint="Alle Jahre">{tabs}<OpenNotes /></Page> : <List tabs={tabs} />
}

function List({ tabs }: { tabs?: ReactNode }) {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const names = useAccountNames()
  const [params] = useSearchParams()
  const [typed, setTyped] = useState(params.get('suche') ?? '')
  const [search, setSearch] = useState(typed)
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed), 200)
    return () => clearTimeout(timer)
  }, [typed])
  const [state, setState] = useState<State>('all')
  const [batchId, setBatchId] = useState<number | null>(null)
  const [account, setAccount] = useState('')
  const [open, setOpen] = useState<number | null>(Number(params.get('buchung')) || null)
  useEffect(() => setBatchId(null), [period.year.id])

  const batches = api.ledger.batches.use({ clientId: client.id, fiscalYearId: period.year.id })
  const query = { fiscalYearId: period.year.id, from: period.from, to: period.to, search: search || undefined, state, batchId: batchId ?? undefined, account: account || undefined }
  const { data } = api.booking.journal.use({ clientId: client.id, ...query, limit: 5000 })
  const filtered = Boolean(search || batchId || account || state !== 'all')

  const file = (format: 'pdf' | 'xlsx') => {
    const p = new URLSearchParams({ year: String(period.year.id), from: period.from, to: period.to, state })
    if (search) p.set('search', search)
    if (batchId) p.set('batch', String(batchId))
    if (account) p.set('account', account)
    return fileUrl(`booking/${client.id}/journal.${format}?${p}`)
  }

  const columns = useMemo<Column<Row>[]>(
    () => [
      { key: 'journalNo', label: 'Nr.', type: 'number', width: 70, wide: true, render: (e) => (e.journalNo === null ? <span className="text-faint">offen</span> : e.journalNo) },
      { key: 'date', label: 'Datum', type: 'date', width: 96 },
      { key: 'amount', label: 'Umsatz', type: 'money', width: 130, value: (e) => (e.reversal ? -e.amount : e.amount), render: (e) => <Turnover {...e} /> },
      { key: 'account', label: 'Konto', render: (e) => <AccountName nr={e.account} name={names.get(e.account)} max={205} /> },
      { key: 'contra', label: 'Gegenkonto', render: (e) => <AccountName nr={e.contra} name={names.get(e.contra)} max={205} /> },
      { key: 'taxKey', label: 'Schl.', width: 50, wide: true },
      { key: 'doc1', label: 'Beleg', className: 'whitespace-nowrap' },
      { key: 'text', label: 'Buchungstext', className: 'w-full max-w-0', render: (e) => <span className="flex items-center gap-2 min-w-[150px]"><span className="truncate" title={e.text ?? undefined}>{e.text}</span>{e.documentId !== null && <FileText size={13} className="text-faint shrink-0" aria-label="mit Beleg" />}{e.marks.question && <MessageCircleQuestion size={13} className={e.marks.question === 'answered' ? 'text-accent shrink-0' : 'text-warn shrink-0'} aria-label={e.marks.question === 'answered' ? 'Frage beantwortet' : 'Frage offen'} />}{e.marks.notes > 0 && <StickyNote size={13} className="text-faint shrink-0" aria-label="mit Notiz" />}<StateBadge entry={e} /></span> },
    ],
    [names],
  )

  return (
    <Page title="Journal" hint={period.label} actions={<Output files={[{ label: 'PDF', href: file('pdf') }, { label: 'Excel', href: file('xlsx') }]} />}>
      {tabs}
      <Toolbar>
        <SearchInput value={typed} onChange={setTyped} placeholder="Betrag, Text, Beleg oder Name" />
        <Segmented label="Stand" value={state} onChange={setState} items={[{ value: 'all', label: 'Alle' }, { value: 'open', label: 'Offen' }, { value: 'locked', label: 'Festgeschrieben' }]} />
        <div className="w-56"><Select aria-label="Stapel" empty="Alle Stapel" value={batchId} onChange={(id) => setBatchId(id || null)} options={(batches.data ?? []).map((b) => ({ value: b.id, label: b.name }))} /></div>
        <div className="w-52"><AccountInput placeholder="Jedes Konto" value={account} onChange={setAccount} /></div>
      </Toolbar>
      <Card flush className="overflow-hidden" actions={<Integrity yearId={period.year.id} />} title={data && <span className="text-sm font-normal text-muted">{entryCount(data.count)}, Umsatz {formatEuro(data.amount)}</span>}>
        <Table rows={data?.rows} all={data && data.count > data.rows.length ? () => Promise.reject(new Error('Hier stehen nur die neuesten Buchungen. Alle enthält „Speichern“ oben auf der Seite.')) : undefined} columns={columns} rowKey={(e) => e.id} current={open} onRow={(e) => setOpen(e.id)} height="calc(100dvh - 307px)"
          empty={<Empty title={filtered ? 'Nichts gefunden' : 'In diesem Zeitraum ist nichts gebucht'} action={!filtered && mayWrite && <Button look="primary" href="/buchen">Buchen</Button>}>{filtered ? 'Suche oder Filter ändern, oder oben einen anderen Zeitraum wählen.' : 'Wählen Sie oben einen anderen Monat oder beginnen Sie mit der ersten Buchung.'}</Empty>} />
      </Card>
      {data && data.count > data.rows.length && <p className="text-muted text-sm">Gezeigt werden die neuesten {data.rows.length.toLocaleString('de-DE')}. Der Export enthält alle.</p>}
      {open !== null && <EntrySheet id={open} onClose={() => setOpen(null)} />}
    </Page>
  )
}

/** Recomputes the hash chain of the locked entries of the year. */
function Integrity({ yearId }: { yearId: number }) {
  const client = useClient()
  const { data } = api.ledger.verify.use({ clientId: client.id, fiscalYearId: yearId })
  if (!data) return null
  if (data.brokenAt !== null) return <Callout tone="bad" title={`Buchung Nr. ${data.brokenAt} wurde nach dem Festschreiben verändert`}>Bitte die Datensicherung prüfen.</Callout>
  if (data.checked === 0) return <span className="flex items-center gap-1.5 text-sm text-muted"><Lock size={14} /> Noch nichts festgeschrieben</span>
  return <span className="flex items-center gap-1.5 text-sm text-muted" title="Die Prüfsumme jeder festgeschriebenen Buchung wurde neu berechnet und stimmt."><CheckCircle2 size={15} className="text-good shrink-0" />{data.checked.toLocaleString('de-DE')} festgeschrieben und unverändert</span>
}
