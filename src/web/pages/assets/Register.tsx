import { useMemo, useState } from 'react'
import { Boxes, Download, MoreHorizontal, Plus, QrCode, Upload } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { api } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Card, downloadCsv, Empty, Menu, Money, SearchInput, Select, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { AssetForm } from './AssetForm.tsx'
import { AssetSheet } from './AssetSheet.tsx'
import { LifeTablesDialog } from './LifeTables.tsx'
import { BulkDialog, ImportDialog, SettingsDialog } from './RegisterDialogs.tsx'
import { AssetsFrame, type Book, BookSwitch, lifeText, type Line, methodNames, stateBadge, useBooks, useMainBook } from './parts.tsx'

const states = { active: 'Im Bestand', disposed: 'Abgegangen', all: 'Alle' } as const

export default function Register() {
  const client = useClient()
  const { year, month, to } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const main = useMainBook()
  const books = useBooks()
  const [params, setParams] = useSearchParams()
  const [book, setBook] = useState<Book>(main)
  const [search, setSearch] = useState('')
  const [account, setAccount] = useState('')
  const [cost, setCost] = useState('')
  const [state, setState] = useState<keyof typeof states>('active')
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [dialog, setDialog] = useState<'new' | 'bulk' | 'import' | 'lives' | 'settings' | null>(null)
  const { data } = api.assets.list.use({ clientId: client.id, fiscalYearId: year.id, book, ...(month ? { to } : {}) })
  const open = Number(params.get('anlage')) || null
  const setOpen = (id: number | null) => setParams(id ? { anlage: String(id) } : {}, { replace: true })

  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return data?.filter((a) => (state === 'all' || (state === 'disposed') === (a.state === 'disposed')) && (!account || a.account === account) && (!cost || a.cost1 === cost)
      && words.every((w) => `${a.number} ${a.name} ${a.account} ${a.accountName} ${a.location ?? ''} ${a.serial ?? ''} ${a.supplier ?? ''}`.toLowerCase().includes(w)))
  }, [data, search, account, cost, state])
  if (!data || !rows) return <AssetsFrame><Spinner /></AssetsFrame>

  const accounts = [...new Map(data.map((a) => [a.account, `${a.account} ${a.accountName}`]))].sort().map(([value, label]) => ({ value, label }))
  const costs = [...new Set(data.flatMap((a) => a.cost1 ?? []))].sort().map((value) => ({ value, label: `Kostenstelle ${value}` }))
  const total = (key: 'cost' | 'depreciation' | 'value' | 'opening') => rows.reduce((n, a) => n + a[key], 0)
  const ids = [...selected].filter((id) => rows.some((r) => r.id === id)) as number[]
  const labels = `/api/assets/${client.id}/labels${ids.length ? `?ids=${ids.join(',')}` : ''}`
  const save = () => downloadCsv(`Anlagen ${client.name} ${year.name}.csv`, ['Nummer', 'Bezeichnung', 'Konto', 'Zugang', 'Methode', 'Nutzungsdauer Monate', 'AK/HK', 'Buchwert Beginn', 'Abschreibung', 'Buchwert', 'Kostenstelle', 'Standort', 'Seriennummer', 'Lieferant'],
    rows.map((a) => [a.number, a.name, a.account, a.acquired, methodNames[a.method as keyof typeof methodNames], a.months, a.cost / 100, a.opening / 100, a.depreciation / 100, a.value / 100, a.cost1, a.location, a.serial, a.supplier]))

  return (
    <AssetsFrame actions={
      <>
        <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Aktionen" />} items={[
          mayWrite && { label: 'CSV importieren', icon: Upload, onSelect: () => setDialog('import') },
          { label: 'Liste als CSV', icon: Download, onSelect: save },
          { label: 'Etiketten drucken', icon: QrCode, href: labels, disabled: !data.length },
          mayWrite && { label: 'Eigene Nutzungsdauern', onSelect: () => setDialog('lives') },
          mayWrite && { label: 'Einstellungen', onSelect: () => setDialog('settings') },
        ]} />
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setDialog('new')}>Neue Anlage</Button>}
      </>
    }>
      {data.length === 0 ? (
        <Card><Empty icon={Boxes} title="Noch keine Anlagen" action={mayWrite && <><Button look="primary" href="/anlagen/erfassen">Aus Buchungen erfassen</Button><Button onClick={() => setDialog('import')}>CSV importieren</Button></>}>Hier stehen Maschinen, Fahrzeuge, Gebäude und Software mit ihren Buchwerten. Käufe aus der Buchführung lassen sich mit wenigen Klicks übernehmen.</Empty></Card>
      ) : (
        <>
          <Stats>
            <Stat label="Anschaffungskosten" value={<Money cents={total('cost')} euro />} />
            <Stat label={`Abschreibung ${month ? 'bis zum Monat' : year.name}`} value={<Money cents={total('depreciation')} euro />} />
            <Stat label="Buchwert" value={<Money cents={total('value')} euro />} delta={rows.length === 1 ? 'eine Anlage' : `${rows.length} Anlagen`} />
          </Stats>
          <Toolbar>
            <SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer, Standort" />
            <Select className="w-40!" aria-label="Konto" value={account} onChange={setAccount} empty="Alle Konten" options={accounts} />
            {costs.length > 0 && <Select className="w-auto!" aria-label="Kostenstelle" value={cost} onChange={setCost} empty="Alle Kostenstellen" options={costs} />}
            <Select className="w-auto!" aria-label="Zustand" value={state} onChange={setState} options={states} />
            <Spacer />
            {ids.length > 0 && mayWrite ? (
              <>
                <span className="text-muted">{ids.length} ausgewählt</span>
                <Button size="sm" onClick={() => setDialog('bulk')}>Gemeinsam ändern</Button>
                <Button size="sm" icon={QrCode} href={labels}>Etiketten</Button>
              </>
            ) : <BookSwitch value={book} onChange={setBook} books={books} />}
          </Toolbar>
          <Card flush>
            <Table<Line> rows={rows} rowKey={(a) => a.id} onRow={(a) => setOpen(a.id)} current={open} height="max(360px, calc(100dvh - 350px))" selection={mayWrite ? { selected, onChange: setSelected } : undefined} empty={<Empty title="Nichts gefunden" />} columns={[
              { key: 'number', label: 'Nr.', width: 80, wide: true },
              { key: 'name', label: 'Bezeichnung', render: (a) => <span className="flex flex-wrap items-center gap-x-2 md:min-w-40"><span className="font-medium">{a.name}</span>{stateBadge(a.state)}<span className="md:hidden w-full text-sm text-muted">{a.number}</span></span> },
              { key: 'account', label: 'Konto', wide: true, render: (a) => <span title={a.accountName}>{a.account}</span> },
              { key: 'acquired', label: 'Zugang', type: 'date', wide: true },
              { key: 'method', label: 'Methode', wide: true, value: (a) => `${methodNames[a.method as keyof typeof methodNames]} ${lifeText(a.months)}`, className: 'text-muted whitespace-nowrap' },
              { key: 'location', label: 'Standort', wide: true, className: 'text-muted' },
              { key: 'cost', label: 'AK/HK', type: 'money', wide: true, total: true },
              { key: 'opening', label: 'Beginn', type: 'money', wide: true, total: true },
              { key: 'depreciation', label: 'Abschreibung', type: 'money', wide: true, total: true },
              { key: 'value', label: 'Buchwert', type: 'money', total: true, className: 'font-medium' },
            ]} />
          </Card>
        </>
      )}
      {open && <AssetSheet key={open} id={open} onClose={() => setOpen(null)} onOpen={setOpen} />}
      {dialog === 'new' && <AssetForm onClose={() => setDialog(null)} onSaved={(id) => (setDialog(null), setOpen(id))} />}
      {dialog === 'bulk' && <BulkDialog ids={ids} onClose={() => setDialog(null)} onDone={() => (setDialog(null), setSelected(new Set()))} />}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} />}
      {dialog === 'lives' && <LifeTablesDialog onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <SettingsDialog onClose={() => setDialog(null)} />}
    </AssetsFrame>
  )
}
