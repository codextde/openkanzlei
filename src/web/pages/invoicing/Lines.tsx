import { ArrowDown, ArrowUp, EllipsisVertical, MessageSquareText, Percent, Plus, Trash2, Type } from 'lucide-react'
import { articlePrice, emptyLine, itemsOf, ratesFor, salesTotals, type SalesLine } from '~/core/einvoice/sales.ts'
import { units } from '~/core/einvoice/units.ts'
import { Button, Menu, Money, NumberInput, Select, TextArea, TextInput } from '../../kit/index.ts'
import { ArticleInput } from './ArticleInput.tsx'
import { type Article, type DocInput, type PriceList, PriceInput, withGross } from './shared.tsx'

const unitOptions = Object.fromEntries(units.map((u) => [u.code, u.short]))

interface Props {
  doc: DocInput
  onChange: (lines: SalesLine[]) => void
  articles: Article[]
  priceList: PriceList | null
  /** Article prices are gross in this company. */
  grossMaster: boolean
  ossRates: number[]
  /** Purchase orders take the purchase price; delivery notes show none. */
  mode?: 'sale' | 'purchase' | 'quantity'
}

export function Lines({ doc, onChange, articles, priceList, grossMaster, ossRates, mode = 'sale' }: Props) {
  const { lines } = doc
  const rates = mode === 'sale' ? ratesFor(doc.taxCase, ossRates) : null
  const totals = salesTotals(doc)
  const set = (index: number, change: Partial<SalesLine>) => onChange(lines.map((l, i) => (i === index ? { ...l, ...change } : l)))
  const priceOf = (a: Article, quantity: number, rate: number) => {
    if (mode === 'purchase') return a.cost ?? 0
    const price = articlePrice(a, priceList, quantity)
    return doc.grossPrices === grossMaster ? price : withGross(price, rate, doc.grossPrices)
  }
  const pick = (index: number, a: Article) => {
    const rate = doc.taxCase === 'oss' ? (ossRates[0] ?? a.rate) : a.rate
    const quantity = lines[index]!.quantity || 1
    set(index, { articleId: a.id, articleNumber: a.number, name: a.name, details: a.details, unit: a.unit, rate, unitPrice: priceOf(a, quantity, rate), costCenter: a.costCenter })
  }
  const quantity = (index: number, value: number) => {
    const line = lines[index]!
    const article = articles.find((a) => a.id === line.articleId)
    const scaled = article && line.unitPrice === priceOf(article, line.quantity, line.rate)
    set(index, { quantity: value, ...(scaled ? { unitPrice: priceOf(article, value, line.rate) } : {}) })
  }
  const move = (index: number, by: number) => {
    const next = [...lines]
    const [line] = next.splice(index, 1)
    next.splice(index + by, 0, line!)
    onChange(next)
  }
  const add = (line: Partial<SalesLine> = {}) => onChange([...lines, { ...emptyLine(lines.findLast((l) => l.type === 'item')?.rate ?? ratesFor(doc.taxCase, ossRates)?.[0] ?? 19), ...line }])
  const priced = mode !== 'quantity'
  const grid = priced ? 'md:grid-cols-[minmax(0,1fr)_68px_90px_92px_var(--rate)_84px_34px]' : 'md:grid-cols-[minmax(0,1fr)_90px_130px_34px]'
  let item = 0

  return (
    <div style={{ '--rate': rates ? '78px' : '0px' } as never}>
      <div className={`hidden md:grid ${grid} gap-2 pb-1 text-xs font-medium text-muted`}>
        <span>Bezeichnung</span><span className="text-right">Menge</span><span>Einheit</span>
        {priced && <><span className="text-right">{doc.grossPrices ? 'Preis brutto' : 'Preis netto'}</span><span>{rates && 'USt'}</span><span className="text-right">Gesamt</span></>}<span />
      </div>
      <div className="grid gap-2 max-md:gap-4">
        {lines.map((l, i) => {
          const sums = l.type === 'item' ? totals.lines[item++] : null
          const menu = (
            <Menu trigger={(p) => <Button look="quiet" icon={EllipsisVertical} aria-label={`Position ${i + 1} bearbeiten`} {...p} />} items={[
              l.details === null && { label: 'Beschreibung ergänzen', icon: MessageSquareText, onSelect: () => set(i, { details: '' }) },
              priced && l.type === 'item' && l.discountPercent === null && { label: 'Rabatt geben', icon: Percent, onSelect: () => set(i, { discountPercent: 0 }) },
              i > 0 && { label: 'Nach oben', icon: ArrowUp, onSelect: () => move(i, -1) },
              i < lines.length - 1 && { label: 'Nach unten', icon: ArrowDown, onSelect: () => move(i, 1) },
              { label: 'Entfernen', icon: Trash2, danger: true, onSelect: () => onChange(lines.filter((_, k) => k !== i)) },
            ]} />
          )
          const more = l.details !== null && <TextArea aria-label="Beschreibung" rows={Math.min(6, Math.max(1, l.details.split('\n').length))} placeholder="Beschreibung unter der Bezeichnung" value={l.details} onChange={(details) => set(i, { details })} onBlur={() => l.details === '' && set(i, { details: null })} />
          if (l.type === 'text') return (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_34px] gap-2">
              <div className="grid gap-2"><TextInput aria-label="Zwischentext" className="font-medium" placeholder="Überschrift oder Text zwischen den Positionen" value={l.name} onChange={(name) => set(i, { name })} />{more}</div>
              {menu}
            </div>
          )
          return (
            <div key={i} className={`grid grid-cols-6 ${grid} gap-2 max-md:pb-4 max-md:border-b max-md:border-line max-md:last:border-0`}>
              <div className="grid gap-2 content-start max-md:col-span-5">
                <ArticleInput value={l.name} articles={articles} placeholder="Artikel oder Leistung" autoFocus={i === lines.length - 1 && l.name === '' && lines.length > 1} onChange={(name) => set(i, { name })} onPick={(a) => pick(i, a)} />
                {more}
                {priced && l.discountPercent !== null && (
                  <label className="flex items-center gap-2 text-sm text-muted">Rabatt<span className="w-20"><NumberInput min={0} max={100} value={l.discountPercent} onChange={(discountPercent) => set(i, { discountPercent })} /></span>%</label>
                )}
              </div>
              <div className="md:hidden justify-self-end">{menu}</div>
              <div className="max-md:col-span-2"><NumberInput aria-label="Menge" digits={3} value={l.quantity} onChange={(q) => quantity(i, q ?? 0)} /></div>
              <div className="max-md:col-span-2"><Select aria-label="Einheit" value={l.unit} options={unitOptions} onChange={(unit) => set(i, { unit })} /></div>
              {priced && (
                <>
                  <div className="max-md:col-span-2"><PriceInput aria-label="Einzelpreis" value={l.unitPrice} onChange={(p) => set(i, { unitPrice: p ?? 0 })} onKeyDown={(e) => e.key === 'Enter' && i === lines.length - 1 && (e.preventDefault(), add())} /></div>
                  <div className={rates ? 'max-md:col-span-3' : 'max-md:hidden'}>{rates && <Select aria-label="Umsatzsteuer" value={l.rate} options={rates.map((r) => ({ value: r, label: `${String(r).replace('.', ',')} %` }))} onChange={(rate) => set(i, { rate })} />}</div>
                  <div className="h-[34px] pointer-coarse:h-[42px] flex items-center justify-end font-medium max-md:col-span-3">{sums && <Money cents={sums.shown} />}</div>
                </>
              )}
              <div className="max-md:hidden">{menu}</div>
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-2 mt-3">
        <Button size="sm" icon={Plus} onClick={() => add()}>Position</Button>
        <Button size="sm" look="quiet" icon={Type} onClick={() => add({ type: 'text', quantity: 0 })}>Zwischentext</Button>
      </div>
    </div>
  )
}

export function Sums({ doc, advances = [] }: { doc: DocInput; advances?: { number: string; gross: number }[] }) {
  const t = salesTotals({ ...doc, prepaid: advances.reduce((n, a) => n + a.gross, 0) })
  const line = (label: string, cents: number, strong = false) => <div key={label} className={`flex justify-between gap-6 ${strong ? 'text-lg font-semibold' : 'text-muted'}`}><span>{label}</span><Money cents={cents} /></div>
  const taxed = t.taxes.filter((x) => x.kind === 'S')
  const rate = (n: number) => `${String(n).replace('.', ',')} %`
  if (itemsOf(doc).length === 0) return null
  return (
    <div className="ml-auto w-full max-w-[300px] grid gap-1">
      {t.adjustments.length > 0 && line(t.adjustments[0]!.label, t.adjustments.reduce((n, a) => n + a.shown, 0))}
      {!doc.grossPrices && taxed.length > 0 && line('Netto', t.net)}
      {!doc.grossPrices && taxed.map((x) => line(`Umsatzsteuer ${rate(x.rate)}`, x.amount))}
      {line(`Gesamt${doc.currency === 'EUR' ? '' : ` in ${doc.currency}`}`, t.gross, true)}
      {doc.grossPrices && taxed.map((x) => line(`enthält ${rate(x.rate)} USt`, x.amount))}
      {advances.map((a) => line(`abzüglich Abschlag ${a.number}`, -a.gross))}
      {advances.length > 0 && line('Noch zu zahlen', t.due, true)}
    </div>
  )
}
