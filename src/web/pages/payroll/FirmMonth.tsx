import { useState } from 'react'
import { useLocation } from 'wouter'
import { Banknote, ChevronLeft, ChevronRight } from 'lucide-react'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, Empty, Page, SearchInput, Segmented, Spacer, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { nextMonth, plural } from './parts.tsx'

type Row = Out<'payroll', 'firmMonth'>[number]
const status = (r: Row) => (r.behind ? { rank: 0, tone: 'bad', text: 'Vormonat offen' } : r.status === 'locked' ? { rank: 4, tone: 'good', text: r.corrected ? 'festgeschrieben, korrigiert' : 'festgeschrieben' } : r.status === 'approved' ? { rank: 3, tone: 'accent', text: 'freigegeben' } : r.stops ? { rank: 1, tone: 'warn', text: plural(r.stops, 'Angabe fehlt', 'Angaben fehlen') } : { rank: 2, tone: 'plain', text: 'offen' }) as { rank: number; tone: 'bad' | 'good' | 'accent' | 'warn' | 'plain'; text: string }

/** One month for all clients of the firm. */
export default function FirmMonth() {
  const [month, setMonth] = useState(today().slice(0, 7))
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'all' | 'open'>('all')
  const [, navigate] = useLocation()
  const { data } = api.payroll.firmMonth.use({ month })
  const rows = data?.filter((r) => (view === 'all' || r.status !== 'locked' || r.statements.sent < r.statements.all || r.notices > 0) && `${r.number} ${r.name}`.toLowerCase().includes(search.toLowerCase()))
  const open = (r: Row, path = '/lohn') => {
    // The client's pages read the month from here.
    sessionStorage.setItem(`period:${r.id}`, JSON.stringify({ month }))
    navigate(`/m/${r.id}${path}`)
  }
  const due = data?.[0]?.statementDue
  return (
    <Page title="Lohn aller Mandanten" hint={formatMonth(month)} actions={<div className="flex gap-1"><Button icon={ChevronLeft} aria-label="Vorheriger Monat" onClick={() => setMonth(nextMonth(month, -1))} /><Button onClick={() => setMonth(today().slice(0, 7))}>Dieser Monat</Button><Button icon={ChevronRight} aria-label="Nächster Monat" onClick={() => setMonth(nextMonth(month))} /></div>}>
      {data && data.length > 0 && (
        <Stats>
          <Stat label="Festgeschrieben" value={`${data.filter((r) => r.status === 'locked').length} von ${data.length}`} /><Stat label="Abrechnungen" value={data.reduce((n, r) => n + r.people, 0).toLocaleString('de-DE')} />
          <Stat label="Beitragsnachweise" value={`${data.reduce((n, r) => n + r.statements.sent, 0)} von ${data.reduce((n, r) => n + r.statements.all, 0)}`} delta={due && `bis ${formatDate(due)}`} /><Stat label="Offene SV-Meldungen" value={data.reduce((n, r) => n + r.notices, 0)} />
        </Stats>
      )}
      <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Mandant" /><Spacer /><Segmented value={view} onChange={setView} label="Auswahl" items={[{ value: 'all', label: 'Alle' }, { value: 'open', label: 'Noch zu tun' }]} /></Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => open(r)} empty={<Empty icon={Banknote} title={data?.length ? 'Alles erledigt' : 'Kein Mandant mit Lohn'}>{data?.length ? 'In diesem Monat ist nichts mehr offen.' : 'Sobald ein Mandant Mitarbeiter hat, erscheint er hier.'}</Empty>} columns={[
          { key: 'number', label: 'Nr.', width: 80 }, { key: 'name', label: 'Mandant' }, { key: 'people', label: 'Personen', type: 'number', width: 90, wide: true }, { key: 'status', label: 'Abrechnung', width: 190, value: (r) => status(r).rank, render: (r) => <Badge tone={status(r).tone}>{status(r).text}</Badge> },
          { key: 'gross', label: 'Brutto', type: 'money', width: 120, total: true, wide: true },
          { key: 'statements', label: 'Beitragsnachweise', width: 140, wide: true, value: (r) => r.statements.sent - r.statements.all, render: (r) => <Badge tone={r.statements.sent >= r.statements.all ? 'good' : 'warn'}>{r.statements.sent} von {r.statements.all}</Badge> },
          { key: 'tax', label: 'Lohnsteuer', width: 130, wide: true, value: (r) => r.tax ?? '', render: (r) => (r.tax === null ? '' : ['accepted', 'manual'].includes(r.tax) ? <Badge tone="good">abgegeben</Badge> : <Badge tone="warn">{r.tax === 'open' ? 'offen' : 'in Arbeit'}</Badge>) },
          { key: 'notices', label: 'SV-Meldungen', width: 120, wide: true, value: (r) => r.notices, render: (r) => (r.notices ? <button type="button" className="text-accent hover:underline" onClick={() => open(r, '/lohn-meldungen?ansicht=meldungen')}>{r.notices} offen</button> : <span className="text-muted">keine</span>) },
        ]} />
      </Card>
    </Page>
  )
}
