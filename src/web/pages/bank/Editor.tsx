import { ArrowRightLeft, EyeOff, FileText, Link2, MoreHorizontal, Paperclip, Plus, X } from 'lucide-react'
import { Fragment, useRef, useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import { formatDate } from '~/core/dates.ts'
import { formatCents, formatEuro, sum } from '~/core/money.ts'
import { api, documentUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, CostInput, cx, Form, Menu, Money, MoneyInput, TaxKeyInput, TextInput, toast } from '../../kit/index.ts'
import type { Booking } from './Bank.tsx'
import { LinkSheet, ReceiptSheet } from './LinkSheet.tsx'
import { type Line, rateText, type Transaction } from './parts.tsx'

/** Account, tax and text of the current line. The last part of a split takes what the others leave. Everything is in euro; on an account in another currency the sum comes from the rate of the day. */
export function Editor({ t, currency, onBook, onIgnore }: { t: Transaction; currency: string; onBook: (booking: Booking) => void; onIgnore: () => void }) {
  const client = useClient()
  const costs = api.ledger.costCenters.use({ clientId: client.id }).data?.some((c) => c.dimension === 1 && c.active)
  const p = t.proposal
  const fixed = Boolean(p && (p.entryId || (p.kind === 'payment' && p.lines.length > 6)))
  const [free, setFree] = useState(false)
  const [total, setTotal] = useState(t.euro ?? 0)
  const [lines, setLines] = useState<Line[]>(p && !p.entryId && p.lines.length ? p.lines : [{ amount: total, contra: '', text: t.name ?? '' }])
  const [sheet, setSheet] = useState<'link' | 'receipt' | null>(null)
  const attach = api.bank.attach.useMutation()
  const box = useRef<HTMLDivElement>(null)
  const sign = Math.sign(t.amount)
  const rest = total - sum(lines.map((l) => l.amount))
  const split = lines.length > 1

  const change = (index: number, part: Partial<Line>) => setLines(lines.map((l, i) => (i === index ? { ...l, ...part } : l)))
  const fill = (list: Line[], all: number) => list.map((l, i) => (i === list.length - 1 ? { ...l, amount: all - sum(list.slice(0, -1).map((x) => x.amount)) } : l))
  const setAmount = (index: number, amount: number) => {
    const next = lines.map((l, i) => (i === index ? { ...l, amount } : l))
    setLines(index === lines.length - 1 ? next : fill(next, total))
  }
  const remove = (index: number) => {
    const next = lines.filter((_, i) => i !== index)
    setLines(next.length === 1 ? [{ ...next[0]!, amount: total }] : next)
  }
  const submit = () => {
    if (fixed && !free) return onBook(p!.entryId ? { lines: [], entryIds: [p!.entryId] } : { lines: p!.lines, paymentIds: p!.paymentIds })
    const missing = lines.findIndex((l) => !l.contra)
    if (missing >= 0) return void box.current?.querySelectorAll<HTMLInputElement>('[data-account] input')[missing]?.focus()
    if (total === 0) return toast('Bitte den Betrag in Euro eintragen.', 'bad')
    if (rest !== 0) return toast(`Es bleiben ${formatEuro(Math.abs(rest))} übrig. Bitte die Beträge anpassen.`, 'bad')
    onBook({ lines, paymentIds: p?.paymentIds })
  }

  return (
    <div ref={box} className="px-4 pb-3.5 md:pl-[108px] grid gap-3" onKeyDown={(e) => {
      if (e.key !== 'Escape' || !(e.target instanceof HTMLInputElement)) return
      e.preventDefault()
      e.currentTarget.closest<HTMLElement>('[data-tx]')?.focus()
    }}>
      <Form onSubmit={submit} className="grid gap-2">
        {fixed && !free ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-surface border border-line px-3 py-2">
            {p!.entryId ? <><Link2 size={15} className="text-muted" /><span className="font-medium">{p!.lines[0]!.contra}</span><span>{[p!.lines[0]!.doc1, p!.lines[0]!.text].filter(Boolean).join(', ')}</span></> : <span>{p!.lines.length} Zahlungen aus der Zahlungsliste, jede auf ihr Konto</span>}
            <button type="button" className="text-accent font-medium ml-auto" onClick={() => setFree(true)}>{p!.entryId ? 'Stattdessen neu buchen' : 'Anders buchen'}</button>
          </div>
        ) : lines.map((l, i) => (
          <Fragment key={i}>
          <div className={cx('grid gap-2 grid-cols-2 lg:items-end', costs ? 'lg:grid-cols-[minmax(190px,1.7fr)_minmax(110px,0.9fr)_104px_minmax(130px,1.3fr)_92px_100px_34px]' : 'lg:grid-cols-[minmax(190px,1.7fr)_minmax(110px,0.9fr)_110px_minmax(130px,1.5fr)_100px_34px]')}>
            <Labelled label="Gegenkonto" first={i === 0} className="col-span-2 lg:col-span-1"><div data-account><AccountInput value={l.contra} onChange={(contra) => change(i, { contra })} onDone={() => requestAnimationFrame(() => box.current?.querySelectorAll<HTMLInputElement>('[data-key] input')[i]?.focus())} /></div></Labelled>
            <Labelled label="Steuer" first={i === 0}><div data-key><TaxKeyInput value={l.taxKey} onChange={(taxKey) => change(i, { taxKey })} onDone={() => requestAnimationFrame(() => box.current?.querySelector('form')?.requestSubmit())} /></div></Labelled>
            <Labelled label="Beleg" first={i === 0}><TextInput value={l.doc1} maxLength={36} onChange={(doc1) => change(i, { doc1 })} /></Labelled>
            <Labelled label="Text" first={i === 0} className="col-span-2 lg:col-span-1"><TextInput value={l.text} maxLength={60} onChange={(text) => change(i, { text })} /></Labelled>
            {costs && <Labelled label="Kost" first={i === 0}><CostInput dimension={1} value={l.cost1} onChange={(cost1) => change(i, { cost1 })} /></Labelled>}
            {split ? <Labelled label="Betrag" first={i === 0}><MoneyInput value={l.amount * sign} onChange={(v) => setAmount(i, (v ?? 0) * sign)} /></Labelled>
              : <Labelled label="Skonto" first={i === 0}><MoneyInput value={l.discount || null} onChange={(discount) => change(i, { discount })} /></Labelled>}
            {split ? <Button look="quiet" icon={X} aria-label="Zeile entfernen" onClick={() => remove(i)} /> : <Button look="quiet" icon={Plus} aria-label="Aufteilen" onClick={() => setLines([...lines, { amount: 0, contra: '', text: l.text }])} />}
          </div>
          {l.settles !== undefined && l.settles !== null && <Difference line={l} sign={sign} onChange={(settles) => change(i, { settles })} />}
          </Fragment>
        ))}
        {currency !== 'EUR' && !(fixed && !free) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <label className="flex items-center gap-2">Betrag in Euro <MoneyInput className="w-32! h-7!" value={total ? total * sign : null} onChange={(v) => (setTotal((v ?? 0) * sign), setLines(fill(lines, (v ?? 0) * sign)))} /></label>
            <span>{[total && `Kurs ${rateText(t.amount / total)}`, t.rate ? `EZB am ${formatDate(t.rate.date)}: ${rateText(t.rate.rate)}` : `Für ${currency} ist an diesem Tag kein Kurs der EZB da. Bitte den Betrag selbst eintragen.`].filter(Boolean).join(', ')}</span>
          </div>
        )}
        {split && !(fixed && !free) && (
          <div className="flex items-center gap-4 text-sm">
            <button type="button" className="text-accent font-medium" onClick={() => setLines([...lines, { amount: rest, contra: '', text: t.name ?? '' }])}>Zeile hinzufügen</button>
            {rest !== 0 && <span className="text-bad">Es bleiben {formatCents(rest * sign)} übrig.</span>}
            {lines.some((l) => l.discount) && <span className="text-muted">Skonto {formatCents(sum(lines.map((l) => l.discount ?? 0)))}</span>}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Button type="submit" look="primary">{fixed && !free && p!.entryId ? 'Verknüpfen' : 'Buchen'}</Button>
          <Button icon={Paperclip} onClick={() => setSheet('receipt')}>{t.documentId ? 'Beleg ändern' : 'Beleg'}</Button>
          {t.documentId && <Button look="quiet" icon={FileText} href={documentUrl(client.id, t.documentId)}>Ansehen</Button>}
          <Menu align="start" trigger={(m) => <Button {...m} look="quiet" icon={MoreHorizontal} aria-label="Mehr" />} items={[
            { label: 'Mit vorhandener Buchung verknüpfen', icon: Link2, onSelect: () => setSheet('link') },
            !split && !fixed && !lines[0]!.settles ? { label: 'Rechnung in fremder Währung: Kursdifferenz', icon: ArrowRightLeft, onSelect: () => change(0, { settles: lines[0]!.amount }) } : null,
            { label: 'Ohne Buchung ausblenden', icon: EyeOff, onSelect: onIgnore },
          ]} />
          <span className="text-sm text-muted md:ml-auto">{[t.iban && formatIban(t.iban), t.name && t.type, t.mandateRef && `Mandat ${t.mandateRef}`, t.endToEndId && `Referenz ${t.endToEndId}`].filter(Boolean).join(' · ')}</span>
        </div>
      </Form>
      {t.parts.length > 0 && (
        <div className="grid gap-1 text-sm border-l-2 border-line pl-3">
          {t.parts.slice(0, 12).map((x, i) => <div key={i} className="flex gap-3 min-w-0"><span className="truncate flex-1"><span className="font-medium">{x.name}</span> <span className="text-muted">{x.text}</span></span><Money cents={x.amount} signed /></div>)}
          {t.parts.length > 12 && <span className="text-muted">und {t.parts.length - 12} weitere</span>}
        </div>
      )}
      {sheet === 'link' && <LinkSheet t={t} onClose={() => setSheet(null)} onLink={(entryIds) => (setSheet(null), onBook({ lines: [], entryIds }))} />}
      {sheet === 'receipt' && <ReceiptSheet t={t} onClose={() => setSheet(null)} onPick={(documentId) => attach.mutate({ clientId: client.id, id: t.id, documentId }, { onSuccess: () => setSheet(null) })} />}
      {t.fee > 0 && <div><Badge>Gebühr {formatCents(t.fee)} einbehalten</Badge></div>}
    </div>
  )
}

/** The invoice closes with its value in the books; the rest is gain or loss from the exchange rate. */
function Difference({ line, sign, onChange }: { line: Line; sign: number; onChange: (settles: number | null) => void }) {
  const gain = line.amount - line.settles!
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
      <label className="flex items-center gap-2">Schließt die Rechnung mit <MoneyInput className="w-32! h-7!" value={line.settles! * sign} onChange={(v) => onChange((v ?? 0) * sign || line.amount)} /></label>
      <span>{gain === 0 ? 'Steht die Rechnung mit einem anderen Betrag in den Büchern, tragen Sie ihn hier ein.' : <>{gain > 0 ? 'Kursgewinn' : 'Kursverlust'} <span className={cx('font-medium', gain > 0 ? 'text-good' : 'text-bad')}>{formatEuro(Math.abs(gain))}</span></>}</span>
      <button type="button" className="text-accent font-medium" onClick={() => onChange(null)}>Ohne Kursdifferenz</button>
    </div>
  )
}

/** Label above the first line of a split only. */
const Labelled = ({ label, first, children, className }: { label: string; first: boolean; children: React.ReactNode; className?: string }) => (
  <label className={cx('block min-w-0', className)}><span className={cx('block text-sm text-muted mb-1', !first && 'lg:sr-only')}>{label}</span>{children}</label>
)
