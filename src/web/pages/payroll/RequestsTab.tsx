import { useState } from 'react'
import { FileText, Plus, Trash2 } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { cancelCauses } from '~/core/payroll/cancelCauses.ts'
import { isBenefit, requestKinds } from '~/core/payroll/requestKinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Dialog, Empty, Facts, Field, Form, Money, Select, Sheet, Spinner, Table } from '../../kit/index.ts'
import { Clearances } from './Clearances.tsx'
import { InsurerAnswerDialog } from './InsurerAnswerDialog.tsx'
import { file, plural, SubmittedDialog } from './parts.tsx'
import { ChangedRequests, NotedDialog } from './RequestChanges.tsx'
import { type RequestDraft, RequestDialog } from './RequestDialog.tsx'

export type RequestsData = Out<'payroll', 'requests'>
export type RequestRow = RequestsData['rows'][number]
type Row = RequestRow
type Job = RequestsData['jobs'][number]

const period = (r: Pick<Row, 'kind' | 'start' | 'end'>) =>
  r.kind === 'work' || r.kind === 'voluntaryInsurance' ? `zum ${formatDate(r.start)}` : r.kind === 'partialBenefit' ? `Stand ${formatDate(r.start)}` : /^month/.test(requestKinds[r.kind].period) ? (r.start.slice(0, 7) === r.end.slice(0, 7) ? formatMonth(r.start) : `${formatMonth(r.start)} bis ${formatMonth(r.end)}`) : requestKinds[r.kind].period === 'range' ? `${formatDate(r.start)} bis ${formatDate(r.end)}` : `ab ${formatDate(r.start)}`

/** Records of these can be withdrawn. */
const applications: Partial<Record<Row['kind'], true>> = { a1: true, a1Official: true, a1Several: true, a1Global: true, a1Border: true, a1Crew: true, exception: true, sva: true, svaException: true }
const withdrawable = (kind: Row['kind']) => kind in applications || isBenefit(kind)

/** Certificates insurers and offices want in single cases. */
export function RequestsTab() {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.requests.use({ clientId: client.id })
  const [draft, setDraft] = useState<RequestDraft | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const [answering, setAnswering] = useState<Job | null>(null)
  if (!data) return <Spinner />
  const row = data.rows.find((r) => r.id === shown)
  return (
    <>
      {data.suggestions.length > 0 && (
        <Card flush title="Wird gebraucht">
          <Table rows={data.suggestions} rowKey={(s) => `${s.employeeId}:${s.kind}:${s.start}`} columns={[
            { key: 'name', label: 'Mitarbeiter', render: (s) => <><div>{s.name}</div><div className="text-sm text-muted">{s.reason}</div></> },
            { key: 'kind', label: 'Bescheinigung', width: 190, wide: true, render: (s) => requestKinds[s.kind].title },
            { key: 'x', label: '', width: 110, sortable: false, render: (s) => mayWrite && <Button size="sm" onClick={() => setDraft({ kind: s.kind, employeeId: s.employeeId, start: s.start, end: s.end, data: s.data })}>Erstellen</Button> },
          ]} />
        </Card>
      )}
      <ChangedRequests rows={data.rows.filter((r) => r.changed)} period={period} onNew={setShown} />
      <Card flush title="Bescheinigungen" actions={mayWrite && data.people.length > 0 && <Button size="sm" icon={Plus} onClick={() => setDraft({})}>Bescheinigung</Button>}>
        <Table rows={data.rows} rowKey={(r) => r.id} onRow={(r) => setShown(r.id)}
          empty={<Empty icon={FileText} title="Noch keine Bescheinigung">Krankengeld, Verletztengeld, Übergangsgeld, Mutterschaftsgeld, Elterngeld, Arbeitsbescheinigung, Einsätze im Ausland: Das Programm stellt die Angaben zusammen, Sie geben sie im SV-Meldeportal ein.</Empty>}
          columns={[
            { key: 'name', label: 'Mitarbeiter', render: (r) => <><div>{r.name}</div><div className="text-sm text-muted">Nr. {r.number}</div></> },
            { key: 'title', label: 'Bescheinigung', render: (r) => <><div>{r.title}</div><div className="text-sm text-muted">{period(r)}</div></> },
            { key: 'state', label: 'Stand', width: 170, value: (r) => r.state, render: (r) => (r.cancelled ? <Badge tone="plain">{r.cancelled === 'open' ? 'Stornierung offen' : 'storniert'}</Badge> : r.state === 'submitted' ? <Badge tone="good">{`abgegeben ${formatDate(r.submittedAt)}`}</Badge> : r.gaps.length ? <Badge tone="bad">{plural(r.gaps.length, 'Angabe fehlt', 'Angaben fehlen')}</Badge> : <Badge tone="warn">offen</Badge>) },
          ]} />
      </Card>
      {data.jobs.length > 0 && (
        <Card flush title="Mehrere Beschäftigungen" >
          <Table rows={data.jobs} rowKey={(j) => j.employeeId} columns={[
            { key: 'name', label: 'Mitarbeiter', render: (j) => <><div>{j.name}</div><div className="text-sm text-muted">{j.others.map((o) => `${o.employer} ${formatEuro(o.pay)}`).join(', ')}</div></> },
            { key: 'answers', label: 'Rückmeldung der Krankenkasse', sortable: false, render: (j) => (j.answers.length ? <><div>{formatMonth(j.answers[0]!.month)}: <Money cents={j.answers[0]!.data.totalRv ?? j.answers[0]!.data.totalKv ?? 0} euro /></div>{j.answers.length > 1 && <div className="text-sm text-muted">{plural(j.answers.length, 'Monat', 'Monate')}</div>}</> : <span className="text-muted">Noch keine, gerechnet wird nach Angabe des Mitarbeiters</span>) },
            { key: 'x', label: '', width: 110, sortable: false, render: (j) => mayWrite && <Button size="sm" onClick={() => setAnswering(j)}>Eintragen</Button> },
          ]} />
        </Card>
      )}
      <Clearances />
      {row && <Detail row={row} onClose={() => setShown(null)} onEdit={() => (setDraft({ id: row.id, kind: row.kind, employeeId: row.employeeId, start: row.start, end: row.end, data: row.data }), setShown(null))} onAgain={() => (setDraft({ kind: row.kind, employeeId: row.employeeId, start: row.start, end: row.end, data: row.data, follows: row.id }), setShown(null))} />}
      {draft && <RequestDialog data={data} draft={draft} onClose={() => setDraft(null)} onSaved={(id) => (setDraft(null), setShown(id))} />}
      {answering && <InsurerAnswerDialog person={answering} onClose={() => setAnswering(null)} />}
    </>
  )
}

function Detail({ row, onClose, onEdit, onAgain }: { row: Row; onClose: () => void; onEdit: () => void; onAgain: () => void }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const maySubmit = useCan('lohn:commit')
  const [ticking, setTicking] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const submit = api.payroll.submitRequests.useMutation({ success: 'Als abgegeben vermerkt', onSuccess: () => setTicking(false) })
  const remove = api.payroll.removeRequest.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const open = row.state === 'open'
  return (
    <Sheet open size="xl" onClose={onClose} title={row.title} hint={`${row.name}, ${period(row)}`} footer={<>
      {open && mayWrite && <Button icon={Trash2} look="quiet" aria-label="Löschen" onClick={() => void confirm({ title: 'Bescheinigung löschen', text: 'Die Angaben dazu gehen verloren.', action: 'Löschen', danger: true }).then((ok) => ok && remove.mutate({ clientId: client.id, id: row.id }))} />}
      {open && mayWrite && row.cancels === null && <Button onClick={onEdit}>Ändern</Button>}
      {withdrawable(row.kind) && row.state === 'submitted' && row.cancels === null && mayWrite && (row.cancelled ? <Button onClick={onAgain}>{isBenefit(row.kind) ? 'Neu ausstellen' : 'Neuer Antrag'}</Button> : <Button onClick={() => setCancelling(true)}>Stornieren</Button>)}
      {row.receipt && <Button icon={FileText} href={file(client.id, `request-confirmation?id=${row.id}`)}>Antragsbestätigung</Button>}
      <Button icon={FileText} href={file(client.id, `requests?ids=${row.id}`)}>Blatt zum Eingeben</Button>
      {open && maySubmit && <Button look="primary" disabled={row.gaps.length > 0} onClick={() => setTicking(true)}>Abgegeben</Button>}
    </>}>
      <div className="flex flex-col gap-4">
        {open && row.gaps.length > 0 && <Callout tone="bad" title="Es fehlt noch"><ul>{row.gaps.map((g) => <li key={g}>{g}</li>)}</ul></Callout>}
        {row.warnings.length > 0 && <Callout tone="warn"><ul className="flex flex-col gap-1">{row.warnings.map((w) => <li key={w}>{w}</li>)}</ul></Callout>}
        {row.cancelled && <Callout tone="plain">{row.cancelled === 'open' ? 'Die Stornierung geht mit der nächsten Datei hinaus.' : 'Storniert.'}</Callout>}
        <p className="text-muted">{open && row.cancels !== null ? 'Geht mit der nächsten Datei hinaus, mit den Angaben, wie sie gesendet wurden.' : open ? `${row.until}.` : `Abgegeben am ${formatDate(row.submittedAt)}${row.ticket ? `, ${row.ticket}` : ''}. Die Angaben bleiben so, wie sie eingegeben wurden.`}</p>
        <Facts items={row.fields} />
        {row.tables.map((t, i) => (
          <Card key={i} flush title={t.title || undefined}>
            <div className="overflow-x-auto">
              <table className="w-full tabular-nums text-sm">
                <thead><tr className="border-b border-line text-muted">{t.columns.map((c, n) => <th key={n} className={`px-4 py-2 font-medium whitespace-nowrap ${n ? 'text-right' : 'text-left'}`}>{c}</th>)}</tr></thead>
                <tbody>{t.rows.map((r, n) => <tr key={n} className="border-b border-line last:border-0">{t.columns.map((_, k) => <td key={k} className={`px-4 py-1.5 ${k ? 'text-right whitespace-nowrap' : 'text-muted min-w-40'}`}>{r[k]}</td>)}</tr>)}</tbody>
              </table>
            </div>
          </Card>
        ))}
      </div>
      {cancelling && (!row.sent ? <NotedDialog row={row} period={period(row)} onClose={() => setCancelling(false)} onDone={onClose} /> : <CancelDialog row={row} onClose={() => setCancelling(false)} onDone={onClose} />)}
      {ticking && <SubmittedDialog title="Bescheinigung abgegeben" text="Eingegeben im SV-Meldeportal. Danach bleibt das Blatt unverändert." busy={submit.isPending} onClose={() => setTicking(false)} onSave={(v) => submit.mutate({ clientId: client.id, ids: [row.id], ...v })} />}
    </Sheet>
  )
}

function CancelDialog({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const causes = cancelCauses[row.kind]
  const [cause, setCause] = useState<string | null>(null)
  const cancel = api.payroll.cancelRequest.useMutation({ success: 'Stornierung angelegt', onSuccess: onDone })
  const chosen = causes && cause ? causes[cause] : null
  return (
    <Dialog open onClose={onClose} title={isBenefit(row.kind) ? 'Bescheinigung stornieren' : 'Antrag stornieren'} hint={`${row.title}, ${row.name}, ${period(row)}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="cancel" busy={cancel.isPending} disabled={Boolean(causes) && !cause}>Stornieren</Button></>}>
      <Form id="cancel" className="flex flex-col gap-4" onSubmit={() => cancel.mutate({ clientId: client.id, id: row.id, cause })}>
        {causes && <Field label="Grund"><Select value={cause} onChange={setCause} options={Object.entries(causes).map(([value, { text }]) => ({ value, label: text }))} /></Field>}
        <p className="text-muted">Die Stornierung geht mit der nächsten Datei unter „Dateien“ hinaus. {chosen?.again === false ? '' : isBenefit(row.kind) ? 'Stimmten Angaben nicht, legen Sie danach mit „Neu ausstellen“ die richtige an.' : 'Stimmten Angaben nicht, stellen Sie danach mit „Neuer Antrag“ den richtigen.'}</p>
      </Form>
    </Dialog>
  )
}
