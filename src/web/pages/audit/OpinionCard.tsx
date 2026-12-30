import { useState } from 'react'
import { FileText, Pencil, Trash2 } from 'lucide-react'
import { type FoundationJudgement, opinionKinds, type OpinionKind, opinionText } from '~/core/audit/opinion.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, Field, Form, Select, Sheet, TextArea, TextInput } from '../../kit/index.ts'
import type { TabProps } from './AuditPage.tsx'

const tones = { unqualified: 'good', qualified: 'warn', adverse: 'bad', disclaimer: 'bad' } as const

/** The text of the audit opinion. Whoever signs it does so outside of this program. */
export function OpinionCard({ file, edit }: TabProps) {
  const client = useClient()
  const [editing, setEditing] = useState(false)
  const o = file.opinion
  const draft = !file.finishedAt && file.open.length > 0
  return (
    <Card title="Prüfungsurteil nach § 322 HGB" actions={o && <>{!o.text.missing.length && <Button size="sm" icon={FileText} href={fileUrl(`audit/${client.id}/opinion/${file.id}`)}>PDF</Button>}{edit && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Ändern</Button>}</>}>
      {file.accounts?.optional && <Callout tone="accent" title="Kein Bestätigungsvermerk vorgeschrieben">Einen Bestätigungsvermerk verlangt das Gesetz nur bei großen Genossenschaften. Sonst berichtet der Prüfungsverband über das Ergebnis (§ 58 GenG).</Callout>}
      {o ? (
        <div className="grid gap-2">
          <div className="flex gap-1.5"><Badge tone={tones[o.kind]}>{opinionKinds[o.kind]}</Badge>{draft && <Badge>Entwurf</Badge>}</div>
          <p>{o.text.title}</p>
          {o.reason && <p className="text-muted">{o.reason}</p>}
          {draft && <p className="text-muted">Solange Punkte offen sind, trägt das PDF den Vermerk „Entwurf“ und nennt sie.</p>}
          {o.text.missing.length > 0 && <Callout tone="warn">Es fehlt noch: {o.text.missing.join(', ')}.</Callout>}
        </div>
      ) : <div className="grid gap-3 justify-items-start"><p className="text-muted">Wählen Sie das Ergebnis der Prüfung. Daraus entsteht der Text zum Unterschreiben.</p>{edit && <Button onClick={() => setEditing(true)}>Urteil wählen</Button>}</div>}
      <p className="text-sm text-muted mt-3">Der Text ist eine eigene Vorlage nach dem Gesetz, keine Vorlage des Instituts der Wirtschaftsprüfer. Gültig wird er erst mit der Unterschrift {file.accounts?.entity.law === 'cooperative' ? 'des Prüfungsverbands' : 'eines Wirtschaftsprüfers'}.</p>
      {editing && <OpinionSheet file={file} onClose={() => setEditing(false)} />}
    </Card>
  )
}

function OpinionSheet({ file, onClose }: { file: TabProps['file']; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const o = file.opinion
  const { data: place } = api.audit.opinionPlace.use({ clientId: client.id })
  const [draft, setDraft] = useState({ kind: (o?.kind ?? 'unqualified') as OpinionKind, report: o?.report ?? false, reason: o?.reason ?? '', concern: o?.concern ?? '', emphasis: o?.emphasis ?? '', exhausted: o?.exhausted ?? false, place: o?.place ?? null as string | null, foundation: (o?.foundation ?? null) as FoundationJudgement | false | null })
  const accounts = file.accounts!
  const save = api.audit.saveOpinion.useMutation({ onSuccess: onClose })
  const set = (change: Partial<typeof draft>) => setDraft({ ...draft, ...change })
  const text = opinionText({ ...draft, accounts, client: client.name, city: client.city ?? '', start: year.start, end: year.end })
  return (
    <Sheet open size="xl" onClose={onClose} title="Prüfungsurteil" hint="Rechts entsteht der Text" footer={<>{o && <Button look="danger" icon={Trash2} className="mr-auto" onClick={() => save.mutate({ clientId: client.id, id: file.id, opinion: null })}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="opinion" busy={save.isPending}>Speichern</Button></>}>
      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)] items-start">
        <Form id="opinion" className="grid gap-3.5" onSubmit={() => save.mutate({ clientId: client.id, id: file.id, opinion: { ...draft, report: draft.report && accounts.management, place: draft.place ?? place ?? '' } })}>
          <Field label="Ergebnis"><Select value={draft.kind} onChange={(kind) => set({ kind })} options={opinionKinds} /></Field>
          {draft.kind !== 'unqualified' && <Field label={draft.kind === 'qualified' ? 'Grund und Tragweite der Einschränkung' : 'Grund der Versagung'} hint="Was ist betroffen, um welchen Betrag, mit welcher Folge für den Abschluss?"><TextArea rows={5} value={draft.reason} onChange={(reason) => set({ reason })} /></Field>}
          {draft.kind === 'disclaimer' && <Checkbox checked={draft.exhausted} onChange={(exhausted) => set({ exhausted })} label="Alle angemessenen Möglichkeiten zur Klärung sind ausgeschöpft" />}
          {accounts.management && <Checkbox checked={draft.report} onChange={(report) => set({ report })} label="Der Lagebericht wurde mitgeprüft" />}
          {accounts.foundation && <FoundationFields value={draft.foundation} onChange={(foundation) => set({ foundation })} />}
          <Field label="Risiken für den Fortbestand" hint="Leer lassen, wenn es keine gibt"><TextArea rows={3} value={draft.concern} onChange={(concern) => set({ concern })} /></Field>
          <Field label="Hinweis ohne Einschränkung" hint="Worauf der Leser besonders achten soll"><TextArea rows={3} value={draft.emphasis} onChange={(emphasis) => set({ emphasis })} /></Field>
          <Field label="Ort der Niederlassung"><TextInput value={draft.place ?? place ?? ''} onChange={(value) => set({ place: value })} /></Field>
        </Form>
        <article className="rounded-lg border border-line p-5 grid gap-3">
          <h3 className="font-semibold text-lg">{text.title}</h3>
          <p>{text.to}</p>
          {text.sections.map((s) => <section key={s.title} className="grid gap-1.5"><h4 className="font-semibold">{s.title}</h4>{s.text.map((t) => <p key={t} className="whitespace-pre-line">{t}</p>)}</section>)}
        </article>
      </div>
    </Sheet>
  )
}

const kept = { kept: 'Ungeschmälert erhalten', lost: 'Nicht erhalten' }
const used = { met: 'Satzungsgemäß', not: 'Nicht in vollem Umfang satzungsgemäß' }
/** The two questions state law adds for a foundation; a judgement only once both are answered. */
function FoundationFields({ value, onChange }: { value: FoundationJudgement | false | null; onChange: (value: FoundationJudgement | false | null) => void }) {
  const [answers, setAnswers] = useState<Partial<FoundationJudgement>>(value || {})
  const { capital, use, reason = '' } = answers
  const answer = (change: Partial<FoundationJudgement>) => {
    const next = { ...answers, ...change }
    setAnswers(next)
    onChange(next.capital && next.use ? { capital: next.capital, use: next.use, reason: next.reason ?? '' } : null)
  }
  return (
    <div className="grid gap-3.5">
      <Checkbox checked={value === false} onChange={(outside) => (outside ? onChange(false) : answer({}))} label="Grundstockvermögen und Verwendung der Mittel gehören nicht zum Auftrag" />
      {value !== false && <Field label="Grundstockvermögen"><Select value={capital} onChange={(next) => answer({ capital: next })} options={kept} /></Field>}
      {value !== false && <Field label="Verwendung der Mittel"><Select value={use} onChange={(next) => answer({ use: next })} options={used} /></Field>}
      {value !== false && (capital === 'lost' || use === 'not') && <Field label="Feststellung dazu"><TextArea rows={3} value={reason} onChange={(next) => answer({ reason: next })} /></Field>}
    </div>
  )
}
