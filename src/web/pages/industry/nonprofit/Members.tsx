import { useState } from 'react'
import { Plus, Upload, Users } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Card, Empty, Money, SearchInput, Segmented, Select, Shares, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import { Dues } from './Dues.tsx'
import { ImportDialog, MemberDialog } from './MemberDialogs.tsx'
import { Tools } from './shared.tsx'

export type MemberData = Out<'industry', 'npMembers'>
export type MemberRow = MemberData['rows'][number]

/** Members, what they pay, and the runs that collect it. */
export default function Members() {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.npMembers.use({ clientId })
  const [view, setView] = useState<'members' | 'dues'>('members')
  const [which, setWhich] = useState<'active' | 'left' | 'all'>('active')
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState('')
  const [editing, setEditing] = useState<MemberRow | 'new' | null>(null)
  const [importing, setImporting] = useState(false)
  if (!data) return <Spinner />
  const fees = new Map(data.fees.map((f) => [f.id, f.name]))
  const groups = [...new Set(data.rows.flatMap((r) => (r.groupName ? [r.groupName] : [])))].sort((a, b) => a.localeCompare(b, 'de'))
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = data.rows.filter((r) => (which === 'all' || r.active === (which === 'active')) && (!group || r.groupName === group) && words.every((w) => `${r.nr} ${r.name} ${r.city ?? ''} ${r.groupName ?? ''}`.toLowerCase().includes(w)))
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Mitglied aufnehmen</Button>
  const read = mayWrite && <Button icon={Upload} onClick={() => setImporting(true)}>Liste einlesen</Button>
  const tabs = <Segmented label="Ansicht" value={view} onChange={setView} items={[{ value: 'members', label: 'Mitglieder' }, { value: 'dues', label: 'Beiträge' }]} />
  return (
    <>
      {view === 'dues' ? <Dues data={data} tabs={tabs} /> : (
        <>
          <Toolbar>{tabs}<Spacer /><Tools report="mitglieder" />{data.rows.length > 0 && <>{read}{add}</>}</Toolbar>
          {data.rows.length > 0 && (
            <Stats>
              <Stat label="Mitglieder heute" value={data.count} delta={`bis 18 Jahre: ${data.rows.filter((r) => r.active && r.age !== null && r.age <= 18).length}`} />
              <Stat label={`Eintritte ${data.day.slice(0, 4)}`} value={data.joined} />
              <Stat label={`Austritte ${data.day.slice(0, 4)}`} value={data.left} />
              <Stat label="Offene Beiträge" value={formatEuro(sum(data.rows.map((r) => r.open)))} delta={`${data.rows.filter((r) => r.open > 0).length} Mitglieder`} href={`/m/${clientId}/op`} />
            </Stats>
          )}
          <div className="grid gap-4 items-start lg:grid-cols-[minmax(0,1fr)_260px]">
            <Card flush>
              {data.rows.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                  <SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer oder Ort" className="sm:max-w-60" />
                  <Segmented label="Mitgliedschaft" value={which} onChange={setWhich} items={[{ value: 'active', label: 'Aktuell' }, { value: 'left', label: 'Nicht aktiv' }, { value: 'all', label: 'Alle' }]} />
                  {groups.length > 0 && <div className="w-44"><Select aria-label="Abteilung" value={group} onChange={setGroup} options={[{ value: '', label: 'Alle Abteilungen' }, ...groups.map((g) => ({ value: g, label: g }))]} /></div>}
                </div>
              )}
              <Table<MemberRow>
                rows={rows} rowKey={(r) => r.id} onRow={mayWrite ? setEditing : undefined} height={620} sort={{ key: 'name' }}
                empty={data.rows.length ? <Empty title="Niemand gefunden">Ändern Sie die Suche oder die Auswahl darüber.</Empty> : <Empty icon={Users} title="Noch keine Mitglieder" action={<>{read}{add}</>}>Lesen Sie die Liste aus dem bisherigen Programm als CSV-Datei ein, oder nehmen Sie das erste Mitglied von Hand auf.</Empty>}
                columns={[
                  { key: 'nr', label: 'Nr.', width: 60, wide: true },
                  { key: 'name', label: 'Name', render: (r) => <span className="block py-1">{r.name}<span className="block text-sm text-muted">{[r.groupName, r.age === null ? null : `${r.age} Jahre`].filter(Boolean).join(', ')}</span></span> },
                  { key: 'joined', label: 'Eintritt', type: 'date', wide: true, render: (r) => <span className="inline-flex items-center gap-2">{formatDate(r.joined)}{r.left && <Badge>bis {formatDate(r.left)}</Badge>}</span> },
                  { key: 'fee', label: 'Beitrag', wide: true, value: (r) => (r.feeId ? fees.get(r.feeId) : 'Keiner'), render: (r) => <span className="block py-1">{r.feeId ? fees.get(r.feeId) : <span className="text-warn">Keiner</span>}{r.payer && <span className="block text-sm text-muted">zahlt {r.payer}</span>}</span> },
                  { key: 'mandate', label: 'Zahlung', wide: true, value: (r) => (r.payerId ? '' : r.iban && r.mandateDate ? 'Lastschrift' : 'Überweisung') },
                  { key: 'open', label: 'Offen', type: 'money', render: (r) => <Money cents={r.open} blankZero className={r.open > 0 ? 'text-warn' : undefined} /> },
                ]}
              />
            </Card>
            {data.count > 0 && (
              <Card title="Altersgruppen">
                <Shares items={data.ages.map((a) => ({ label: a.label, value: a.count }))} format={String} />
                <p className="mt-3 text-sm text-muted">Für die Bestandsmeldung an den Verband, auch in der Excel-Datei.{data.unknownAge > 0 && ` Bei ${data.unknownAge} fehlt das Geburtsdatum.`}</p>
              </Card>
            )}
          </div>
        </>
      )}
      {editing && <MemberDialog member={editing === 'new' ? null : editing} data={data} onClose={() => setEditing(null)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </>
  )
}
