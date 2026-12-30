import { Plus, RefreshCw, X } from 'lucide-react'
import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { calculateFee, type FeeInput } from '~/core/public/feeCalculation.ts'
import { api, type ApiError } from '../../api.ts'
import { Button, Callout, Card, Field, Fields, MoneyInput, NumberInput, Select, Sheet, TextInput, toast } from '../../kit/index.ts'
import { type Calc, perUnit } from './FeeCalcs.tsx'
import { ProductInput, type TownScope } from './shared.tsx'

const blank: FeeInput = { years: 1, costs: [], income: [], depreciation: 0, capital: 0, foreignCapital: 0, interestRate: 0, publicShare: 0, carried: 0, tariffs: [] }

/** Calculation with the result beside it; the figures start from the books of one year. */
export function FeeCalcSheet({ scope: { clientId, year, info }, calc, onClose }: { scope: TownScope; calc?: Calc; onClose: () => void }) {
  const [head, setHead] = useState({ name: calc?.name ?? '', product: calc?.product ?? '', from: calc?.from ?? year + 1 })
  const [base, setBase] = useState(year)
  const [data, setData] = useState<FeeInput>(calc?.data ?? blank)
  const [loading, setLoading] = useState(false)
  const save = api.public.saveFeeCalc.useMutation({ success: 'Kalkulation gespeichert', onSuccess: onClose })
  const set = (change: Partial<FeeInput>) => setData({ ...data, ...change })
  const load = async () => {
    setLoading(true)
    await api.public.feeBase.call({ clientId, product: head.product, year: base }).then((found) => setData({ ...found, years: data.years, interestRate: data.interestRate, publicShare: data.publicShare, carried: data.carried }), (e: ApiError) => toast(e.message, 'bad'))
    setLoading(false)
  }
  const result = calculateFee(data)
  const money = (key: 'depreciation' | 'capital' | 'foreignCapital', label: string, hint?: string) => <Field label={label} hint={hint}><MoneyInput value={data[key]} onChange={(n) => set({ [key]: n ?? 0 })} /></Field>
  return (
    <Sheet open size="lg" title={calc ? calc.name : 'Gebühr kalkulieren'} onClose={onClose} footer={<Button look="primary" busy={save.isPending} disabled={!head.name || !head.product || !data.tariffs.length} onClick={() => save.mutate({ clientId, id: calc?.id, name: head.name, product: head.product, from: head.from, to: head.from + data.years - 1, data })}>Speichern</Button>}>
      <div className="flex flex-col gap-4">
        <Fields>
          <Field label="Name"><TextInput value={head.name} onChange={(name) => setHead({ ...head, name })} placeholder="Schmutzwasser" /></Field>
          <Field label="Produkt"><ProductInput info={info} value={head.product} onChange={(product) => setHead({ ...head, product })} /></Field>
          <Field label="Erstes Jahr"><NumberInput digits={0} value={head.from} onChange={(from) => setHead({ ...head, from: from ?? year + 1 })} /></Field>
          <Field label="Zeitraum"><Select value={data.years} onChange={(years) => set({ years: years ?? 1 })} options={Array.from({ length: info.feePeriod?.years ?? 5 }, (_, i) => i + 1).map((n) => ({ value: n, label: n === 1 ? '1 Jahr' : `${n} Jahre` }))} /></Field>
        </Fields>
        <Callout title="Mit den Zahlen eines Jahres beginnen" actions={<div className="flex gap-2 items-center"><Select value={base} onChange={(y) => setBase(y ?? base)} options={info.years.map((y) => ({ value: y.year, label: String(y.year) }))} /><Button size="sm" icon={RefreshCw} busy={loading} disabled={!info.products.some((p) => p.nr === head.product)} onClick={() => void load()}>Laden</Button></div>}>Kosten und Erträge kommen aus den Büchern und der Kostenrechnung, Mengen aus den Objekten.</Callout>
        <PartList title="Laufende Kosten im Jahr" rows={data.costs} onChange={(costs) => set({ costs })} />
        <PartList title="Andere Erträge im Jahr" rows={data.income} onChange={(income) => set({ income })} />
        <Card title="Kapital und Ausgleich">
          <Fields>
            {money('depreciation', 'Abschreibungen im Jahr')}
            {money('capital', 'Gebundenes Kapital', 'Mittlerer Buchwert der Anlagen')}
            {money('foreignCapital', 'Davon Zuwendungen und Beiträge', 'Darauf gibt es keine Zinsen')}
            <Field label="Kalkulatorischer Zins in Prozent"><NumberInput value={data.interestRate} onChange={(n) => set({ interestRate: n ?? 0 })} /></Field>
            <Field label="Anteil der Allgemeinheit in Prozent" hint="Etwa bei der Straßenreinigung"><NumberInput value={data.publicShare} onChange={(n) => set({ publicShare: n ?? 0 })} /></Field>
            <Field label="Über- oder Unterdeckung der Vorjahre" hint="Überdeckung positiv, Unterdeckung mit Minus"><MoneyInput value={data.carried} onChange={(n) => set({ carried: n ?? 0 })} /></Field>
          </Fields>
        </Card>
        <Card title="Sätze">
          <div className="flex flex-col gap-3">
            {data.tariffs.length === 0 && <p className="text-muted">Laden Sie die Zahlen eines Jahres, dann stehen hier die Gebührensätze des Produkts. Neue Sätze legen Sie unter Veranlagung an.</p>}
            {data.tariffs.map((t, k) => {
              const change = (part: Partial<typeof t>) => set({ tariffs: data.tariffs.map((x, n) => (n === k ? { ...x, ...part } : x)) })
              return (
                <div key={t.key}>
                  <div className="flex justify-between font-medium mb-1"><span>{t.label}</span><span className="tabular-nums">{perUnit(result.tariffs[k]!.rate)}{t.unit && ` je ${t.unit}`}</span></div>
                  <Fields columns={3}>
                    <Field label={`Menge im Jahr${t.unit ? ` (${t.unit})` : ''}`}><NumberInput digits={3} value={t.quantity} onChange={(n) => change({ quantity: n ?? 0 })} /></Field>
                    <Field label="Gewicht" hint="Verhältnis der Sätze zueinander"><NumberInput digits={3} value={t.weight} onChange={(n) => change({ weight: n ?? 0 })} /></Field>
                    <Field label="Fester Satz" hint="Etwa eine Grundgebühr"><MoneyInput value={t.fixed} onChange={(fixed) => change({ fixed })} /></Field>
                  </Fields>
                </div>
              )
            })}
          </div>
        </Card>
        <Callout tone={result.yield > result.needed ? 'warn' : 'good'} title={`${formatEuro(result.needed)} sind im Jahr zu decken`}>Die Sätze bringen {formatEuro(result.yield)}, das sind {result.coverage.toLocaleString('de-DE')} % der Kosten.{result.yield > result.needed && ' Mehr als die Kosten darf eine Gebühr nicht bringen.'}</Callout>
      </div>
    </Sheet>
  )
}

function PartList({ title, rows, onChange }: { title: string; rows: FeeInput['costs']; onChange: (rows: FeeInput['costs']) => void }) {
  return (
    <Card title={title} actions={<span className="tabular-nums text-muted">{formatEuro(rows.reduce((n, r) => n + r.amount, 0))}</span>}>
      <div className="flex flex-col gap-2">
        {rows.map((r, k) => (
          <div key={k} className="grid grid-cols-[1fr_140px_32px] gap-2 items-center">
            <TextInput value={r.label} onChange={(label) => onChange(rows.map((x, n) => (n === k ? { ...x, label } : x)))} aria-label="Bezeichnung" />
            <MoneyInput value={r.amount} onChange={(amount) => onChange(rows.map((x, n) => (n === k ? { ...x, amount: amount ?? 0 } : x)))} aria-label="Betrag" />
            <Button look="quiet" icon={X} aria-label="Zeile entfernen" onClick={() => onChange(rows.filter((_, n) => n !== k))} />
          </div>
        ))}
        <div><Button size="sm" icon={Plus} onClick={() => onChange([...rows, { label: '', amount: 0 }])}>Zeile</Button></div>
      </div>
    </Card>
  )
}
