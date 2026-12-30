import { useState } from 'react'
import { CheckCircle2, Undo2 } from 'lucide-react'
import { endOfMonth, formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Empty, Money, Segmented, Select, Spacer, Spinner, Split, Table, Toolbar } from '../../kit/index.ts'
import { AssetsFrame, Entries } from './parts.tsx'

type Item = Out<'assets', 'due'>['items'][number]
type RunRow = Out<'assets', 'due'>['runs'][number]
const kindNames: Record<Item['kind'], string> = { plan: 'Abschreibung', special: 'Sonderabschreibung', reduction: 'Kürzung nach § 7g Abs. 2', down: 'Abschreibung auf den Teilwert', up: 'Zuschreibung', grant: 'Auflösung Sonderposten', lease: 'Leasingsonderzahlung', disagio: 'Disagio' }

export default function Runs() {
  const client = useClient()
  const { year, month, months: periodMonths, to: periodEnd } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const months = periodMonths.map((m) => endOfMonth(`${m}-01`))
  const now = endOfMonth(today())
  const [mode, setMode] = useState<'month' | 'year'>('month')
  const [picked, setPicked] = useState<string | null>(null)
  const [i, set] = useState({ perAsset: false, eachMonth: false })
  const to = picked && months.includes(picked) ? picked : month ? endOfMonth(periodEnd) : now < year.end && now >= year.start ? now : year.end
  const input = { clientId: client.id, fiscalYearId: year.id, to, mode, perAsset: i.perAsset, eachMonth: mode === 'month' && i.eachMonth }
  const { data } = api.assets.due.use(input)
  const book = api.assets.book.useMutation({ success: (r) => `${r.entries === 1 ? 'Eine Buchung' : `${r.entries} Buchungen`} über ${formatEuro(r.total)}` })
  const undo = api.assets.undoRun.useMutation({ success: 'Lauf zurückgenommen' })
  const takeBack = async (r: RunRow) => {
    const text = r.mode === 'adopted' ? 'Die Buchung von Hand bleibt stehen, sie gehört dann wieder zu keiner Anlage.' : `${r.entries === 1 ? 'Eine Buchung wird' : `${r.entries} Buchungen werden`} gelöscht.`
    if (await confirm({ title: `Lauf bis ${formatDate(r.to)} zurücknehmen?`, text, action: 'Zurücknehmen' })) undo.mutate({ clientId: client.id, id: r.id })
  }
  return (
    <AssetsFrame actions={mayWrite && data && data.items.length > 0 && !data.closed && <Button look="primary" busy={book.isPending} onClick={() => book.mutate(input)}>{`${formatEuro(data.total)} buchen`}</Button>}>
      <Toolbar>
        <Segmented value={mode} onChange={setMode} label="Lauf" items={[{ value: 'month', label: 'Bis zum Monat' }, { value: 'year', label: `Jahr ${year.name}` }]} />
        {mode === 'month' && <Select className="w-auto!" aria-label="Bis Monat" value={to} onChange={setPicked} options={months.map((m) => ({ value: m, label: formatMonth(m) }))} />}
        <Spacer />
        <div className="flex flex-wrap gap-x-5">
          <Checkbox checked={i.perAsset} onChange={(perAsset) => set({ ...i, perAsset })} label="Je Anlage buchen" />
          {mode === 'month' && <Checkbox checked={i.eachMonth} onChange={(eachMonth) => set({ ...i, eachMonth })} label="Jeden offenen Monat einzeln" />}
        </div>
      </Toolbar>
      {!data ? <Spinner /> : (
        <Split wide side={
          <>
            <Card title="Buchungen">
              {data.entries.length ? <div className="max-h-[420px] overflow-y-auto -my-1"><Entries entries={data.entries} /></div> : <p className="text-muted">{data.closed ? 'Das Jahr ist abgeschlossen.' : 'Es ist nichts zu buchen.'}</p>}
            </Card>
            <Card title={`Läufe ${year.name}`}>
              {data.runs.length === 0 ? <p className="text-muted">Noch kein Lauf in diesem Jahr.</p> : (
                <ul className="grid gap-2.5">
                  {data.runs.map((r) => (
                    <li key={r.id} className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">bis {formatDate(r.to)} {r.mode === 'adopted' && <Badge>von Hand gebucht</Badge>}{r.mode === 'year' && <Badge>Jahreslauf</Badge>}</div>
                        <div className="text-sm text-muted"><Money cents={r.total} euro /> · {r.entries === 1 ? 'eine Buchung' : `${r.entries} Buchungen`}{r.locked > 0 && ' · festgeschrieben'}</div>
                      </div>
                      {mayWrite && r.locked === 0 && !data.closed && <Button size="sm" look="quiet" icon={Undo2} aria-label={`Lauf bis ${formatDate(r.to)} zurücknehmen`} title="Zurücknehmen" onClick={() => void takeBack(r)} />}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        }>
          {data.closed && <Callout tone="plain" title={`Das Jahr ${year.name} ist abgeschlossen.`}>Abschreibungen lassen sich nicht mehr buchen.</Callout>}
          <Card flush title={`Offen bis ${formatDate(data.to)}`}>
            <Table<Item> rows={data.items} rowKey={(d) => `${d.source}${d.refId}${d.kind}${d.book}${d.cost1 ?? ''}`} empty={<Empty icon={CheckCircle2} title="Alles gebucht">Bis {formatDate(data.to)} ist jede Abschreibung in der Buchführung.</Empty>} columns={[
              { key: 'number', label: 'Nr.', width: 70, wide: true },
              { key: 'name', label: 'Bezeichnung', render: (d) => <div className="py-1.5 min-w-36"><div className="font-medium">{d.name}</div>{(d.kind !== 'plan' || d.book !== 'all') && <div className="text-sm text-muted flex flex-wrap gap-x-2">{kindNames[d.kind]}{d.book !== 'all' && <Badge tone="accent">{d.book === 'tax' ? 'nur Steuerbilanz' : 'nur Kostenrechnung'}</Badge>}</div>}</div> },
              { key: 'debit', label: 'Soll und Haben', wide: true, sortable: false, render: (d) => <span className="block py-1.5 whitespace-nowrap">{d.debit} <span className="text-faint">an</span> {d.credit}{d.cost1 && <span className="block text-sm text-muted">Kost. {d.cost1}</span>}</span> },
              { key: 'amount', label: 'Betrag', type: 'money', value: (d) => (d.kind === 'up' || d.kind === 'grant' ? -d.amount : d.amount), total: true },
            ]} />
          </Card>
        </Split>
      )}
    </AssetsFrame>
  )
}
