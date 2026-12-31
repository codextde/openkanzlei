import { ArrowRight } from 'lucide-react'
import { useRef, useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, confirm, cx, Empty, Money, Page, Spinner } from '../../kit/index.ts'
import { useShown } from '../../lib/shown.ts'
import { AccountInterest } from './AccountInterest.tsx'
import { Cars } from './Cars.tsx'
import { Currencies } from './Currencies.tsx'
import { Deferrals } from './Deferrals.tsx'
import { AppropriationForm, CashLimitForm, DeferredTaxForm, InventoryForm } from './HelperForms.tsx'
import { Liabilities } from './Liabilities.tsx'
import { ClosedBadge, Hint, Law, StateBadge, useYear } from './parts.tsx'
import { OwnGoods } from './OwnGoods.tsx'
import { Provisions } from './Provisions.tsx'

type Summary = Out<'closing', 'helpers'>[number]
export type HelperData = Out<'closing', 'helper'>
type Key = Parameters<typeof api.closing.helper.use>[0] extends infer I ? (I extends { key: infer K } ? K : never) : never

/** Everything that is booked once a year: the program calculates and shows the entry, a person decides. */
export default function Entries() {
  const { key, year, open, may, books } = useYear()
  const [chosen, setChosen] = useState(() => new URLSearchParams(location.search).get('hilfe'))
  const { data, error } = api.closing.helpers.use(key)
  const detail = useRef<HTMLDivElement>(null)
  // On a phone the calculation stands below the list.
  const choose = (key: string) => {
    setChosen(key)
    if (window.innerWidth < 1024) requestAnimationFrame(() => detail.current?.scrollIntoView({ behavior: 'smooth' }))
  }
  const current = useShown<string>((shown) => chosen ?? shown ?? data?.find((h) => !h.page && h.state !== 'booked' && h.state !== 'none')?.key ?? data?.find((h) => !h.page)?.key)
  const all = api.closing.bookAll.useMutation({ success: (r) => (r.changes ? `${r.changes} Buchungen erstellt oder geändert` : 'Es war schon alles gebucht') })
  if (error) return <Page title="Abschlussbuchungen"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  const stale = data.filter((h) => !h.page && (h.state === 'open' || h.state === 'changed')).length + data.filter((h) => h.key === 'depreciation' && h.state !== 'booked' && h.state !== 'none').length
  const bookAll = async () => { if (await confirm({ title: 'Alle offenen Abschlussbuchungen erstellen?', text: 'Abschreibungen, Abgrenzungen, Rückstellungen und Steuern werden berechnet und in den Stapel „Abschlussbuchungen“ gebucht. Bis zum Festschreiben lässt sich alles ändern.', action: 'Buchen' })) all.mutate(key) }
  return (
    <Page title={<>Abschlussbuchungen {year.name} {!open && <ClosedBadge />}</>} actions={may && <Button look="primary" disabled={!stale} busy={all.isPending} onClick={() => void bookAll()}>{stale ? 'Alles Offene buchen' : 'Alles gebucht'}</Button>}>
      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)] items-start">
        <Card flush>
          <ul>
            {data.map((h) => <Line key={h.key} item={h} current={current === h.key} onSelect={() => choose(h.key)} />)}
            {books && (
              <li><button type="button" onClick={() => choose('liabilities')} className={cx('w-full text-left px-4 py-2.5 hover:bg-hover', current === 'liabilities' && 'bg-hover')}><span className="font-medium">Verbindlichkeitenspiegel</span><span className="block text-sm text-muted">Restlaufzeiten und Sicherheiten</span></button></li>
            )}
          </ul>
        </Card>
        <div ref={detail} className="grid gap-4 content-start min-w-0 scroll-mt-16 max-lg:min-h-dvh">{current === 'liabilities' ? <Liabilities /> : current && <Helper key={current} name={current as Key} />}</div>
      </div>
    </Page>
  )
}

const Line = ({ item: h, current, onSelect }: { item: Summary; current: boolean; onSelect: () => void }) => {
  const body = <><span className="flex items-center justify-between gap-2"><span className="font-medium">{h.title}</span>{h.page ? <ArrowRight size={15} className="text-faint" /> : <StateBadge state={h.state} />}</span><span className={cx('block text-sm', h.page && h.state !== 'booked' && h.state !== 'none' ? 'text-warn' : 'text-muted')}>{h.text}</span></>
  const look = cx('block w-full text-left px-4 py-2.5 hover:bg-hover', current && 'bg-hover')
  return <li className="border-b border-line">{h.page ? <Button href={`/${h.page}`} look="quiet" className="w-full! h-auto! block! px-4! py-2.5! rounded-none! text-text! font-normal! whitespace-normal! text-left">{body}</Button> : <button type="button" aria-current={current} onClick={onSelect} className={look}>{body}</button>}</li>
}

function Helper({ name }: { name: Key }) {
  const { key, may } = useYear()
  const { data } = api.closing.helper.use({ ...key, key: name })
  const book = api.closing.bookHelper.useMutation({ success: (r) => (r.changes ? 'Gebucht' : 'Es war schon alles gebucht') })
  if (!data) return <Spinner />
  const stale = data.state === 'open' || data.state === 'changed'
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 className="text-lg font-semibold">{data.title}</h2><Law>{data.law}</Law></header>
      {name === 'deferrals' && <Deferrals />}
      {name === 'provisions' && <Provisions />}
      {name === 'currency' && <Currencies input={data.input as never} />}
      {name === 'accountInterest' && <AccountInterest input={data.input as never} />}
      {name === 'ownGoods' && <OwnGoods input={data.input as never} />}
      {name === 'privateUse' && <Cars input={data.input as never} />}
      {name === 'inventory' && <InventoryForm input={data.input as never} />}
      {name === 'cashLimit' && <CashLimitForm input={data.input as never} />}
      {name === 'deferredTax' && <DeferredTaxForm input={data.input as never} />}
      {name === 'appropriation' && <AppropriationForm input={data.input as never} />}
      {data.steps.length > 0 && (
        <Card title="Berechnung">
          <table className="w-full tabular-nums"><tbody>
            {data.steps.map((s, i) => (
              <tr key={i} className={cx('border-b border-line last:border-0', s.strong && 'font-semibold')}><td className="py-1.5 pr-3">{s.label}{s.text && <span className="text-muted font-normal"> {s.text}</span>}{s.law && <> <Law>{s.law}</Law></>}</td><td className="py-1.5 text-right whitespace-nowrap">{s.amount !== undefined && <Money cents={s.amount} />}</td></tr>
            ))}
          </tbody></table>
        </Card>
      )}
      {data.missing && <Callout tone="warn">{data.missing}.</Callout>}
      {data.notes.length > 0 && <Callout tone="accent">{data.notes.map((n) => <p key={n}>{n}</p>)}</Callout>}
      <Card title="Buchungen" flush actions={may && stale && (data.obsolete.length > 0 || data.drafts.some((d) => d.state !== 'booked')) && <Button look="primary" busy={book.isPending} onClick={() => book.mutate({ ...key, key: name })}>{data.state === 'changed' ? 'Buchungen anpassen' : 'Buchen'}</Button>}>
        {data.drafts.length + data.obsolete.length === 0 ? <p className="px-4 pb-4 text-muted">{data.missing ? 'Noch keine Buchung.' : 'Nichts zu buchen.'}</p> : (
          <div className="overflow-x-auto"><table className="w-full tabular-nums">
            <thead><tr className="text-sm text-muted border-y border-line"><th className="px-4 py-1.5 text-left font-medium">Soll</th><th className="px-3 py-1.5 text-left font-medium">Haben</th><th className="px-3 py-1.5 text-left font-medium max-lg:hidden">Text</th><th className="px-3 py-1.5 text-right font-medium">Betrag</th><th className="px-4 py-1.5" /></tr></thead>
            <tbody>
              {data.drafts.map((d) => (
                <tr key={d.key + d.debit + d.credit + (d.book ?? '')} className="border-b border-line last:border-0">
                  <td className="px-4 py-1.5"><AccountName nr={d.amount < 0 ? d.credit : d.debit} name={d.amount < 0 ? d.creditName : d.debitName} /></td><td className="px-3 py-1.5"><AccountName nr={d.amount < 0 ? d.debit : d.credit} name={d.amount < 0 ? d.debitName : d.creditName} /></td>
                  <td className="px-3 py-1.5 text-muted max-lg:hidden">{d.text} {d.book && <Badge>{d.book === 'tax' ? 'nur Steuerbilanz' : 'nur Handelsbilanz'}</Badge>}</td>
                  <td className="px-3 py-1.5 text-right whitespace-nowrap"><Money cents={Math.abs(d.amount)} />{d.state === 'changed' && <div className="text-sm text-muted">gebucht {formatEuro(Math.abs(d.booked))}</div>}</td>
                  <td className="px-4 py-1.5 text-right"><StateBadge state={d.state} /></td>
                </tr>
              ))}
              {data.obsolete.map((o) => (
                <tr key={`${o.debit}${o.credit}`} className="border-b border-line last:border-0 text-muted"><td className="px-4 py-1.5">{o.debit}</td><td className="px-3 py-1.5">{o.credit}</td><td className="px-3 py-1.5 max-lg:hidden">Gehört nicht mehr dazu</td><td className="px-3 py-1.5 text-right"><Money cents={o.amount} /></td><td className="px-4 py-1.5 text-right"><Badge tone="warn">wird entfernt</Badge></td></tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
      {data.state === 'changed' && <Hint>Offene Buchungen werden ersetzt. Festgeschriebene bleiben stehen, dazu kommt die Differenz als neue Buchung.</Hint>}
    </>
  )
}

const AccountName = ({ nr, name }: { nr: string; name: string }) => <><span className="text-muted mr-1.5">{nr}</span>{name}</>
