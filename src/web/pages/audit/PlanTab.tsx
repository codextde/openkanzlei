import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { type Base, bases, riskLevel } from '~/core/audit/materiality.ts'
import { purposes, type Purpose } from '~/core/audit/programme.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, DateInput, Dialog, Empty, Facts, Field, Fields, Form, NumberInput, Segmented, Select, Table, TextArea, TextInput } from '../../kit/index.ts'
import type { FileData, TabProps } from './AuditPage.tsx'
import { Late, Saved, TwoLines, Weight } from './shared.tsx'
import { FoundationCard, ScopeCard } from './SpecialCards.tsx'

type Risk = Omit<FileData['risks'][number], 'id'> & { id?: number }

export function PlanTab({ file, edit }: TabProps) {
  const client = useClient()
  const { plan, measure, figures } = file
  const save = api.audit.savePlan.useMutation()
  const set = (change: Partial<typeof plan>) => save.mutate({ clientId: client.id, id: file.id, plan: change })
  const off = { disabled: !edit }
  const number = (key: 'percent' | 'performancePercent' | 'trivialPercent', digits: number) => <Late<number | null> required value={plan[key]} onSave={(v) => set({ [key]: v })}>{(f) => <NumberInput digits={digits} {...off} {...f} />}</Late>
  return (
    <div className="grid gap-4 xl:grid-cols-2 items-start">
      <div className="grid gap-4"><Card title="Auftrag">
        <div className="grid gap-3.5">
          <Field label="Zweck"><Select value={plan.purpose} {...off} onChange={(purpose: Purpose) => set({ purpose })} options={(Object.keys(purposes) as Purpose[]).map((p) => ({ value: p, label: purposes[p] }))} /></Field>
          <Fields><Field label="Verantwortlich"><Saved value={plan.lead} onSave={(lead) => set({ lead })} {...off} /></Field><Field label="Zweite Durchsicht"><Saved value={plan.reviewer} onSave={(reviewer) => set({ reviewer })} {...off} /></Field></Fields>
          <Fields><Field label="Beginn"><Late value={plan.start} onSave={(start) => set({ start })}>{(f) => <DateInput {...off} {...f} />}</Late></Field><Field label="Ende"><Late value={plan.until} onSave={(until) => set({ until })}>{(f) => <DateInput {...off} {...f} />}</Late></Field></Fields>
          <Field label="Geschäft und Umfeld" hint="Womit verdient der Mandant Geld, wer entscheidet, was hat sich geändert?"><Saved long={5} value={plan.business} onSave={(business) => set({ business })} {...off} /></Field>
        </div>
      </Card>
      <FoundationCard file={file} /></div>
      <div className="grid gap-4">{file.cooperative && <ScopeCard file={file} edit={edit} cooperative={file.cooperative} />}
      {(!file.cooperative || file.cooperative.scope.withAccounts) && <Card title="Wesentlichkeit">
        <div className="grid gap-3.5">
          <Field label="Bezugsgröße" hint={bases[plan.base].when}><Select value={plan.base} {...off} onChange={(base: Base) => set({ base, percent: bases[base].typical, baseReason: bases[base].when })} options={(Object.keys(bases) as Base[]).map((b) => ({ value: b, label: `${bases[b].label}: ${formatEuro(figures[b])}` }))} /></Field>
          <Fields columns={3}>
            <Field label="Prozent davon">{number('percent', 2)}</Field>
            <Field label="Je Posten in %">{number('performancePercent', 0)}</Field>
            <Field label="Unbeachtlich in %">{number('trivialPercent', 0)}</Field>
          </Fields>
          {measure.unusual && <Callout tone="warn">Üblich sind bei dieser Bezugsgröße {bases[plan.base].range[0].toLocaleString('de-DE')} bis {bases[plan.base].range[1].toLocaleString('de-DE')} %. Die Abweichung gehört begründet.</Callout>}
          <div className="rounded-lg bg-sunken px-4 py-3">
            <Facts items={[['Für den ganzen Abschluss', <b key="a">{formatEuro(measure.total)}</b>], ['Für einzelne Posten', formatEuro(measure.performance)], ['Kleinere Fehler werden nicht gesammelt', formatEuro(measure.trivial)]]} />
          </div>
          <Field label="Begründung"><Saved long={2} value={plan.baseReason} onSave={(baseReason) => set({ baseReason })} {...off} /></Field>
          {file.before && <p className="text-sm text-muted">Vorjahr zum Vergleich: {bases[plan.base].label} {formatEuro(file.before[plan.base])}.</p>}
        </div>
      </Card>}</div>
      <Risks file={file} edit={edit} />
    </div>
  )
}

const levels = [1, 2, 3] as const
const words = { 1: 'gering', 2: 'mittel', 3: 'hoch' } as const
const shade = { high: 'bg-bad-soft text-bad', medium: 'bg-warn-soft text-warn', low: 'bg-sunken text-muted' }
function Risks({ file, edit }: TabProps) {
  const [editing, setEditing] = useState<Risk | null>(null)
  return (
    <Card className="xl:col-span-2" title="Risiken" actions={edit && <Button size="sm" icon={Plus} onClick={() => setEditing({ position: file.positions[0]!.key, title: '', likelihood: 2, impact: 2, response: '' })}>Risiko</Button>}>
      <div className="grid gap-5 lg:grid-cols-[230px_minmax(0,1fr)] items-start">
        <div>
          <div className="grid grid-cols-[auto_1fr_1fr_1fr] gap-1 text-sm">
            {[...levels].reverse().map((impact) => [
              <span key={`l${impact}`} className="self-center pr-2 text-muted">{words[impact]}</span>,
              ...levels.map((likelihood) => <div key={`${impact}${likelihood}`} className={`h-11 grid place-items-center rounded-md font-medium ${shade[riskLevel(likelihood, impact)]}`}>{file.risks.filter((r) => r.likelihood === likelihood && r.impact === impact).length || ''}</div>),
            ])}
            <span />{levels.map((l) => <span key={l} className="text-center text-muted">{words[l]}</span>)}
          </div>
          <p className="text-sm text-muted mt-1.5">Nach oben: Auswirkung. Nach rechts: Wahrscheinlichkeit.</p>
        </div>
        <div className="-mx-4 lg:mx-0 lg:border lg:border-line lg:rounded-lg">
          <Table rows={file.risks} rowKey={(r) => r.id} onRow={edit ? setEditing : undefined} empty={<Empty title="Keine Risiken festgehalten">Ein Risiko sagt, wo der Abschluss am ehesten falsch ist, und was dagegen getan wird.</Empty>} columns={[
            { key: 'level', label: 'Stufe', width: 84, value: (r) => -r.likelihood * r.impact, render: (r) => <Weight value={riskLevel(r.likelihood, r.impact)} /> },
            { key: 'title', label: 'Risiko', render: (r) => <TwoLines top={r.title}>{file.positions.find((p) => p.key === r.position)?.title}</TwoLines> },
            { key: 'response', label: 'Antwort', wide: true },
            { key: 'edit', label: '', width: 40, render: () => edit && <Pencil size={14} className="text-faint" /> },
          ]} />
        </div>
      </div>
      {editing && <RiskDialog key={editing.id ?? 'new'} file={file} risk={editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}
function RiskDialog({ file, risk, onClose }: { file: FileData; risk: Risk; onClose: () => void }) {
  const client = useClient()
  const [draft, setDraft] = useState(risk)
  const save = api.audit.saveRisk.useMutation({ onSuccess: onClose })
  const remove = api.audit.removeRisk.useMutation({ onSuccess: onClose })
  const set = (change: Partial<Risk>) => setDraft({ ...draft, ...change })
  const choice = (key: 'likelihood' | 'impact') => <Segmented value={String(draft[key])} onChange={(v) => set({ [key]: Number(v) })} items={levels.map((l) => ({ value: String(l), label: words[l] }))} />
  return (
    <Dialog open onClose={onClose} title={risk.id ? 'Risiko ändern' : 'Neues Risiko'} footer={<>{risk.id && <Button look="danger" icon={Trash2} className="mr-auto" onClick={() => remove.mutate({ clientId: client.id, id: risk.id! })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="risk" disabled={!draft.title.trim()} busy={save.isPending}>Speichern</Button></>}>
      <Form id="risk" className="grid gap-3.5" onSubmit={() => draft.title.trim() && save.mutate({ clientId: client.id, fileId: file.id, ...draft })}>
        <Field label="Was könnte falsch sein?"><TextInput autoFocus value={draft.title} onChange={(title) => set({ title })} /></Field>
        <Field label="Bereich"><Select value={draft.position} onChange={(position) => set({ position })} options={file.positions.map((p) => ({ value: p.key, label: p.title }))} /></Field>
        <Fields><Field label="Wahrscheinlichkeit">{choice('likelihood')}</Field><Field label="Auswirkung">{choice('impact')}</Field></Fields>
        <Field label="Antwort darauf" hint="Welche Prüfung nimmt das Risiko?"><TextArea rows={3} value={draft.response} onChange={(response) => set({ response })} /></Field>
      </Form>
    </Dialog>
  )
}
