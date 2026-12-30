import { Plus } from 'lucide-react'
import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Checkbox, cx, Dialog, Empty, Field, Form, Segmented, Select, Spinner, TextArea, TextInput } from '../../kit/index.ts'
import { Grid, NoteTable } from './NoteTable.tsx'
import { Law, SavedText, useYear } from './parts.tsx'

export type NoteKind = 'anhang' | 'anlage' | 'bericht' | 'lage' | 'erklaerung' | 'bescheinigung' | 'unterBilanz'
type Data = Out<'closing', 'notes'>
type Item = Data['sections'][number]['items'][number]

/** Text built from blocks: conditions choose them, the books fill the gaps, everything can be rewritten. */
export function Notes({ kind }: { kind: NoteKind }) {
  const { key, may } = useYear()
  const { data } = api.closing.notes.use({ ...key, kind })
  const [editing, setEditing] = useState<Item | string | null>(null)
  const answer = api.closing.saveAnswers.useMutation()
  const copy = api.closing.copyNotes.useMutation({ success: 'Texte des Vorjahres übernommen' })
  if (!data) return <Spinner />
  const untouched = data.sections.every((s) => s.items.every((i) => i.source === 'library'))
  const values = [...data.values].sort((a, b) => Number(Boolean(a.computed || a.own)) - Number(Boolean(b.computed || b.own)))
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
      <div className="grid gap-4 min-w-0">
        {data.sections.map((s) => (
          <Card key={s.id} title={s.title} actions={may && <Button size="sm" look="quiet" icon={Plus} onClick={() => setEditing(s.id)}>Eigener Text</Button>}>
            {s.items.length === 0 && <p className="text-muted">Kein Baustein trifft zu.</p>}
            <div className="grid gap-4">{s.items.map((i) => <Block key={i.id} item={i} tables={data.tables} forms={data.forms} onEdit={() => setEditing(i)} />)}</div>
          </Card>
        ))}
        {data.sections.length === 0 && <Card><Empty title="Kein Text">Für diesen Mandanten ist hier nichts vorgesehen.</Empty></Card>}
      </div>
      <div className="grid gap-4">
        {data.missing.length > 0 && <Callout tone="warn" title={data.missing.length === 1 ? 'Eine Angabe fehlt' : `${data.missing.length} Angaben fehlen`}>{data.missing.map((m) => m.label).join(', ')}</Callout>}
        {may && data.previous && untouched && kind !== 'erklaerung' && <Card title="Vorjahr"><p className="text-muted mb-3">Geänderte und eigene Texte aus {data.previous} übernehmen.</p><Button busy={copy.isPending} onClick={() => copy.mutate(key)}>Übernehmen</Button></Card>}
        {data.questions.length > 0 && (
          <Card title="Fragen">
            <div className="grid gap-3">
              {data.questions.map((q) => (
                <div key={q.key} className="grid gap-1.5 justify-items-start"><span>{q.text}</span>
                  <Segmented label={q.text} value={q.value === null ? '' : q.value ? 'yes' : 'no'} onChange={(v) => may && answer.mutate({ ...key, flags: { [q.key]: v === 'yes' } })} items={[{ value: 'no', label: 'Nein' }, { value: 'yes', label: 'Ja' }]} />
                </div>
              ))}
            </div>
          </Card>
        )}
        {values.length > 0 && (
          <Card title="Angaben im Text">
            <div className="grid gap-2.5">
              {values.map((v) => (
                <Field key={v.name} label={<>{v.label} {v.own && <span className="text-accent">geändert</span>}</>}>
                  <SavedText aria-label={v.label} disabled={!may} className={cx('h-8!', !v.own && !v.computed && 'border-warn!')} placeholder={v.computed ?? 'fehlt'} value={v.own ?? ''} onSave={(value) => answer.mutate({ ...key, values: { [v.name]: value || null } })} />
                </Field>
              ))}
            </div>
          </Card>
        )}
      </div>
      {editing && <BlockDialog item={typeof editing === 'string' ? null : editing} section={typeof editing === 'string' ? editing : editing.section} sections={data.sections} onClose={() => setEditing(null)} />}
    </div>
  )
}

function Block({ item: i, tables, forms, onEdit }: { item: Item; tables: Data['tables']; forms: Data['forms']; onEdit: () => void }) {
  const { key, may } = useYear()
  const save = api.closing.editNote.useMutation()
  return (
    <article className={cx('grid gap-1.5', !i.included && 'opacity-55')}>
      <header className="flex items-center gap-2">
        <Checkbox disabled={!may} checked={i.included} onChange={(included) => save.mutate({ ...key, id: i.id, section: i.section, title: i.title, text: i.source === 'library' ? null : i.text, included })} label={<strong className="font-semibold">{i.title}</strong>} />
        {i.source !== 'library' && <Badge tone="accent">{i.source === 'own' ? 'eigener Text' : 'geändert'}</Badge>}
        <span className="flex-1" />{i.law && <span className="max-md:hidden"><Law>{i.law}</Law></span>}{may && <Button size="sm" look="quiet" onClick={onEdit}>Ändern</Button>}
      </header>
      {i.included && i.parts.map((p, n) => {
        if (p.kind === 'text') return <p key={n} className="whitespace-pre-wrap max-w-[85ch]"><Gaps text={p.text} /></p>
        const form = forms[p.name as keyof typeof forms]
        if (form && may) return <NoteTable key={n} form={form} />
        return tables[p.name] ? <Grid key={n} table={tables[p.name]!} /> : <p key={n} className="text-warn">Zu dieser Tabelle gibt es noch keine Zahlen.</p>
      })}
      {i.hint && i.included && <p className="text-sm text-muted">{i.hint}</p>}
    </article>
  )
}
const Gaps = ({ text }: { text: string }) => <>{text.split(/(\[[^\]]+\])/).map((part, i) => (part.startsWith('[') ? <mark key={i} className="bg-warn-soft text-warn rounded-sm px-0.5">{part.slice(1, -1)}</mark> : part))}</>

function BlockDialog({ item, section, sections, onClose }: { item: Item | null; section: string; sections: Data['sections']; onClose: () => void }) {
  const { key } = useYear()
  const [form, setForm] = useState({ title: item?.title ?? '', text: item?.text ?? '', section })
  const save = api.closing.editNote.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const reset = api.closing.resetNote.useMutation({ success: item?.source === 'own' ? 'Text gelöscht' : 'Ursprünglicher Text wieder da', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} size="lg" title={item ? item.title : 'Eigener Text'} hint="Doppelte geschweifte Klammern werden aus der Buchhaltung gefüllt, zum Beispiel {{umsatz}}."
      footer={<>{item && item.source !== 'library' && <Button look="danger" className="mr-auto" busy={reset.isPending} onClick={() => reset.mutate({ ...key, id: item.id })}>{item.source === 'own' ? 'Löschen' : 'Vorlage wiederherstellen'}</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="block" busy={save.isPending}>Speichern</Button></>}>
      <Form id="block" onSubmit={() => save.mutate({ ...key, id: item?.id ?? '', section: form.section, title: form.title, text: form.text, included: true })} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Überschrift"><TextInput value={form.title} onChange={(title) => setForm({ ...form, title })} /></Field>
          {!item && sections.length > 1 && <Field label="Abschnitt"><Select value={form.section} onChange={(s) => setForm({ ...form, section: s })} options={sections.map((s) => ({ value: s.id, label: s.title }))} /></Field>}
        </div>
        <Field label="Text"><TextArea rows={10} value={form.text} onChange={(text) => setForm({ ...form, text })} /></Field>
      </Form>
    </Dialog>
  )
}
