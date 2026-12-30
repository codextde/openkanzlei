import { useState } from 'react'
import { ArrowLeftRight, Camera, Download, FileText, MoreHorizontal, Pencil, Trash2, Undo2 } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatEuro, formatWhole } from '~/core/money.ts'
import { api, documentUrl, queryClient, upload } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Chart, confirm, cx, Details, DropZone, Facts, Menu, Money, Sheet, Spinner, Table, Tabs, toast } from '../../kit/index.ts'
import { ActionDialog, type ActionKind } from './Actions.tsx'
import { AssetForm } from './AssetForm.tsx'
import { type Book, BookSwitch, type Detail, Entries, lifeYears, methodNames, stateBadge, useBookNames, useMainBook } from './parts.tsx'

const eventNames: Record<Detail['events'][number]['type'], string> = { cost: 'Nachträgliche Kosten', life: 'Neue Nutzungsdauer', value: 'Teilwert', transfer: 'Umbuchung', place: 'Standort oder Kostenstelle', complete: 'Fertigstellung', disposal: 'Abgang', split: 'Teilabgang' }
const disposalNames = { sale: 'Verkauf', scrap: 'Verschrottung', loss: 'Diebstahl oder Schaden', withdrawal: 'Entnahme' } as const

export function AssetSheet({ id, onClose, onOpen }: { id: number; onClose: () => void; onOpen: (id: number) => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [tab, setTab] = useState<'daten' | 'plan' | 'verlauf' | 'dateien'>('daten')
  const [editing, setEditing] = useState(false)
  const [action, setAction] = useState<ActionKind | null>(null)
  const { data, error } = api.assets.asset.use({ clientId: client.id, id, fiscalYearId: year.id }, { keepPrevious: false })
  const remove = api.assets.remove.useMutation({ success: 'Anlage gelöscht', onSuccess: onClose })
  if (!data) return <Sheet open size="lg" onClose={onClose} title="Anlage">{error ? <Callout tone="bad" title={error.message} /> : <Spinner />}</Sheet>
  const { asset } = data
  const active = asset.state !== 'disposed'
  const drop = async () => {
    if (await confirm({ title: 'Anlage löschen?', text: 'Das geht nur, solange nichts gebucht ist. Wurde die Anlage verkauft oder verschrottet, nehmen Sie bitte „Abgang“.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id })
  }
  return (
    <Sheet open size="lg" onClose={onClose} title={<span className="flex items-center gap-2.5">{asset.name} {stateBadge(asset.state)}</span>} hint={`${asset.number} · ${asset.account} ${data.accountName}`}
      footer={mayWrite && (
        <>
          <Menu align="start" trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Aktionen" />} items={[
            active && asset.state === 'active' && { label: 'Umbuchen oder umziehen', icon: ArrowLeftRight, onSelect: () => setAction('transfer') },
            active && asset.state === 'active' && { label: 'Außerplanmäßig abschreiben oder zuschreiben', onSelect: () => setAction('revalue') },
            active && asset.state === 'active' && { label: 'Neue Nutzungsdauer', onSelect: () => setAction('newLife') },
            active && { label: 'Nachträgliche Kosten oder Minderung', onSelect: () => setAction('laterCost') },
            { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => void drop() },
          ]} />
          <span className="flex-1" />
          {active && <Button icon={Pencil} onClick={() => setEditing(true)}>Bearbeiten</Button>}
          {asset.state === 'construction' && <Button look="primary" onClick={() => setAction('complete')}>Fertigstellen</Button>}
          {asset.state === 'active' && <Button onClick={() => setAction('dispose')}>Abgang</Button>}
        </>
      )}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'daten', label: 'Übersicht' }, { value: 'plan', label: 'Abschreibungsplan' }, { value: 'verlauf', label: 'Vorgänge', count: data.events.length || undefined }, { value: 'dateien', label: 'Dateien', count: data.files.length + (asset.pictureId ? 1 : 0) || undefined }]} />
      <div className="pt-4">
        {tab === 'daten' && <Overview data={data} onOpen={onOpen} />}
        {tab === 'plan' && <Plan data={data} />}
        {tab === 'verlauf' && <History data={data} mayWrite={mayWrite} />}
        {tab === 'dateien' && <Files data={data} mayWrite={mayWrite} />}
      </div>
      {editing && <AssetForm asset={asset} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
      {action && <ActionDialog kind={action} data={data} onClose={() => setAction(null)} />}
    </Sheet>
  )
}

function planText(plan: Detail['books'][number]['plan']): string {
  const { method, special, reduction, model, components } = plan
  const life = 'months' in method ? `, ${(method.months / 12).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Jahre` : method.kind === 'building' ? `, ${method.rate / 100} %` : method.kind === 'monument' ? `, § ${method.law} EStG` : ''
  return [`${methodNames[method.kind]}${life}`, model && 'Neubewertung', components?.length && (components.length === 1 ? 'eine Komponente' : `${components.length} Komponenten`), special && 'Sonderabschreibung', reduction && `Kürzung ${formatEuro(reduction)}`].filter(Boolean).join(' · ')
}

function Overview({ data, onOpen }: { data: Detail; onOpen: (id: number) => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const { asset } = data
  const [main, bookNames] = [useMainBook(), useBookNames()]
  const taken = asset.takeoverDate
  const inView = (b: Detail['books'][number]) => b.years.find((y) => y.from <= year.start && y.to >= year.start)
  return (
    <div className="grid grid-cols-1 gap-5">
      {data.net !== null && asset.disposalKind && (
        <Callout tone="plain" title={`${disposalNames[asset.disposalKind]} am ${formatDate(asset.disposalDate)}`}>
          Buchwert {formatEuro(data.books[0]!.out ?? 0)}, Erlös netto {formatEuro(data.net)}. {data.net - (data.books[0]!.out ?? 0) >= 0 ? 'Gewinn' : 'Verlust'} {formatEuro(Math.abs(data.net - (data.books[0]!.out ?? 0)))}.
        </Callout>
      )}
      <div className="border border-line rounded-lg overflow-hidden">
        <Table rows={data.books} rowKey={(b) => b.book} columns={[
          { key: 'book', label: '', render: (b) => <div className="py-1.5"><div className="font-medium">{bookNames[b.book]}</div><div className="text-sm text-muted">{b.own ? planText(b.plan) : `wie ${bookNames[main]}`}</div></div> },
          { key: 'opening', label: `Beginn ${year.name}`, type: 'money', sortable: false, wide: true, value: (b) => inView(b)?.opening ?? 0 },
          { key: 'written', label: 'Abschreibung', type: 'money', sortable: false, value: (b) => { const y = inView(b); return y ? y.plan + y.special + y.down - y.up : 0 } },
          { key: 'value', label: `Ende ${year.name}`, type: 'money', sortable: false, className: 'font-semibold' },
        ]} />
      </div>
      {data.books.flatMap((b) => b.warnings).map((w) => <Callout key={w} tone="warn">{w}</Callout>)}
      <div className={cx('grid grid-cols-1 gap-6', asset.pictureId !== null && 'md:grid-cols-[1fr_180px]')}>
        <Facts items={[
          [asset.state === 'construction' ? 'Erste Kosten' : 'Angeschafft', formatDate(asset.acquired)],
          ['Anschaffungskosten', <Money key="c" cents={data.cost} euro />],
          ['Übernommen zum', taken && formatDate(taken)],
          ['Nutzungsdauer', data.life && `${data.life.table} ${data.life.no}: ${lifeYears(data.life)}`],
          [`Gebucht ${year.name}`, data.booked ? <Money key="b" cents={data.booked} euro /> : null],
          ['Kostenstelle', asset.costSplit.length ? asset.costSplit.map((s) => `${s.cost1} ${s.share.toLocaleString('de-DE')} %`).join(', ') : asset.cost1],
          ['Kostenträger', asset.cost2], ['Standort', asset.location], ['Seriennummer', asset.serial], ['Lieferant', asset.supplier], ['Belegnummer', asset.documentNo], ['Anzahl', asset.quantity > 1 ? asset.quantity : null],
          ['Versicherungswert', asset.insured ? <Money key="i" cents={asset.insured} euro /> : null], ['Zustand', asset.condition], ['Zuletzt gesehen', formatDate(asset.lastSeen)],
        ]} />
        {asset.pictureId && <a href={documentUrl(client.id, asset.pictureId)} target="_blank" rel="noreferrer"><img src={documentUrl(client.id, asset.pictureId)} alt={asset.name} className="w-full rounded-lg border border-line" /></a>}
      </div>
      {asset.notes && <p className="whitespace-pre-wrap">{asset.notes}</p>}
      {(data.parent || data.parts.length > 0) && (
        <div className="grid grid-cols-1 gap-1">
          {data.parent && <div className="text-muted">Teil von <button type="button" className="text-accent" onClick={() => onOpen(data.parent!.id)}>{data.parent.number} {data.parent.name}</button></div>}
          {data.parts.map((p) => <div key={p.id} className="text-muted">Abgegangener Teil <button type="button" className="text-accent" onClick={() => onOpen(p.id)}>{p.number} {p.name}</button> am {formatDate(p.disposalDate)}</div>)}
        </div>
      )}
      {data.sources.length > 0 && <Details label="Buchung der Anschaffung"><Entries entries={data.sources} dense /></Details>}
    </div>
  )
}

function Plan({ data }: { data: Detail }) {
  const client = useClient()
  const main = useMainBook()
  const bookNames = useBookNames()
  const [book, setBook] = useState<Book>(main)
  const shown = data.books.find((b) => b.book === book) ?? data.books[0]!
  const series = data.books.filter((b) => b.own)
  const names = new Map(series.flatMap((b) => b.years.map((y) => [y.year, y.name] as const)))
  const years = [...names.keys()].sort((a, b) => a - b)
  const some = (key: 'special' | 'reduction' | 'down' | 'up' | 'disposed') => shown.years.some((y) => y[key] !== 0)
  return (
    <div className="grid grid-cols-1 gap-5">
      {years.length > 1 && <Chart kind="line" height={200} labels={years.map((y) => names.get(y)!)} series={series.map((b) => ({ label: `Buchwert ${bookNames[b.book]}`, values: years.map((y) => b.years.find((r) => r.year === y)?.closing ?? (y > b.years.at(-1)!.year ? 0 : null)) }))} format={formatWhole} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BookSwitch value={shown.book} onChange={setBook} books={data.books.map((b) => b.book)} />
        <Menu trigger={(p) => <Button {...p} size="sm" icon={Download}>Plan</Button>} items={[{ label: 'PDF', href: `/api/assets/${client.id}/plan/${data.asset.id}?book=${shown.book}` }, { label: 'Excel', href: `/api/assets/${client.id}/plan/${data.asset.id}?book=${shown.book}&format=xlsx` }]} />
      </div>
      <div className="border border-line rounded-lg overflow-hidden">
        <Table rows={shown.years} rowKey={(y) => y.year} columns={[
          { key: 'year', label: 'Jahr', sortable: false, render: (y) => <span title={y.method}>{y.name}</span> },
          { key: 'method', label: 'Methode', sortable: false, wide: true, className: 'text-muted' },
          { key: 'opening', label: 'Beginn', type: 'money', sortable: false, wide: true },
          { key: 'additions', label: 'Zugang', type: 'money', sortable: false, wide: true, render: (y) => <Money cents={y.additions} blankZero /> },
          ...(some('reduction') ? [{ key: 'reduction', label: 'Kürzung § 7g', type: 'money' as const, wide: true, sortable: false, render: (y: (typeof shown.years)[number]) => <Money cents={y.reduction} blankZero /> }] : []),
          { key: 'plan', label: 'Abschreibung', type: 'money', sortable: false },
          ...(some('special') ? [{ key: 'special', label: 'Sonder-AfA', type: 'money' as const, sortable: false, render: (y: (typeof shown.years)[number]) => <Money cents={y.special} blankZero /> }] : []),
          ...(some('down') || some('up') ? [{ key: 'down', label: shown.book === 'ifrs' ? 'Wertänderung' : 'Teilwert', type: 'money' as const, wide: true, sortable: false, render: (y: (typeof shown.years)[number]) => <Money cents={y.up - y.down} blankZero signed /> }] : []),
          ...(some('disposed') ? [{ key: 'disposed', label: 'Abgang', type: 'money' as const, sortable: false, render: (y: (typeof shown.years)[number]) => <Money cents={y.disposed} blankZero /> }] : []),
          { key: 'closing', label: 'Ende', type: 'money', sortable: false, className: 'font-medium' },
        ]} />
      </div>
      {shown.book === 'ifrs' && data.revaluations.length > 0 && (
        <div className="grid grid-cols-1 gap-2">
          <h3 className="font-semibold">Neubewertung</h3>
          <div className="border border-line rounded-lg overflow-hidden">
            <Table rows={data.revaluations} rowKey={(r) => r.date} columns={[
              { key: 'date', label: 'Stichtag', type: 'date', sortable: false },
              { key: 'equity', label: 'Direkt im Eigenkapital', type: 'money', sortable: false, render: (r) => <Money cents={r.equity} blankZero signed /> },
              { key: 'profit', label: 'Im Ergebnis', type: 'money', sortable: false, render: (r) => <Money cents={r.profit} blankZero signed /> },
              { key: 'surplus', label: 'Rücklage', type: 'money', sortable: false },
            ]} />
          </div>
          <p className="text-sm text-muted">Ein höherer Wert geht in die Neubewertungsrücklage, soweit er keinen früheren Verlust aufholt. Ein niedrigerer Wert verbraucht zuerst die Rücklage (IAS 16.39, 16.40).</p>
        </div>
      )}
    </div>
  )
}

function eventText(e: Detail['events'][number]): string {
  if (e.type === 'transfer' || e.type === 'complete') return `Konto ${e.data.from} nach ${e.data.to}`
  if (e.type === 'life') return [e.data.component, `noch ${e.data.monthsLeft} Monate`].filter(Boolean).join(', ')
  if (e.type === 'value') return `Wert ${formatEuro(e.data.value ?? 0)}`
  if (e.type === 'place') return [e.data.before?.location !== e.data.after?.location && `Standort ${e.data.after?.location ?? 'offen'}`, e.data.before?.cost1 !== e.data.after?.cost1 && `Kostenstelle ${e.data.after?.cost1 ?? 'keine'}`].filter(Boolean).join(', ')
  return e.amount ? formatEuro(e.amount) : ''
}
function History({ data, mayWrite }: { data: Detail; mayWrite: boolean }) {
  const client = useClient()
  const undo = api.assets.undoEvent.useMutation({ success: 'Vorgang zurückgenommen' })
  const bookNames = useBookNames()
  const last = Math.max(...data.events.map((e) => e.id))
  if (!data.events.length) return <p className="text-muted py-8 text-center">Seit der Anschaffung ist nichts passiert.</p>
  return (
    <ol className="grid">
      {data.events.toReversed().map((e) => (
        <li key={e.id} className="py-3 border-b border-line last:border-0">
          <div className="flex items-start gap-3">
            <span className="w-22 shrink-0 text-muted">{formatDate(e.date)}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium">{e.data.reserveId ? 'Übertragene stille Reserven' : e.type === 'value' && e.data.books?.includes('ifrs') ? (e.data.free ? 'Neubewertung' : 'Erzielbarer Betrag') : eventNames[e.type]} <span className="font-normal">{eventText(e)}</span>{e.data.books && <span className="ml-2"><Badge>{e.data.books.map((b) => bookNames[b]).join(', ')}</Badge></span>}</div>
              {e.note && <div className="text-muted">{e.note}</div>}
              {e.entries.length > 0 && <div className="mt-1"><Details label={`${e.entries.length === 1 ? 'Eine Buchung' : `${e.entries.length} Buchungen`}`}><Entries entries={e.entries} dense /></Details></div>}
            </div>
            {mayWrite && e.id === last && !e.data.copyOf && !e.data.reserveId && (
              <Button size="sm" look="quiet" icon={Undo2} busy={undo.isPending} disabled={e.entries.some((x) => x.locked)} title={e.entries.some((x) => x.locked) ? `Festgeschrieben im ${formatMonth(e.date)}` : undefined}
                onClick={async () => (await confirm({ title: 'Vorgang zurücknehmen?', text: 'Die Buchungen dazu werden gelöscht.', action: 'Zurücknehmen' })) && undo.mutate({ clientId: client.id, eventId: e.id })}>Zurücknehmen</Button>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}

function Files({ data, mayWrite }: { data: Detail; mayWrite: boolean }) {
  const client = useClient()
  const [busy, setBusy] = useState(false)
  const remove = api.assets.removeFile.useMutation({ success: 'Verknüpfung entfernt' })
  const { asset } = data
  const send = async (files: File[], picture: boolean) => {
    setBusy(true)
    await upload(`/assets/${client.id}/${asset.id}/files`, files, picture ? { picture: '1' } : {}).then(() => toast('Gespeichert'), (e: Error) => toast(e.message, 'bad'))
    setBusy(false)
    void queryClient.invalidateQueries()
  }
  return (
    <div className="grid grid-cols-1 gap-4">
      {data.files.map((f) => (
        <div key={f.id} className="flex items-center gap-3">
          <FileText size={18} className="text-faint shrink-0" />
          <a className="flex-1 truncate text-accent" href={documentUrl(client.id, f.id)} target="_blank" rel="noreferrer">{f.name}</a>
          {mayWrite && <Button size="sm" look="quiet" onClick={() => remove.mutate({ clientId: client.id, id: asset.id, documentId: f.id })}>Entfernen</Button>}
        </div>
      ))}
      {asset.pictureId && (
        <div className="flex items-end gap-3">
          <img src={documentUrl(client.id, asset.pictureId)} alt={asset.name} className="max-h-64 rounded-lg border border-line" />
          {mayWrite && <Button size="sm" look="quiet" onClick={() => remove.mutate({ clientId: client.id, id: asset.id, documentId: asset.pictureId! })}>Bild entfernen</Button>}
        </div>
      )}
      {mayWrite && (
        <div className="grid sm:grid-cols-2 gap-3">
          <DropZone compact busy={busy} accept="application/pdf,image/*" onFiles={(f) => void send(f, false)}>Rechnung oder Vertrag hinzufügen</DropZone>
          <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong text-muted py-3 hover:bg-hover cursor-pointer">
            <Camera size={16} /> Bild aufnehmen oder wählen
            <input type="file" hidden accept="image/*" capture="environment" onChange={(e) => (e.target.files?.length && void send([...e.target.files], true), (e.target.value = ''))} />
          </label>
        </div>
      )}
    </div>
  )
}
