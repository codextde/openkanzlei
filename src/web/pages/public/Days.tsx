import { CalendarCheck, FileText } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Empty, Field, MoneyInput, Spacer, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { CashOnly, FormDialog, hasRole, type TownScope } from './shared.tsx'

type DayAccount = Out<'public', 'day'>['accounts'][number]
type Closed = Out<'public', 'days'>[number]
export function Days({ clientId, day, info }: TownScope) {
  const [date, setDate] = useState<string | null>(day)
  const [actual, setActual] = useState<Record<string, number | null>>({})
  const [note, setNote] = useState('')
  const [reopening, setReopening] = useState(false)
  const [reason, setReason] = useState('')
  const { data, error } = api.public.day.use(date ? { clientId, date } : false)
  const { data: closed } = api.public.days.use({ clientId })
  const role = useCan('bank:write') && hasRole(info, 'cash')
  const mayReopen = useCan('bank:commit') && hasRole(info, 'cash')
  const close = api.public.closeDay.useMutation({ success: 'Tag abgeschlossen', onSuccess: () => { setActual({}); setNote('') } })
  const reopen = api.public.reopenDay.useMutation({ success: 'Tag wieder geöffnet', onSuccess: () => setReopening(false) })
  const done = Boolean(date && data?.lastClosed && date <= data.lastClosed)
  const accounts = data?.accounts ?? []
  const difference = accounts.reduce((n, a) => n + ((actual[a.account] ?? a.closing) - a.closing), 0)
  const complete = accounts.length > 0 && accounts.every((a) => actual[a.account] !== undefined && actual[a.account] !== null)
  return (
    <>
      <CashOnly info={info} />
      <Toolbar><div className="w-40"><DateInput value={date} onChange={(d) => { setDate(d); setActual({}) }} /></div><span className="text-muted">{data?.lastClosed ? `Zuletzt abgeschlossen: ${formatDate(data.lastClosed)}` : 'Noch kein Tag abgeschlossen'}</span></Toolbar>
      {error && <Callout tone="warn">{error.message}</Callout>}
      {done ? <Callout tone="good" title={`Der ${formatDate(date)} ist abgeschlossen`}>Bis zum {formatDate(data!.lastClosed)} lässt sich auf den Zahlungsmitteln nichts mehr buchen.</Callout> : data && (
        <Card title={`Abschluss für ${data.from === date ? formatDate(date) : `${formatDate(data.from)} bis ${formatDate(date)}`}`} flush>
          <Table<DayAccount>
            rows={accounts} rowKey={(a) => a.account}
            columns={[{ key: 'name', label: 'Konto', render: (a) => <span className="block py-1">{a.name}<span className="block text-sm text-muted">{a.account}</span></span> }, { key: 'opening', label: 'Anfang', type: 'money', wide: true, total: true }, { key: 'in', label: 'Einzahlungen', type: 'money', wide: true, total: true }, { key: 'out', label: 'Auszahlungen', type: 'money', wide: true, total: true }, { key: 'closing', label: 'Buchbestand', type: 'money', total: true }, { key: 'actual', label: 'Auszug oder gezählt', width: 170, sortable: false, render: (a) => (role ? <MoneyInput value={actual[a.account] ?? null} onChange={(cents) => setActual({ ...actual, [a.account]: cents })} aria-label={`Bestand ${a.name}`} /> : '') }]}
            empty={<Empty icon={CalendarCheck} title="Noch keine Zahlungsmittel">Der Tagesabschluss vergleicht den Buchbestand mit Kontoauszug und Barkasse.</Empty>}
          />
          {role && accounts.length > 0 && (
            <div className="p-4 flex flex-col gap-3 border-t border-line">
              {complete && difference !== 0 && <Callout tone="warn" title={`Unterschied von ${formatEuro(difference)}`}>Bitte klären Sie ihn oder erklären Sie ihn in der Bemerkung.</Callout>}
              <Field label="Bemerkung"><TextArea rows={2} value={note} onChange={setNote} /></Field>
              <Toolbar><Button size="sm" onClick={() => setActual(Object.fromEntries(accounts.map((a) => [a.account, a.closing])))}>Alles stimmt überein</Button><Spacer /><Button look="primary" icon={CalendarCheck} disabled={!complete || (difference !== 0 && note.trim().length < 5)} busy={close.isPending} onClick={() => close.mutate({ clientId, date: date!, actual: Object.fromEntries(accounts.map((a) => [a.account, actual[a.account]!])), note: note || null })}>Tag abschließen</Button></Toolbar>
            </div>
          )}
        </Card>
      )}
      <Card title="Abgeschlossene Tage" flush>
        <Table<Closed>
          rows={closed} rowKey={(d) => d.id} height={420} onRow={(d) => window.open(documentUrl(clientId, d.documentId), '_blank')}
          columns={[{ key: 'date', label: 'Tag', type: 'date', render: (d) => <span className="inline-flex items-center gap-1.5 text-accent"><FileText size={14} aria-hidden />{formatDate(d.date)}</span> }, { key: 'closedName', label: 'Abgeschlossen von', wide: true }, { key: 'closing', label: 'Bestand', type: 'money' }, { key: 'difference', label: 'Unterschied', type: 'money', wide: true }, { key: 'state', label: '', sortable: false, render: (d) => (d.difference ? <Badge tone="warn">Unterschied</Badge> : <Badge tone="good">Stimmt</Badge>) }, { key: 'x', label: '', width: 100, sortable: false, render: (d) => mayReopen && d.date === data?.lastClosed && <Button size="sm" look="quiet" onClick={(e: React.MouseEvent) => { e.stopPropagation(); setReopening(true) }}>Öffnen</Button> }]}
          empty={<Empty icon={CalendarCheck} title="Noch kein Tagesabschluss">Nach dem Abschluss lässt sich für diesen Tag nichts mehr buchen.</Empty>}
        />
      </Card>
      {reopening && data?.lastClosed && <FormDialog size="sm" title={`${formatDate(data.lastClosed)} wieder öffnen`} action="Öffnen" busy={reopen.isPending} disabled={reason.trim().length < 5} onClose={() => setReopening(false)} onSubmit={() => reopen.mutate({ clientId, date: data.lastClosed!, reason })}><Field label="Grund" hint="Bleibt im Protokoll stehen."><TextInput value={reason} onChange={setReason} /></Field></FormDialog>}
    </>
  )
}
