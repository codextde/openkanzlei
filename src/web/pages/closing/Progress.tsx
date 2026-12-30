import { useMemo, useState } from 'react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Card, cx, Empty, Page, Progress as Bar, SearchInput, Segmented, Select, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'

type Row = Out<'closing', 'progress'>[number]
const filings: Record<string, string> = { draft: 'vorbereitet', checked: 'geprüft', approved: 'freigegeben', sent: 'gesendet', accepted: 'angenommen', manual: 'übermittelt', failed: 'zurückgewiesen' }
const stage = (r: Row) => (r.closed ? 'closed' : r.version || r.approval ? 'client' : r.progress.done > 0 ? 'work' : 'open')

/** Annual accounts of all clients at a glance. */
export default function Progress() {
  const now = Number(today().slice(0, 4))
  const [year, setYear] = useState(now - 1)
  const [filter, setFilter] = useState<'all' | 'open' | 'late'>('all')
  const [search, setSearch] = useState('')
  const [, go] = useLocation()
  const { data, error } = api.closing.progress.use({ year })
  const rows = useMemo(() => (data ?? []).filter((r) => r.name.toLowerCase().includes(search.toLowerCase()) && (filter === 'all' || (filter === 'open' ? !r.closed : !r.closed && r.due !== null && r.due < today()))), [data, search, filter])
  if (error) return <Page title="Jahresabschlüsse"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  const count = (s: ReturnType<typeof stage>) => data.filter((r) => stage(r) === s).length
  const open = (r: Row) => {
    const at = `period:${r.clientId}`
    sessionStorage.setItem(at, JSON.stringify({ ...JSON.parse(sessionStorage.getItem(at) ?? '{}'), yearId: r.fiscalYearId, month: null }))
    go(`/m/${r.clientId}/abschluss`)
  }
  return (
    <Page title="Jahresabschlüsse">
      <Stats><Stat label="Noch nicht begonnen" value={count('open')} /><Stat label="In Arbeit" value={count('work')} /><Stat label="Fassung erstellt" value={count('client')} /><Stat label="Abgeschlossen" value={count('closed')} tone="good" /></Stats>
      <Toolbar>
        <Select aria-label="Jahr" className="w-24!" value={year} onChange={setYear} options={[now, now - 1, now - 2, now - 3].map((y) => ({ value: y, label: String(y) }))} />
        <Segmented label="Anzeige" value={filter} onChange={setFilter} items={[{ value: 'all', label: 'Alle' }, { value: 'open', label: 'Offen' }, { value: 'late', label: 'Überfällig' }]} />
        <Spacer /><SearchInput value={search} onChange={setSearch} placeholder="Mandant" />
      </Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(r) => r.clientId} onRow={open} empty={<Empty title="Kein Mandant in dieser Auswahl" />} columns={[
          { key: 'name', label: 'Mandant', render: (r) => <>{r.name} {!r.books && <Badge>EÜR</Badge>}</> },
          { key: 'progress', label: 'Fortschritt', width: 170, value: (r) => (r.progress.total ? r.progress.done / r.progress.total : 0), render: (r) => <span className="flex items-center gap-2"><span className="flex-1"><Bar tone="good" value={r.progress.total ? r.progress.done / r.progress.total : 0} /></span><span className="text-sm text-muted w-12 text-right">{r.progress.done}/{r.progress.total}</span></span> },
          { key: 'points', label: 'Offene Punkte', type: 'number', width: 120, wide: true, render: (r) => (r.points ? <Badge tone="warn">{r.points}</Badge> : null) },
          { key: 'due', label: 'Frist', type: 'date', width: 110, wide: true, render: (r) => !r.closed && r.due && <span className={cx(r.due < today() && 'text-bad')}>{formatDate(r.due)}</span> },
          { key: 'filing', label: 'E-Bilanz, EÜR', width: 130, wide: true, render: (r) => (r.filing ? <Badge tone={['accepted', 'manual', 'sent'].includes(r.filing) ? 'good' : r.filing === 'failed' ? 'bad' : 'accent'}>{filings[r.filing]}</Badge> : null) },
          { key: 'published', label: 'Offengelegt', width: 120, type: 'date', wide: true },
          { key: 'status', label: 'Stand', width: 140, value: (r) => stage(r), render: (r) => (r.closed ? <Badge tone="good">abgeschlossen</Badge> : r.approval === 'approved' ? <Badge tone="good">freigegeben</Badge> : r.approval === 'open' ? <Badge tone="accent">beim Mandanten</Badge> : r.version ? <Badge tone="accent">Fassung {r.version}</Badge> : r.progress.done ? <Badge>in Arbeit</Badge> : null) },
        ]} />
      </Card>
    </Page>
  )
}
