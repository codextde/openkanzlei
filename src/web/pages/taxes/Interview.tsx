import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formOf } from '~/server/modules/taxes/forms/index.ts'
import { aroundOf, entryTitle, type Field, type Group, groupKey, inYear, isAutomatic, only, pathOf, type Person, type Topic, type Values } from '~/server/modules/taxes/forms/types.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, confirm, cx, Segmented, Select } from '../../kit/index.ts'
import { FieldRow, LastYearHead } from './FieldRow.tsx'
import { useParam } from './shared.tsx'
import type { Editor } from './useReturn.ts'

/** Entries from the books say in their title who and what they are. */
const inTitle = (f: Field) => f.type === 'entry' || f.type === 'text' || f.type === 'select'
const filled = (v: unknown) => v !== null && v !== undefined && v !== '' && v !== 0 && v !== false
/** What stands in one entry, with values from the books. */
export const valuesOf = (editor: Editor, group: Group, key: string, item: string): Values => Object.fromEntries(group.fields.map((f) => [f.id, editor.value(pathOf(key, item, f.id))]))

/** The return by subject, in the words of the client. */
export function Interview({ editor }: { editor: Editor }) {
  const { data } = editor
  const form = formOf(data)
  const [chosen, setTopic] = useParam('thema', form.topics[0]!.id)
  const topic = form.topics.find((t) => t.id === chosen) ?? form.topics[0]!
  const used = (t: Topic) => t.groups.some((g) => inYear(g, data.year) && (g.perPerson ? (['A', 'B'] as const) : [null]).some((p) => hasContent(editor, g, groupKey(g, p))))
  const mark = (t: Topic) => {
    const worst = data.hints.filter((h) => h.topic === t.id && h.level !== 'tip')
    return worst.length ? (worst.some((h) => h.level === 'wrong') ? 'bg-bad' : 'bg-warn') : used(t) ? 'bg-good' : 'bg-line-strong'
  }
  return (
    <div className="grid gap-4 md:max-lg:grid-cols-[176px_minmax(0,1fr)] xl:grid-cols-[176px_minmax(0,1fr)] items-start">
      <div className="md:hidden"><Select aria-label="Thema" value={topic.id} onChange={setTopic} options={form.topics.map((t) => ({ value: t.id, label: t.title }))} /></div>
      <nav aria-label="Themen" className="hidden md:grid gap-0.5 sticky top-4">
        {form.topics.map((t) => (
          <button key={t.id} type="button" aria-current={t.id === topic.id ? 'step' : undefined} onClick={() => (editor.flush(), setTopic(t.id))} className={cx('flex items-center gap-2.5 min-h-8 py-1 px-2.5 rounded-md text-left leading-tight', t.id === topic.id ? 'bg-accent-soft text-accent font-medium' : 'hover:bg-hover')}>
            <i aria-hidden className={cx('size-2 shrink-0 rounded-full', mark(t))} />{t.title}
          </button>
        ))}
      </nav>
      <TopicView key={topic.id} editor={editor} topic={topic} />
    </div>
  )
}

function hasContent(editor: Editor, group: Group, key: string): boolean {
  const { data } = editor
  const has = (item: string) => group.fields.some((f) => filled(editor.value(pathOf(key, item, f.id))) || filled(data.previous?.[pathOf(key, item, f.id)]))
  return group.list ? Boolean(data.data[key]?.length) : has(only)
}

function TopicView({ editor, topic }: { editor: Editor; topic: Topic }) {
  const client = useClient()
  const { data, locked } = editor
  const [person, setPerson] = useParam<Person>('person', 'A')
  const [opened, setOpened] = useState<string[]>([])
  const take = api.taxes.takeOver.useMutation({ success: (o) => (o.taken ? `${o.taken} Werte aus ${data.year - 1} übernommen` : 'Es gab nichts zu übernehmen: Alle Felder mit Vorjahreswert sind schon gefüllt.') })
  const add = api.taxes.addEntry.useMutation()
  const name = (p: Person) => String(editor.value(`person:${p}/${only}/firstName`) ?? '') || (p === 'A' ? 'Erste Person' : 'Zweite Person')
  const groups = topic.groups.filter((g) => inYear(g, data.year))
  const personal = groups.some((g) => g.perPerson)
  const keys = groups.map((group) => ({ group, key: groupKey(group, group.perPerson ? person : null) }))
  const shown = keys.filter(({ group, key }, i) => (i === 0 && !group.list) || opened.includes(key) || hasContent(editor, group, key))
  const more = keys.filter((k) => !shown.includes(k))
  return (
    <div className="grid gap-4 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-muted max-w-[62ch]">{topic.text}</p>
        <div className="flex items-center gap-2">
          {personal && <Segmented label="Person" value={person} onChange={(p) => (editor.flush(), setPerson(p))} items={(['A', 'B'] as const).map((p) => ({ value: p, label: name(p) }))} />}
          {!locked && data.previous && <Button size="sm" busy={take.isPending} onClick={() => (editor.flush(), take.mutate({ clientId: client.id, id: data.id, topic: topic.id }))}>Aus {data.year - 1} übernehmen</Button>}
        </div>
      </div>
      {shown.map(({ group, key }) => <GroupCard key={key} editor={editor} group={group} groupKey={key} />)}
      {!locked && more.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {shown.length > 0 && <span className="text-muted">Auch angeben</span>}
          {more.map(({ group, key }) => (
            <Button key={key} size="sm" icon={Plus} onClick={() => (group.list ? add.mutate({ clientId: client.id, id: data.id, key }) : setOpened([...opened, key]))}>{group.list ?? group.title}</Button>
          ))}
        </div>
      )}
      {locked && shown.length === 0 && <p className="text-muted">Dazu steht nichts in der Erklärung.</p>}
    </div>
  )
}

function GroupCard({ editor, group, groupKey: key }: { editor: Editor; group: Group; groupKey: string }) {
  const client = useClient()
  const { data, locked } = editor
  const add = api.taxes.addEntry.useMutation()
  const remove = api.taxes.removeEntry.useMutation()
  const take = api.taxes.takeOver.useMutation()
  const items = group.list ? (data.data[key] ?? []).map((i) => i.id) : [only]
  // Entries of last year that are not here any more.
  const gone = group.list ? [...new Set(Object.keys(data.previous ?? {}).filter((p) => p.startsWith(`${key}/`)).map((p) => p.split('/')[1]!))].filter((id) => !items.includes(id) && !isAutomatic(id)) : []
  const nameOf = (item: string) => entryTitle(formOf(data), group, key, item, editor.value)
  const removeItem = async (item: string) => {
    const hasValues = Object.values(valuesOf(editor, group, key, item)).some(filled)
    if (hasValues && !(await confirm({ title: `„${nameOf(item)}“ entfernen?`, text: 'Die Werte dieses Eintrags gehen verloren.', action: 'Entfernen', danger: true }))) return
    remove.mutate({ clientId: client.id, id: data.id, key, item })
  }
  return (
    <Card title={group.title} actions={<>{data.previous && items.length > 0 && <LastYearHead year={data.year - 1} />}{group.list && !locked && <Button size="sm" look="quiet" icon={Plus} aria-label={`${group.list} hinzufügen`} onClick={() => add.mutate({ clientId: client.id, id: data.id, key })} />}</>}>
      {group.hint && <p className="text-muted mb-2">{group.hint}</p>}
      {items.map((item, n) => {
        const values = valuesOf(editor, group, key, item)
        const around = aroundOf(formOf(data), data.data, data.year, key, item, editor.value)
        return (
          <div key={item} className={cx(n > 0 && 'mt-4 pt-3 border-t border-line-strong')}>
            {group.list && (
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-medium">{nameOf(item)}</h3>
                {!locked && !isAutomatic(item) && <Button size="sm" look="quiet" icon={Trash2} aria-label={`${nameOf(item)} entfernen`} onClick={() => void removeItem(item)} />}
              </div>
            )}
            {group.fields.filter((f) => (!f.when || f.when(values, around)) && !(isAutomatic(item) && inTitle(f) && data.suggestions[pathOf(key, item, f.id)])).map((f) => <FieldRow key={f.id} editor={editor} field={f} path={pathOf(key, item, f.id)} />)}
          </div>
        )
      })}
      {!locked && gone.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <span className="text-muted">Im Vorjahr</span>
          {gone.map((id) => <Button key={id} size="sm" icon={Plus} onClick={() => take.mutate({ clientId: client.id, id: data.id, path: `${key}/${id}` })}>{entryTitle(formOf(data), group, key, id, (path) => data.previous?.[path] ?? null)}</Button>)}
        </div>
      )}
    </Card>
  )
}
