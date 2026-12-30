import { X } from 'lucide-react'
import { useState } from 'react'
import { type Position, rvg, RVG_POSITIONS, type RvgInput } from '~/core/fees/rvg.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { Button, Card, Checkbox, Field, Fields, MoneyInput, NumberInput, Select, Switch } from '../../kit/index.ts'

const factor = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 4 })
const short: Record<number, string> = { 1000: 'Einigung außergerichtlich', 1003: 'Einigung im Verfahren', 2300: 'Geschäftsgebühr', 3100: 'Verfahrensgebühr', 3104: 'Terminsgebühr', 3305: 'Mahnbescheid', 3308: 'Vollstreckungsbescheid', 3309: 'Zwangsvollstreckung', 3200: 'Berufung: Verfahren', 3202: 'Berufung: Termin' }
const extra: Record<number, { label: string; field: 'pages' | 'km' | 'hours' | 'amount' }> = { 7000: { label: 'Kopien, Seiten', field: 'pages' }, 7003: { label: 'Fahrt mit dem Auto, km', field: 'km' }, 7005: { label: 'Abwesenheit, Stunden', field: 'hours' }, 7004: { label: 'Bahn, Flug, Taxi in €', field: 'amount' }, 7006: { label: 'Hotel, Parken in €', field: 'amount' } }
/** Fee as a rule 1.3 and flat expenses. */
export const newRvg = (value: number | null): RvgInput => ({ value: value ?? 5_000_00, positions: [{ no: 2300, rate: 1.3 }, { no: 7002 }], vatPercent: 19, clients: 1 })

/** Nr. 7000 to 7006, the same for value and frame fees. */
export function ExpenseFields<P extends Position>({ positions, onChange }: { positions: P[]; onChange: (positions: P[]) => void }) {
  const [more, setMore] = useState(false)
  const has = (no: number) => positions.some((p) => p.no === no)
  const put = (no: number, values: Partial<Position> | null) => onChange(values === null ? positions.filter((p) => p.no !== no) : has(no) ? positions.map((p) => (p.no === no ? { ...p, ...values } : p)) : [...positions, { no, ...values } as P])
  const travel = Object.keys(extra).some((no) => has(Number(no)))
  return (
    <>
      <Checkbox checked={has(7002)} onChange={(on) => put(7002, on ? {} : null)} label="Pauschale für Post und Telefon (Nr. 7002)" />
      <Switch checked={more || travel} onChange={(on) => (setMore(on), !on && onChange(positions.filter((p) => !(p.no in extra))))} label="Reise und Kopien" />
      {(more || travel) && (
        <Fields>
          {Object.entries(extra).map(([key, e]) => {
            const no = Number(key)
            const value = positions.find((p) => p.no === no)?.[e.field] ?? null
            const store = (v: number | null) => put(no, v ? { [e.field]: v } : null)
            return <Field key={no} label={e.label}>{e.field === 'amount' ? <MoneyInput value={value} onChange={store} /> : <NumberInput digits={e.field === 'hours' ? 1 : 0} value={value} onChange={store} />}</Field>
          })}
        </Fields>
      )}
    </>
  )
}

export function RvgForm({ input, onChange }: { input: RvgInput; onChange: (input: RvgInput) => void }) {
  const set = (change: Partial<RvgInput>) => onChange({ ...input, ...change })
  const has = (no: number) => input.positions.some((p) => p.no === no)
  const change = (no: number, values: Partial<Position> | null) => set({ positions: values === null ? input.positions.filter((p) => p.no !== no) : has(no) ? input.positions.map((p) => (p.no === no ? { ...p, ...values } : p)) : [...input.positions, { no, ...values }] })
  const start = (no: number): Partial<Position> => (no === 2300 ? { rate: 1.3 } : no === 2100 ? { rate: 0.75 } : {})
  const chosen = input.positions.filter((p) => p.no < 7000)
  return (
    <div className="grid gap-4">
      <Card title="Grundlage">
        <Fields>
          <Field label="Gegenstandswert"><MoneyInput value={input.value} onChange={(v) => set({ value: v ?? 0 })} /></Field>
          <Field label="Auftraggeber" hint="Je weiterer Person 0,3 mehr"><NumberInput digits={0} min={1} value={input.clients ?? 1} onChange={(v) => set({ clients: v ?? 1 })} /></Field>
        </Fields>
      </Card>
      <Card title="Gebühren">
        <div className="grid sm:grid-cols-2 gap-x-4 mb-3">{Object.entries(short).map(([no, label]) => <Checkbox key={no} checked={has(Number(no))} onChange={(on) => change(Number(no), on ? start(Number(no)) : null)} label={label} />)}</div>
        <Field label="Weitere Gebühr"><Select value={undefined} empty="Aus dem Vergütungsverzeichnis wählen" onChange={(no: number) => no && change(no, start(no))} options={RVG_POSITIONS.filter((p) => !(p.no in short) && !has(p.no)).map((p) => ({ value: p.no, label: `${p.no} ${p.label}` }))} /></Field>
        <ul className="grid gap-2.5 mt-4">
          {chosen.map((p) => {
            const entry = RVG_POSITIONS.find((x) => x.no === p.no)!
            return (
              <li key={p.no} className="grid grid-cols-[minmax(0,1fr)_64px_120px_28px] gap-2 items-center">
                <span className="min-w-0"><span className="block">{entry.label}</span><span className="text-sm text-muted">Nr. {p.no}{entry.min !== undefined && `, ${factor(entry.min)} bis ${factor(entry.max!)}`}</span></span>
                {entry.min !== undefined ? <NumberInput aria-label={`Satz ${p.no}`} value={p.rate ?? entry.rate ?? null} onChange={(v) => change(p.no, { rate: v ?? undefined })} /> : <span className="text-right pr-2.5">{p.plan ? '0,7' : factor(entry.rate!)}</span>}
                <MoneyInput aria-label={`Eigener Wert für ${p.no}`} placeholder={formatCents(input.value)} value={p.value ?? null} onChange={(v) => change(p.no, { value: v || undefined })} />
                <Button look="quiet" size="sm" icon={X} aria-label={`${entry.label} entfernen`} onClick={() => change(p.no, null)} />
                {p.no === 1000 && <div className="col-span-full"><Checkbox checked={Boolean(p.plan)} onChange={(plan) => change(1000, { plan: plan || undefined })} label="Nur Zahlungsvereinbarung: 0,7 aus dem halben Anspruch" /></div>}
              </li>
            )
          })}
        </ul>
      </Card>
      <Card title="Auslagen und Umsatzsteuer">
        <ExpenseFields positions={input.positions} onChange={(positions) => set({ positions })} />
        <Switch checked={input.vatPercent !== 0} onChange={(on) => set({ vatPercent: on ? 19 : 0 })} label="Mit 19 % Umsatzsteuer" />
        <Switch checked={Boolean(input.earlier)} onChange={(on) => set({ earlier: on ? { rate: 1.3 } : undefined })} label="Geschäftsgebühr schon in einer früheren Rechnung" hint="Sie wird zur Hälfte, höchstens mit 0,75, auf die Verfahrensgebühr angerechnet" />
        {input.earlier && <Fields><Field label="Satz damals"><NumberInput value={input.earlier.rate} onChange={(v) => set({ earlier: { ...input.earlier, rate: v ?? 0 } })} /></Field><Field label="Wert damals"><MoneyInput placeholder={formatCents(input.value)} value={input.earlier.value ?? null} onChange={(v) => set({ earlier: { ...input.earlier!, value: v || undefined } })} /></Field></Fields>}
      </Card>
    </div>
  )
}

export function RvgResult({ input }: { input: RvgInput }) {
  if (!input.value || !input.positions.length) return <Card><p className="text-muted">Bitte Gegenstandswert und mindestens eine Gebühr angeben.</p></Card>
  return <FeeResult result={rvg(input)} />
}
export function FeeResult({ result: r }: { result: ReturnType<typeof rvg> }) {
  return (
    <Card title={<span className="flex justify-between gap-4 w-full"><span>Vergütung</span></span>} actions={<span className="text-lg font-semibold">{formatEuro(r.total)}</span>}>
      <table className="w-full">
        <tbody>
          {r.lines.filter((l) => l.amount !== 0).map((l, n) => (
            <tr key={n} className="border-t border-line first:border-0 align-top">
              <td className="py-1.5 pr-3"><span className="block">{l.label}</span><span className="text-sm text-muted">{l.law}{l.rate !== undefined && l.value ? `, ${factor(l.rate)} aus ${formatEuro(l.value)}` : ''}</span></td>
              <td className="py-1.5 text-right whitespace-nowrap">{formatCents(l.amount)}</td>
            </tr>
          ))}
          <tr className="border-t border-line-strong"><td className="py-1.5 text-muted">Netto</td><td className="text-right">{formatCents(r.net)}</td></tr>
          <tr className="font-semibold"><td className="py-1">Zusammen</td><td className="text-right">{formatCents(r.total)}</td></tr>
        </tbody>
      </table>
      {r.warnings.map((w) => <p key={w} className="text-warn mt-2">{w}</p>)}
    </Card>
  )
}
