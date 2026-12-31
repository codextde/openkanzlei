import { type ReactNode, useState } from 'react'
import { ChevronRight, FileText } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { abroadDaysText, abroadRows, abroadTitle } from '~/core/payroll/abroad.ts'
import { countryName } from '~/core/payroll/abroadKinds.ts'
import { churches } from '~/core/payroll/kinds.ts'
import { inGross, type PayLine, type Slip, taxedByFeatures, taxOf } from '~/core/payroll/slip.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, cx, Facts, Money, Sheet, Spinner, Tabs } from '../../kit/index.ts'
import { file, percent } from './parts.tsx'

interface Item {
  key: string
  label: string
  note?: string
  amount: number
  how: string[]
  last?: number | null
  strong?: boolean
}
const branches = { kv: 'Krankenversicherung', kvZusatz: 'Zusatzbeitrag Krankenversicherung', pv: 'Pflegeversicherung', rv: 'Rentenversicherung', alv: 'Arbeitslosenversicherung' } as const
const employerBranches = { ...branches, u1: 'Umlage U1', u2: 'Umlage U2', insolvenzgeld: 'Insolvenzgeldumlage' } as const
const quantity = (l: PayLine) => (l.quantity === null ? undefined : `${l.quantity.toLocaleString('de-DE')} ${{ hour: 'Std.', day: 'Tage', km: 'km', trip: 'Fahrten', meal: 'Essen', piece: 'Stück', percent: '%', amount: '' }[l.unit]}${l.rate === null ? '' : ` × ${(l.rate / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })}`}${l.percent === 100 ? '' : ` × ${percent(l.percent)}`}`)
const lineItem = (last: Slip | null) => (l: PayLine, i: number): Item => ({
  key: `${l.nr}-${i}`, label: `${l.nr} ${l.name}`, note: [quantity(l), l.text].filter(Boolean).join(', ') || undefined, amount: l.kind === 'deduction' || l.kind === 'employer' ? less(l.amount) : l.amount,
  how: l.how.length ? [...l.how, ...(l.vatValue ? [`Für die Umsatzsteuer zählen ${euro(l.vatValue)} brutto${l.vat7 ? `, davon ${euro(l.vat7)} zu 7 %` : ''}`] : [])] : l.quantity !== null ? [`Menge mal Satz: ${quantity(l)}`] : ['Fester Betrag aus Stammdaten oder Bewegungsdaten'], last: last ? last.lines.filter((x) => x.nr === l.nr).reduce((n, x) => n + (l.kind === 'deduction' || l.kind === 'employer' ? -x.amount : x.amount), 0) : null,
})

/** Without "-0,00". */
const less = (n: number) => (n ? -n : 0)

/** A sum with its parts. Every amount opens to show how it came about. */
function Block({ title, items, sum, sumLabel }: { title: string; items: Item[]; sum?: number; sumLabel?: string }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <section>
      <h3 className="font-semibold mb-1">{title}</h3>
      <div className="border-t border-line">
        {items.map((item) => (
          <div key={item.key} className="border-b border-line">
            <button type="button" aria-expanded={open === item.key} disabled={item.how.length === 0} onClick={() => setOpen(open === item.key ? null : item.key)} className="w-full flex items-baseline gap-3 py-1.5 text-left hover:bg-hover disabled:hover:bg-transparent">
              <ChevronRight size={14} className={cx('shrink-0 self-center text-faint transition-transform', open === item.key && 'rotate-90', item.how.length === 0 && 'invisible')} />
              <span className="min-w-0 flex-1">{item.label}{item.note && <span className="text-muted text-sm"> · {item.note}</span>}</span>
              {item.last !== undefined && item.last !== null && item.last !== item.amount && <span className="text-sm text-muted hidden sm:inline">Vormonat <Money cents={item.last} /></span>}
              <Money cents={item.amount} className="shrink-0" />
            </button>
            {open === item.key && <ul className="pl-[26px] pb-2 text-sm text-muted list-none flex flex-col gap-0.5">{item.how.map((h, i) => <li key={i}>{h}</li>)}</ul>}
          </div>
        ))}
        {sum !== undefined && <div className="flex justify-between py-1.5 pl-[26px] font-semibold"><span>{sumLabel}</span><Money cents={sum} /></div>}
      </div>
    </section>
  )
}

function Body({ slip: s, last }: { slip: Slip; last: Slip | null }) {
  const p = s.person
  const tax = taxOf(s)
  const t = s.tax
  const lastTax = last && taxOf(last)
  const split = (regular: number, once: number, settled: number) => [...(once ? [`Laufend ${euro(regular)}, sonstige Bezüge ${euro(once)}`] : []), ...(settled ? [`Jahresausgleich: ${euro(settled)} zurück`] : [])]
  const taxes: Item[] = [
    { key: 'wage', label: 'Lohnsteuer', amount: less(tax.wage), how: [...(s.how.free ?? []), ...(s.how.wage ?? []), ...split(t.regular.wage, t.once.wage, t.settled.wage), ...(s.how.settled ?? [])], last: lastTax && less(lastTax.wage) },
    { key: 'soli', label: 'Solidaritätszuschlag', amount: less(tax.soli), how: tax.soli ? ['5,5 % der Lohnsteuer oberhalb der Freigrenze, darunter gemildert (§ 4 SolzG)'] : [], last: lastTax && less(lastTax.soli) },
    ...(p.church ? [{ key: 'church', label: `Kirchensteuer ${t.churches.map((c) => churches[c.church]).join(', ')}`, amount: less(tax.church), how: s.how.church ?? [], last: lastTax && less(lastTax.church) }] : []),
  ]
  const share = (names: Record<string, string>, side: 'arbeitnehmer' | 'arbeitgeber'): Item[] =>
    Object.entries(names).flatMap(([branch, label]) => {
      const lines = s.sv.lines.filter((l) => l.branch === branch)
      const amount = lines.reduce((n, l) => n + l[side], 0)
      return amount ? [{ key: branch, label, amount: side === 'arbeitnehmer' ? less(amount) : amount, how: s.how[branch] ?? lines.map((l) => `Beitragspflichtig ${euro(l.basis)}`), last: side === 'arbeitnehmer' && last ? last.sv.lines.filter((l) => l.branch === branch).reduce((n, l) => n - l.arbeitnehmer, 0) : undefined }] : []
    })
  const line = lineItem(last)
  const rest = s.lines.filter((l) => !inGross(l) && (l.kind === 'net' || l.kind === 'deduction'))
  const flat = t.flat.map((f, i): Item => ({ key: `flat${i}`, label: `Pauschale Steuer ${percent(f.rate)}`, amount: f.wage + f.soli + f.church, how: [`Auf ${euro(f.base)} aus Lohnart ${f.nr}: Lohnsteuer ${euro(f.wage)}, Soli ${euro(f.soli)}, Kirchensteuer ${euro(f.church)}`] }))
  return (
    <div className="flex flex-col gap-5">
      {s.warnings.length > 0 && <Callout tone="warn"><ul>{s.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></Callout>}
      <Facts columns={2} items={[
        ['Zeitraum', `${formatDate(s.days.from)} bis ${formatDate(s.days.to)}`], ['Steuertage, SV-Tage', `${s.days.tax}, ${s.days.sv}`],
        ['Steuer', taxedByFeatures(s) ? `Klasse ${['', 'I', 'II', 'III', 'IV', 'V', 'VI'][p.taxClass ?? 6]}${p.factor ? `, Faktor ${String(p.factor).replace('.', ',')}` : ''}${p.childAllowance ? `, ${String(p.childAllowance).replace('.', ',')} Kinder` : ''}` : 'pauschal'],
        ['Sozialversicherung', p.personGroup ? `${p.contributionGroup}, Personengruppe ${p.personGroup}` : s.pension?.reported ? 'Beiträge aus der Betriebsrente' : 'keine'],
        ...(s.sv.midijob ? [['Übergangsbereich', 'verminderte Beiträge'] as [string, string]] : []), ...(s.abroad ? abroadRows(s.abroad).map((r): [string, ReactNode] => [`Steuerfrei nach ${r.law}`, <Money key={r.law} cents={r.regular + r.once} euro />]) : []), ...(s.abroad && abroadRows(s.abroad).length ? [[abroadTitle(s.abroad), `${s.abroad.countries.map(countryName).join(', ')}: ${abroadDaysText(s.abroad)}`] as [string, string]] : []),
        ...(s.days.notes.length ? [['Hinweis', s.days.notes.join(', ')] as [string, string]] : []),
      ]} />
      {(s.pension || s.partialRetirement || s.abroad?.foreign === 1) && s.how.sv?.map((text) => <p key={text} className="text-sm text-muted">{text}</p>)}
      <Block title="Bezüge" items={s.lines.filter(inGross).map(line)} sum={s.gross} sumLabel="Gesamtbrutto" />
      <Block title="Gesetzliche Abzüge" items={[...(taxedByFeatures(s) ? taxes : [{ key: 'flat', label: 'Lohnsteuer', amount: 0, how: s.how.wage ?? [] }]), ...share(branches, 'arbeitnehmer')]} sum={s.net} sumLabel="Netto" />
      {rest.length > 0 && <Block title="Weitere Zahlungen und Abzüge" items={rest.map(line)} />}
      <div className="flex justify-between text-lg font-semibold border-y border-line-strong py-2"><span>Auszahlung</span><Money cents={s.payout} euro /></div>
      <Block title="Kosten des Betriebs über das Brutto hinaus" items={[...share(employerBranches, 'arbeitgeber'), ...(s.sv.flatTax ? [{ key: 'st', label: 'Pauschsteuer 2 %', amount: s.sv.flatTax, how: ['§ 40a Abs. 2 EStG, geht an die Minijob-Zentrale'] }] : []), ...flat, ...s.lines.filter((l) => l.kind === 'employer').map((l, i) => ({ ...line(l, i), amount: l.amount, last: undefined }))]} sum={s.cost} sumLabel="Kosten insgesamt" />
    </div>
  )
}
const euro = (cents: number) => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`

export function SlipSheet({ view, employeeId, locked, onClose }: { view: { month: string; runId: number | null; correction: boolean }; employeeId: number; locked: boolean; onClose: () => void }) {
  const client = useClient()
  const { data, error } = api.payroll.slip.use({ clientId: client.id, ...view, employeeId }, { keepPrevious: false })
  const [month, setMonth] = useState<string | null>(null)
  const current = data && (data.slips.find((s) => s.month === (month ?? view.month)) ?? data.slips[0]!)
  let extra: ReactNode = null
  if (current?.before) extra = (
    <Callout title={`Korrektur von ${formatMonth(current.month)}`}>Bisher abgerechnet: Brutto <Money cents={current.before.gross} euro />, Auszahlung <Money cents={current.before.payout} euro />. Unterschied in der Auszahlung: <Money cents={current.slip.payout - current.before.payout} euro signed />.</Callout>
  )
  return (
    <Sheet open size="lg" onClose={onClose} title={data ? data.name : 'Abrechnung'} hint={data && <>{`Personalnummer ${data.number}, ${formatMonth(current!.month)}`}{!locked && <> <Badge>Entwurf</Badge></>}</>}
      footer={<><Button href={`/mitarbeiter?person=${employeeId}`}>Stammdaten</Button>{(locked || !view.correction) && <Button icon={FileText} href={file(client.id, `${locked ? 'slips' : 'draft'}?month=${view.month}&employee=${employeeId}`)}>{locked ? 'PDF' : 'PDF-Entwurf'}</Button>}</>}>
      {error && <Callout tone="bad">{error.message}</Callout>}
      {!data && !error && <Spinner />}
      {data && current && (
        <div className="flex flex-col gap-4">
          {data.slips.length > 1 && <Tabs value={current.month} onChange={setMonth} items={data.slips.map((s) => ({ value: s.month, label: s.before ? `${formatMonth(s.month)}, Korrektur` : formatMonth(s.month) }))} />}
          {extra}
          <Body key={current.month} slip={current.slip} last={current.before ?? (current.month === view.month ? data.last : null)} />
        </div>
      )}
    </Sheet>
  )
}
