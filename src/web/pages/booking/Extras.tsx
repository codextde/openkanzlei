import { useEffect, useRef, useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { parseTaxKey } from '~/core/ledger/taxkeys.ts'
import { round } from '~/core/money.ts'
import { isOssCode } from '~/core/vat/codes.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Combobox, DateInput, Field, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import type { Line } from './line.ts'
import { enterToNext } from './shared.tsx'

const currencies = { USD: 'US-Dollar', CHF: 'Schweizer Franken', GBP: 'Britisches Pfund', PLN: 'Polnischer Zloty', CZK: 'Tschechische Krone', DKK: 'Dänische Krone', SEK: 'Schwedische Krone', NOK: 'Norwegische Krone', HUF: 'Ungarischer Forint', TRY: 'Türkische Lira', JPY: 'Japanischer Yen', CNY: 'Chinesischer Yuan', CAD: 'Kanadischer Dollar', AUD: 'Australischer Dollar' }
const currencyOptions = Object.entries(currencies).map(([value, label]) => ({ value, label }))

/** One-Stop-Shop, by key or by account: the report needs country and rate. */
export function useAbroad(line: Line): boolean {
  const { data } = api.ledger.accounts.use({ clientId: useClient().id })
  const key = parseTaxKey(line.taxKey)
  return isOssCode(key?.code) || (!line.taxKey && Boolean(data?.some((a) => (a.nr === line.account || a.nr === line.contra) && isOssCode(a.auto))))
}

/** Foreign currency, service date and what only some entries need. */
export function Extras({ line, set, onDone }: { line: Line; set: (change: Partial<Line>) => void; onDone: () => void }) {
  const client = useClient()
  const abroad = useAbroad(line)
  const [source, setSource] = useState('')
  const inEuro = (fxAmount: number | null, fxRate: number | null) => (fxAmount && fxRate ? { fxAmount, fxRate, amount: round(fxAmount / fxRate) } : { fxAmount, fxRate })

  const latest = useRef(line)
  latest.current = line
  /** The person typed a rate; the one of the ECB does not replace it. */
  const own = useRef(false)
  const { currency, date } = line
  const wanted = currency.length === 3 && !line.id
  /** The day whose rate came with the document or the copied entry. */
  const brought = useRef(line.fxRate ? `${currency} ${date}` : '')
  useEffect(() => {
    if (!wanted) return
    if (brought.current === `${currency} ${date}`) return setSource(line.documentId ? 'Kurs vom Beleg' : 'Kurs übernommen')
    let current = true
    setSource('Kurs wird geholt')
    api.booking.fxRate.call({ clientId: client.id, currency, date }).then(
      (found) => {
        if (!current || own.current) return
        setSource(found ? `${found.source === 'ecb' ? 'EZB-Kurs' : 'zuletzt gebuchter Kurs'} vom ${formatDate(found.date)}` : 'Kein Kurs gefunden, bitte eintragen')
        if (found) set(inEuro(latest.current.fxAmount, found.rate))
      },
      () => current && !own.current && setSource('Kein Kurs gefunden, bitte eintragen'),
    )
    return () => void (current = false)
    // The rate belongs to currency and day; typing an amount must not fetch it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, currency, date])

  return (
    <div onKeyDown={(e) => enterToNext(e, onDone)} className="grid gap-x-3 gap-y-2.5 mt-3 pt-3 border-t border-line grid-cols-2 @lg:grid-cols-4 @min-[66rem]:grid-cols-8">
      <Field label="Währung"><Combobox options={currencyOptions} free={(text) => /^[A-Za-z]{3}$/.test(text)} placeholder="EUR" value={currency} onChange={(v) => ((own.current = false), set(v && v.toUpperCase() !== 'EUR' ? { currency: v.toUpperCase(), fxRate: null } : { currency: '', fxAmount: null, fxRate: null }))} /></Field>
      <Field label="Fremdbetrag"><MoneyInput disabled={!currency} value={line.fxAmount} onChange={(v) => set(inEuro(v, line.fxRate))} /></Field>
      <Field label={currency ? `Kurs, ${currency} je Euro` : 'Kurs'} hint={currency ? source : undefined}><NumberInput digits={6} disabled={!currency} value={line.fxRate} onChange={(v) => ((own.current = v !== null), setSource('eigener Kurs'), set(inEuro(line.fxAmount, v)))} /></Field>
      <Field label="Leistungsdatum" hint={abroad ? 'Bei Rückgaben: Tag des Verkaufs' : undefined}><DateInput reference={line.date} value={line.serviceDate} onChange={(serviceDate) => set({ serviceDate })} /></Field>
      <Field label="USt-IdNr."><TextInput maxLength={15} value={line.vatId} onChange={(vatId) => set({ vatId })} /></Field>
      {abroad ? (
        <Field label="Land und Satz">
          <div className="flex gap-1.5">
            <TextInput maxLength={2} placeholder="FR" aria-label="Land" value={line.country} onChange={(country) => set({ country })} />
            <NumberInput placeholder="20" aria-label="Steuersatz in Prozent" value={line.vatRate} onChange={(vatRate) => set({ vatRate })} />
          </div>
        </Field>
      ) : (
        <Field label="Menge"><NumberInput digits={3} value={line.quantity} onChange={(quantity) => set({ quantity })} /></Field>
      )}
      <Field label="Buchungsart"><Select value={line.phase} onChange={(phase) => set({ phase })} options={[{ value: 'run', label: 'Laufend' }, { value: 'close', label: 'Abschlussbuchung' }, { value: 'open', label: 'Eröffnung' }]} /></Field>
      <Field label="Bereich"><Select value={line.book} onChange={(book) => set({ book })} options={[{ value: 'all', label: 'Alle' }, { value: 'hgb', label: 'Nur Handelsbilanz' }, { value: 'tax', label: 'Nur Steuerbilanz' }, { value: 'calc', label: 'Nur Kalkulation' }]} /></Field>
    </div>
  )
}
