import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Dialog, Empty, Field, Fields, Form, Segmented, Select, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { RiskBadge } from './Gwg.tsx'
import { Due } from './parts.tsx'

type Data = Out<'practice', 'qualityRisks'>
type Risk = Data['rows'][number]

/** For firms that carry out audits: what endangers their quality, and what they do about it. */
export function QualityRisks() {
  const me = useMe()
  const { data } = api.practice.qualityRisks.use()
  const [open, setOpen] = useState<Risk | 'new' | null>(null)
  if (!data) return <Spinner />
  const topic = new Map(data.topics.map((t) => [t.key, t.title]))
  return (
    <Card flush title="Risiken für die Qualität der Prüfungen" actions={me.chief && <Button size="sm" icon={Plus} onClick={() => setOpen('new')}>Risiko</Button>}>
      <Table rows={data.rows} rowKey={(r) => r.id} onRow={me.chief ? setOpen : undefined} empty={<Empty title="Noch keine Risiken bewertet">Ziele, Risiken und Maßnahmen, einmal im Jahr neu überlegt (§ 55b Abs. 2 WPO).</Empty>} columns={[
        { key: 'risk', label: 'Risiko', sortable: false, render: (r) => <span className="block py-1 whitespace-normal">{r.risk}<span className="block text-sm text-muted">{r.response}</span></span> },
        { key: 'chapter', label: 'Thema', wide: true, width: 230, className: 'text-muted', value: (r) => topic.get(r.chapter) ?? '' }, { key: 'level', label: 'Stufe', width: 90, value: (r) => r.likelihood * r.impact, render: (r) => <RiskBadge risk={r.level} /> },
        { key: 'next', label: 'Wieder ansehen', wide: true, width: 140, value: (r) => r.next ?? '', render: (r) => (r.next ? <Due date={r.next} /> : <Badge tone="warn">Noch nicht</Badge>) },
      ]} />
      {open && <RiskDialog key={open === 'new' ? 0 : open.id} risk={open === 'new' ? undefined : open} topics={data.topics} onClose={() => setOpen(null)} />}
    </Card>
  )
}

const scale = (words: [string, string, string]) => words.map((label, n) => ({ value: String(n + 1), label }))
function RiskDialog({ risk: r, topics, onClose }: { risk?: Risk; topics: Data['topics']; onClose: () => void }) {
  const [form, setForm] = useState({ chapter: r?.chapter ?? topics[0]!.key, objective: r?.objective ?? '', risk: r?.risk ?? '', likelihood: r?.likelihood ?? 2, impact: r?.impact ?? 2, response: r?.response ?? '', note: r?.note ?? '' })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveQualityRisk.useMutation({ success: 'Gespeichert. In einem Jahr wieder ansehen.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const retire = api.practice.retireQualityRisk.useMutation({ success: 'Risiko entfernt.', onSuccess: onClose })
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open size="lg" onClose={onClose} title={r ? 'Risiko ansehen' : 'Neues Risiko'} hint={r?.checkedAt ? `Zuletzt angesehen am ${formatDate(r.checkedAt)}${r.by ? ` von ${r.by}` : ''}` : r ? 'Beispiel dieser Software. Bitte an Ihre Praxis anpassen.' : undefined} footer={<>{r && <Button look="quiet" className="mr-auto" icon={Trash2} aria-label="Risiko entfernen" onClick={() => retire.mutate({ id: r.id })} />}<Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="risk" look="primary" busy={save.isPending}>{r ? 'Angesehen, speichern' : 'Speichern'}</Button></>}>
      <Form id="risk" className="grid gap-3.5" onSubmit={() => save.mutate({ id: r?.id, ...form })}>
        {error && !['objective', 'risk', 'response'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Fields><Field label="Thema"><Select value={form.chapter} onChange={(chapter) => set({ chapter })} options={topics.map((t) => ({ value: t.key, label: t.title }))} /></Field><Field label="Ziel" error={wrong('objective')}><TextInput value={form.objective} onChange={(objective) => set({ objective })} /></Field></Fields>
        <Field label="Was gefährdet das Ziel?" error={wrong('risk')}><TextInput value={form.risk} onChange={(risk) => set({ risk })} /></Field>
        <Fields><Field label="Kommt vor"><Segmented label="Häufigkeit" value={String(form.likelihood)} onChange={(v) => set({ likelihood: Number(v) })} items={scale(['selten', 'manchmal', 'oft'])} /></Field><Field label="Folgen"><Segmented label="Folgen" value={String(form.impact)} onChange={(v) => set({ impact: Number(v) })} items={scale(['gering', 'mittel', 'hoch'])} /></Field></Fields>
        <Field label="Was tun Sie dagegen?" error={wrong('response')}><TextArea rows={2} value={form.response} onChange={(response) => set({ response })} /></Field>
        <Field label="Notiz zur Überprüfung"><TextInput value={form.note} onChange={(note) => set({ note })} placeholder="Hat im letzten Jahr genügt" /></Field>
      </Form>
    </Dialog>
  )
}
