import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { formatIban } from '~/core/checks.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, round } from '~/core/money.ts'
import { type FieldName, sureEnough } from '~/server/modules/documents/read/types.ts'
import type { PaymentState } from '~/server/modules/documents/store.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Combobox, cx, DateInput, Details, Field, Fields, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import { type Detail, kinds, vouchers } from './parts.tsx'

interface Values {
  kind: Detail['kind']
  title: string | null
  number: string | null
  date: string | null
  serviceDate: string | null
  dueDate: string | null
  partnerId: number | null
  partnerName: string | null
  iban: string | null
  vatId: string | null
  /** As printed, in the currency of the document. */
  amount: number | null
  currency: string
  fxRate: number | null
  payment: Pick<NonNullable<Detail['payment']>, 'state' | 'date'> | null
}
const currencies = Object.fromEntries(['EUR', 'USD', 'CHF', 'GBP', 'PLN', 'CZK', 'DKK', 'SEK', 'NOK', 'HUF', 'RON', 'JPY', 'CNY', 'TRY', 'CAD', 'AUD'].map((c) => [c, c]))
const paid: Record<PaymentState, string> = { open: 'Noch offen', transfer: 'Überwiesen', debit: 'Lastschrift', card: 'Karte', cash: 'Bar' }
const valuesOf = (d: Detail): Values => {
  const f = d.reading?.fields
  return { kind: d.kind, title: d.title, number: d.number, date: d.date, serviceDate: (f?.serviceEnd ?? f?.serviceDate)?.value ?? null, dueDate: d.dueDate, partnerId: d.partnerId, partnerName: d.partnerName, iban: f?.iban?.value ?? null, vatId: f?.vatId?.value ?? null, amount: d.fxAmount ?? d.amount, currency: d.currency ?? 'EUR', fxRate: d.fxRate, payment: d.payment && { state: d.payment.state, date: d.payment.date } }
}

/** What stands on the document. Saved when a field is left; doubtful values are marked here and in the picture. `basic`: only what people of the client may enter. `children` stand right below the amount: what is about to be booked must be in view. */
export function DocumentFields({ doc, disabled, onFocus, saving, basic, children }: { doc: Detail; disabled: boolean; onFocus: (field: FieldName | null) => void; saving: RefObject<boolean>; basic?: boolean; children?: ReactNode }) {
  const client = useClient()
  const stored = useMemo(() => valuesOf(doc), [doc])
  const [value, setValue] = useState(stored)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const latest = useRef(value)
  latest.current = value
  const touched = useRef(false)
  useEffect(() => {
    if (!touched.current) setValue(stored)
  }, [stored])
  const save = api.documents.save.useMutation({
    onSuccess: () => ((saving.current = false), (touched.current = false), setError(null)),
    onError: (e) => ((saving.current = false), setError({ field: e.field, text: e.message }), Boolean(e.field)),
  })
  const set = (change: Partial<Values>) => ((touched.current = true), setValue((v) => ({ ...v, ...change })))
  const commit = () => {
    const now = latest.current
    const changed = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v || null) !== JSON.stringify(stored[k as keyof Values] || null))) as Partial<Values>
    if (Object.keys(changed).length === 0) return void (touched.current = false)
    // A name without an address is a new partner, not the old one under another name.
    if (!basic && 'partnerName' in changed && !('partnerId' in changed)) changed.partnerId = now.partnerId
    if (basic) delete changed.partnerId
    saving.current = true
    save.mutate({ clientId: client.id, id: doc.id, ...changed })
  }
  const confirmField = (field: 'partnerName' | 'number' | 'date' | 'amount') => ((saving.current = true), save.mutate({ clientId: client.id, id: doc.id, [field]: value[field] }))

  const readBooks = useCan('rewe:read') && !basic
  const outgoing = value.kind === 'invoice_out'
  const partners = api.ledger.partners.use(readBooks ? { clientId: client.id, kind: outgoing ? 'customer' : 'supplier' } : false)
  const options = useMemo(() => (partners.data ?? []).map((p) => ({ value: p.account, label: p.name })), [partners.data])
  const chosen = partners.data?.find((p) => p.id === value.partnerId)
  const voucher = vouchers.includes(value.kind)

  const slot = (name: FieldName, label: string, control: ReactNode, field?: 'partnerName' | 'number' | 'date' | 'amount', className?: string) => {
    const read = doc.reading?.fields[name]
    const doubtful = !disabled && read !== undefined && read.sure < sureEnough
    const before = basic ? undefined : read?.before
    const wrong = error?.field && (error.field === field || error.field === name) ? error.text : undefined
    return (
      <div onFocus={() => onFocus(name)} className={cx(className, doubtful && '[&_.control]:border-warn')}>
        <Field label={label} error={wrong} hint={doubtful && field ? <span className="text-warn">Unsicher gelesen. <button type="button" className="underline" onClick={() => confirmField(field)}>Stimmt so</button></span> : before ? `Vom Mandanten. Gelesen: ${name === 'gross' ? formatEuro(Number(before)) : name === 'date' ? formatDate(String(before)) : before}` : undefined}>{control}</Field>
      </div>
    )
  }
  const abroad = value.currency !== 'EUR'
  const rate = value.fxRate && value.fxRate === stored.fxRate && value.date === stored.date
  const payment = (
    <>
      <Field label="Bezahlung"><Select value={value.payment?.state ?? ''} empty="Keine Angabe" options={paid} disabled={disabled} onChange={(state: PaymentState | '') => (set({ payment: state ? { state, date: state === 'open' ? null : (value.payment?.date ?? value.date) } : null }), setTimeout(commit, 0))} /></Field>
      {value.payment && value.payment.state !== 'open' && <Field label="Bezahlt am"><DateInput value={value.payment.date} disabled={disabled} onChange={(date) => set({ payment: { ...value.payment!, date } })} /></Field>}
    </>
  )
  const given = [value.payment && `${paid[value.payment.state]}${value.payment.date ? ` am ${formatDate(value.payment.date)}` : ''}`, value.iban && formatIban(value.iban)].filter(Boolean).join(', ')
  const part = (content: ReactNode) => (
    <fieldset disabled={disabled} className="min-w-0"
      onBlur={() => (onFocus(null), setTimeout(commit, 0))}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || !(e.target instanceof HTMLInputElement)) return
        e.preventDefault()
        flushSync(() => {})
        e.target.blur()
      }}>
      {content}
    </fieldset>
  )
  return (
    <div className={cx('grid', children ? 'gap-5' : 'gap-3.5')}>
      {part(<Fields>
        <Field label="Art" hint={doc.reading?.unclear && !disabled ? <span className="text-warn">Nicht sicher erkannt. <button type="button" className="underline" onClick={() => ((saving.current = true), save.mutate({ clientId: client.id, id: doc.id, kind: value.kind }))}>Stimmt so</button></span> : undefined}><Select value={value.kind} options={basic ? Object.fromEntries(Object.entries(kinds).filter(([k]) => vouchers.includes(k) || k === doc.kind)) as typeof kinds : kinds} onChange={(kind) => (set({ kind }), setTimeout(commit, 0))} disabled={disabled} /></Field>
        {!voucher && <Field label="Titel"><TextInput value={value.title} onChange={(title) => set({ title })} placeholder={doc.name} /></Field>}
        {voucher && slot('gross', abroad ? `Betrag in ${value.currency}` : 'Betrag', <MoneyInput value={value.amount} onChange={(amount) => set({ amount })} disabled={disabled} />, 'amount')}
        {voucher && !basic && abroad && (
          <Field label={`Kurs, ${value.currency} für 1 €`} error={error?.field === 'fxRate' ? error.text : undefined}
            hint={value.fxRate && value.amount !== null ? <>{formatEuro(round(value.amount / value.fxRate))}, {rate && doc.fxDate ? `Kurs der EZB vom ${formatDate(doc.fxDate)}` : <>eigener Kurs{!disabled && <>. <button type="button" className="underline" onClick={() => ((saving.current = true), save.mutate({ clientId: client.id, id: doc.id, fxRate: null }))}>Kurs der EZB nehmen</button></>}</>}</> : <span className="text-warn">Zu diesem Tag liegt kein Kurs der EZB vor. Bitte eintragen.</span>}>
            <NumberInput digits={6} value={value.fxRate} disabled={disabled} onChange={(fxRate) => set({ fxRate })} />
          </Field>
        )}
      </Fields>)}
      {children}
      {part(<Fields>
        {slot('partner', outgoing ? 'Kunde' : voucher ? 'Lieferant' : 'Von', voucher && readBooks
          ? <Combobox value={chosen?.account ?? value.partnerName} options={options} free disabled={disabled} placeholder="Name oder Nummer" onChange={(text) => {
              const partner = partners.data?.find((p) => p.account === text)
              set(partner ? { partnerId: partner.id, partnerName: partner.name } : { partnerId: null, partnerName: text || null })
            }} />
          : <TextInput value={value.partnerName} onChange={(partnerName) => set({ partnerName, partnerId: null })} />, 'partnerName', 'sm:col-span-2')}
        {voucher && slot('number', 'Belegnummer', <TextInput value={value.number} onChange={(number) => set({ number })} />, 'number')}
        {slot('date', 'Belegdatum', <DateInput value={value.date} onChange={(date) => set({ date })} disabled={disabled} />, 'date')}
        {voucher && !basic && slot('serviceDate', 'Leistungsdatum', <DateInput value={value.serviceDate} onChange={(serviceDate) => set({ serviceDate })} disabled={disabled} />)}
        {voucher && slot('dueDate', 'Fällig am', <DateInput value={value.dueDate} onChange={(dueDate) => set({ dueDate })} disabled={disabled} />)}
        {voucher && basic && payment}
      </Fields>)}
      {error && !error.field && <p className="text-sm text-bad">{error.text}</p>}
      {voucher && !outgoing && !basic && (
        <Details label={<>Zahlung, Währung und USt-IdNr.{given && <span className="block text-sm font-normal text-muted text-left">{given}</span>}</>} open={error?.field === 'iban' || error?.field === 'vatId'}>
          {part(<Fields>
            {payment}
            <Field label="Währung" error={error?.field === 'currency' ? error.text : undefined}><Select value={value.currency} options={value.currency in currencies ? currencies : { ...currencies, [value.currency]: value.currency }} disabled={disabled} onChange={(currency) => (set({ currency }), setTimeout(commit, 0))} /></Field>
            {slot('iban', 'IBAN', <TextInput value={value.iban && formatIban(value.iban)} onChange={(iban) => set({ iban })} />)}
            {slot('vatId', 'USt-IdNr.', <TextInput value={value.vatId} onChange={(vatId) => set({ vatId })} />)}
          </Fields>)}
        </Details>
      )}
    </div>
  )
}
