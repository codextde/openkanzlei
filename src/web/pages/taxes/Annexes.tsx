import { formatEuro, sum } from '~/core/money.ts'
import { estFormFor } from '~/server/modules/taxes/forms/est.ts'
import { formOf } from '~/server/modules/taxes/forms/index.ts'
import { allGroups, annexOf, aroundOf, entryTitle, type Field, groupKey, only, pathOf } from '~/server/modules/taxes/forms/types.ts'
import { Card, cx, Empty, Select } from '../../kit/index.ts'
import { FieldRow, LastYearHead } from './FieldRow.tsx'
import { valuesOf } from './Interview.tsx'
import { useParam } from './shared.tsx'
import type { Editor } from './useReturn.ts'

interface Section {
  key: string
  title: string
  rows: { field: Field; path: string }[]
  /** The gain of a sale with the parts of the price that came later: that is what the form asks for. */
  whole: number | null
}

/** The same entries in the order of the official forms. */
export function Annexes({ editor }: { editor: Editor }) {
  const { data } = editor
  const form = data.kind === 'est' ? estFormFor(data.data) : formOf(data)
  const annexes = new Map<string, Section[]>(Object.keys(form.forms).map((id) => [id, []]))
  for (const group of allGroups(form)) {
    for (const person of group.perPerson ? (['A', 'B'] as const) : [null]) {
      const key = groupKey(group, person)
      const who = person && String(editor.value(`person:${person}/${only}/firstName`) ?? '')
      if (person === 'B' && !who) continue
      for (const item of group.list ? (data.data[key] ?? []).map((i) => i.id) : [only]) {
        const values = valuesOf(editor, group, key, item)
        const around = aroundOf(form, data.data, data.year, key, item, editor.value)
        const later = sum(around.from.filter((x) => x.group === 'laterPrice' && x.values.met).map((x) => Number(x.values.amount ?? 0)))
        const whole = later ? Number(values[group.id === 'shares17' ? 'gain' : 'saleGain'] ?? 0) + later : null
        const rows = Map.groupBy(group.fields.filter((f) => !f.info && (!f.when || f.when(values, around))), (f) => annexOf(group, f, values, around))
        const title = [who, group.list ? entryTitle(form, group, key, item, editor.value) : group.title].filter(Boolean).join(', ')
        for (const [annex, fields] of rows) annexes.get(annex)?.push({ key: `${key}/${item}`, title, rows: fields.map((field) => ({ field, path: pathOf(key, item, field.id) })), whole })
      }
    }
  }
  const filled = (id: string) => annexes.get(id)!.some((s) => s.rows.some((r) => ![null, '', 0, false].includes(editor.value(r.path) as null) && r.field.type !== 'select'))
  const list = [...annexes.keys()].filter((id) => annexes.get(id)!.length)
  const [chosen, setAnnex] = useParam('anlage', list.find(filled) ?? list[0] ?? '')
  const annex = list.includes(chosen) ? chosen : list[0]
  if (!annex) return <Empty title="Noch keine Angaben" />
  const known = annexes.get(annex)!.some((s) => s.rows.some((r) => data.lines[r.path]))
  const line = (path: string) => Number(data.lines[path]?.line.match(/\d+/)?.[0] ?? 999)
  return (
    <div className="grid gap-4 md:grid-cols-[176px_minmax(0,1fr)] items-start">
      <div className="md:hidden"><Select aria-label="Anlage" value={annex} onChange={setAnnex} options={list.map((id) => ({ value: id, label: form.forms[id]! }))} /></div>
      <nav aria-label="Anlagen" className="hidden md:grid gap-0.5 sticky top-4">
        {list.map((id) => (
          <button key={id} type="button" aria-current={id === annex ? 'page' : undefined} onClick={() => (editor.flush(), setAnnex(id))} className={cx('min-h-8 py-1 px-2.5 rounded-md text-left leading-tight', id === annex ? 'bg-accent-soft text-accent font-medium' : filled(id) ? 'hover:bg-hover' : 'text-faint hover:bg-hover')}>
            {form.forms[id]!.replace(/^Anlage (?=Vor|Son|Auß|Hau|Ene|Unt|GK)/, '')}
          </button>
        ))}
      </nav>
      <Card title={form.forms[annex]} actions={data.previous && <LastYearHead year={data.year - 1} />}>
        {!known && <p className="text-muted mb-3">Zeilen und Kennzahlen dieses Vordrucks liegen uns für {data.year} nicht vor. Die Bezeichnungen folgen dem Gesetz.</p>}
        {annexes.get(annex)!.map((s, n) => (
          <section key={s.key} className={cx(n > 0 && 'mt-4 pt-3 border-t border-line-strong')}>
            <h3 className="font-medium mb-1">{s.title}</h3>
            {s.whole !== null && <p className="text-muted mb-1">In die Zeile für den Gewinn gehören {formatEuro(s.whole)}: der Verkauf mit dem späteren Kaufpreisteil.</p>}
            {[...s.rows].sort((a, b) => line(a.path) - line(b.path)).map((r) => <FieldRow key={r.path} official editor={editor} field={r.field} path={r.path} />)}
          </section>
        ))}
      </Card>
    </div>
  )
}
