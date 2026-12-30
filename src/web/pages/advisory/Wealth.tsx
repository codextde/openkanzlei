import { useMemo, useState } from 'react'
import { CircleAlert, CircleCheck } from 'lucide-react'
import { type AssetKind, assetKinds, assessWealth, type ExpenseGroup, expenseGroups, type InsuranceKind, insuranceKinds, type WealthInput, type WealthResult } from '~/core/advisory/wealth.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, formatWhole } from '~/core/money.ts'
import { Card, Chart, Checkbox, DateInput, Facts, Field, Fields, MoneyInput, NumberInput, Select, Shares, Stat, Stats, Tabs, TextInput } from '../../kit/index.ts'
import { Cash, CasePage, type EditColumn, type Editor, EditRows, Num, whole } from './shared.tsx'

type View = 'assets' | 'budget' | 'insurance' | 'retirement'

export default function Wealth() {
  return (
    <CasePage kind="wealth" title="Privatvermögen" hint="Vermögen, Haushalt und Ruhestand der Familie" intro="Was gehört wem, was bleibt im Monat übrig, und reicht es im Ruhestand? Für das Jahresgespräch mit dem Unternehmer als Privatperson.">
      {(editor) => <Views {...editor} />}
    </CasePage>
  )
}
interface Part {
  i: WealthInput
  r: WealthResult
  set: Editor<'wealth'>['set']
}

const text = <T,>(key: keyof T & string, label: string, width = 'minmax(140px,1fr)'): EditColumn<T> => ({ label, width, cell: (row, put) => <TextInput aria-label={label} value={row[key] as string} onChange={(v) => put({ [key]: v } as Partial<T>)} /> })
const cash = <T,>(key: keyof T & string, label: string): EditColumn<T> => ({ label, width: '130px', right: true, cell: (row, put) => <MoneyInput aria-label={label} value={row[key] as number} onChange={(v) => put({ [key]: v ?? 0 } as Partial<T>)} /> })
const number = <T,>(key: keyof T & string, label: string, width = '84px'): EditColumn<T> => ({ label, width, right: true, cell: (row, put) => <NumberInput aria-label={label} value={row[key] as number} onChange={(v) => put({ [key]: v ?? 0 } as Partial<T>)} /> })
const choice = <T,>(key: keyof T & string, label: string, options: Record<string, string>, width = '190px'): EditColumn<T> => ({ label, width, cell: (row, put) => <Select aria-label={label} value={row[key] as string} onChange={(v) => put({ [key]: v } as Partial<T>)} options={options} /> })

function Views({ input: i, set, notes }: Editor<'wealth'>) {
  const [view, setView] = useState<View>('assets')
  const r = useMemo(() => assessWealth(i), [i])
  const p = r.retirement
  const part = { i, r, set }
  return (
    <>
      <Stats>
        <Stat label={`Reinvermögen am ${formatDate(i.date)}`} value={whole(r.net)} delta={`${formatWhole(r.assets)} Vermögen, ${formatWhole(r.debts)} Schulden`} />
        <Stat label="Bleibt im Monat" value={formatEuro(r.budget.left)} tone={r.budget.left < 0 ? 'bad' : 'plain'} delta={r.budget.left < 0 ? 'Ausgaben höher als Einnahmen' : 'nach Raten und Beiträgen'} />
        <Stat label="Lücke im Ruhestand" value={p ? `${whole(p.gap)} im Monat` : 'offen'} delta={p ? `ab ${p.startYear}, in Euro von ${p.startYear}` : 'Geburtstag eintragen'} />
        {p && <Stat label="Fehlendes Kapital" value={whole(p.shortfall)} tone={p.shortfall ? 'bad' : 'good'} delta={p.shortfall ? `${formatEuro(p.extraSaving)} im Monat mehr sparen` : 'Das Kapital reicht'} />}
      </Stats>
      <Tabs value={view} onChange={setView} items={[{ value: 'assets', label: 'Vermögen und Schulden' }, { value: 'budget', label: 'Haushalt' }, { value: 'insurance', label: 'Versicherungen', count: i.insurance.length }, { value: 'retirement', label: 'Ruhestand' }]} />
      {view === 'assets' && <Assets {...part} />}
      {view === 'budget' && <Budget {...part} />}
      {view === 'insurance' && (
        <Card title="Versicherungen">
          <EditRows<WealthInput['insurance'][number]> rows={i.insurance} onChange={(insurance) => set({ insurance })} add="Versicherung" empty="Noch nichts eingetragen." create={() => ({ label: '', kind: 'liability' as InsuranceKind, person: i.persons[0]!.name, sum: 0, premiumYear: 0 })}
            columns={[text('label', 'Bezeichnung'), choice('kind', 'Art', insuranceKinds), text('person', 'Für wen', '150px'), cash('sum', 'Leistung'), cash('premiumYear', 'Beitrag im Jahr')]} />
        </Card>
      )}
      {view === 'retirement' && <Retirement {...part} />}
      <Card title="Prüfpunkte">
        <ul className="grid gap-1.5">{r.checks.map((c) => <li key={c.text} className="flex items-start gap-2">{c.ok ? <CircleCheck size={17} className="text-good shrink-0 mt-0.5" /> : <CircleAlert size={17} className="text-warn shrink-0 mt-0.5" />}{c.text}</li>)}</ul>
      </Card>
      {notes}
    </>
  )
}

function Assets({ i, r, set }: Part) {
  const owner = i.persons[0]!.name
  return (
    <>
      <Card title="Personen">
        <Fields columns={4}>
          <Field label="Stichtag"><DateInput value={i.date} onChange={(date) => date && set({ date })} /></Field>
        </Fields>
        <div className="mt-3.5 max-w-[620px]">
          <EditRows<WealthInput['persons'][number]> rows={i.persons} onChange={(persons) => persons.length && set({ persons })} add="Person" create={() => ({ name: '', birthDate: null })}
            columns={[text('name', 'Name'), { label: 'Geboren am', width: '140px', cell: (p, put) => <DateInput aria-label="Geboren am" value={p.birthDate} onChange={(birthDate) => put({ birthDate })} /> }]} />
        </div>
      </Card>
      <Card title="Vermögen" actions={<span className="font-semibold">{whole(r.assets)}</span>}>
        <EditRows<WealthInput['assets'][number]> rows={i.assets} onChange={(assets) => set({ assets })} add="Vermögen" empty="Noch nichts eingetragen." create={() => ({ label: '', kind: 'cash' as AssetKind, owner, value: 0 })}
          columns={[text('label', 'Bezeichnung'), choice('kind', 'Art', assetKinds, '220px'), text('owner', 'Eigentümer', '150px'), cash('value', 'Wert')]} />
      </Card>
      <Card title="Schulden" actions={<span className="font-semibold">{whole(r.debts)}</span>}>
        <EditRows<WealthInput['debts'][number]> rows={i.debts} onChange={(debts) => set({ debts })} add="Schulden" empty="Keine." create={() => ({ label: '', owner, rest: 0, rate: 0, monthly: 0 })}
          columns={[text('label', 'Bezeichnung'), text('owner', 'Schuldner', '150px'), cash('rest', 'Rest'), number('rate', 'Zins, %'), cash('monthly', 'Rate im Monat')]} />
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Verteilung"><Shares items={r.byKind} format={whole} /></Card>
        <Card title="Netto je Person"><Shares items={r.byOwner} format={whole} /></Card>
      </div>
    </>
  )
}

function Budget({ i, r, set }: Part) {
  const b = r.budget
  return (
    <div className="grid gap-4 items-start xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="grid gap-4 min-w-0">
        <Card title="Einnahmen im Monat, netto">
          <EditRows<WealthInput['income'][number]> rows={i.income} onChange={(income) => set({ income })} add="Einnahme" empty="Noch nichts eingetragen." create={() => ({ label: '', monthly: 0 })} columns={[text('label', 'Bezeichnung'), cash('monthly', 'Betrag')]} />
        </Card>
        <Card title="Ausgaben im Monat">
          <EditRows<WealthInput['expenses'][number]> rows={i.expenses} onChange={(expenses) => set({ expenses })} add="Ausgabe" empty="Noch nichts eingetragen." create={() => ({ label: '', group: 'living' as ExpenseGroup, monthly: 0 })} columns={[text('label', 'Bezeichnung'), choice('group', 'Bereich', expenseGroups), cash('monthly', 'Betrag')]} />
        </Card>
      </div>
      <Card title="Im Monat">
        <Facts items={[['Einnahmen', formatEuro(b.income)], ...b.groups.map((g): [string, string] => [g.label, formatEuro(-g.value)]), ['Raten für Kredite', b.payments ? formatEuro(-b.payments) : null], ['Versicherungsbeiträge', b.premiums ? formatEuro(-b.premiums) : null], [<b key="l">Bleibt übrig</b>, <b key="v">{formatEuro(b.left)}</b>]]} />
      </Card>
    </div>
  )
}

function Retirement({ i, r, set }: Part) {
  const g = i.goal
  const goal = (change: Partial<typeof g>) => set({ goal: { ...g, ...change } })
  const p = r.retirement
  const path = p?.path.filter((_, n) => n % (p.path.length > 24 ? 2 : 1) === 0) ?? []
  return (
    <>
      <div className="grid gap-4 items-start lg:grid-cols-[340px_minmax(0,1fr)]">
        <Card title="Ziel">
          <Fields>
            <Num label="Ruhestand mit" digits={0} value={g.retireAge} onChange={(retireAge) => goal({ retireAge })} />
            <Num label="Planen bis" digits={0} value={g.untilAge} onChange={(untilAge) => goal({ untilAge })} />
            <Cash label="Bedarf im Monat" hint="netto, in heutigem Geld" value={g.need} onChange={(need) => goal({ need })} />
            <Num label="Inflation, %" value={g.inflation} onChange={(inflation) => goal({ inflation })} />
            <Cash label="Sparrate im Monat" value={g.saving} onChange={(saving) => goal({ saving })} />
            <Num label="steigt im Jahr, %" value={g.savingRise} onChange={(savingRise) => goal({ savingRise })} />
            <Num label="Rendite vorher, %" value={g.returnBefore} onChange={(returnBefore) => goal({ returnBefore })} />
            <Num label="Rendite danach, %" value={g.returnAfter} onChange={(returnAfter) => goal({ returnAfter })} />
          </Fields>
          <div className="mt-3.5">
            <div className="text-sm font-medium text-muted mb-1">Darf verbraucht werden</div>
            {(Object.keys(assetKinds) as AssetKind[]).map((k) => <Checkbox key={k} label={assetKinds[k]} checked={g.use.includes(k)} onChange={(on) => goal({ use: on ? [...g.use, k] : g.use.filter((x) => x !== k) })} />)}
          </div>
        </Card>
        <div className="grid gap-4 min-w-0">
          {p ? (
            <Card title="Kapital im Lauf der Jahre">
              <Chart kind="line" height={210} labels={path.map((x) => String(x.age))} series={[{ label: `Kapital, nach Alter von ${i.persons.find((x) => x.birthDate)?.name ?? ''}`, values: path.map((x) => x.capital) }]} />
              <div className="mt-3"><Facts columns={2} items={[[`Bedarf ${p.startYear}`, formatEuro(p.need)], ['Kapital bei Beginn', whole(p.capital)], ['Renten nach Abzügen', formatEuro(p.pensions)], [`Gebraucht bis ${g.untilAge}`, whole(p.required)], ['Lücke im Monat', formatEuro(p.gap)], ['Kapital verbraucht', p.lastsUntil ? `mit ${p.lastsUntil}` : `reicht bis ${g.untilAge}`]]} /></div>
            </Card>
          ) : <Card title="Kapital im Lauf der Jahre"><p className="text-muted">Bitte unter „Vermögen und Schulden“ den Geburtstag der ersten Person eintragen.</p></Card>}
          <Card title="Renten und andere Einkünfte im Alter">
            <EditRows<WealthInput['pensions'][number]> rows={i.pensions} onChange={(pensions) => set({ pensions })} add="Einkunft" empty="Noch nichts eingetragen. Die Zahl steht in der Renteninformation." create={() => ({ label: 'Gesetzliche Rente', person: i.persons[0]!.name, monthly: 0, fromAge: 67, deduction: 15, rise: 1.5 })}
              columns={[text('label', 'Bezeichnung', 'minmax(130px,1fr)'), choice('person', 'Person', Object.fromEntries(i.persons.map((x) => [x.name, x.name])), '140px'), cash('monthly', 'Im Monat'), number('fromAge', 'ab Alter', '68px'), number('deduction', 'Abzüge, %', '78px'), number('rise', 'steigt, %', '74px')]} />
          </Card>
        </div>
      </div>
    </>
  )
}
