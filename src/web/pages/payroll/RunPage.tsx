import { useState } from 'react'
import { Link, useSearch } from 'wouter'
import { Banknote, FileText, ListChecks, Lock, RotateCcw, Undo2 } from 'lucide-react'
import { formatDate, formatMonth, monthNames, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Details, Empty, Menu, Money, Page, Spinner, Stat, Stats, Table, Tabs } from '../../kit/index.ts'
import { Delta, difference, file, nextMonth, plural, type Row, useMonth } from './parts.tsx'
import { MasterFileCallout } from './MasterFile.tsx'
import { Payments } from './Payments.tsx'
import { Postings } from './Postings.tsx'
import { RecheckDialog } from './Recheck.tsx'
import { SlipSheet } from './SlipSheet.tsx'

const statusText = { approved: 'freigegeben', locked: 'festgeschrieben' } as const

export default function RunPage() {
  const client = useClient()
  const month = useMonth()
  const period = usePeriod()
  const mayWrite = useCan('lohn:write')
  const staff = useMe().kind === 'staff'
  const mayLock = useCan('lohn:commit')
  const asked = new URLSearchParams(useSearch()).get('person')
  const [person, setPerson] = useState<number | null>(asked ? Number(asked) : null)
  const [rechecking, setRechecking] = useState(false)
  const [tab, setTab] = useState<'people' | 'postings' | 'payments'>('people')
  const [choice, setChoice] = useState<{ month: string; runId: number | null; correction: boolean } | null>(null)
  const view = choice?.month === month ? choice : { month, runId: null, correction: false }
  const { data, error } = api.payroll.month.use({ clientId: client.id, ...view })
  const approve = api.payroll.approve.useMutation({ success: 'Freigegeben', onSuccess: () => setChoice(null) })
  const reopen = api.payroll.reopen.useMutation({ success: 'Freigabe zurückgenommen' })
  const lock = api.payroll.lock.useMutation({ success: 'Festgeschrieben und gebucht', onSuccess: () => setChoice(null) })
  if (error) return <Page title="Lohnabrechnung"><Callout tone="bad">{error.message}</Callout></Page>
  if (!data) return <Page title="Lohnabrechnung"><Spinner /></Page>

  const { run } = data
  const stops = data.findings.filter((f) => f.level === 'stop')
  const hints = data.findings.filter((f) => f.level === 'hint')
  const warnings = data.rows.filter((r) => r.warnings.length)
  const isLast = data.last === month
  const change = (key: 'gross' | 'payout' | 'cost') => (data.correction || !data.lastTotal ? undefined : `${difference(data.total[key], data.lastTotal[key])} zum Vormonat`)
  const startLock = async () => {
    if (run && (await confirm({ title: `${formatMonth(month)} festschreiben`, text: 'Danach lässt sich der Monat nicht mehr ändern, nur noch korrigieren. Die Löhne werden gebucht, Meldungen und Fristen angelegt.', action: 'Festschreiben' }))) lock.mutate({ clientId: client.id, id: run.id })
  }
  const actions = data.problem ? undefined : !run ? (
    mayWrite && data.rows.length > 0 && <Button look="primary" busy={approve.isPending} disabled={stops.length + data.firm.length > 0} onClick={() => approve.mutate({ clientId: client.id, month, correction: view.correction })}>{view.correction ? 'Korrektur freigeben' : 'Freigeben'}</Button>
  ) : run.status === 'approved' ? (
    <>
      {mayWrite && <Button icon={Undo2} busy={reopen.isPending} onClick={() => reopen.mutate({ clientId: client.id, id: run.id })}>Freigabe zurücknehmen</Button>}
      {data.stale && mayWrite && <Button look="primary" busy={approve.isPending} onClick={() => approve.mutate({ clientId: client.id, month, correction: data.correction })}>Neu freigeben</Button>}
      {mayLock && !data.stale && <Button look="primary" icon={Lock} busy={lock.isPending} disabled={month > today().slice(0, 7)} onClick={startLock}>Festschreiben</Button>}
    </>
  ) : (
    <>
      <Button icon={FileText} href={file(client.id, `slips?month=${month}`)}>Alle Abrechnungen</Button>
      <Menu
        trigger={(p) => <Button {...p}>Mehr</Button>}
        items={[
          { label: 'Lohnjournal', href: file(client.id, `journal?from=${month}&to=${month}`) },
          { label: 'Lohnbuchungsbeleg', href: file(client.id, `booking/${run.id}`) },
          { label: 'Beitragsnachweise', href: file(client.id, `statements?month=${month}`) },
          isLast && mayWrite && { label: 'Korrekturlauf', icon: RotateCcw, onSelect: () => setChoice({ month, runId: null, correction: true }) },
          isLast && mayWrite && { label: 'Festgeschriebene Monate prüfen', icon: ListChecks, onSelect: () => setRechecking(true) },
        ]}
      />
      {isLast && period.months.includes(nextMonth(month)) && <Button look="primary" onClick={() => period.set({ month: nextMonth(month) })}>{`Weiter mit ${monthNames[Number(nextMonth(month).slice(5)) - 1]}`}</Button>}
    </>
  )

  return (
    <Page title={<span className="flex items-center gap-2.5">Lohnabrechnung {formatMonth(month)}{run && <Badge tone={run.status === 'locked' ? 'good' : 'accent'}>{statusText[run.status]}</Badge>}</span>} hint={`Auszahlung am ${formatDate(data.payDate)}`} actions={actions}>
      {data.runs.length > 1 && (
        <Tabs value={String(run?.id ?? 'new')} onChange={(id) => setChoice({ month, runId: Number(id), correction: false })}
          items={[...data.runs.map((r) => ({ value: String(r.id), label: r.no === 1 ? 'Abrechnung' : `Korrektur ${r.no - 1}` })), ...(run ? [] : [{ value: 'new', label: 'Neue Korrektur' }])]} />
      )}
      {data.problem && <Callout tone="plain" actions={view.correction ? <Button size="sm" onClick={() => setChoice(null)}>Zurück</Button> : undefined}>{data.problem}</Callout>}
      {data.stale && <Callout tone="warn" title="Seit der Freigabe haben sich Daten geändert">Unten steht der freigegebene Stand. Bitte noch einmal freigeben, damit die Änderungen zählen.</Callout>}
      {staff && run?.status !== 'locked' && data.rows.length > 0 && <MasterFileCallout />}
      {data.updated && mayWrite && !data.correction && <Callout title="Das Programm wurde aktualisiert" actions={<Button size="sm" onClick={() => setRechecking(true)}>Prüfen</Button>}>Festgeschriebene Monate bleiben, wie sie sind. Sehen Sie nach, ob das Programm heute etwas anders rechnen würde.</Callout>}
      {run?.status === 'locked' && isLast && data.waiting && !data.correction && <Callout title="Es gibt Änderungen für abgerechnete Monate">Sie werden mit der nächsten Abrechnung von selbst nachberechnet. Soll das Geld früher ankommen, nehmen Sie den Korrekturlauf.</Callout>}
      {data.firm.map((text) => <Callout key={text} tone="bad" title="Bitte zuerst klären" actions={<Button size="sm" href="/lohn-einstellungen">Lohn-Einstellungen</Button>}>{text}</Callout>)}
      {!run && stops.length > 0 && (
        <Callout tone="bad" title={`${plural(stops.length, 'Angabe fehlt', 'Angaben fehlen')}, bevor freigegeben werden kann`}>
          <ul>{stops.slice(0, 8).map((f, i) => <li key={i}><PersonLink id={f.employeeId} name={f.name} />: {f.text}</li>)}</ul>
        </Callout>
      )}
      {!data.problem && data.rows.length === 0 && <Card><Empty icon={Banknote} title={view.correction ? 'Nichts zu korrigieren' : 'Noch keine Mitarbeiter'} action={view.correction ? <Button onClick={() => setChoice(null)}>Zurück</Button> : mayWrite && <Button look="primary" href="/mitarbeiter">Mitarbeiter anlegen</Button>}>{view.correction ? 'Seit der Abrechnung hat sich nichts geändert, was den Lohn betrifft.' : 'In diesem Monat ist niemand beschäftigt.'}</Empty></Card>}
      {data.rows.length > 0 && (
        <>
          <Stats>
            <Stat label="Gesamtbrutto" value={<Money cents={data.total.gross} euro />} delta={change('gross')} />
            <Stat label="Steuern und Sozialversicherung" value={<Money cents={data.total.tax + data.total.social} euro />} />
            <Stat label="Auszahlung" value={<Money cents={data.total.payout} euro />} delta={change('payout')} />
            <Stat label="Kosten des Betriebs" value={<Money cents={data.total.cost} euro />} delta={change('cost')} />
          </Stats>
          <Tabs value={tab} onChange={setTab} items={[{ value: 'people', label: 'Mitarbeiter', count: data.rows.length }, { value: 'postings', label: 'Buchungen' }, ...(run?.status === 'locked' ? [{ value: 'payments' as const, label: 'Zahlungen' }] : [])]} />
          {tab === 'postings' && <Postings view={{ ...view, runId: run?.id ?? null, correction: data.correction }} />}
          {tab === 'payments' && run?.status === 'locked' && <Payments month={run.month} runId={run.id} />}
          {(tab === 'people' || (tab === 'payments' && run?.status !== 'locked')) && (
            <>
              {!run && warnings.length > 0 && <Callout tone="warn" title="Bitte ansehen"><ul>{warnings.flatMap((r) => r.warnings.map((t, i) => <li key={`${r.employeeId}-${i}`}><button type="button" className="text-accent hover:underline" onClick={() => setPerson(r.employeeId)}>{r.name}</button>: {t}</li>))}</ul></Callout>}
              <People rows={data.rows} correction={data.correction} onOpen={setPerson} current={person} />
              {!run && hints.length > 0 && <Details label={plural(hints.length, 'Hinweis zu den Stammdaten', 'Hinweise zu den Stammdaten')}><ul className="flex flex-col gap-1">{hints.map((f, i) => <li key={i}><PersonLink id={f.employeeId} name={f.name} />: {f.text}</li>)}</ul></Details>}
            </>
          )}
        </>
      )}
      {rechecking && data.last && <RecheckDialog last={data.last} onClose={() => setRechecking(false)} />}
      {person !== null && <SlipSheet view={{ ...view, runId: run?.id ?? null, correction: data.correction }} employeeId={person} locked={run?.status === 'locked'} onClose={() => setPerson(null)} />}
    </Page>
  )
}

const PersonLink = ({ id, name }: { id: number; name: string }) => <Link href={`/mitarbeiter?person=${id}`} className="text-accent hover:underline">{name}</Link>

function People({ rows, correction, onOpen, current }: { rows: Row[]; correction: boolean; onOpen: (id: number) => void; current: number | null }) {
  const amount = (key: 'gross' | 'tax' | 'social' | 'payout' | 'cost', label: string, wide = false) => ({
    key, label, type: 'money' as const, total: true, wide,
    render: (r: Row) => <><Money cents={r[key]} />{!correction && key === 'gross' && r.last && r.last.gross !== r.gross && <div><Delta now={r.gross} before={r.last.gross} /></div>}</>,
  })
  return (
    <Card flush>
      <Table
        rows={rows} rowKey={(r) => r.employeeId} onRow={(r) => onOpen(r.employeeId)} current={current}
        columns={[
          { key: 'number', label: 'Nr.', width: 50, wide: true },
          { key: 'name', label: 'Mitarbeiter', render: (r) => (
            <div className="min-w-0">
              <div className="flex items-center gap-2"><span className="truncate">{r.name}</span>{r.warnings.length > 0 && <Badge tone="warn">prüfen</Badge>}{!r.last && !correction && <Badge>neu</Badge>}</div>
              <div className="text-sm text-muted">{[r.kind, ...r.notes, ...(r.corrections.length ? [`${correction ? 'Korrektur' : 'mit Nachberechnung'} ${r.corrections.map((c) => monthNames[Number(c.month.slice(5)) - 1]).join(', ')}`] : [])].join(' · ')}</div>
            </div>
          ) },
          amount('gross', 'Brutto'), amount('tax', 'Steuern', true), amount('social', 'Sozialvers.', true), amount('payout', 'Auszahlung'), amount('cost', 'Kosten', true),
        ]}
      />
    </Card>
  )
}
