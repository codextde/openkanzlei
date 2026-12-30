import { useMemo, useState } from 'react'
import { ownPlan as followed } from '~/core/assets/ownValuation.ts'
import { X } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Combobox, CostInput, cx, DateInput, Details, Field, Fields, MoneyInput, NumberInput, TextArea, TextInput } from '../../kit/index.ts'
import { Compare } from './Compare.tsx'
import { type AssetDraft, lowValue, type PlanDraft, yearsFrom } from './draft.ts'
import { type Book, BookSwitch, lifeYears, useAssetSettings, useBookNames, useBooks, useMainBook } from './parts.tsx'
import { PlanFields } from './PlanFields.tsx'

export function useAssetAccounts() {
  const { data } = api.assets.accounts.use({ clientId: useClient().id })
  return useMemo(() => new Map((data ?? []).map((a) => [a.nr, a])), [data])
}
export function AssetAccountInput({ value, onChange, final }: { value: string; onChange: (nr: string) => void; /** Leaves out down payments and assets under construction. */ final?: boolean }) {
  const accounts = useAssetAccounts()
  return <Combobox placeholder="Anlagenkonto" value={value} onChange={onChange} options={useMemo(() => [...accounts.values()].filter((a) => !final || !a.construction).map((a) => ({ value: a.nr, label: a.name })), [accounts, final])} />
}

export type TakenLife = Out<'assets', 'lives'>['items'][number]
/** Useful life from the client's own and the official table for the name, one click to take it. */
export function LifeHint({ name, current, onTake }: { name: string; current: string | null; onTake: (item: TakenLife) => void }) {
  const client = useClient()
  const [query, setQuery] = useState<string | null>(null)
  const text = query ?? name
  const { data } = api.assets.lives.use(text.trim().length > 2 ? { clientId: client.id, query: text } : false)
  const items = data?.items.slice(0, query === null ? 3 : 12) ?? []
  return (
    <div className="rounded-lg bg-sunken px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Nutzungsdauer nach Tabelle</span>
        <input type="search" className="control h-7! w-56! text-sm" aria-label="In den Tabellen suchen" placeholder="Suchen, etwa Transporter" value={query ?? ''} onChange={(e) => setQuery(e.target.value || null)} />
      </div>
      <div className="mt-1.5 grid grid-cols-1 gap-0.5">
        {items.map((i) => (
          <button key={i.key} type="button" onClick={() => onTake(i)} className="flex items-baseline gap-2 text-left rounded-sm px-1.5 py-0.5 -mx-1.5 hover:bg-hover">
            <span className="w-14 shrink-0 text-faint">{i.no}</span>
            <span className="flex-1 line-clamp-2">{i.item}{i.key !== i.no && <span className="text-faint"> · {i.table}</span>}</span>
            <span className={cx('shrink-0 font-medium', current === i.key && 'text-accent')}>{lifeYears(i)}{current === i.key ? ', übernommen' : ''}</span>
          </button>
        ))}
        {!items.length && <p className="text-faint">{text.trim().length > 2 ? 'Nichts Passendes in der Tabelle. Dann gilt die Branchentabelle oder eine eigene Schätzung.' : 'Erscheint, sobald die Anlage einen Namen hat.'}</p>}
      </div>
      {data && items.some((i) => i.key === i.no) && <p className="mt-1.5 text-faint text-xs">{data.source}</p>}
    </div>
  )
}

/** All fields of a card. `fixed` hides what comes from the posting. */
export function AssetFields({ value, onChange, fixed, isNew }: { value: AssetDraft; onChange: (value: AssetDraft) => void; fixed?: boolean; isNew?: boolean }) {
  const client = useClient()
  const main = useMainBook()
  const books = useBooks()
  const bookNames = useBookNames()
  const own = useAssetSettings()?.own
  const accounts = useAssetAccounts()
  const ownTables = api.assets.lifeTables.use({ clientId: client.id }).data?.length
  const [book, setBook] = useState<Book>(main)
  const [comparing, setComparing] = useState(false)
  const first = client.fiscalYears.at(-1)!
  const set = (change: Partial<AssetDraft>) => onChange({ ...value, ...change })
  const plan = value.plans[book]
  const setPlan = (p: AssetDraft['plans'][Book]) => set({ plans: { ...value.plans, [book]: p } })
  const setAccount = (nr: string) => {
    const account = accounts.get(nr)
    if (!account) return set({ account: nr })
    const type = account.type
    const method = account.construction || type === 'land' || type === 'financial' ? ({ kind: 'none' } as const) : type === 'building' ? ({ kind: 'building', rate: 300 } as const) : null
    const old = value.plans[main]!
    const keep = !method && old.method.kind !== 'none' && old.method.kind !== 'building'
    set({ account: nr, type, plans: keep ? value.plans : { [main]: { ...old, method: method ?? { kind: 'linear', months: type === 'goodwill' ? 180 : 120 } } } })
  }
  const takeLife = (item: TakenLife) => {
    const old = value.plans[main]!
    set({ afaNo: item.key, ...(item.account && !value.account ? { account: item.account, type: item.type ?? accounts.get(item.account)?.type ?? value.type } : {}), plans: { ...value.plans, [main]: { ...old, method: old.method.kind === 'declining' ? { ...old.method, months: item.years * 12 } : { kind: 'linear', months: item.years * 12 } } } })
  }
  /** A choice with special depreciation is for the tax books only; commercial law gets the plan without it. */
  const takePlan = (p: Omit<PlanDraft, 'takeover'>) => {
    const next = { ...p, ...(plan?.takeover ? { takeover: plan.takeover } : {}) }
    if (book !== 'hgb' || !p.special) return setPlan(next)
    const months = 'months' in p.method ? p.method.months : 120
    set({ plans: { ...value.plans, hgb: { ...value.plans.hgb!, method: { kind: 'linear', months } }, tax: next } })
    setBook('tax')
  }
  const construction = accounts.get(value.account)?.construction
  const written = value.type !== 'land' && value.type !== 'financial'
  /** A plan to begin with: the one of the main book, under IFRS as straight-line depreciation over the same time. */
  const ownPlan = (): PlanDraft => {
    const { special: _, proof: __, reduction: ___, ...old } = value.plans[main]!
    if (book === 'own1' || book === 'own2') return (own?.[book] && followed(own[book], value.type, value.plans[main]!)) ?? old
    if (book !== 'ifrs') return old
    const { method } = old
    return { method: !written || value.type === 'goodwill' ? { kind: 'none' } : { kind: 'linear', months: 'months' in method ? method.months : 'rate' in method && method.rate ? Math.round(120_000 / method.rate) : 60 } }
  }
  return (
    <div className="grid grid-cols-1 gap-5">
      <Fields columns={3}>
        <Field label="Bezeichnung" className="sm:col-span-2"><TextInput value={value.name} onChange={(name) => set({ name })} autoFocus={isNew} /></Field>
        <Field label="Inventarnummer" hint={isNew ? 'Leer: nächste freie Nummer' : undefined}><TextInput value={value.number} onChange={(number) => set({ number })} /></Field>
        <Field label="Konto"><AssetAccountInput value={value.account} onChange={setAccount} /></Field>
        <Field label={construction ? 'Erste Kosten am' : 'Angeschafft am'}><DateInput value={value.acquired} onChange={(d) => d && set({ acquired: d, ...(d >= first.start ? { takeoverDate: null } : {}) })} /></Field>
        <Field label="Anschaffungskosten netto" hint={fixed ? 'Anteil an der Buchung' : undefined}><MoneyInput value={value.cost || null} onChange={(v) => set({ cost: v ?? 0 })} /></Field>
        <Field label="Kostenstelle"><CostInput dimension={1} value={value.cost1} onChange={(v) => set({ cost1: v || null })} /></Field>
        <Field label="Standort"><TextInput value={value.location} onChange={(v) => set({ location: v || null })} /></Field>
        <Field label="Seriennummer"><TextInput value={value.serial} onChange={(v) => set({ serial: v || null })} /></Field>
      </Fields>

      {!construction && (written || books.includes('ifrs')) && (
        <section className="grid grid-cols-1 gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">{written ? 'Abschreibung' : 'Bewertung'}</h3>
            <BookSwitch value={book} onChange={setBook} books={books} />
          </div>
          {value.acquired < first.start && (
            <Field label="Übernahme zum" hint="Die Anlage ist älter als das erste Jahr hier. Ab diesem Tag gilt der Buchwert der bisherigen Buchführung." className="max-w-sm">
              <select className="control" value={value.takeoverDate ?? ''} onChange={(e) => set({ takeoverDate: e.target.value || null, plans: e.target.value ? value.plans : { [main]: { ...value.plans[main]!, takeover: undefined } } })}>
                <option value="">Ohne Übernahme, von Anfang an rechnen</option>
                {client.fiscalYears.map((y) => <option key={y.id} value={y.start}>{`Beginn ${y.name}`}</option>)}
              </select>
            </Field>
          )}
          {plan ? (
            <>
              {book === main && (value.type === 'movable' || (written && Boolean(ownTables))) && <LifeHint name={value.name} current={value.afaNo} onTake={takeLife} />}
              <PlanFields plan={plan} onChange={setPlan} asset={value} book={book} years={yearsFrom(value.acquired, client.fiscalYears)} />
              {(book === 'hgb' || book === 'tax') && lowValue(value) && plan.method.kind !== 'immediate' && (
                <div className="rounded-lg bg-accent-soft px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>Bis 800 € netto ist der sofortige Abzug möglich, wenn der Gegenstand allein nutzbar ist (§ 6 Abs. 2 EStG).</span>
                  <Button size="sm" onClick={() => setPlan({ method: { kind: 'immediate' } })}>Als GWG abziehen</Button>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {(book === 'hgb' || book === 'tax') && value.cost > 0 && (value.type === 'movable' || value.type === 'intangible') && <Button size="sm" onClick={() => setComparing(true)}>Methoden vergleichen</Button>}
                {book !== main && <Button size="sm" look="quiet" onClick={() => setPlan(undefined)}>{book === 'calc' ? 'Ohne kalkulatorischen Plan' : book === 'own1' || book === 'own2' ? 'Wieder nach den Einstellungen' : `Wieder wie ${bookNames[main]}`}</Button>}
              </div>
            </>
          ) : (
            <div className="rounded-lg bg-sunken px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <span className="text-muted">{{ hgb: '', tax: 'Das Steuerrecht folgt dem Plan des Handelsrechts.', ifrs: 'Nach IFRS gilt der Plan des Handelsrechts, bis es einen eigenen gibt.', calc: 'Für die Kostenrechnung gibt es keinen eigenen Plan.', own1: '', own2: '' }[book] || `„${bookNames[book]}“ folgt den Einstellungen für Anlagen. Diese Bewertung wird nicht gebucht.`}</span>
              <Button size="sm" onClick={() => setPlan(ownPlan())}>Eigenen Plan anlegen</Button>
            </div>
          )}
        </section>
      )}

      <Details label="Weitere Angaben" open={Boolean(value.supplier || value.insured || value.notes || value.costSplit.length) && !fixed}>
        <Fields columns={3}>
          <Field label="Lieferant"><TextInput value={value.supplier} onChange={(v) => set({ supplier: v || null })} /></Field>
          <Field label="Belegnummer"><TextInput value={value.documentNo} onChange={(v) => set({ documentNo: v || null })} /></Field>
          <Field label="Anzahl"><NumberInput digits={0} min={1} value={value.quantity} onChange={(v) => set({ quantity: v ?? 1 })} /></Field>
          <Field label="Versicherungswert"><MoneyInput value={value.insured} onChange={(v) => set({ insured: v })} /></Field>
          <Field label="Zustand"><TextInput value={value.condition} onChange={(v) => set({ condition: v || null })} /></Field>
          <Field label="Kostenträger"><CostInput dimension={2} value={value.cost2} onChange={(v) => set({ cost2: v || null })} /></Field>
        </Fields>
        <Field label="Verteilung auf mehrere Kostenstellen" className="mt-3.5" hint="In Prozent, zusammen 100. Leer: alles auf die Kostenstelle oben.">
          <div className="grid grid-cols-1 gap-2">
            {value.costSplit.map((s, i) => (
              <div key={i} className="flex gap-2">
                <CostInput dimension={1} value={s.cost1} onChange={(cost1) => set({ costSplit: value.costSplit.map((x, n) => (n === i ? { ...x, cost1 } : x)) })} />
                <NumberInput aria-label="Anteil in Prozent" className="w-24!" value={s.share || null} onChange={(v) => set({ costSplit: value.costSplit.map((x, n) => (n === i ? { ...x, share: v ?? 0 } : x)) })} />
                <Button look="quiet" icon={X} aria-label="Entfernen" onClick={() => set({ costSplit: value.costSplit.filter((_, n) => n !== i) })} />
              </div>
            ))}
            <div><Button size="sm" onClick={() => set({ costSplit: [...value.costSplit, { cost1: '', share: value.costSplit.length ? 0 : 100 }] })}>Kostenstelle hinzufügen</Button></div>
          </div>
        </Field>
        <Field label="Notiz" className="mt-3.5"><TextArea rows={2} value={value.notes} onChange={(v) => set({ notes: v || null })} /></Field>
      </Details>
      {comparing && <Compare asset={value} onClose={() => setComparing(false)} onTake={(p) => (takePlan(p), setComparing(false))} />}
    </div>
  )
}
