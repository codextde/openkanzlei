import { useState } from 'react'
import { FileCheck2, FileText } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { allowanceOf, newPensionAnswer, pensionAllowances, type PensionAnswer, pensionDuties } from '~/core/payroll/pensionKinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Facts, Field, Form, Select, Sheet, Spinner, Table } from '../../kit/index.ts'
import { file, plural, SubmittedDialog } from './parts.tsx'
import { AnswerFields } from './PensionFields.tsx'

type Data = Out<'payroll', 'pensions'>
type Notice = Data['notices'][number]
type Row = Data['rows'][number]

/** Zahlstellen-Meldeverfahren: what goes to the insurers and what they answered. */
export function PensionOffice({ month }: { month: string }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const maySubmit = useCan('lohn:commit')
  const { data } = api.payroll.pensions.use({ clientId: client.id, month })
  const [shown, setShown] = useState<Notice | null>(null)
  const [ticking, setTicking] = useState<number[] | null>(null)
  const [answering, setAnswering] = useState<Row | null>(null)
  const [adding, setAdding] = useState<Row | null>(null)
  const remove = api.payroll.removePensionNotice.useMutation({ success: 'Gelöscht', onSuccess: () => setShown(null) })
  const submit = api.payroll.submitPensionNotices.useMutation({ success: 'Als abgegeben vermerkt', onSuccess: () => (setTicking(null), setShown(null)) })
  if (!data) return <Spinner />
  const open = data.notices.filter((n) => n.state === 'open')
  const ready = open.filter((n) => n.gaps.length === 0).map((n) => n.id)
  return (
    <>
      {!data.payerNumber && data.rows.length > 0 && <Callout tone="warn" actions={<Button size="sm" href="/lohn-einstellungen">Eintragen</Button>}>Die Zahlstellennummer fehlt noch. Ohne sie nehmen die Krankenkassen weder Meldungen noch Beitragsnachweise für Betriebsrenten an. Sie beantragen sie bei der ITSG, auch über das SV-Meldeportal.</Callout>}
      <p className="text-muted">Beginn, Änderung und Ende einer Betriebsrente sind unverzüglich zu melden (§ 202 SGB V). Die Meldungen entstehen hier aus den Stammdaten und den Sonderzahlungen. Ab Januar 2027 gehört zur ersten Meldung an eine Krankenkasse auch die Meldung zum Zahlstellenkonto. Sie steht im Reiter „Dateien“.</p>
      <Card flush title="Meldungen an die Krankenkassen" actions={open.length > 0 && <><Button size="sm" icon={FileText} href={file(client.id, `pension-notices?ids=${open.map((n) => n.id).join(',')}`)}>Blatt zum Eingeben</Button>{maySubmit && ready.length > 0 && <Button size="sm" onClick={() => setTicking(ready)}>{ready.length === open.length ? 'Alle abgegeben' : `${ready.length} abgegeben`}</Button>}</>}>
        <Table rows={data.notices} rowKey={(n) => n.id} onRow={setShown} empty={<Empty icon={FileCheck2} title="Keine Meldung">Hier stehen die Meldungen, sobald eine Betriebsrente beginnt, sich ändert oder endet.</Empty>} columns={[
          { key: 'day', label: 'Zum', type: 'date', width: 110 }, { key: 'name', label: 'Empfänger', render: (n) => <><div>{n.name}</div><div className="text-sm text-muted">{n.insurer}</div></> }, { key: 'title', label: 'Meldung' },
          { key: 'state', label: 'Stand', width: 190, value: (n) => n.state, render: (n) => (n.state === 'replaced' ? <Badge>später storniert</Badge> : n.state === 'submitted' ? <Badge tone="good">{`abgegeben ${formatDate(n.submittedAt)}`}</Badge> : n.gaps.length ? <Badge tone="bad">{plural(n.gaps.length, 'Angabe fehlt', 'Angaben fehlen')}</Badge> : <Badge tone="warn">offen</Badge>) },
        ]} />
      </Card>
      <Card flush title="Antworten der Krankenkassen">
        <Table rows={data.rows} rowKey={(r) => `${r.employeeId}:${r.ref}`} empty={<Empty title="Keine Betriebsrente">Empfänger legen Sie unter „Mitarbeiter“ mit der Art „Empfänger einer Betriebsrente“ an.</Empty>} columns={[
          { key: 'name', label: 'Empfänger', render: (r) => <><div>{r.name}</div><div className="text-sm text-muted">Aktenzeichen {r.ref}{r.insurer && `, ${r.insurer}`}</div></> }, { key: 'amount', label: 'Monatlich', type: 'money', width: 120 },
          { key: 'answer', label: 'Beiträge abführen', render: (r) => (r.answer ? <><div>{pensionDuties[r.answer.duty]}</div><div className="text-sm text-muted">Freibetrag: {pensionAllowances[allowanceOf(r.answer)]}, {r.answer.fromFile ? 'aus der Datei der Krankenkasse' : 'von Hand eingetragen'}</div></> : <Badge tone="warn">Antwort fehlt</Badge>) },
          { key: 'x', label: '', width: 210, sortable: false, render: (r) => mayWrite && <div className="flex justify-end gap-2"><Button size="sm" look="quiet" onClick={() => setAdding(r)}>Meldung</Button><Button size="sm" onClick={() => setAnswering(r)}>{r.answer ? 'Ändern' : 'Eintragen'}</Button></div> },
        ]} />
      </Card>
      {shown && (
        <Sheet open onClose={() => setShown(null)} title={shown.title} hint={shown.name} footer={<>{shown.removable && mayWrite && <Button busy={remove.isPending} onClick={() => remove.mutate({ clientId: client.id, id: shown.id })}>Löschen</Button>}<Button icon={FileText} href={file(client.id, `pension-notices?ids=${shown.id}`)}>Blatt zum Eingeben</Button>{maySubmit && shown.state === 'open' && <Button look="primary" disabled={shown.gaps.length > 0} onClick={() => setTicking([shown.id])}>Abgegeben</Button>}</>}>
          <div className="flex flex-col gap-4">
            {shown.gaps.length > 0 && shown.state === 'open' && <Callout tone="bad" title="Es fehlt noch"><ul>{shown.gaps.map((g) => <li key={g}>{g}</li>)}</ul></Callout>}
            <Facts items={shown.fields} />
          </div>
        </Sheet>
      )}
      {ticking && <SubmittedDialog title={plural(ticking.length, 'Meldung abgegeben', 'Meldungen abgegeben')} text="Eingegeben im SV-Meldeportal. Ändert sich danach etwas, entstehen Stornierung und neue Meldung von selbst." busy={submit.isPending} onClose={() => setTicking(null)} onSave={(v) => submit.mutate({ clientId: client.id, ids: ticking, ...v })} />}
      {adding && <NoticeDialog row={adding} onClose={() => setAdding(null)} />}
      {answering && <AnswerDialog row={answering} onClose={() => setAnswering(null)} />}
    </>
  )
}

/** Notices the data do not call for. */
function NoticeDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const client = useClient()
  const [reason, setReason] = useState<'2' | '5'>(row.start > today() ? '5' : '2')
  const [day, setDay] = useState<string | null>(`${today().slice(0, 7)}-01`)
  const save = api.payroll.addPensionNotice.useMutation({ success: 'Meldung angelegt', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Meldung von Hand" hint={`${row.name}, Aktenzeichen ${row.ref}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="pension-notice" busy={save.isPending} disabled={reason === '2' && !day}>Anlegen</Button></>}>
      <Form id="pension-notice" className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, employeeId: row.employeeId, ref: row.ref, reason, day: reason === '5' ? row.start : day! })}>
        <Field label="Meldung"><Select value={reason} onChange={setReason} options={{ '2': 'Änderung ohne neuen Betrag', '5': 'Vorabbescheinigung' }} /></Field>
        {reason === '2' && <Field label="Zum" className="w-40"><DateInput value={day} onChange={setDay} /></Field>}
        <p className="text-muted">{reason === '5' ? `Fragt die Krankenkasse vor der ersten Bewilligung, ob Beiträge abzuführen sind. Beginn: ${formatDate(row.start)}.` : 'Zeigt der Krankenkasse eine neue Meldestelle an, zum Beispiel nach Meldungen über das SV-Meldeportal. Beginn, Änderungen und Ende meldet das Programm von selbst.'}</p>
      </Form>
    </Dialog>
  )
}

function AnswerDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const client = useClient()
  const [answer, setAnswer] = useState<PensionAnswer>(row.answer ?? newPensionAnswer())
  const [from, setFrom] = useState<string | null>(row.answer ? `${today().slice(0, 7)}-01` : row.start)
  const save = api.payroll.savePensionAnswer.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="lg" onClose={onClose} title="Antwort der Krankenkasse" hint={`${row.name}, Aktenzeichen ${row.ref}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="pension-answer" busy={save.isPending} disabled={!from}>Speichern</Button></>}>
      <Form id="pension-answer" className="flex flex-col gap-4" onSubmit={() => from && save.mutate({ clientId: client.id, employeeId: row.employeeId, ref: row.ref, from, answer })}>
        <Field label="Gilt ab" className="w-40" hint="Schon abgerechnete Monate werden nachgerechnet"><DateInput value={from} onChange={setFrom} /></Field>
        <div><AnswerFields answer={answer} set={setAnswer} /></div>
      </Form>
    </Dialog>
  )
}
