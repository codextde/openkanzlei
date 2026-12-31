import { ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { useSearchParams } from 'wouter'
import { addMonths, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { periodLabel } from '~/core/vat/periods.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, type Column, cx, Dialog, Empty, Field, Form, Menu, Money, Page, SearchInput, Segmented, Select, Spacer, Stat, Stats, Table, Tabs, TextInput, toast, Toolbar } from '../../kit/index.ts'
import { FilingSheet } from '../elster/FilingSheet.tsx'
import { FirmVatIds } from './FirmVatIds.tsx'
import { ossView } from './cards.tsx'
import { type Job, Runner } from './Runner.tsx'
import { StateBadge } from './parts.tsx'

type Row = Out<'vat', 'firmMonth'>[number]
const keyOf = (r: Row) => `${r.clientId}:${r.kind}:${r.period}${r.scheme === 'nonEu' ? ':nonEu' : ''}`
const kinds = { ustva: 'Voranmeldungen', sva: 'Sondervorauszahlungen', zm: 'Zusammenfassende Meldungen', oss: 'One-Stop-Shop' } as const
const short = { ustva: 'Voranmeldung', sva: 'Sondervorauszahlung', zm: 'ZM', oss: 'One-Stop-Shop' } as const
const titleOf = (r: Row) => `${r.scheme === 'import' ? 'IOSS' : r.scheme === 'nonEu' ? 'One-Stop-Shop Nicht-EU' : short[r.kind]} ${periodLabel(r.period)}`
const done = (r: Row) => r.state === 'filed' || r.state === 'corrected'
const pages = { ustva: 'umsatzsteuer', sva: 'umsatzsteuer', zm: 'zm', oss: 'oss' } as const
const mayPrepare = (r: Row) => (r.state === 'ready' || r.state === 'changed') && r.issues === 0 && r.kind !== 'oss'
const maySend = (r: Row) => r.state === 'prepared' && (r.filingStatus === 'checked' || r.filingStatus === 'approved')

const title = 'Umsatzsteuer aller Mandanten'
export default function FirmReturns() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'nummern' ? 'nummern' : 'meldungen'
  const tabs = <Tabs value={tab} onChange={(t) => setParams(t === 'nummern' ? { tab: t } : {}, { replace: true })} items={[{ value: 'meldungen', label: 'Meldungen' }, { value: 'nummern', label: 'USt-IdNrn. der Kunden' }]} />
  return tab === 'nummern' ? <Page title={title} hint="Bestätigung ausländischer USt-IdNrn. beim BZSt">{tabs}<FirmVatIds /></Page> : <FirmMonth tabs={tabs} />
}

/** One month over all clients: prepare in one go, look at what is odd, send in one go. */
function FirmMonth({ tabs }: { tabs: ReactNode }) {
  const [month, setMonth] = useState(addMonths(`${today().slice(0, 7)}-01`, -1).slice(0, 7))
  const mayWrite = useCan('steuern:write')
  const maySubmit = useCan('steuern:commit')
  const { data } = api.vat.firmMonth.use({ month })
  const { data: setup } = api.elster.setup.use()
  const [show, setShow] = useState<'todo' | 'all'>('todo')
  const [kind, setKind] = useState<'' | keyof typeof kinds>('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>())
  const [open, setOpen] = useState<Row | null>(null)
  const [jobs, setJobs] = useState<{ title: string; jobs: Job[]; pin?: boolean } | null>(null)
  const [bulk, setBulk] = useState(false)
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return data?.filter((r) => (show === 'all' || !done(r)) && (!kind || r.kind === kind) && words.every((w) => `${r.clientNumber} ${r.clientName}`.toLowerCase().includes(w)))
  }, [data, show, kind, search])
  const all = data ?? []
  const chosen = all.filter((r) => selected.has(keyOf(r)))
  const toPrepare = chosen.filter(mayPrepare)
  const toSend = chosen.filter(maySend)
  const go = (by: number) => (setSelected(new Set()), setMonth(addMonths(`${month}-01`, by).slice(0, 7)))
  const count = (test: (r: Row) => boolean) => all.filter(test).length

  const prepare = async () => {
    const results = await api.vat.prepareMany.call({ items: toPrepare.map(({ clientId, kind: k, period }) => ({ clientId, kind: k as 'ustva' | 'sva' | 'zm', period })) }).catch((e: Error) => (toast(e.message, 'bad'), null))
    if (!results) return
    const names = new Map(toPrepare.map((r) => [keyOf(r), r]))
    setJobs({ title: 'Vorbereiten und prüfen', jobs: results.map((r) => {
      const row = names.get(`${r.clientId}:${r.kind}:${r.period}`)!
      return { name: row.clientName, detail: row.title, run: async () => {
        if (!r.filingId) return r.error
        const { problems } = await api.elster.check.call({ clientId: r.clientId, id: r.filingId })
        return problems.find((p) => p.level === 'error')?.text ?? null
      } }
    }) })
  }
  const send = () => setJobs({ title: setup?.test ? 'Als Testfälle senden' : 'Senden', pin: !setup?.certificate?.pinStored, jobs: toSend.map((r) => ({
    name: r.clientName, detail: r.title, run: async (pin) => {
      const result = await api.elster.send.call({ clientId: r.clientId, id: r.filingId!, pin })
      return result.status === 'accepted' || result.status === 'tested' ? null : result.text
    },
  })) })

  const columns: Column<Row>[] = [
    { key: 'clientName', label: 'Mandant', value: (r) => r.clientNumber, render: (r) => <span className="max-md:block max-md:py-1.5"><span className="text-muted tabular-nums mr-2 max-md:hidden">{r.clientNumber}</span><span className="md:inline-block md:max-w-52 md:truncate md:align-bottom">{r.clientName}</span><span className="md:hidden block text-muted">{titleOf(r)}</span></span> },
    { key: 'title', label: 'Meldung', width: 250, wide: true, value: titleOf },
    { key: 'amount', label: 'Betrag', type: 'money', width: 116, render: (r) => <Money cents={r.amount} signed /> },
    { key: 'due', label: 'Fällig', type: 'date', width: 100, wide: true },
    { key: 'note', label: 'Hinweis', width: 190, sortable: false, wide: true, render: (r) => <span className="text-muted">{note(r)}</span> },
    { key: 'state', label: 'Stand', width: 130, render: (r) => (r.filingStatus === 'failed' ? <Badge tone="bad">abgelehnt</Badge> : r.state === 'prepared' && r.filingStatus === 'draft' ? <Badge tone="bad">mit Fehler</Badge> : r.state === 'prepared' && r.filingStatus === 'approved' ? <Badge tone="accent">freigegeben</Badge> : <StateBadge state={r.state} due={r.due} />) },
  ]
  return (
    <Page title={title} hint="Umsatzsteuer und Zusammenfassende Meldungen aller Mandanten"
      actions={<>
        <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[{ label: 'Übermittlungen', href: '/uebermittlungen' }, { label: 'ZM als Sammeldatei für das BZSt', onSelect: () => setBulk(true) }]} />
        {mayWrite && toPrepare.length > 0 && <Button look={toSend.length ? 'plain' : 'primary'} onClick={() => void prepare()}>{`${toPrepare.length} vorbereiten`}</Button>}
        {maySubmit && toSend.length > 0 && <Button look="primary" disabled={!setup?.ready} onClick={send}>{`${toSend.length} senden`}</Button>}
      </>}>
      {tabs}
      <Stats>
        <Stat label="Zu erledigen" value={count((r) => !done(r) && r.state !== 'open')} />
        <Stat label="Überfällig" value={count((r) => !done(r) && r.state !== 'open' && r.due < today())} tone="bad" />
        <Stat label="Vorbereitet" value={count((r) => r.state === 'prepared')} />
        <Stat label="Abgegeben" value={`${count(done)} von ${all.length}`} />
      </Stats>
      {toSend.length > 0 && setup && !setup.ready && <Callout title="Senden geht noch nicht" actions={<Button size="sm" href="/elster">ELSTER einrichten</Button>}>Es fehlt: {setup.missing.join(', ')}. Geben Sie die Zahlen im Portal ein und vermerken Sie es in der Zeile unter „Von Hand übermittelt“.</Callout>}
      <Toolbar>
        <div className="flex items-center gap-1">
          <Button icon={ChevronLeft} aria-label="Monat davor" onClick={() => go(-1)} />
          <span className="font-semibold min-w-36 text-center">{formatMonth(month)}</span>
          <Button icon={ChevronRight} aria-label="Monat danach" disabled={month >= today().slice(0, 7)} onClick={() => go(1)} />
        </div>
        <Segmented label="Auswahl" value={show} onChange={setShow} items={[{ value: 'todo', label: 'Zu erledigen' }, { value: 'all', label: 'Alle' }]} />
        <Select value={kind} onChange={setKind} aria-label="Art" className="w-64!" options={[{ value: '' as const, label: 'Alle Arten' }, ...Object.entries(kinds).map(([value, label]) => ({ value: value as keyof typeof kinds, label }))]} />
        <Spacer />
        <SearchInput value={search} onChange={setSearch} placeholder="Mandant oder Nummer" />
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={keyOf} columns={columns} onRow={setOpen} height="calc(100dvh - 320px)" selection={mayWrite ? { selected, onChange: setSelected, disabled: (r) => !mayPrepare(r) && !maySend(r) } : undefined}
          empty={<Empty title={all.length ? 'Alles erledigt' : 'Nichts zu melden'}>{all.length ? `Für ${formatMonth(month)} ist alles abgegeben.` : 'Mandanten erscheinen hier, sobald in den Stammdaten Monat oder Quartal für die Voranmeldung steht.'}</Empty>} />
      </Card>
      {open && (open.filingId ? <FilingSheet clientId={open.clientId} id={open.filingId} onClose={() => setOpen(null)} /> : <Preview row={open} onClose={() => setOpen(null)} />)}
      {jobs && <Runner {...jobs} onClose={() => setJobs(null)} />}
      {bulk && <BulkDialog month={month} onClose={() => setBulk(false)} />}
    </Page>
  )
}

const note = (r: Row) =>
  [r.issues > 0 && (r.kind === 'zm' ? `${r.issues} ohne USt-IdNr.` : `${r.issues} ohne Land oder Satz`), r.state === 'changed' && r.difference !== 0 && `Unterschied ${(r.difference / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`, r.openEntries > 0 && `${r.openEntries} Buchungen offen`, r.short !== undefined && (r.short > 0 ? `berichtigt zu niedrige Meldungen: ${formatEuro(r.short)}` : 'berichtigt falsche Meldungen')].filter(Boolean).join(', ')

/** Nothing prepared yet: where to look and what holds it up. */
function Preview({ row: r, onClose }: { row: Row; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} size="sm" title={r.title} hint={`${r.clientNumber} ${r.clientName}`} footer={<><Button onClick={onClose}>Schließen</Button><Button look="primary" href={`/m/${r.clientId}/${pages[r.kind]}${ossView(r.scheme)}`}>Beim Mandanten öffnen</Button></>}>
      <p className={cx('text-xl font-semibold tabular-nums')}><Money cents={r.amount} euro /></p>
      <p className="text-muted mt-1">{note(r) || (r.state === 'open' ? 'Der Zeitraum läuft noch.' : 'Bereit zum Vorbereiten.')}</p>
    </Dialog>
  )
}

function BulkDialog({ month, onClose }: { month: string; onClose: () => void }) {
  const [account, setAccount] = useState(localStorage.getItem('bop-account') ?? '')
  const quarter = Number(month.slice(5)) % 3 === 0 ? `${month.slice(0, 4)}-Q${Number(month.slice(5)) / 3}` : null
  const [period, setPeriod] = useState(month)
  const load = () => {
    localStorage.setItem('bop-account', account)
    window.open(fileUrl(`vat-zm/${period}/xml?account=${encodeURIComponent(account)}`), '_blank', 'noreferrer')
    onClose()
  }
  return (
    <Dialog open onClose={onClose} title="Sammeldatei für das BZSt" hint="Alle Zusammenfassenden Meldungen eines Zeitraums in einer XML-Datei" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="bulk">Datei laden</Button></>}>
      <Form id="bulk" className="grid gap-4" onSubmit={load}>
        <Field label="Nummer des BOP-Benutzerkontos" hint="Steht im BZSt-Portal unter „Mein Benutzerkonto“."><TextInput inputMode="numeric" value={account} onChange={setAccount} required pattern="\d{6,12}" className="max-w-52" /></Field>
        {quarter && <Field label="Zeitraum"><Segmented value={period} onChange={setPeriod} items={[{ value: month, label: 'Monatsmelder' }, { value: quarter, label: 'Quartalsmelder' }]} /></Field>}
        <p className="text-muted">Mandanten mit fehlenden USt-IdNr. sind nicht dabei. Für den Weg über die Massendatenschnittstelle ist die Anmeldung beim BZSt nötig. Nach dem Hochladen vermerken Sie die Abgabe je Mandant.</p>
      </Form>
    </Dialog>
  )
}
