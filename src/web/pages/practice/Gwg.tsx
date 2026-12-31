import { useState } from 'react'
import { FileText, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { type RiskArea, riskAreas, type RiskFactor, riskFacts, riskLevel, type RiskLevel } from '~/core/practice/gwg.ts'
import { risks } from '~/server/modules/practice/kinds.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, NumberInput, Segmented, Select, Spacer, Spinner, Stat, Stats, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { SuspicionDialog, SuspicionSheet } from './Suspicion.tsx'
import { Due, StaffSelect } from './parts.tsx'
import { TrainingDialog } from './Staff.tsx'

type Board = Out<'practice', 'gwgBoard'>
type Safeguard = Board['safeguards'][number]
const tone: Record<RiskLevel, 'good' | 'plain' | 'warn'> = { low: 'good', normal: 'plain', high: 'warn' }
export const RiskBadge = ({ risk }: { risk: RiskLevel }) => <Badge tone={tone[risk]}>{risks[risk]}</Badge>
const states = { ok: 'In Ordnung', gap: 'Lücke', na: 'Entfällt' } as const

/** What the money laundering act asks of the firm itself; the checks of the clients are in their sheets. */
export function Gwg() {
  const me = useMe()
  const mayWrite = useCan('kanzlei:write')
  const { data } = api.practice.gwgBoard.use()
  const [dialog, setDialog] = useState<'settings' | 'report' | 'edit' | 'training' | null>(null)
  const [safeguard, setSafeguard] = useState<Safeguard | null>(null)
  const start = api.practice.startAnalysis.useMutation({ onSuccess: () => setDialog('edit') })
  if (!data) return <Spinner />
  const { settings, current, draft, figures } = data
  const now = today()
  const overdue = current?.reviewAt && current.reviewAt <= now
  const close = () => setDialog(null)
  const staff = [settings.leadId && 'lead', settings.officerId && 'officer'].filter(Boolean).length
  return (
    <>
      <Toolbar>
        <span className="text-muted">Pflichten der Kanzlei nach §§ 4 bis 8 GwG. Die Prüfung einzelner Mandanten steht in deren Akte.</span>
        <Spacer />
        {me.chief && <Button onClick={() => setDialog('settings')}>Zuständigkeit</Button>}
        <Button icon={ShieldAlert} onClick={() => setDialog('report')}>Verdacht melden</Button>
      </Toolbar>
      {staff === 0 && <Callout tone="warn" title="Es ist noch niemand zuständig" actions={me.chief && <Button size="sm" onClick={() => setDialog('settings')}>Festlegen</Button>}>Ein Mitglied der Leitung verantwortet das Risikomanagement und gibt die Risikoanalyse frei (§ 4 Abs. 3 GwG).</Callout>}
      <Stats>
        <Stat label="Risiko der Kanzlei" value={current ? risks[current.risk] : '–'} delta={current ? `Fassung ${current.version}` : 'noch keine Analyse'} tone={current ? 'plain' : 'warn'} />
        <Stat label="Nächste Überprüfung" value={current ? formatDate(current.reviewAt) : '–'} delta={overdue ? 'überfällig' : undefined} tone="bad" />
        <Stat label="Mandanten mit erhöhtem Risiko" value={figures.high} delta={`von ${figures.clients}`} />
        <Stat label="Prüfung fehlt oder abgelaufen" value={figures.unchecked} href="/mandanten?pruefen=aml" tone={figures.unchecked ? 'warn' : 'plain'} delta={figures.unchecked ? 'bitte nachholen' : 'alle geprüft'} />
      </Stats>

      <Card title="Risikoanalyse" actions={<>
        {current && <Button size="sm" icon={FileText} href={fileUrl(`/practice/gwg/${current.id}`)}>PDF</Button>}
        {me.chief && (draft ? <Button size="sm" onClick={() => setDialog('edit')}>Entwurf bearbeiten</Button> : <Button size="sm" busy={start.isPending} onClick={() => start.mutate({})}>{current ? 'Neue Fassung' : 'Analyse beginnen'}</Button>)}
      </>}>
        {!current && !draft ? <p className="text-muted">Jede Kanzlei bewertet ihre eigenen Risiken, schreibt sie auf und prüft sie regelmäßig (§ 5 GwG). Die Analyse beginnt mit zehn Risiken aus dem Gesetz, die Sie bewerten und ergänzen.</p> : (
          <>
            {draft && <div className="mb-3"><Callout title={`Fassung ${draft.version} ist in Arbeit`}>Sie gilt, sobald {data.mayApprove ? 'Sie sie freigeben' : 'das verantwortliche Mitglied der Leitung sie freigibt'}.</Callout></div>}
            {current && <><p>{current.summary}</p><p className="text-sm text-muted mt-1.5">Freigegeben am {formatDate(current.approvedAt?.slice(0, 10))}{current.by && ` von ${current.by}`}.</p></>}
            <ul className="mt-3">
              {(current ?? draft)!.factors.filter((f) => riskLevel(f) !== 'low').map((f) => (
                <li key={f.key} className="flex gap-3 py-2 border-t border-line"><span className="w-20 shrink-0"><RiskBadge risk={riskLevel(f)} /></span><span className="min-w-0">{f.title}{f.measures && <span className="block text-sm text-muted">{f.measures}</span>}</span></li>
              ))}
            </ul>
            {data.older.length > 0 && <p className="text-sm text-muted mt-3">Frühere Fassungen: {data.older.map((o, n) => <span key={o.id}>{n > 0 && ', '}<a className="text-accent" href={fileUrl(`/practice/gwg/${o.id}`)} target="_blank" rel="noreferrer">{o.version} vom {formatDate(o.approvedAt?.slice(0, 10))}</a></span>)}</p>}
          </>
        )}
      </Card>

      {data.inCharge && <Cases />}

      <Card flush title="Interne Sicherungsmaßnahmen">
        <Table rows={data.safeguards} rowKey={(s) => s.key} onRow={me.chief && mayWrite ? setSafeguard : undefined} columns={[
          { key: 'title', label: 'Maßnahme', sortable: false, render: (s) => <span className="block py-1 whitespace-normal">{s.title}<span className="block text-sm text-muted">{s.last?.note || s.hint}</span></span> },
          { key: 'law', label: 'Grundlage', wide: true, width: 150, sortable: false, className: 'text-muted whitespace-nowrap' },
          { key: 'state', label: 'Stand', width: 110, value: (s) => s.last?.state ?? '', render: (s) => (s.last ? <Badge tone={s.last.state === 'ok' ? 'good' : s.last.state === 'gap' ? 'warn' : 'plain'}>{states[s.last.state]}</Badge> : <Badge tone="warn">Offen</Badge>) },
          { key: 'next', label: 'Wieder prüfen', wide: true, width: 130, value: (s) => s.last?.nextAt ?? '', render: (s) => s.last && <Due date={s.last.nextAt} /> },
        ]} />
      </Card>

      <Card flush title="Unterrichtung der Mitarbeiter" actions={me.chief && <Button size="sm" icon={Plus} onClick={() => setDialog('training')}>Schulung eintragen</Button>}>
        <Table rows={data.trained} rowKey={(t) => t.id} columns={[
          { key: 'name', label: 'Wer' }, { key: 'title', label: 'Letzte Schulung', wide: true, render: (t) => t.title ?? <span className="text-faint">noch keine</span> }, { key: 'date', label: 'Am', type: 'date', width: 110 },
          { key: 'next', label: 'Wieder bis', width: 130, value: (t) => t.next ?? '', render: (t) => (t.next ? <Due date={t.next} /> : <Badge tone="warn">Fehlt</Badge>) },
        ]} />
      </Card>

      {dialog === 'settings' && <SettingsDialog settings={settings} onClose={close} />}
      {dialog === 'report' && <SuspicionDialog onClose={close} />}
      {dialog === 'training' && <TrainingDialog aml onClose={close} />}
      {dialog === 'edit' && draft && <AnalysisDialog key={draft.id} draft={draft} figures={figures} mayApprove={data.mayApprove} onClose={close} />}
      {safeguard && <SafeguardDialog safeguard={safeguard} onClose={() => setSafeguard(null)} />}
    </>
  )
}

function Cases() {
  const { data } = api.practice.suspicions.use()
  const [open, setOpen] = useState<number | null>(null)
  const row = data?.find((r) => r.id === open)
  return (
    <Card flush title="Verdachtsfälle">
      <Table rows={data} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} empty={<Empty icon={ShieldAlert} title="Kein Hinweis eingegangen">Hinweise aus der Kanzlei landen verschlüsselt hier. Dieses Register sehen nur Sie und Ihre Vertretung.</Empty>} columns={[
        { key: 'number', label: 'Nr.', width: 80, wide: true, className: 'whitespace-nowrap' }, { key: 'facts', label: 'Sachverhalt', sortable: false, render: (r) => <span className="block truncate max-w-[min(60ch,38vw)]">{r.facts}</span> }, { key: 'clientName', label: 'Mandant', wide: true, render: (r) => <span className="block truncate max-w-[26ch]">{r.clientName ?? '–'}</span> },
        { key: 'createdAt', label: 'Eingang', type: 'date', wide: true, width: 110, value: (r) => r.createdAt.slice(0, 10) }, { key: 'status', label: 'Stand', width: 130, render: (r) => <Badge tone={r.status === 'open' ? 'warn' : r.status === 'reported' ? 'accent' : 'plain'}>{r.status === 'open' ? 'Zu entscheiden' : r.status === 'reported' ? 'Gemeldet' : 'Nicht gemeldet'}</Badge> },
      ]} />
      {row && <SuspicionSheet row={row} onClose={() => setOpen(null)} />}
    </Card>
  )
}

function SettingsDialog({ settings, onClose }: { settings: Board['settings']; onClose: () => void }) {
  const [form, setForm] = useState(settings)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveGwgSettings.useMutation({ success: 'Zuständigkeit gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open onClose={onClose} title="Zuständig für Geldwäsche" hint="Nur diese Personen lesen das Register der Verdachtsfälle. Wer es bisher durfte, erfährt von einer Änderung." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="gwg" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="gwg" className="grid gap-3.5" onSubmit={() => save.mutate(form)}>
        <Field label="Verantwortlich in der Leitung" hint="Gibt die Risikoanalyse frei (§ 4 Abs. 3 GwG)." error={wrong('leadId')}><StaffSelect value={form.leadId} onChange={(leadId) => set({ leadId })} /></Field>
        <Field label="Geldwäschebeauftragter" hint="Nur, wenn Ihre Kammer ihn angeordnet hat (§ 7 Abs. 3 GwG). Sonst entscheidet die Leitung über Meldungen."><StaffSelect value={form.officerId} onChange={(officerId) => set({ officerId })} empty="Nicht bestellt" /></Field>
        <Field label="Vertretung" hint="Ordnet die Kammer einen Geldwäschebeauftragten an, gehört ab 2027 ein Stellvertreter dazu." error={wrong('deputyId')}><StaffSelect value={form.deputyId} onChange={(deputyId) => set({ deputyId })} /></Field>
        <Field label="Schulung alle … Monate" error={wrong('trainingMonths')}><NumberInput digits={0} value={form.trainingMonths} onChange={(n) => set({ trainingMonths: n ?? 12 })} /></Field>
      </Form>
    </Dialog>
  )
}

const three = (words: [string, string, string]) => words.map((label, n) => ({ value: String(n + 1), label }))
function AnalysisDialog({ draft, figures, mayApprove, onClose }: { draft: NonNullable<Board['draft']>; figures: Board['figures']; mayApprove: boolean; onClose: () => void }) {
  const [factors, setFactors] = useState<RiskFactor[]>(draft.factors)
  const [summary, setSummary] = useState(draft.summary)
  const [national, setNational] = useState(Boolean(draft.national))
  const [error, setError] = useState('')
  const fail = { onError: (e: { message: string }) => (setError(e.message), true) }
  const approve = api.practice.approveAnalysis.useMutation({ success: (o) => `Freigegeben. Nächste Überprüfung am ${formatDate(o.reviewAt)}.`, onSuccess: onClose, ...fail })
  const save = api.practice.saveAnalysis.useMutation(fail)
  const remove = api.practice.removeAnalysis.useMutation({ success: 'Entwurf gelöscht.', onSuccess: onClose })
  const change = (key: string, next: Partial<RiskFactor>) => (setFactors(factors.map((f) => (f.key === key ? { ...f, ...next } : f))), setError(''))
  const input = { id: draft.id, factors, summary, national }
  const fact = (f: RiskFactor) => f.fact && `${riskFacts[f.fact]}: ${figures[f.fact]}`
  return (
    <Dialog open size="xl" onClose={onClose} title={`Risikoanalyse, Fassung ${draft.version}`} hint="Bewerten Sie jedes Risiko für Ihre Kanzlei. Ab mittlerer Stufe braucht es eine Maßnahme." footer={<>
      <Button look="quiet" icon={Trash2} aria-label="Entwurf löschen" onClick={async () => (await confirm({ title: 'Entwurf löschen?', action: 'Löschen', danger: true })) && remove.mutate({ id: draft.id })} />
      <Button busy={save.isPending} onClick={() => save.mutate(input, { onSuccess: onClose })}>Entwurf speichern</Button>
      {mayApprove && <Button look="primary" busy={approve.isPending} onClick={() => save.mutate(input, { onSuccess: () => approve.mutate({ id: draft.id }) })}>Freigeben</Button>}
    </>}>
      <div className="grid gap-5">
        {error && <Callout tone="bad">{error}</Callout>}
        {(Object.keys(riskAreas) as RiskArea[]).map((area) => (
          <section key={area}>
            <h3 className="font-semibold mb-1">{riskAreas[area]}</h3>
            {factors.filter((f) => f.area === area).map((f) => (
              <div key={f.key} className="grid gap-2 py-3 border-t border-line">
                <div className="flex flex-wrap items-center gap-2">
                  {f.key.startsWith('own-') ? <TextInput aria-label="Risiko" className="flex-1 min-w-52!" value={f.title} onChange={(title) => change(f.key, { title })} placeholder="Welches Risiko?" /> : <span className="font-medium flex-1 min-w-52">{f.title}<span className="block text-sm font-normal text-muted">{[f.source, fact(f)].filter(Boolean).join(' · ')}</span></span>}
                  <RiskBadge risk={riskLevel(f)} />
                  {f.key.startsWith('own-') && <Button size="sm" look="quiet" icon={Trash2} aria-label="Risiko entfernen" onClick={() => setFactors(factors.filter((x) => x.key !== f.key))} />}
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                  <span className="flex items-center gap-2"><span className="text-muted">Kommt vor</span><Segmented label={`Häufigkeit: ${f.title}`} value={String(f.likelihood)} onChange={(v) => change(f.key, { likelihood: Number(v) })} items={three(['selten', 'manchmal', 'oft'])} /></span>
                  <span className="flex items-center gap-2"><span className="text-muted">Folgen</span><Segmented label={`Folgen: ${f.title}`} value={String(f.impact)} onChange={(v) => change(f.key, { impact: Number(v) })} items={three(['gering', 'mittel', 'hoch'])} /></span>
                </div>
                <div className="grid gap-2 md:grid-cols-2"><TextArea aria-label="Lage der Kanzlei" rows={2} value={f.note} onChange={(note) => change(f.key, { note })} placeholder="Wie ist es bei Ihnen?" /><TextArea aria-label="Maßnahmen" rows={2} value={f.measures} onChange={(measures) => change(f.key, { measures })} placeholder="Was tun Sie dagegen?" /></div>
              </div>
            ))}
            <Button size="sm" icon={Plus} onClick={() => setFactors([...factors, { key: `own-${crypto.randomUUID().slice(0, 8)}`, area, title: '', source: 'eigene Einschätzung', likelihood: 1, impact: 1, note: '', measures: '' }])}>Risiko ergänzen</Button>
          </section>
        ))}
        <Field label="Ergebnis in ein paar Sätzen"><TextArea rows={3} value={summary} onChange={(v) => (setSummary(v), setError(''))} placeholder="Regionale Kanzlei mit überwiegend langjährigen Mandanten. Erhöht ist das Risiko bei Betrieben mit viel Bargeld." /></Field>
        <Checkbox checked={national} onChange={(v) => (setNational(v), setError(''))} label="Die Nationale Risikoanalyse des Bundesfinanzministeriums ist berücksichtigt." />
      </div>
    </Dialog>
  )
}

function SafeguardDialog({ safeguard: s, onClose }: { safeguard: Safeguard; onClose: () => void }) {
  const [form, setForm] = useState({ state: s.last?.state ?? ('ok' as keyof typeof states), note: s.last?.note ?? '', date: today() as string | null })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.checkSafeguard.useMutation({ success: (o) => `Eingetragen. Wieder am ${formatDate(o.nextAt)}.`, onSuccess: onClose, onError: (e) => (setError(e), true) })
  return (
    <Dialog open onClose={onClose} title={s.title} hint={`${s.law} GwG. ${s.hint}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="safeguard" look="primary" busy={save.isPending}>Eintragen</Button></>}>
      <Form id="safeguard" className="grid gap-3.5" onSubmit={() => (form.date ? save.mutate({ key: s.key, ...form, date: form.date }) : setError({ field: 'date', message: 'Datum fehlt.' }))}>
        <Fields>
          <Field label="Ergebnis"><Select value={form.state} onChange={(state) => set({ state })} options={states} /></Field>
          <Field label="Geprüft am" error={error?.field === 'date' && error.message}><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
        </Fields>
        <Field label={form.state === 'ok' ? 'Notiz' : form.state === 'gap' ? 'Was fehlt, und wer kümmert sich?' : 'Warum gilt das nicht?'} error={error && error.field !== 'date' && error.message}><TextArea rows={3} value={form.note} onChange={(note) => set({ note })} /></Field>
        {s.last && <Facts items={[['Zuletzt', `${formatDate(s.last.date)}${s.last.by ? `, ${s.last.by}` : ''}`]]} />}
      </Form>
    </Dialog>
  )
}
