import { useState } from 'react'
import { CheckCircle2, Send, Settings2 } from 'lucide-react'
import { Link } from 'wouter'
import { addMonths, formatDate, formatMonth, today } from '~/core/dates.ts'
import { type WarningKind, warningNames } from '~/core/reports/warnings.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Dialog, Empty, Field, Segmented, Spacer, Spinner, Switch, Table, TextArea, Toolbar } from '../../kit/index.ts'
import { Limits } from './Limits.tsx'

type View = Out<'reports', 'warnings'>
type Check = View['checks'][number]
/** Where to look further. */
const pages: Record<WarningKind, [label: string, path: string]> = {
  reach: ['Liquidität', '/liquiditaet'], plan: ['Planung', '/planung'], equity: ['Bilanz', '/bilanz'], overdue: ['Offene Posten', '/op'], cash: ['Kasse', '/kasse'], vat: ['Umsatzsteuer', '/umsatzsteuer'],
}

/** What was outside the limits, month by month. */
export function Warnings() {
  const client = useClient()
  const period = usePeriod()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('rewe:write') && staff
  const [picked, setPicked] = useState<number | null>(null)
  const [setting, setSetting] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const { data, error } = api.reports.warnings.use({ clientId: client.id })
  const last = addMonths(`${today().slice(0, 7)}-01`, -1).slice(0, 7)
  const month = period.month ?? (period.months.includes(last) ? last : period.months.at(-1)!)
  const check = api.reports.checkNow.useMutation({ success: (r) => (r.findings.length ? `${formatMonth(r.month)} ist geprüft` : `${formatMonth(r.month)}: nichts auffällig`), onSuccess: (r) => setPicked(r.id) })
  const send = api.reports.sendWarning.useMutation({ success: 'Der Mandant hat eine Mitteilung bekommen' })
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const shown = data.checks.find((c) => c.id === picked) ?? data.checks[0]
  return (
    <>
      {staff && (
        <Toolbar>
          <p className="text-muted">{data.settings?.active ? 'Jeder Monat wird geprüft, sobald er festgeschrieben ist, spätestens am 15. des Folgemonats.' : 'Die Prüfung nach jedem Monat ist ausgeschaltet.'}</p>
          <Spacer />
          {mayWrite && <Button icon={Settings2} onClick={() => setSetting(true)}>Grenzen</Button>}
          {mayWrite && <Button busy={check.isPending} onClick={() => check.mutate({ clientId: client.id, month })}>{formatMonth(month)} prüfen</Button>}
        </Toolbar>
      )}
      {!shown ? (
        <Card><Empty title={staff ? 'Noch kein Monat geprüft' : 'Keine Hinweise'}>{staff ? 'Die Prüfung vergleicht Liquidität, Ergebnis, Eigenkapital, Forderungen, Kasse und Umsatzsteuer mit den Grenzen und meldet sich, wenn etwas auffällt.' : 'Fällt Ihrer Kanzlei etwas an Ihren Zahlen auf, steht es hier.'}</Empty></Card>
      ) : (
        <Card title={formatMonth(shown.month)}>
          <State check={shown} staff={staff} />
          {mayWrite && shown.findings.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-4">
              {!shown.doneAt && <Button look="primary" onClick={() => setFinishing(true)}>Erledigt</Button>}
              <Button icon={Send} busy={send.isPending} onClick={() => send.mutate({ clientId: client.id, id: shown.id })}>{shown.clientAt ? 'Erneut mitteilen' : 'Mandant informieren'}</Button>
            </div>
          )}
        </Card>
      )}
      {data.checks.length > 1 && (
        <Card title="Geprüfte Monate" flush className="overflow-hidden">
          <Table rows={data.checks} rowKey={(c) => c.id} current={shown?.id} onRow={(c) => setPicked(c.id)} columns={[
            { key: 'month', label: 'Monat', render: (c) => <span className="font-medium whitespace-nowrap">{formatMonth(c.month)}</span> },
            { key: 'findings', label: 'Auffällig', sortable: false, render: (c) => <Kinds findings={c.findings} /> },
            { key: 'clientAt', label: 'Mandant informiert', wide: true, render: (c) => c.clientAt && formatDate(c.clientAt.slice(0, 10)) },
            { key: 'doneAt', label: 'Erledigt', wide: true, render: (c) => c.doneAt && formatDate(c.doneAt.slice(0, 10)) },
          ]} />
        </Card>
      )}
      {setting && data.settings && <SettingsDialog settings={data.settings} firm={data.firm!} onClose={() => setSetting(false)} />}
      {finishing && shown && <Finish check={shown} onClose={() => setFinishing(false)} />}
    </>
  )
}

export const Kinds = ({ findings }: { findings: Check['findings'] }) =>
  findings.length === 0 ? <span className="text-faint">–</span> : <span className="flex flex-wrap gap-1.5">{[...new Set(findings.map((f) => f.kind))].map((k) => <Badge key={k} tone="warn">{warningNames[k]}</Badge>)}</span>

function State({ check, staff }: { check: Check; staff: boolean }) {
  if (!check.findings.length) return <p className="flex items-center gap-2"><CheckCircle2 size={17} className="text-good" />Alles innerhalb der Grenzen.</p>
  return (
    <div className="grid gap-4">
      <ul className="grid gap-3.5 max-w-[92ch]">
        {check.findings.map((f, i) => (
          <li key={i} className="grid gap-0.5">
            <div className="font-medium">{warningNames[f.kind]}</div>
            <div>{f.text}{staff && <> <Link href={pages[f.kind][1]} className="text-accent whitespace-nowrap hover:underline">{pages[f.kind][0]} öffnen</Link></>}</div>
          </li>
        ))}
      </ul>
      {staff && (
        <p className="text-sm text-muted">
          {[!check.locked && 'Der Monat ist noch nicht festgeschrieben, die Zahlen können sich ändern.', check.clientAt && `Der Mandant wurde am ${formatDate(check.clientAt.slice(0, 10))} informiert.`, check.doneAt && `Erledigt am ${formatDate(check.doneAt.slice(0, 10))}${check.note ? `: ${check.note}` : '.'}`].filter(Boolean).join(' ')}
        </p>
      )}
    </div>
  )
}

function Finish({ check, onClose }: { check: Check; onClose: () => void }) {
  const client = useClient()
  const [note, setNote] = useState('')
  const finish = api.reports.finishWarning.useMutation({ onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={`${formatMonth(check.month)} erledigt`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={finish.isPending} onClick={() => finish.mutate({ clientId: client.id, id: check.id, note })}>Erledigt</Button></>}>
      <Field label="Notiz" hint="Nur für die Kanzlei, zum Beispiel was besprochen wurde."><TextArea autoFocus value={note} onChange={setNote} /></Field>
    </Dialog>
  )
}

function SettingsDialog({ settings, firm, onClose }: { settings: NonNullable<View['settings']>; firm: NonNullable<View['firm']>; onClose: () => void }) {
  const client = useClient()
  const [draft, setDraft] = useState(settings)
  const save = api.reports.saveWarnings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Frühwarnung" hint={client.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, ...draft })}>Speichern</Button></>}>
      <div className="grid gap-4">
        <div>
          <Switch label="Nach jedem Monat prüfen" checked={draft.active} onChange={(active) => setDraft({ ...draft, active })} />
          <Switch label="Mandant gleich informieren" hint="Er bekommt eine Mitteilung im Portal, in einfachen Worten." disabled={!draft.active} checked={draft.toClient} onChange={(toClient) => setDraft({ ...draft, toClient })} />
        </div>
        <Segmented label="Grenzen" value={draft.limits ? 'own' : 'firm'} onChange={(v) => setDraft({ ...draft, limits: v === 'own' ? firm : null })} items={[{ value: 'firm', label: 'Grenzen der Kanzlei' }, { value: 'own', label: 'Eigene Grenzen' }]} />
        <Limits value={draft.limits ?? firm} disabled={!draft.limits} onChange={(limits) => setDraft({ ...draft, limits })} />
        {client.profitMethod === 'euer' && <Callout>Ohne Bilanz wird das Eigenkapital nicht geprüft.</Callout>}
      </div>
    </Dialog>
  )
}
