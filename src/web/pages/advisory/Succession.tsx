import { useMemo } from 'react'
import { Plus, X } from 'lucide-react'
import { assessSuccession, type SuccessionCase } from '~/core/advisory/cases.ts'
import { type Family, type Heir, type Relative, showFraction } from '~/core/advisory/succession.ts'
import { formatEuro } from '~/core/money.ts'
import { Button, Card, Checkbox, DateInput, Field, Fields, MoneyInput, Select, Shares, Stat, Stats, Table, TextInput } from '../../kit/index.ts'
import { Cash, type Editor, EditRows, Num, percent, Sides, whole } from './shared.tsx'

const person = (name: string): Relative => ({ name, alive: true, children: [] })

export function Succession({ input: i, set, notes }: Editor<'succession'>) {
  const r = useMemo(() => assessSuccession(i), [i])
  const f = i.family
  const family = (change: Partial<Family>) => set({ family: { ...f, ...change } })
  const descendants = f.children.length > 0
  return (
    <Sides inputs={
      <>
        <Card title="Nachlass">
          <Fields>
            <Cash label="Vermögen" value={i.estate} onChange={(estate) => set({ estate })} />
            <Cash label="Schulden, Kosten" value={i.debts} onChange={(debts) => set({ debts })} />
            <Field label="Angenommener Todestag"><DateInput value={i.date} onChange={(date) => date && set({ date })} /></Field>
          </Fields>
        </Card>
        <Card title="Familie">
          <div className="grid gap-3.5">
            <Checkbox checked={f.spouse !== null} onChange={(on) => family({ spouse: on ? 'Ehegatte' : null })} label="Verheiratet oder verpartnert" />
            {f.spouse !== null && (
              <Fields>
                <Field label="Name"><TextInput value={f.spouse} onChange={(spouse) => family({ spouse })} /></Field>
                <Field label="Güterstand"><Select value={f.regime} onChange={(regime) => family({ regime })} options={{ gains: 'Zugewinngemeinschaft', separate: 'Gütertrennung', community: 'Gütergemeinschaft' }} /></Field>
              </Fields>
            )}
            {f.spouse !== null && f.regime === 'gains' && <Checkbox checked={i.gainsQuarter} onChange={(gainsQuarter) => set({ gainsQuarter })} label="Pauschales Viertel statt genauem Zugewinn" />}
            <Relatives label="Kinder" list={f.children} onChange={(children) => family({ children })} />
            {!descendants && (
              <>
                {(['mother', 'father'] as const).map((side) => (
                  <div key={side} className="grid gap-1.5">
                    <Checkbox checked={f[side].alive} onChange={(alive) => family({ [side]: { ...f[side], alive } })} label={side === 'mother' ? 'Mutter lebt' : 'Vater lebt'} />
                    {!f[side].alive && <Relatives label={side === 'mother' ? 'Ihre Kinder (Geschwister)' : 'Seine Kinder (Geschwister)'} list={f[side].children} onChange={(children) => family({ [side]: { ...f[side], children } })} />}
                  </div>
                ))}
                {!f.mother.alive && !f.father.alive && (
                  <Fields>
                    <Num label="Großeltern mütterlich" digits={0} value={f.grandparents.mother} onChange={(n) => family({ grandparents: { ...f.grandparents, mother: Math.min(2, Math.max(0, n)) } })} />
                    <Num label="Großeltern väterlich" digits={0} value={f.grandparents.father} onChange={(n) => family({ grandparents: { ...f.grandparents, father: Math.min(2, Math.max(0, n)) } })} />
                  </Fields>
                )}
              </>
            )}
          </div>
        </Card>
      </>
    }>
      <Stats>
        <Stat label="Reiner Nachlass" value={whole(r.net)} />
        <Stat label="Gesetzliche Erben" value={r.heirs.length} />
        <Stat label="Pflichtteile zusammen" value={whole(r.compulsory.filter((h) => h.role !== 'Ehegatte').reduce((n, h) => n + h.amount + h.supplement, 0))} delta="ohne Ehegatten, wenn alle enterbt sind" />
      </Stats>
      <Card title="Ohne Testament erben">
        <Shares items={r.heirs.map((h) => ({ label: `${h.name}, ${h.role}: ${showFraction(h.share)}`, value: h.amount }))} format={whole} />
      </Card>
      <Card title="Pflichtteil nach Enterbung" flush>
        <Table<Heir & { amount: number; supplement: number }>
          rows={r.compulsory} rowKey={(h) => `${h.name}${h.role}`}
          columns={[{ key: 'name', label: 'Wer' }, { key: 'share', label: 'Quote', type: 'number', value: (h) => h.share.num / h.share.den, render: (h) => showFraction(h.share) }, { key: 'amount', label: 'Pflichtteil', type: 'money' }, { key: 'supplement', label: 'Aus Schenkungen', type: 'money' }, { key: 'sum', label: 'Zusammen', type: 'money', value: (h) => h.amount + h.supplement }]} />
      </Card>
      <Card title="Schenkungen zu Lebzeiten">
        <EditRows<SuccessionCase['gifts'][number]> rows={i.gifts} onChange={(gifts) => set({ gifts })} add="Schenkung" empty="Keine. Schenkungen der letzten zehn Jahre erhöhen den Pflichtteil (§ 2325 BGB)." create={() => ({ receiver: '', date: i.date, value: 0, toSpouse: false })}
          columns={[
            { label: 'An', width: 'minmax(140px,1fr)', cell: (g, put) => <TextInput aria-label="An" value={g.receiver} onChange={(receiver) => put({ receiver })} /> }, { label: 'Am', width: '120px', cell: (g, put) => <DateInput aria-label="Am" value={g.date} onChange={(date) => date && put({ date })} /> },
            { label: 'Wert', width: '130px', right: true, cell: (g, put) => <MoneyInput aria-label="Wert" value={g.value} onChange={(value) => put({ value: value ?? 0 })} /> }, { label: 'Ehegatte', width: '80px', cell: (g, put) => <Checkbox checked={g.toSpouse} onChange={(toSpouse) => put({ toSpouse })} label="ja" /> },
          ]} />
        {i.gifts.length > 0 && <ul className="mt-3 text-sm text-muted">{i.gifts.map((g, n) => <li key={n}>{g.receiver || 'Schenkung'}: zählt noch mit {percent(r.gifts[n]!.counted * 100, 0)}, das sind {formatEuro(r.gifts[n]!.amount)}.</li>)}</ul>}
      </Card>
      <p className="text-sm text-muted">§§ 1924 bis 1931, 1371, 2303, 2325 BGB. Beim enterbten Ehegatten steht der kleine Pflichtteil; der genaue Zugewinnausgleich kommt dazu. Was der Berechtigte selbst schon bekommen hat, ist nach §§ 2315, 2316, 2327 BGB gesondert anzurechnen. Bei Nießbrauchsvorbehalt läuft die Zehnjahresfrist meist nicht an.</p>
      {notes}
    </Sides>
  )
}

function Relatives({ label, list, onChange, depth = 0 }: { label: string; list: Relative[]; onChange: (list: Relative[]) => void; depth?: number }) {
  const put = (n: number, change: Partial<Relative>) => onChange(list.map((x, m) => (m === n ? { ...x, ...change } : x)))
  return (
    <div className={depth ? 'pl-3 border-l border-line' : ''}>
      <div className="text-sm font-medium text-muted mb-1">{label}</div>
      <div className="grid gap-1.5">
        {list.map((x, n) => (
          <div key={n} className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <TextInput aria-label="Name" value={x.name} onChange={(name) => put(n, { name })} />
              <Checkbox checked={x.alive} onChange={(alive) => put(n, { alive })} label="lebt" />
              <Button look="quiet" size="sm" icon={X} aria-label={`${x.name} entfernen`} onClick={() => onChange(list.filter((_, m) => m !== n))} />
            </div>
            {!x.alive && depth < 2 && <Relatives label={`Kinder von ${x.name}`} list={x.children} onChange={(children) => put(n, { children })} depth={depth + 1} />}
          </div>
        ))}
        <div><Button size="sm" icon={Plus} onClick={() => onChange([...list, person(`Kind ${list.length + 1}`)])}>Person</Button></div>
      </div>
    </div>
  )
}
