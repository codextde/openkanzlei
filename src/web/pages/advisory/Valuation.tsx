import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { type AdjustmentKind, adjustmentKeys, adjustmentKinds, type AssetLine, type Multiple, type PlanYear, sensitivity, valuationSources, type ValuationSummary, valueCompany } from '~/core/advisory/valuation.ts'
import { formatDate } from '~/core/dates.ts'
import { formatWhole, percentOf } from '~/core/money.ts'
import { api, type ApiError } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, confirm, DateInput, Field, Fields, MoneyInput, NumberInput, Select, Stat, Stats, Tabs, TextInput, toast } from '../../kit/index.ts'
import { Cash, CasePage, type EditColumn, type Editor, EditRows, Figures, Num, percent, whole } from './shared.tsx'

type View = 'result' | 'simplified' | 'plan' | 'multiples' | 'assets'

export default function Valuation() {
  return (
    <CasePage kind="valuation" title="Unternehmenswert" hint="Fünf Wege zum Wert, nebeneinander" intro="Vereinfachtes Ertragswertverfahren, Ertragswert, Discounted Cashflow, Multiplikatoren und Substanzwert. Ergebnisse und Bilanz kommen aus der Buchführung.">
      {(editor) => <Views {...editor} />}
    </CasePage>
  )
}

function Views({ input: i, set, notes }: Editor<'valuation'>) {
  const client = useClient()
  const [view, setView] = useState<View>('result')
  const v = useMemo(() => valueCompany(i), [i])
  const [loading, setLoading] = useState(false)
  const reload = async () => {
    if (!(await confirm({ title: 'Zahlen neu aus der Buchführung holen?', text: 'Ergebnisse, Planung, Bilanzwerte und Schulden werden ersetzt. Ihre Korrekturen und Zeitwerte gehen dabei verloren.', action: 'Holen' }))) return
    setLoading(true)
    const found = await api.advisory.bookFigures.call({ clientId: client.id }).catch((e: ApiError) => toast(e.message, 'bad')).finally(() => setLoading(false))
    if (!found) return
    const { valuation } = found
    set({ simplified: { ...i.simplified, years: valuation.simplified.years }, assets: valuation.assets, multiples: valuation.multiples, discount: { ...i.discount, years: valuation.discount.years, debt: valuation.discount.debt, cash: valuation.discount.cash } })
  }
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs value={view} onChange={setView} items={[{ value: 'result', label: 'Ergebnis' }, { value: 'simplified', label: 'Vereinfachtes Verfahren' }, { value: 'plan', label: 'Ertragswert und DCF' }, { value: 'multiples', label: 'Multiplikatoren' }, { value: 'assets', label: 'Substanzwert' }]} />
        <Button icon={Download} busy={loading} onClick={() => void reload()}>Aus der Buchführung</Button>
      </div>
      {view === 'result' && <Result i={i} v={v} set={set} notes={notes} />}
      {view === 'simplified' && <Simplified i={i} v={v} set={set} />}
      {view === 'plan' && <Plan i={i} v={v} set={set} />}
      {view === 'multiples' && <Multiples i={i} v={v} set={set} />}
      {view === 'assets' && <Assets i={i} v={v} set={set} />}
    </>
  )
}
type Props = Pick<Editor<'valuation'>, 'set'> & { i: Editor<'valuation'>['input']; v: ValuationSummary }

function Result({ i, v, set, notes }: Props & Pick<Editor<'valuation'>, 'notes'>) {
  const [low, high] = [Math.min(0, ...v.bars.map((b) => b.low)), Math.max(1, ...v.bars.map((b) => b.high))]
  const x = (n: number) => ((n - low) / (high - low)) * 100
  return (
    <>
      <Card>
        <Fields columns={4}>
          <Field label="Stichtag"><DateInput value={i.date} onChange={(d) => d && set({ date: d })} /></Field>
          <Num label="Bewerteter Anteil, %" value={i.share} onChange={(share) => set({ share: Math.min(100, Math.max(0, share)) })} />
        </Fields>
      </Card>
      <Card title="Wert des Unternehmens">
        <div className="grid gap-3">
          {v.bars.map((b) => (
            <div key={b.key} className="grid gap-x-4 gap-y-1 items-center md:grid-cols-[230px_minmax(0,1fr)_250px]">
              <span>{b.label}</span>
              <div className="relative h-5 rounded-sm bg-sunken" title={`${whole(b.low)} bis ${whole(b.high)}`}>
                <div className="absolute inset-y-1 rounded-sm bg-c1 opacity-35" style={{ left: `${x(b.low)}%`, width: `${Math.max(0.4, x(b.high) - x(b.low))}%` }} />
                <div className="absolute inset-y-0 w-[3px] -ml-px rounded-sm bg-c1" style={{ left: `${x(b.mid)}%` }} />
              </div>
              <span className="text-right">
                <span className="font-semibold">{whole(b.mid)}</span>
                <span className="block text-sm text-muted">{b.low !== b.high ? `${formatWhole(b.low)} bis ${formatWhole(b.high)}` : b.key === 'simplified' && v.simplified.floor ? 'Mindestwert: Substanz' : ''}{i.share < 100 && `${b.low !== b.high ? ', ' : ''}Anteil ${whole(percentOf(b.mid, i.share))}`}</span>
              </span>
            </div>
          ))}
        </div>
        <p className="text-sm text-muted mt-4">Strich: mittlerer Wert. Fläche: Zinssatz einen Punkt höher oder niedriger, bei Multiplikatoren die eingegebene Spanne. Für die Erbschaft- und Schenkungsteuer zählt das vereinfachte Verfahren, solange es nicht zu offensichtlich falschen Werten führt (§ 199 BewG).</p>
      </Card>
      {notes}
    </>
  )
}

function Simplified({ i, v, set }: Props) {
  const client = useClient()
  const books = api.advisory.bookFigures.use({ clientId: client.id })
  const s = i.simplified
  const change = (part: Partial<typeof s>) => set({ simplified: { ...s, ...part } })
  const year = (n: number, part: Partial<(typeof s.years)[number]>) => change({ years: s.years.map((y, m) => (m === n ? { ...y, ...part } : y)) })
  const kinds = adjustmentKeys
  return (
    <>
      <Stats>
        <Stat label="Wert" value={whole(v.simplified.value)} delta={v.simplified.floor ? 'Der Substanzwert ist höher und gilt' : undefined} />
        <Stat label="Durchschnitt nach Steuern" value={whole(v.simplified.average)} delta={`× ${v.simplified.factor.toLocaleString('de-DE')} (§ 203 BewG)`} />
        <Stat label="Substanzwert" value={whole(v.asset.value)} delta="Mindestwert nach § 11 Abs. 2 BewG" />
      </Stats>
      {s.years.length < 3 && <Callout title="Das Gesetz fragt nach drei Jahren">Bitte die Ergebnisse der letzten drei abgelaufenen Wirtschaftsjahre eintragen (§ 201 Abs. 2 BewG).</Callout>}
      <Card title="Betriebsergebnis je Jahr" actions={s.years.length < 5 && <Button size="sm" onClick={() => change({ years: [{ name: String(Number(s.years[0]?.name.slice(0, 4) ?? new Date().getFullYear()) - 1), profit: 0, adjustments: {} }, ...s.years] })}>Früheres Jahr</Button>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-y-1">
            <thead><tr><th />{s.years.map((y, n) => <th key={n} className="w-40 pl-2 pb-1"><TextInput aria-label="Jahr" className="text-right" value={y.name} onChange={(name) => year(n, { name })} /></th>)}</tr></thead>
            <tbody>
              <tr><td className="pr-3">Ergebnis nach Steuern</td>{s.years.map((y, n) => <td key={n} className="pl-2"><MoneyInput aria-label={`Ergebnis ${y.name}`} value={y.profit} onChange={(profit) => year(n, { profit: profit ?? 0 })} /></td>)}</tr>
              {kinds.map((k: AdjustmentKind) => (
                <tr key={k}>
                  <td className="pr-3 leading-tight"><span className="text-faint">{adjustmentKinds[k].sign > 0 ? '+' : '−'}</span> {adjustmentKinds[k].label}<span className="block text-xs text-faint">{adjustmentKinds[k].law}</span></td>
                  {s.years.map((y, n) => <td key={n} className="pl-2"><MoneyInput aria-label={`${adjustmentKinds[k].label} ${y.name}`} value={y.adjustments[k] ?? null} onChange={(amount) => year(n, { adjustments: { ...y.adjustments, [k]: amount ?? 0 } })} /></td>)}
                </tr>
              ))}
              {([['Betriebsergebnis', 'adjusted'], ['Abzug für Ertragsteuern 30 %', 'tax'], ['Nach Steuern', 'result']] as const).map(([label, key]) => (
                <tr key={key} className={key === 'tax' ? 'text-muted' : 'font-semibold'}><td className="pr-3 pt-1">{label}</td>{v.simplified.years.map((y, n) => <td key={n} className="text-right pr-2.5 pt-1">{formatWhole(key === 'tax' ? -y.tax || 0 : y[key])}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {Boolean(books.data?.unusual.length) && (
        <Card title="In der Buchführung gefunden">
          <p className="text-muted mb-2">Diese Konten deuten auf einmalige Vorgänge hin. Bitte prüfen, ob sie zu korrigieren sind.</p>
          <ul className="grid gap-1">{books.data!.unusual.map((u) => <li key={`${u.year}${u.account}`} className="flex justify-between gap-4"><span>{u.year}, {u.account} {u.name}</span><span>{formatWhole(u.amount)}</span></li>)}</ul>
        </Card>
      )}
      <Card title="Gesondert zu bewerten, § 200 Abs. 2 bis 4 BewG">
        <Fields columns={3}>
          <Cash label="Nicht betriebsnotwendiges Vermögen" value={s.outside} onChange={(outside) => change({ outside })} />
          <Cash label="Beteiligungen" value={s.holdings} onChange={(holdings) => change({ holdings })} />
          <Cash label="Junges Betriebsvermögen" hint="in den letzten zwei Jahren eingelegt" value={s.young} onChange={(young) => change({ young })} />
        </Fields>
      </Card>
    </>
  )
}

function Plan({ i, v, set }: Props) {
  const d = i.discount
  const change = (part: Partial<typeof d>) => set({ discount: { ...d, ...part } })
  const [method, setMethod] = useState<'earnings' | 'entity'>('earnings')
  const s = useMemo(() => sensitivity(d, method), [d, method])
  const money = (key: 'ebit' | 'depreciation' | 'investment' | 'workingCapital' | 'interest', label: string): EditColumn<PlanYear> => ({ label, width: 'minmax(96px,1fr)', right: true, cell: (r, put) => <MoneyInput aria-label={label} value={r[key]} onChange={(n) => put({ [key]: n ?? 0 })} /> })
  return (
    <>
      <Stats>
        <Stat label="Ertragswert" value={whole(v.earnings.value)} delta={`${percent(v.earnings.terminalShare, 0)} aus der Zeit nach der Planung`} />
        <Stat label="Discounted Cashflow" value={whole(v.entity.value)} delta={`Betrieb ${whole(v.entity.operations)}, abzüglich Schulden`} />
        <Stat label="Eigenkapitalkosten" value={percent(v.rates.equity, 2)} delta={`Beta mit Schulden ${v.rates.leveredBeta.toLocaleString('de-DE')}`} />
        <Stat label="Mischzins (WACC)" value={percent(v.rates.wacc, 2)} delta={`${percent(v.rates.equityShare, 0)} Eigenkapital`} />
      </Stats>
      {d.growth >= v.rates.wacc && <Callout tone="bad" title="Das Wachstum ist zu hoch">Es muss unter dem Zinssatz liegen, sonst hat die Zeit nach der Planung keinen endlichen Wert.</Callout>}
      <Card title="Planung">
        <EditRows<PlanYear> rows={d.years} onChange={(years) => change({ years })} add="Jahr" create={() => ({ ...(d.years.at(-1) ?? { ebit: 0, depreciation: 0, investment: 0, workingCapital: 0, interest: 0 }), name: String(Number(d.years.at(-1)?.name ?? new Date().getFullYear()) + 1) })}
          columns={[{ label: 'Jahr', width: '84px', cell: (r, put) => <TextInput aria-label="Jahr" value={r.name} onChange={(name) => put({ name })} /> }, money('ebit', 'EBIT'), money('depreciation', 'Abschreibung'), money('investment', 'Investition'), money('workingCapital', 'Mehr Vorräte, Forderungen'), money('interest', 'Zinsen')]} />
        <p className="text-sm text-muted mt-3">EBIT: Ergebnis vor Zinsen und Ertragsteuern, nach einem angemessenen Lohn für den Inhaber. Nach der Planung gilt das letzte Jahr weiter, Investition gleich Abschreibung.</p>
      </Card>
      <div className="grid gap-4 items-start xl:grid-cols-2">
        <Card title="Zinssatz">
          <Fields>
            <Num label="Basiszins, %" value={d.baseRate} onChange={(baseRate) => change({ baseRate })} hint={`Vorschlag ${percent(valuationSources.baseRate.value, 2)}, Stand ${formatDate(valuationSources.baseRate.date)}`} />
            <Num label="Marktrisikoprämie, %" value={d.marketRisk} onChange={(marketRisk) => change({ marketRisk })} hint={`FAUB: ${percent(valuationSources.marketRisk.low)} bis ${percent(valuationSources.marketRisk.high)}`} />
            <Num label="Beta ohne Schulden" value={d.beta} onChange={(beta) => change({ beta })} hint="1 = wie der Markt; eigene Annahme" />
            <Num label="Zuschlag, Punkte" value={d.extra} onChange={(extra) => change({ extra })} hint="Größe, Inhaber, Verkäuflichkeit" />
            <Num label="Schulden zu Eigenkapital, %" value={d.gearing} onChange={(gearing) => change({ gearing })} />
            <Num label="Zins auf Schulden, %" value={d.debtRate} onChange={(debtRate) => change({ debtRate })} />
            <Num label="Steuersatz, %" value={d.taxRate} onChange={(taxRate) => change({ taxRate })} />
            <Num label="Wachstum danach, %" value={d.growth} onChange={(growth) => change({ growth })} />
          </Fields>
        </Card>
        <div className="grid gap-4">
          <Card title="Schulden und Geld">
            <Fields columns={3}>
              <Cash label="Kredite" value={d.debt} onChange={(debt) => change({ debt })} />
              <Cash label="Bank und Kasse" value={d.cash} onChange={(cash) => change({ cash })} />
              <Cash label="Nicht betriebsnotwendig" value={d.outside} onChange={(outside) => change({ outside })} />
            </Fields>
          </Card>
          <Card title="Was wäre, wenn" flush actions={<Select aria-label="Verfahren" value={method} onChange={setMethod} options={{ earnings: 'Ertragswert', entity: 'Discounted Cashflow' }} />}>
            <Figures first="Zinssatz" head={s.growths.map((g) => `Wachstum ${percent(g)}`)} rows={s.rates.map((r, n) => ({ id: String(r), label: percent(r, 2), sum: n === 2, values: s.values[n]! }))} />
          </Card>
        </div>
      </div>
      <Card title="Rechenweg" flush>
        <Figures head={[...d.years.map((y) => y.name), 'danach']} rows={[
          { id: 'e', label: 'Zufluss an die Eigentümer', values: [...v.earnings.years.map((y) => y.flow), v.earnings.terminalFlow] }, { id: 'ep', label: `Barwert bei ${percent(v.rates.equity, 2)}`, sum: true, values: [...v.earnings.years.map((y) => y.present), v.earnings.terminal] },
          { id: 'c', label: 'Free Cashflow', values: [...v.entity.years.map((y) => y.flow), v.entity.terminalFlow] }, { id: 'cp', label: `Barwert bei ${percent(v.rates.wacc, 2)}`, sum: true, values: [...v.entity.years.map((y) => y.present), v.entity.terminal] },
        ]} />
        <p className="px-4 py-3 text-sm text-muted">Basiszins: {valuationSources.baseRate.source}. Marktrisikoprämie: {valuationSources.marketRisk.source}.</p>
      </Card>
    </>
  )
}

function Multiples({ i, v, set }: Props) {
  return (
    <Card title="Multiplikatoren">
      <EditRows<Multiple> rows={i.multiples} onChange={(multiples) => set({ multiples })} add="Multiplikator" empty="Noch keine. Üblich sind EBIT, EBITDA oder Umsatz mal einer Spanne." create={() => ({ label: 'Umsatz', basis: 0, low: 0.5, high: 0.8, entity: true, source: '' })}
        columns={[
          { label: 'Größe', width: '120px', cell: (r, put) => <TextInput aria-label="Größe" value={r.label} onChange={(label) => put({ label })} /> },
          { label: 'Betrag', width: '130px', right: true, cell: (r, put) => <MoneyInput aria-label="Betrag" value={r.basis} onChange={(n) => put({ basis: n ?? 0 })} /> },
          { label: 'von', width: '72px', right: true, cell: (r, put) => <NumberInput aria-label="von" value={r.low} onChange={(n) => put({ low: n ?? 0 })} /> },
          { label: 'bis', width: '72px', right: true, cell: (r, put) => <NumberInput aria-label="bis" value={r.high} onChange={(n) => put({ high: n ?? 0 })} /> },
          { label: 'Ergibt', width: '190px', cell: (r, put) => <Select aria-label="Ergibt" value={r.entity ? 'entity' : 'equity'} onChange={(x) => put({ entity: x === 'entity' })} options={{ entity: 'Wert vor Schulden', equity: 'Wert der Anteile' }} /> },
          { label: 'Quelle', width: 'minmax(140px,1fr)', cell: (r, put) => <TextInput aria-label="Quelle" value={r.source} onChange={(source) => put({ source })} /> },
        ]} />
      {v.multiples.length > 0 && <ul className="mt-4 grid gap-1">{v.multiples.map((m, n) => <li key={n} className="flex justify-between gap-4 max-w-[560px]"><span>{m.label}{m.entity ? ', nach Abzug der Schulden' : ''}</span><span className="font-semibold">{formatWhole(m.lowValue)} bis {whole(m.highValue)}</span></li>)}</ul>}
      <p className="text-sm text-muted mt-3">Multiplikatoren für einzelne Branchen gibt es frei nur vereinzelt. Bitte Spanne und Quelle selbst eintragen; beide stehen im PDF.</p>
    </Card>
  )
}

function Assets({ i, v, set }: Props) {
  return (
    <>
      <Stats>
        <Stat label="Substanzwert" value={whole(v.asset.value)} /><Stat label="Vermögen zu Zeitwerten" value={whole(v.asset.assets)} /><Stat label="Schulden" value={whole(v.asset.debts)} /><Stat label="Stille Reserven" value={whole(v.asset.hidden)} />
      </Stats>
      <Card title="Vermögen und Schulden">
        <EditRows<AssetLine> rows={i.assets} onChange={(assets) => set({ assets })} add="Zeile" empty="Noch nichts eingetragen." create={() => ({ label: '', side: 'asset', book: 0, market: null })}
          columns={[
            { label: 'Bezeichnung', width: 'minmax(200px,1fr)', cell: (r, put) => <TextInput aria-label="Bezeichnung" value={r.label} onChange={(label) => put({ label })} /> },
            { label: 'Seite', width: '130px', cell: (r, put) => <Select aria-label="Seite" value={r.side} onChange={(side) => put({ side })} options={{ asset: 'Vermögen', debt: 'Schulden' }} /> },
            { label: 'Buchwert', width: '140px', right: true, cell: (r, put) => <MoneyInput aria-label="Buchwert" value={r.book} onChange={(n) => put({ book: n ?? 0 })} /> },
            { label: 'Zeitwert', width: '140px', right: true, cell: (r, put) => <MoneyInput aria-label="Zeitwert" placeholder="wie Buchwert" value={r.market} onChange={(market) => put({ market })} /> },
          ]} />
      </Card>
    </>
  )
}
