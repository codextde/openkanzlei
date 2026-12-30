import { useMemo, useState } from 'react'
import { ClipboardCopy, RotateCcw } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { calcGroups, type CalcResult, type Calculator, calculators, type Field as Input, type Line, Reader, startValues, type Value, type Values } from '~/core/advisory/calc/index.ts'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { Button, Card, cx, DateInput, Field, MoneyInput, NumberInput, Page, SearchInput, Select, Switch, toast } from '../../kit/index.ts'

const free = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 4 })
const show = (value: number | string, kind: Line['kind']): string => (typeof value === 'string' ? (kind === 'date' ? formatDate(value) : value) : kind === 'money' ? `${formatCents(value)} €` : kind === 'percent' ? `${free.format(value)} %` : free.format(value))

export default function Calculators() {
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const current = calculators.find((c) => c.id === params.get('r')) ?? calculators[0]!
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = calculators.filter((c) => words.every((w) => `${c.title} ${c.law} ${c.words ?? ''}`.toLowerCase().includes(w)))
  const open = (id: string) => setParams({ r: id }, { replace: true })
  return (
    <Page title="Rechner" hint="Jeder mit Vorschrift, Rechenweg und Ergebnis zum Kopieren">
      <div className="grid gap-4 items-start lg:grid-cols-[270px_minmax(0,1fr)]">
        <div className="lg:hidden"><Select aria-label="Rechner" value={current.id} onChange={open} options={calculators.map((c) => ({ value: c.id, label: c.title }))} /></div>
        <nav className="max-lg:hidden grid gap-3">
          <SearchInput value={query} onChange={setQuery} placeholder="Rechner suchen" />
          {(Object.keys(calcGroups) as (keyof typeof calcGroups)[]).map((g) => {
            const list = found.filter((c) => c.group === g)
            return list.length > 0 && (
              <div key={g}>
                <div className="text-xs font-medium text-faint px-2.5 mb-0.5">{calcGroups[g]}</div>
                {list.map((c) => <button key={c.id} type="button" aria-current={c === current} onClick={() => open(c.id)} className={cx('block w-full text-left px-2.5 py-1.5 rounded-md', c === current ? 'bg-accent-soft text-accent font-medium' : 'hover:bg-hover')}>{c.title}</button>)}
              </div>
            )
          })}
          {found.length === 0 && <p className="text-muted px-2.5">Kein Rechner gefunden.</p>}
        </nav>
        <Sheet key={current.id} c={current} />
      </div>
    </Page>
  )
}

function Sheet({ c }: { c: Calculator }) {
  const [values, setValues] = useState<Values>(() => startValues(c))
  const reader = useMemo(() => new Reader(values), [values])
  const result = useMemo<CalcResult | null>(() => {
    try {
      return c.run(reader)
    } catch {
      return null
    }
  }, [c, reader])
  const copy = async () => {
    const inputs = c.fields.filter((f) => !f.when || f.when(reader)).map((f) => `${f.label}: ${shown(f, values[f.key] ?? null)}`)
    const text = [`${c.title} (${c.law})`, '', ...inputs, '', ...result!.lines.map((l) => `${l.label}: ${show(l.value, l.kind)}${l.how ? `  [${l.how}]` : ''}`), ...(result!.notes?.length ? ['', ...result!.notes] : [])].join('\n')
    await navigator.clipboard.writeText(text)
    toast('Eingaben und Ergebnis kopiert')
  }
  return (
    <div className="grid gap-4 items-start xl:grid-cols-[320px_minmax(0,1fr)] min-w-0">
      <Card title={c.title} actions={<Button size="sm" look="quiet" icon={RotateCcw} aria-label="Zurücksetzen" onClick={() => setValues(startValues(c))} />}>
        <div className="grid gap-3.5">
          {c.fields.map((f) => (!f.when || f.when(reader)) && <OneField key={f.key} f={f} value={values[f.key] ?? null} onChange={(v) => setValues({ ...values, [f.key]: v })} />)}
        </div>
      </Card>
      <div className="grid gap-4 min-w-0">
        <Card title="Ergebnis" actions={result && <Button size="sm" icon={ClipboardCopy} onClick={() => void copy()}>Kopieren</Button>}>
          {!result ? <p className="text-muted">Mit diesen Eingaben lässt sich nichts rechnen. Bitte prüfen, ob etwas fehlt.</p> : (
            <dl>
              {result.lines.map((l, n) => (
                <div key={n} className={cx('grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 py-1.5 border-t border-line first:border-0', l.strong && 'font-semibold')}>
                  <dt>{l.label}{l.how && <span className="block text-sm font-normal text-faint">{l.how}</span>}</dt>
                  <dd className={cx('text-right', l.strong && 'text-lg')}>{show(l.value, l.kind)}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
        {result?.table && (
          <Card flush>
            <div className="overflow-x-auto">
              <table className="grid-table">
                <thead><tr>{result.table.columns.map((x) => <th key={x.label} className={x.kind === 'text' || x.kind === 'date' ? '' : 'text-right!'}>{x.label}</th>)}</tr></thead>
                <tbody>{result.table.rows.map((row, n) => <tr key={n}>{row.map((v, m) => { const kind = result.table!.columns[m]!.kind; return <td key={m} className={kind === 'text' || kind === 'date' ? '' : 'text-right whitespace-nowrap'}>{kind === 'money' && typeof v === 'number' ? formatCents(v) : show(v, kind)}</td> })}</tr>)}</tbody>
              </table>
            </div>
          </Card>
        )}
        {Boolean(result?.notes?.length) && <ul className="text-sm text-muted grid gap-1">{result!.notes!.map((n) => <li key={n}>{n}</li>)}</ul>}
        <p className="text-sm text-faint">Vorschrift: {c.law}</p>
      </div>
    </div>
  )
}

const shown = (f: Input, value: Value): string =>
  value === null ? '' : f.kind === 'select' ? (f.options?.[String(value)] ?? String(value)) : f.kind === 'switch' ? (value ? 'ja' : 'nein') : show(value as number | string, f.kind === 'date' ? 'date' : f.kind === 'money' ? 'money' : f.kind === 'percent' ? 'percent' : 'number')

function OneField({ f, value, onChange }: { f: Input; value: Value; onChange: (v: Value) => void }) {
  if (f.kind === 'switch') return <Switch checked={value === true} onChange={onChange} label={f.label} hint={f.hint} />
  return (
    <Field label={f.kind === 'percent' && !f.label.includes('%') ? `${f.label}, %` : f.label} hint={f.hint}>
      {f.kind === 'money' ? <MoneyInput value={value as number | null} onChange={onChange} /> : f.kind === 'date' ? <DateInput value={value as string | null} onChange={onChange} /> : f.kind === 'select' ? <Select value={value as string} onChange={onChange} options={f.options!} /> : <NumberInput digits={4} value={value as number | null} onChange={onChange} />}
    </Field>
  )
}
