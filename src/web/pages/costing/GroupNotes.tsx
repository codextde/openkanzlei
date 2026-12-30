import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, cx, Details, Dialog, Field, Form, Money, Segmented, Select, Spinner, TextArea, TextInput } from '../../kit/index.ts'

type Notes = Out<'costing', 'groupNotes'>
type Item = Notes['sections'][number]['items'][number]
type Value = Notes['values'][number]
type OwnTable = Notes['ownTables'][number]
interface Key {
  id: number
  end: string
  paper: 'anhang' | 'lage'
}

/** Text of the group notes or the management report: conditions choose the blocks, the consolidated figures fill them, people write the rest. */
export function GroupNotes(key: Key) {
  const may = useCan('abschluss:write')
  const { data, error } = api.costing.groupNotes.use(key)
  const [editing, setEditing] = useState<Item | string | null>(null)
  const [table, setTable] = useState<OwnTable | null>(null)
  if (error) return <Callout tone="bad">{error.message}</Callout>
  if (!data) return <Spinner />
  const open = data.values.filter((v) => v.computed === null).sort((a, b) => Number(Boolean(a.own)) - Number(Boolean(b.own)))
  const known = data.values.filter((v) => v.computed !== null)
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_330px] items-start">
      <div className="grid gap-4 min-w-0">
        {data.sections.map((s) => (
          <Card key={s.id} title={s.title} actions={may && <Button size="sm" look="quiet" icon={Plus} onClick={() => setEditing(s.id)}>Eigener Text</Button>}>
            <div className="grid gap-4">{s.items.map((i) => <Block key={i.id} item={i} notes={data} base={key} may={may} onEdit={() => setEditing(i)} onTable={setTable} />)}</div>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 min-w-0">
        {data.missing.length > 0 && <Callout tone="warn" title={data.missing.length === 1 ? 'Eine Angabe fehlt' : `${data.missing.length} Angaben fehlen`}>{data.missing.join(', ')}. Sie füllen das unter „Von Ihnen einzutragen“, bei den Fragen und in den Tabellen, oder Sie schreiben den Absatz um.</Callout>}
        {open.length > 0 && <Card title="Von Ihnen einzutragen"><div className="grid gap-3">{open.map((v) => <Gap key={v.name} value={v} base={key} may={may} />)}</div></Card>}
        {data.questions.length > 0 && <Questions data={data} base={key} may={may} />}
        {known.length > 0 && <Card title="Aus den Büchern"><Details label="Berechnete Angaben überschreiben"><div className="grid gap-3">{known.map((v) => <Gap key={v.name} value={v} base={key} may={may} />)}</div></Details></Card>}
      </div>
      {editing && <BlockDialog base={key} item={typeof editing === 'string' ? null : editing} section={typeof editing === 'string' ? editing : editing.section} sections={data.sections} onClose={() => setEditing(null)} />}
      {table && <TableDialog base={key} table={table} onClose={() => setTable(null)} />}
    </div>
  )
}

function Gap({ value: v, base, may }: { value: Value; base: Key; may: boolean }) {
  const [text, setText] = useState(v.own ?? '')
  const [known, setKnown] = useState(v.own)
  if (known !== v.own) (setKnown(v.own), setText(v.own ?? ''))
  const save = api.costing.saveGroupAnswers.useMutation()
  const store = () => text !== (v.own ?? '') && save.mutate({ id: base.id, end: base.end, values: { [v.name]: text || null } })
  const props = { value: text, onChange: setText, onBlur: store, disabled: !may, 'aria-label': v.label }
  return <Field label={<>{v.label}{v.computed !== null && v.own && <span className="text-accent ml-1.5">geändert</span>}</>}>{v.computed !== null ? <TextInput {...props} placeholder={v.computed} /> : <TextArea {...props} rows={text.length > 60 ? 4 : 1} className={cx('min-h-9!', !text && 'border-warn!')} />}</Field>
}

function Questions({ data, base, may }: { data: Notes; base: Key; may: boolean }) {
  const answer = api.costing.saveGroupAnswers.useMutation()
  const open = data.questions.filter((q) => q.value === null).length
  return (
    <Card title="Fragen" actions={open > 0 && <span className="text-sm text-muted">{open} offen</span>}>
      <p className="text-muted mb-3">Die Bücher beantworten das nicht. Ohne Antwort gilt Nein.</p>
      <div className="grid gap-3">
        {data.questions.map((q) => (
          <div key={q.key} className="grid gap-1.5 justify-items-start"><span>{q.text}</span>
            <Segmented label={q.text} value={q.value === null ? '' : q.value ? 'yes' : 'no'} onChange={(v) => may && answer.mutate({ id: base.id, end: base.end, flags: { [q.key]: v === 'yes' } })} items={[{ value: 'no', label: 'Nein' }, { value: 'yes', label: 'Ja' }]} />
          </div>
        ))}
      </div>
    </Card>
  )
}

function Block({ item: i, notes, base, may, onEdit, onTable }: { item: Item; notes: Notes; base: Key; may: boolean; onEdit: () => void; onTable: (t: OwnTable) => void }) {
  const save = api.costing.editGroupBlock.useMutation()
  return (
    <article className={cx('grid gap-1.5', !i.included && 'opacity-55')}>
      <header className="flex items-center gap-2">
        {i.source === 'own' ? <strong className="font-semibold">{i.title}</strong> : <Checkbox disabled={!may} checked={i.included} onChange={(included) => save.mutate({ ...base, block: i.id, section: i.section, title: i.title, text: i.source === 'library' ? null : i.text, included })} label={<strong className="font-semibold">{i.title}</strong>} />}
        {i.source !== 'library' && <Badge tone="accent">{i.source === 'own' ? 'eigener Text' : 'geändert'}</Badge>}
        <span className="flex-1" />{i.law && <span className="text-sm text-faint max-md:hidden">{i.law}</span>}{may && <Button size="sm" look="quiet" onClick={onEdit}>Ändern</Button>}
      </header>
      {i.included && i.parts.map((p, n) => {
        if (p.kind === 'text') return <p key={n} className="whitespace-pre-wrap max-w-[85ch]"><Marked text={p.text} /></p>
        const own = notes.ownTables.find((t) => t.name === p.name)
        return (
          <div key={n} className="grid gap-1.5 justify-items-start min-w-0">
            {notes.tables[p.name] ? <NoteTable table={notes.tables[p.name]!} /> : <p className="text-warn">Diese Tabelle ist noch leer.</p>}
            {own && may && <Button size="sm" icon={Pencil} onClick={() => onTable(own)}>{notes.tables[p.name] ? 'Tabelle ändern' : 'Tabelle ausfüllen'}</Button>}
          </div>
        )
      })}
      {i.hint && i.included && <p className="text-sm text-muted">{i.hint}</p>}
    </article>
  )
}
const Marked = ({ text }: { text: string }) => <>{text.split(/(\[[^\]]+\])/).map((part, i) => (part.startsWith('[') ? <mark key={i} className="bg-warn-soft text-warn rounded-sm px-0.5">{part.slice(1, -1)}</mark> : part))}</>

export const NoteTable = ({ table }: { table: Notes['tables'][string] }) => (
  <div className="overflow-x-auto w-full"><table className="w-full text-sm tabular-nums">
    <thead><tr className="border-b border-line text-muted">{table.columns?.map((c, i) => <th key={i} className={cx('py-1 px-1.5 first:pl-0 font-medium align-bottom', c.type && c.type !== 'text' ? 'text-right' : 'text-left')}>{c.label}</th>)}</tr></thead>
    <tbody>{table.rows?.map((r, n) => <tr key={n} className={cx('border-b border-line last:border-0', r.look === 'sum' && 'font-semibold')}>{table.columns?.map((c, x) => <td key={x} className={cx('py-1 px-1.5 first:pl-0', c.type && c.type !== 'text' && 'text-right whitespace-nowrap')}>{c.type === 'money' ? <Money cents={r.cells[x] as number} /> : c.type === 'percent' ? (r.cells[x] as number).toLocaleString('de-DE') : r.cells[x]}</td>)}</tr>)}</tbody>
  </table></div>
)

function BlockDialog({ base, item, section, sections, onClose }: { base: Key; item: Item | null; section: string; sections: Notes['sections']; onClose: () => void }) {
  const [form, setForm] = useState({ title: item?.title ?? '', text: item?.text ?? '', section })
  const save = api.costing.editGroupBlock.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const reset = api.costing.resetGroupBlock.useMutation({ success: item?.source === 'own' ? 'Text gelöscht' : 'Ursprünglicher Text wieder da', onSuccess: onClose })
  return (
    <Dialog
      open onClose={onClose} size="lg" title={item ? item.title : 'Eigener Text'} hint="Doppelte geschweifte Klammern füllt das Programm aus dem Konzernabschluss, zum Beispiel {{umsatz}}."
      footer={<>{item && item.source !== 'library' && <Button look="danger" className="mr-auto" busy={reset.isPending} onClick={() => reset.mutate({ id: base.id, end: base.end, block: item.id })}>{item.source === 'own' ? 'Löschen' : 'Vorlage wiederherstellen'}</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="groupBlock" busy={save.isPending} disabled={form.title.trim().length < 2 || !form.text.trim()}>Speichern</Button></>}
    >
      <Form id="groupBlock" onSubmit={() => save.mutate({ ...base, block: item?.id ?? null, section: form.section, title: form.title, text: form.text, included: true })} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Überschrift"><TextInput value={form.title} onChange={(title) => setForm({ ...form, title })} /></Field>
          {!item && <Field label="Abschnitt"><Select value={form.section} onChange={(s) => setForm({ ...form, section: s })} options={sections.map((s) => ({ value: s.id, label: s.title }))} /></Field>}
        </div>
        <Field label="Text"><TextArea rows={10} value={form.text} onChange={(text) => setForm({ ...form, text })} /></Field>
      </Form>
    </Dialog>
  )
}

function TableDialog({ base, table, onClose }: { base: Key; table: OwnTable; onClose: () => void }) {
  const blank = () => table.columns.map(() => '')
  const [rows, setRows] = useState<string[][]>(table.rows.length ? table.rows : [blank()])
  const save = api.costing.saveGroupAnswers.useMutation({ success: 'Tabelle gespeichert', onSuccess: onClose })
  const set = (r: number, c: number, value: string) => setRows(rows.map((row, i) => (i === r ? row.map((cell, x) => (x === c ? value : cell)) : row)))
  return (
    <Dialog open onClose={onClose} size="lg" title={table.title} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="groupTable" busy={save.isPending}>Speichern</Button></>}>
      <Form id="groupTable" onSubmit={() => save.mutate({ id: base.id, end: base.end, tables: { [table.name]: rows } })} className="grid gap-3">
        <div className="overflow-x-auto"><table className="w-full">
          <thead><tr>{table.columns.map((c) => <th key={c} className="text-left text-sm text-muted font-medium pb-1 pr-2">{c}</th>)}<th /></tr></thead>
          <tbody>{rows.map((row, r) => <tr key={r}>{table.columns.map((c, x) => <td key={x} className="pr-2 pb-2 min-w-28"><TextInput aria-label={`${c}, Zeile ${r + 1}`} value={row[x] ?? ''} onChange={(value) => set(r, x, value)} /></td>)}<td className="pb-2"><Button size="sm" look="quiet" icon={Trash2} aria-label={`Zeile ${r + 1} löschen`} onClick={() => setRows(rows.filter((_, i) => i !== r))} /></td></tr>)}</tbody>
        </table></div>
        <div><Button size="sm" icon={Plus} onClick={() => setRows([...rows, blank()])}>Zeile</Button></div>
      </Form>
    </Dialog>
  )
}
