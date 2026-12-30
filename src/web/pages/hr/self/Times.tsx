import { useState } from 'react'
import { ChevronLeft, ChevronRight, FileText, Pencil, Plus, Signature, Trash2 } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { addMonths, endOfMonth, formatMonth, today } from '~/core/dates.ts'
import { api, type ApiError } from '../../../api.ts'
import { Badge, Button, Card, confirm, Dialog, Empty, Facts, Spinner } from '../../../kit/index.ts'
import { ReasonDialog } from '../parts.tsx'
import { type Shift, ShiftForm } from '../ShiftDialog.tsx'
import { DayList, monthFacts } from '../TimeSheet.tsx'
import { SelfPage, useJob } from './frame.tsx'

/** Own hours of a month: check, correct, sign. */
export default function Times() {
  const jobs = useJob()
  const { job } = jobs
  const [params, setParams] = useSearchParams()
  const now = today().slice(0, 7)
  const month = params.get('monat')?.match(/^\d{4}-\d\d$/)?.[0] ?? now
  const go = (step: number) => setParams({ monat: addMonths(`${month}-01`, step).slice(0, 7) }, { replace: true })
  const { data: m } = api.hr.myTimes.use({ job, month })
  const [editing, setEditing] = useState<{ shift?: Shift; day?: string } | null>(null)
  const [removing, setRemoving] = useState<number | null>(null)
  const sign = api.hr.mySign.useMutation({ success: (_, i) => (i.signed ? 'Unterschrieben. Ihr Arbeitgeber gibt den Monat frei.' : 'Unterschrift zurückgenommen') })
  const remove = api.hr.myRemoveShift.useMutation({ success: (r) => (r.proposed ? 'Ihr Arbeitgeber entscheidet darüber' : 'Gelöscht'), onSuccess: () => setRemoving(null) })
  if (m === undefined) return <Spinner />
  if (m === null) return <SelfPage jobs={jobs} title="Arbeitszeit"><Card><Empty title="Für Sie werden keine Zeiten erfasst.">Wenn sich das ändern soll, sprechen Sie Ihren Arbeitgeber an.</Empty></Card></SelfPage>
  const over = endOfMonth(`${month}-01`) < today()
  const open = !m.sheet
  const waiting = m.days.some((d) => d.proposals.length)
  const missing = m.days.filter((d) => d.planned > 0 && !d.worked && !d.absence && d.date < today()).length
  const signNow = async () => (await confirm({ title: `${formatMonth(month)} unterschreiben?`, text: missing ? `An ${missing} Arbeitstagen fehlt noch eine Zeit. Sie bestätigen damit, dass die Aufstellung stimmt.` : 'Sie bestätigen, dass die Zeiten stimmen. Danach sind sie gesperrt.', action: 'Unterschreiben' })) && sign.mutate({ job, month, signed: true })
  return (
    <SelfPage jobs={jobs} title="Arbeitszeit" actions={<>
      <Button icon={ChevronLeft} aria-label="Monat zurück" disabled={month <= m.start.slice(0, 7)} onClick={() => go(-1)} /><span className="w-32 text-center font-medium">{formatMonth(month)}</span><Button icon={ChevronRight} aria-label="Monat vor" disabled={month >= now} onClick={() => go(1)} />
      {open && <Button icon={Plus} onClick={() => setEditing({})}>Nachtragen</Button>}
    </>}>
      <Card>
        <Facts columns={2} items={monthFacts(m)} />
        <div className="flex flex-wrap items-center justify-between gap-2 mt-4">
          {m.sheet?.approvedAt ? <Badge tone="good">abgeschlossen</Badge> : m.sheet?.signedAt ? <Badge tone="accent">unterschrieben, wartet auf den Arbeitgeber</Badge> : <span className="text-muted">{over ? (waiting ? 'Erst entscheidet der Arbeitgeber über Ihre Änderungen.' : 'Bitte prüfen und unterschreiben.') : 'Unterschrieben wird nach dem Monatsende.'}</span>}
          <span className="flex gap-2">
            <Button size="sm" icon={FileText} href={`/api/hr/me/sheet/${jobs.id}/${month}`}>PDF</Button>
            {m.sheet?.signedAt && !m.sheet.approvedAt && <Button size="sm" busy={sign.isPending} onClick={() => sign.mutate({ job, month, signed: false })}>Zurücknehmen</Button>}
            {open && over && !waiting && <Button size="sm" look="primary" icon={Signature} busy={sign.isPending} onClick={signNow}>Unterschreiben</Button>}
          </span>
        </div>
      </Card>
      <Card>
        <DayList days={m.days} action={(d, s) => open && (s ? s.end && <span className="flex"><Button look="quiet" size="sm" icon={Pencil} aria-label="Ändern" onClick={() => setEditing({ shift: s })} /><Button look="quiet" size="sm" icon={Trash2} aria-label="Löschen" onClick={() => setRemoving(s.id)} /></span> : <Button look="quiet" size="sm" icon={Plus} aria-label="Nachtragen" onClick={() => setEditing({ day: d.date })} />)} />
      </Card>
      {editing && <Edit {...editing} job={job} approve={m.approve} onClose={() => setEditing(null)} />}
      {removing !== null && <ReasonDialog title="Zeit löschen" action="Löschen" hint="Ihr Arbeitgeber liest den Text." busy={remove.isPending} onClose={() => setRemoving(null)} onDone={(reason) => remove.mutate({ job, id: removing, reason })} />}
    </SelfPage>
  )
}

function Edit({ shift, day, job, approve, onClose }: { shift?: Shift; day?: string; job?: number; approve: boolean; onClose: () => void }) {
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.hr.mySaveShift.useMutation({ success: (r) => (r.proposed ? 'Ihr Arbeitgeber entscheidet darüber' : 'Gespeichert'), onSuccess: onClose, onError: (e) => (setError(e), true) })
  return (
    <Dialog open size="sm" title={shift ? 'Zeit ändern' : 'Zeit nachtragen'} hint={approve ? 'Änderungen an vergangenen Tagen genehmigt Ihr Arbeitgeber.' : undefined} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="shift" busy={save.isPending}>Speichern</Button></>}>
      <ShiftForm id="shift" shift={shift} day={day} error={error} onSave={(v) => (setError(null), save.mutate({ job, replaces: shift?.id ?? null, ...v }))} />
    </Dialog>
  )
}
