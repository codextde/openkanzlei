import { useState } from 'react'
import { FileStack } from 'lucide-react'
import { useLocation } from 'wouter'
import { addMonths, formatMonth, today } from '~/core/dates.ts'
import type { ReportKind } from '~/server/modules/reports/print.ts'
import { api, documentUrl, fileUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, type Column, cx, Dialog, Empty, Field, Output, SearchInput, Segmented, Select, Spacer, Table, TextArea, Toolbar } from '../../kit/index.ts'
import { deviation, percentText } from './parts.tsx'

type Row = Out<'reports', 'firmFigures'>[number]
const downloads: Partial<Record<ReportKind, string>> = { bwa: 'BWA', bwaCompare: 'BWA mit Vorjahr', bwaMonths: 'BWA, Entwicklung', trial: 'Summen und Salden', openItems: 'Offene Posten', ratios: 'Kennzahlen', statement: 'Bilanz und GuV' }

/** Figures of every client for one month, and reports for many of them at once. */
export function FirmFigures() {
  const mayWrite = useCan('rewe:write')
  const [, navigate] = useLocation()
  const months = Array.from({ length: 24 }, (_, i) => addMonths(`${today().slice(0, 7)}-01`, -i).slice(0, 7))
  const [month, setMonth] = useState(months[1]!)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [making, setMaking] = useState(false)
  const { data, error } = api.reports.firmFigures.use({ month })
  const text = search.trim().toLowerCase()
  const rows = data?.filter((r) => !text || r.name.toLowerCase().includes(text) || String(r.number).startsWith(text))
  const change = (now: number, before: number) => {
    const d = deviation(now, before)
    return d === null ? null : <span className={cx(d >= 0 ? 'text-good' : 'text-bad')}>{d > 0 ? '+' : ''}{percentText(d)} %</span>
  }
  const columns: Column<Row>[] = [
    { key: 'number', label: 'Nummer', width: 90, className: 'text-muted' },
    { key: 'name', label: 'Mandant', render: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'turnover', label: 'Umsatz Monat', type: 'money', wide: true },
    { key: 'result', label: 'Ergebnis Monat', type: 'money' },
    { key: 'yearTurnover', label: 'Umsatz Jahr', type: 'money', wide: true },
    { key: 'turnoverChange', label: 'zum Vorjahr', type: 'number', wide: true, value: (r) => deviation(r.yearTurnover, r.previousTurnover), render: (r) => change(r.yearTurnover, r.previousTurnover) },
    { key: 'yearResult', label: 'Ergebnis Jahr', type: 'money', wide: true },
    { key: 'run', label: 'Monatsbericht', value: (r) => (r.run ? 1 : 0), render: (r) => (!r.hasYear ? <Badge>kein Wirtschaftsjahr</Badge> : !r.run ? <span className="text-faint">offen</span> : <a href={documentUrl(r.id, r.run.documentId)} target="_blank" rel="noreferrer"><Badge tone="good">{r.run.sentAt ? 'gesendet' : r.run.publishedAt ? 'im Portal' : 'abgelegt'}</Badge></a>) },
  ]
  const ids = [...selected].join(',')
  return (
    <>
      <Toolbar>
        <div className="w-48"><Select aria-label="Monat" value={month} onChange={(m) => (setMonth(m), setSelected(new Set()))} options={months.map((m) => ({ value: m, label: formatMonth(m) }))} /></div>
        <SearchInput value={search} onChange={setSearch} placeholder="Mandant oder Nummer" />
        <Spacer />
        <span className="text-muted max-md:hidden">{selected.size === 0 ? 'Mandanten ankreuzen' : `${selected.size} ausgewählt`}</span>
        <Output disabled={selected.size === 0} files={Object.entries(downloads).map(([kind, label]) => ({ label, href: fileUrl(`reports/many?kind=${kind}&month=${month}&ids=${ids}`) }))} />
        {mayWrite && <Button look="primary" icon={FileStack} disabled={selected.size === 0} onClick={() => setMaking(true)}>Monatsberichte erstellen</Button>}
      </Toolbar>
      <Card flush className="overflow-hidden">
        {error ? <Empty title={error.message} /> : <Table rows={rows} columns={columns} rowKey={(r) => r.id} onRow={(r) => navigate(`/m/${r.id}/bwa`)} selection={{ selected, onChange: setSelected, disabled: (r) => !r.hasYear }} height="max(360px, calc(100dvh - 220px))" empty={<Empty title="Keine Mandanten gefunden" />} />}
      </Card>
      {making && <MakeMany month={month} clientIds={[...selected].map(Number)} names={new Map(data?.map((r) => [r.id, r.name]))} onClose={() => setMaking(false)} onDone={() => setSelected(new Set())} />}
    </>
  )
}

const ways = { portal: 'Ins Portal stellen', file: 'Nur ablegen', mail: 'Per E-Mail' } as const
function MakeMany({ month, clientIds, names, onClose, onDone }: { month: string; clientIds: number[]; names: Map<number, string>; onClose: () => void; onDone: () => void }) {
  const [deliver, setDeliver] = useState<keyof typeof ways>('portal')
  const [comment, setComment] = useState('')
  const create = api.reports.createMany.useMutation({ onSuccess: onDone })
  const done = create.data
  const failed = done?.filter((r) => r.error) ?? []
  return (
    <Dialog open onClose={onClose} title={`Monatsberichte ${formatMonth(month)}`} hint={`${clientIds.length === 1 ? 'Ein Mandant' : `${clientIds.length} Mandanten`}, jeder mit seiner Auswahl an Berichten`}
      footer={done ? <Button look="primary" onClick={onClose}>Schließen</Button> : <><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={create.isPending} onClick={() => create.mutate({ clientIds, month, deliver, comment: comment || null })}>Berichte erstellen</Button></>}>
      {done ? (
        <div className="grid gap-3">
          {done.length > failed.length && <Callout tone="good">{done.length - failed.length === 1 ? 'Ein Bericht ist fertig.' : `${done.length - failed.length} Berichte sind fertig.`}</Callout>}
          {failed.length > 0 && <Callout tone="bad" title="Das hat nicht geklappt">{failed.map((f) => <div key={f.clientId}>{names.get(f.clientId) ?? 'Ein Mandant'}: {f.error}</div>)}</Callout>}
        </div>
      ) : (
        <div className="grid gap-4">
          <div>
            <div className="text-sm font-medium text-muted mb-1">Übergabe</div>
            <Segmented label="Übergabe" value={deliver} onChange={setDeliver} items={Object.entries(ways).map(([value, label]) => ({ value: value as keyof typeof ways, label }))} />
          </div>
          <Field label="Anmerkung für alle" hint="Steht auf der ersten Seite jedes Berichts."><TextArea value={comment} onChange={setComment} /></Field>
        </div>
      )}
    </Dialog>
  )
}
