import { useMemo, useState } from 'react'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { emptyTransfer, type GiftCase } from '~/core/advisory/cases.ts'
import type { Transfer } from '~/core/advisory/giftTax.ts'
import { assessScenario, type TransferResult } from '~/core/advisory/scenario.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { Badge, Button, Card, cx, Empty, Tabs, TextInput } from '../../kit/index.ts'
import { Steps } from '../estate/shared.tsx'
import { CasePage, type Editor, whole } from './shared.tsx'
import { Succession } from './Succession.tsx'
import { TransferForm } from './TransferForm.tsx'

export default function Gifts() {
  const [params, setParams] = useSearchParams()
  const view = params.get('ansicht') === 'erbfolge' ? 'succession' : 'gift'
  const tabs = <Tabs value={view} onChange={(v) => setParams(v === 'succession' ? { ansicht: 'erbfolge' } : {}, { replace: true })} items={[{ value: 'gift', label: 'Steuer auf Schenkung und Erbe' }, { value: 'succession', label: 'Gesetzliche Erbfolge und Pflichtteil' }]} />
  return view === 'gift' ? (
    <CasePage key="gift" kind="gift" title="Schenkung und Erbe" tabs={tabs} intro="Wer bekommt was, wann und mit welchen Lasten? Mehrere Wege nebeneinander: sofort, mit Nießbrauch, in Schritten über zehn Jahre.">
      {(editor) => <Scenarios {...editor} />}
    </CasePage>
  ) : (
    <CasePage key="succession" kind="succession" title="Schenkung und Erbe" tabs={tabs} intro="Wer erbt ohne Testament, und wie hoch sind die Pflichtteile? Mit Güterstand und Schenkungen der letzten zehn Jahre.">
      {(editor) => <Succession {...editor} />}
    </CasePage>
  )
}

const newId = () => crypto.randomUUID().slice(0, 8)

function Scenarios({ input, set, notes }: Editor<'gift'>) {
  const [current, setCurrent] = useState(input.scenarios[0]!.id)
  const [editing, setEditing] = useState<string | null>(null)
  const results = useMemo(() => input.scenarios.map((s) => ({ ...s, result: assessScenario(s.transfers) })), [input])
  const shown = results.find((s) => s.id === current) ?? results[0]!
  const best = Math.min(...results.map((r) => r.result.tax))
  const update = (id: string, change: Partial<GiftCase['scenarios'][number]>) => set({ scenarios: input.scenarios.map((s) => (s.id === id ? { ...s, ...change } : s)) })
  const setTransfer = (t: Transfer) => update(shown.id, { transfers: shown.transfers.some((x) => x.id === t.id) ? shown.transfers.map((x) => (x.id === t.id ? t : x)) : [...shown.transfers, t] })
  const add = (from?: GiftCase['scenarios'][number]) => {
    const id = newId()
    set({ scenarios: [...input.scenarios, { id, name: from ? `${from.name}, Variante` : `Szenario ${input.scenarios.length + 1}`, transfers: from ? structuredClone(from.transfers) : [] }] })
    setCurrent(id)
  }
  const addTransfer = () => {
    const last = shown.transfers.at(-1)
    const t = { ...emptyTransfer(newId(), last?.date), giver: last?.giver ?? '', relation: last?.relation ?? ('child' as const) }
    setTransfer(t)
    setEditing(t.id)
  }
  const edited = shown.transfers.find((t) => t.id === editing)
  return (
    <>
      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
        {results.map((s) => (
          <button key={s.id} type="button" aria-pressed={s.id === shown.id} onClick={() => setCurrent(s.id)} className={cx('text-left bg-surface border rounded-lg px-4 py-3', s.id === shown.id ? 'border-accent' : 'border-line hover:border-line-strong')}>
            <span className="text-sm text-muted block truncate">{s.name}</span>
            <span className="text-xl font-semibold tracking-tight">{whole(s.result.tax)}</span>
            <span className="text-sm text-muted block">{results.length > 1 ? (s.result.tax === best ? <span className="text-good">kleinste Steuer</span> : `${whole(s.result.tax - best)} mehr`) : 'Steuer'}</span>
          </button>
        ))}
        {results.length < 6 && <button type="button" onClick={() => add()} className="border border-dashed border-line-strong rounded-lg px-4 py-3 text-muted hover:bg-hover flex items-center justify-center gap-2"><Plus size={16} />Szenario</button>}
      </div>
      <Card title={<TextInput aria-label="Name des Szenarios" className="w-80! max-w-full font-semibold" value={shown.name} onChange={(name) => update(shown.id, { name })} />}
        actions={<><Button size="sm" icon={Copy} onClick={() => add(shown)}>Kopieren</Button>{results.length > 1 && <Button size="sm" icon={Trash2} onClick={() => (set({ scenarios: input.scenarios.filter((s) => s.id !== shown.id) }), setCurrent(input.scenarios.find((s) => s.id !== shown.id)!.id))}>Löschen</Button>}<Button size="sm" look="primary" icon={Plus} onClick={addTransfer}>Übertragung</Button></>}>
        {shown.result.transfers.length === 0 && <Empty title="Noch keine Übertragung">Tragen Sie ein, wer wem was gibt. Schenkungen zwischen denselben Personen innerhalb von zehn Jahren werden zusammengerechnet.</Empty>}
        <div className="grid gap-5 mt-1">
          {shown.result.transfers.map((r) => <Transferred key={r.transfer.id} r={r} onEdit={() => setEditing(r.transfer.id)} onRemove={() => update(shown.id, { transfers: shown.transfers.filter((t) => t.id !== r.transfer.id) })} />)}
        </div>
      </Card>
      {notes}
      {edited && <TransferForm key={edited.id} value={edited} onChange={setTransfer} onClose={() => setEditing(null)} />}
    </>
  )
}

function Transferred({ r, onEdit, onRemove }: { r: TransferResult; onEdit: () => void; onRemove: () => void }) {
  const t = r.transfer
  const [open, setOpen] = useState(false)
  return (
    <section className="border-t border-line pt-4 first:border-0 first:pt-0">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold">{t.giver || 'Schenker fehlt'} an {t.receiver || 'Empfänger fehlt'}</div>
          <div className="text-sm text-muted">{formatDate(t.date)}, {t.kind === 'gift' ? 'Schenkung' : 'von Todes wegen'}, Steuerklasse {'I'.repeat(r.cls)}</div>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge tone={r.tax ? 'warn' : 'good'}>{r.tax ? `${formatEuro(r.tax)} Steuer` : 'keine Steuer'}</Badge>
          <Button size="sm" onClick={onEdit}>Bearbeiten</Button>
          <Button size="sm" look="quiet" icon={Trash2} aria-label="Übertragung entfernen" onClick={onRemove} />
        </div>
      </header>
      <dl className="grid gap-x-8 gap-y-1 mt-2 sm:grid-cols-4">
        {([['Übertragen', t.items.reduce((n, x) => n + x.value, 0)], ['Bereicherung', r.acquisition], ['Freibetrag', r.allowance], ['Steuerpflichtig', r.taxable]] as const).map(([label, amount]) => <div key={label}><dt className="text-sm text-muted">{label}</dt><dd>{whole(amount)}</dd></div>)}
      </dl>
      <button type="button" aria-expanded={open} className="font-medium text-accent mt-2" onClick={() => setOpen(!open)}>Rechenweg</button>
      {open && <div className="border border-line rounded-lg mt-2 overflow-hidden"><Steps steps={r.steps} /></div>}
      {r.notes.length > 0 && <ul className="mt-2 text-sm text-muted grid gap-0.5">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </section>
  )
}
