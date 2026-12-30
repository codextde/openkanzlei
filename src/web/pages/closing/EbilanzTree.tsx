import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, Checkbox, cx, Dialog, Empty, Money, SearchInput, Segmented, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import type { EbilanzData } from './Ebilanz.tsx'
import { useYear } from './parts.tsx'

/** The report as a person reads it. */
export function Tree() {
  const { key } = useYear()
  const { data } = api.closing.ebilanzTree.use(key)
  const [part, setPart] = useState<string>('bs')
  const [accounts, setAccounts] = useState(false)
  const [empty, setEmpty] = useState(false)
  if (!data) return <Spinner />
  const parts = [...new Set(data.rows.map((r) => r.statement))]
  const rows = data.rows.filter((r) => r.statement === part && (empty || r.amount !== null))
  return (
    <>
      <Toolbar><Segmented label="Teil" value={part} onChange={setPart} items={parts.map((value) => ({ value, label: data.names[value] ?? value }))} /><Spacer /><Checkbox checked={accounts} onChange={setAccounts} label="Konten" /><Checkbox checked={empty} onChange={setEmpty} label="Pflichtfelder ohne Wert" /></Toolbar>
      <Card flush>
        <table className="w-full tabular-nums"><tbody>
          {rows.map((r) => (
            <Row key={r.id} row={r} accounts={accounts} />
          ))}
        </tbody></table>
      </Card>
    </>
  )
}
const Row = ({ row: r, accounts }: { row: Out<'closing', 'ebilanzTree'>['rows'][number]; accounts: boolean }) => (
  <>
    <tr title={r.id} className={cx('border-b border-line last:border-0', r.sum && 'font-semibold')}><td className="py-1.5 pr-3" style={{ paddingLeft: 16 + Math.min(r.depth, 7) * 16 }}>{r.label}</td><td className="py-1.5 px-4 text-right whitespace-nowrap">{r.amount === null ? <span className="text-faint font-normal">ohne Wert</span> : <Money cents={r.amount} />}</td></tr>
    {accounts && r.accounts.map((a) => <tr key={`${a.nr}${a.name}`} className="border-b border-line text-sm text-muted"><td className="py-1" style={{ paddingLeft: 32 + Math.min(r.depth, 7) * 16 }}>{a.nr} {a.name}</td><td className="py-1 px-4 text-right"><Money cents={a.amount} /></td></tr>)}
  </>
)

type Placement = NonNullable<EbilanzData['report']>['placements'][number]
const sources = { exception: { label: 'von Hand', tone: 'accent' }, rule: { label: 'automatisch', tone: 'plain' }, wide: { label: 'nur grob', tone: 'warn' }, none: { label: 'fehlt', tone: 'bad' } } as const

export function Mapping({ data }: { data: EbilanzData }) {
  const { mayWork } = useYear()
  const [filter, setFilter] = useState<'all' | 'check' | 'exception'>('all')
  const [current, setCurrent] = useState<Placement | null>(null)
  const list = data.report!.placements
  const rows = list.filter((p) => filter === 'all' || (filter === 'check' ? p.source === 'wide' || p.source === 'none' : p.source === 'exception'))
  return (
    <>
      <Toolbar><Segmented label="Anzeige" value={filter} onChange={setFilter} items={[{ value: 'all', label: `Alle ${list.length}` }, { value: 'check', label: 'Zu prüfen' }, { value: 'exception', label: 'Ausnahmen' }]} /></Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(p) => p.nr} onRow={mayWork ? setCurrent : undefined} empty={<Empty title={filter === 'check' ? 'Alle Konten sind eindeutig zugeordnet' : 'Keine Ausnahme'} />} columns={[
          { key: 'nr', label: 'Konto', width: 80 }, { key: 'name', label: 'Bezeichnung' }, { key: 'label', label: 'Position der Taxonomie', render: (p) => p.label ?? <span className="text-bad">keine</span> }, { key: 'source', label: 'Zuordnung', width: 116, wide: true, render: (p) => <Badge tone={sources[p.source].tone}>{sources[p.source].label}</Badge> },
          { key: 'amount', label: 'Saldo', type: 'money', width: 130 },
        ]} />
      </Card>
      {current && <Choose placement={current} onClose={() => setCurrent(null)} />}
    </>
  )
}

function Choose({ placement: p, onClose }: { placement: Placement; onClose: () => void }) {
  const { key } = useYear()
  const [query, setQuery] = useState('')
  const { data } = api.closing.ebilanzTargets.use({ ...key, query })
  const save = api.closing.saveMapping.useMutation({ success: 'Zugeordnet, gilt für alle Jahre dieses Mandanten', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} size="lg" title={`${p.nr} ${p.name}`} hint={p.label ? `Jetzt: ${p.label}` : 'Noch ohne Position'} footer={<>{p.source === 'exception' && <Button className="mr-auto" busy={save.isPending} onClick={() => save.mutate({ ...key, account: p.nr, element: null })}>Automatisch zuordnen</Button>}<Button onClick={onClose}>Schließen</Button></>}>
      <SearchInput value={query} onChange={setQuery} placeholder="Position suchen" />
      <ul className="mt-3 border border-line rounded-lg max-h-[46dvh] overflow-y-auto">
        {data?.map((t) => (
          <li key={t.id} className="border-b border-line last:border-0"><button type="button" className={cx('w-full text-left px-3 py-2 hover:bg-hover', t.id === p.element && 'bg-hover')} onClick={() => save.mutate({ ...key, account: p.nr, element: t.id })}>{t.label}<span className="block text-sm text-muted">{t.path}</span></button></li>
        ))}
        {data?.length === 0 && <li className="px-3 py-4 text-muted">Nichts gefunden. Zulässig sind nur Positionen für die Rechtsform dieses Mandanten.</li>}
      </ul>
    </Dialog>
  )
}
