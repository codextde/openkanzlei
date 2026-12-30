import { useState } from 'react'
import { Banknote, FileText, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import { addMonths, formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, confirm, DateInput, Dialog, Field, Fields, Form, Select, Sheet, Spinner, Switch, TextArea } from '../../kit/index.ts'
import { GoalsDialog } from './GoalsDialog.tsx'
import { PdfDialog } from './PdfDialog.tsx'

export type TalkFile = Out<'hr', 'talkFile'>
type Talk = TalkFile['talks'][number]
const kinds = { year: 'Jahresgespräch', probation: 'Probezeitgespräch', other: 'Anderes Gespräch' } as const

/** Talks and targets of one person. */
export function TalkSheet({ employeeId, year, write, onClose }: { employeeId: number; year: number; write: boolean; onClose: () => void }) {
  const client = useClient()
  const ids = { clientId: client.id, employeeId }
  const { data: f } = api.hr.talkFile.use({ ...ids, year }, { keepPrevious: false })
  const [talk, setTalk] = useState<Talk | 'new' | null>(null)
  const [goals, setGoals] = useState(false)
  const [paper, setPaper] = useState<{ title: string; pdf: string; file: (visible: boolean) => void } | null>(null)
  const [month, setMonth] = useState<string | null>(null)
  const filed = { success: 'In der Personalakte abgelegt', onSuccess: () => setPaper(null) }
  const look = api.hr.talkPdf.useMutation()
  const fileTalk = api.hr.talkPdf.useMutation(filed)
  const lookGoals = api.hr.goalsPdf.useMutation()
  const fileGoals = api.hr.goalsPdf.useMutation(filed)
  const remove = api.hr.removeTalk.useMutation({ success: 'Gelöscht' })
  const pay = api.hr.payGoals.useMutation({ success: (r) => (r.amount ? `${formatEuro(r.amount)} stehen im Lohn` : 'Aus dem Lohn genommen'), onSuccess: () => setMonth(null) })
  if (!f) return <Sheet open title="Gespräche und Ziele" onClose={onClose}><Spinner /></Sheet>
  const showTalk = (t: Talk) => look.mutate({ clientId: client.id, id: t.id, file: false }, { onSuccess: (r) => r.pdf && setPaper({ title: `${kinds[t.kind]} ${formatDate(t.day)}`, pdf: r.pdf, file: (visible) => fileTalk.mutate({ clientId: client.id, id: t.id, file: true, visible }) }) })
  const showGoals = () => lookGoals.mutate({ ...ids, year, file: false }, { onSuccess: (r) => r.pdf && setPaper({ title: `Zielvereinbarung ${year}`, pdf: r.pdf, file: (visible) => fileGoals.mutate({ ...ids, year, file: true, visible }) }) })
  const paid = f.bonus.paid !== null
  return (
    <Sheet open size="lg" title={f.name} hint={f.jobTitle} onClose={onClose} footer={write && <Button look="primary" icon={Plus} onClick={() => setTalk('new')}>Gespräch</Button>}>
      <div className="grid grid-cols-1 gap-6">
        <section className="grid grid-cols-1 gap-2.5">
          <header className="flex flex-wrap items-center gap-2"><h3 className="flex-1"><span className="font-semibold">Ziele {year}</span>{f.bonus.agreedAt && <span className="text-sm text-muted"> vereinbart am {formatDate(f.bonus.agreedAt)}</span>}</h3>
            {f.goals.length > 0 && write && <Button size="sm" icon={FileText} busy={lookGoals.isPending} onClick={showGoals}>Vereinbarung</Button>}
            {write && !paid && <Button size="sm" icon={f.goals.length ? Pencil : Plus} onClick={() => setGoals(true)}>{f.goals.length ? 'Ändern und bewerten' : 'Ziele vereinbaren'}</Button>}
          </header>
          {f.goals.length === 0 ? <p className="text-muted">Für {year} gibt es keine Ziele. Mit Bonus gehören sie an den Anfang des Jahres: Kommen sie zu spät, kann der Mitarbeiter Schadensersatz verlangen (BAG 19.02.2025, 10 AZR 57/24).</p> : (
            <ul className="border border-line rounded-lg">{f.goals.map((g) => <li key={g.id} className="flex items-start gap-3 px-4 py-2 border-t border-line first:border-0"><span className="min-w-0 flex-1"><span className="block">{g.title}</span><span className="block text-sm text-muted">{[g.measure, g.due && `bis ${formatDate(g.due)}`, `Gewicht ${g.weight.toLocaleString('de-DE')} %`].filter(Boolean).join(', ')}</span></span>{g.achieved === null ? <Badge>offen</Badge> : <Badge tone={g.achieved >= 100 ? 'good' : g.achieved >= 50 ? 'warn' : 'bad'}>{g.achieved.toLocaleString('de-DE')} %</Badge>}</li>)}</ul>
          )}
          {f.bonus.amount > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex-1">{paid ? `Bonus ${formatEuro(f.bonus.paid!)} mit dem Lohn ${formatMonth(f.bonus.paidMonth!)}` : f.payable === null ? `Bonus bis ${formatEuro(f.bonus.amount)}, sobald alle Ziele bewertet sind` : `Erreicht ${f.reached!.toLocaleString('de-DE')} %, Bonus ${formatEuro(f.payable)}`}</span>
              {write && (paid ? <Button size="sm" icon={Undo2} busy={pay.isPending} onClick={() => pay.mutate({ ...ids, year, month: null })}>Zurückholen</Button> : f.payable !== null && f.payable > 0 && <Button size="sm" look="primary" icon={Banknote} onClick={() => setMonth(today().slice(0, 7))}>Mit dem Lohn zahlen</Button>)}
            </div>
          )}
        </section>
        <section className="grid grid-cols-1 gap-2.5">
          <h3 className="font-semibold">Gespräche</h3>
          {f.talks.length === 0 && <p className="text-muted">Noch kein Gespräch festgehalten.</p>}
          {f.talks.map((t) => (
            <article key={t.id} className="border border-line rounded-lg px-4 py-3 grid grid-cols-1 gap-2">
              <header className="flex flex-wrap items-center gap-2"><span className="font-medium flex-1">{kinds[t.kind]}, {formatDate(t.day)}</span>{t.documentId ? <Badge tone="good">in der Personalakte</Badge> : t.status === 'planned' && <Badge tone="accent">geplant</Badge>}
                {write && !t.documentId && <>{t.status === 'done' && <Button size="sm" icon={FileText} busy={look.isPending} onClick={() => showTalk(t)}>Protokoll</Button>}<Button look="quiet" size="sm" icon={Pencil} aria-label="Ändern" onClick={() => setTalk(t)} /><Button look="quiet" size="sm" icon={Trash2} aria-label="Löschen" onClick={async () => (await confirm({ title: 'Gespräch löschen?', text: 'Die Notizen verschwinden.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: t.id })} /></>}
              </header>
              {([['Rückblick', t.review], ['Wünsche und Entwicklung', t.wishes], ['Vereinbart', t.agreed]] as const).filter(([, v]) => v).map(([k, v]) => <p key={k} className="whitespace-pre-wrap"><span className="block text-sm text-muted">{k}</span>{v}</p>)}
            </article>
          ))}
        </section>
      </div>
      {talk && <TalkDialog talk={talk === 'new' ? null : talk} employeeId={employeeId} onClose={() => setTalk(null)} />}
      {goals && <GoalsDialog file={f} year={year} onClose={() => setGoals(false)} />}
      {paper && <PdfDialog title={paper.title} pdf={paper.pdf} access={f.hasAccess} filing={fileTalk.isPending || fileGoals.isPending} onFile={paper.file} onClose={() => setPaper(null)} />}
      {month && <Dialog open size="sm" title={`${formatEuro(f.payable ?? 0)} Bonus zahlen`} hint="Lohnart 2030, steuerpflichtig als sonstiger Bezug." onClose={() => setMonth(null)} footer={<><Button onClick={() => setMonth(null)}>Abbrechen</Button><Button look="primary" busy={pay.isPending} onClick={() => pay.mutate({ ...ids, year, month })}>An den Lohn geben</Button></>}><Field label="Mit der Abrechnung"><Select value={month} onChange={setMonth} options={[0, 1, 2, 3].map((n) => addMonths(`${today().slice(0, 7)}-01`, n).slice(0, 7)).map((m) => ({ value: m, label: formatMonth(m) }))} /></Field></Dialog>}
    </Sheet>
  )
}

function TalkDialog({ talk: t, employeeId, onClose }: { talk: Talk | null; employeeId: number; onClose: () => void }) {
  const client = useClient()
  const [kind, setKind] = useState<Talk['kind']>(t?.kind ?? 'year')
  const [day, setDay] = useState<string | null>(t?.day ?? today())
  const [v, setV] = useState({ review: t?.review ?? '', wishes: t?.wishes ?? '', agreed: t?.agreed ?? '' })
  const future = day !== null && day > today()
  const [done, setDone] = useState(t?.status === 'done')
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.hr.saveTalk.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const area = (key: keyof typeof v, label: string, placeholder: string) => <Field label={label} error={error?.field === key ? error.message : undefined}><TextArea rows={3} value={v[key]} placeholder={placeholder} onChange={(text) => setV({ ...v, [key]: text })} /></Field>
  return (
    <Dialog open title={t ? 'Gespräch ändern' : 'Gespräch'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="talk" disabled={!day} busy={save.isPending}>Speichern</Button></>}>
      <Form id="talk" className="grid grid-cols-1 gap-3.5" onSubmit={() => day && save.mutate({ clientId: client.id, id: t?.id ?? null, employeeId, kind, day, ...v, done: done && !future })}>
        <Fields><Field label="Art"><Select value={kind} onChange={setKind} options={kinds} /></Field><Field label="Tag" hint={future ? 'Wird als Termin gespeichert.' : undefined}><DateInput value={day} onChange={setDay} /></Field></Fields>
        {area('review', 'Rückblick', 'Was lief gut, was nicht?')}{area('wishes', 'Wünsche und Entwicklung', 'Aufgaben, Weiterbildung, Arbeitszeit')}{area('agreed', 'Vereinbart', 'Wer macht was bis wann?')}
        {!future && <Switch checked={done} onChange={setDone} label="Das Gespräch hat stattgefunden" hint="Danach gibt es ein Protokoll zum Unterschreiben." />}
        {error && !['review', 'wishes', 'agreed'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}
