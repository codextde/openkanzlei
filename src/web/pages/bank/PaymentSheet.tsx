import { useMemo, useState } from 'react'
import { cleanAccount, isAbroad } from '~/core/bank/abroad.ts'
import { formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Button, Callout, Combobox, DateInput, Facts, Field, Fields, Form, MoneyInput, Select, Sheet, TextInput } from '../../kit/index.ts'
import { AbroadFields, currencies, noAbroad } from './AbroadFields.tsx'
import { inCurrency, moment, type Payment, purposeNames } from './parts.tsx'

/** Enter or change one payment; the IBAN is checked while typing, and a banking app can read the code. */
export function PaymentSheet({ payment: p, onClose }: { payment: Payment | null; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const { data: settings } = api.bank.settings.use({ clientId: client.id })
  const { data: partners } = api.ledger.partners.use(useCan('rewe:read') ? { clientId: client.id } : false)
  const [name, setName] = useState(p?.name ?? '')
  const [iban, setIban] = useState(p?.iban ?? '')
  const [amount, setAmount] = useState<number | null>(p?.amount ?? null)
  const [text, setText] = useState(p?.text ?? '')
  const [date, setDate] = useState<string | null>(p?.date ?? null)
  const [account, setAccount] = useState(p?.account ?? '')
  const [partnerId, setPartnerId] = useState(p?.partnerId ?? null)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const [currency, setCurrency] = useState(p?.currency ?? 'EUR')
  const [bic, setBic] = useState(p?.bic ?? '')
  const [place, setPlace] = useState(p?.abroad ?? noAbroad)
  const compact = iban.replace(/\s/g, '')
  // A number that begins like an IBAN is one, and shows where it goes once it is complete.
  const abroad = p?.kind !== 'debit' && p?.purpose !== 'salary' && p?.purpose !== 'social' && (currency !== 'EUR' || (/^[A-Z]{2}\d\d/i.test(compact) ? compact.length >= 15 && isAbroad(currency, compact) : compact.length > 4))
  const { data: check } = api.bank.checkIban.use(!abroad && compact.length >= 15 ? { clientId: client.id, iban: compact } : false)
  const valid = !abroad && compact.length >= 15 && check?.problem === null
  const { data: code } = api.bank.giroCode.use(p?.kind !== 'debit' && valid && name.trim() && amount ? { clientId: client.id, name: name.trim(), iban: compact, amount, text } : false, { keepPrevious: false })
  const save = api.bank.savePayment.useMutation({ success: p ? 'Zahlung geändert.' : 'Die Zahlung steht in der Zahlungsliste.', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), Boolean(e.field)) })
  const names = useMemo(() => (partners ?? []).filter((x) => x.iban).map((x) => ({ value: x.name, label: x.name, note: x.account })), [partners])
  const pick = (value: string) => {
    setName(value)
    const partner = partners?.find((x) => x.name === value && x.iban)
    setPartnerId(partner?.id ?? null)
    if (partner?.iban) setIban(partner.iban)
    if (partner) setPlace({ ...place, street: partner.street ?? '', zip: partner.zip ?? '', city: partner.city ?? '', country: partner.country ?? '' })
    if (partner?.bic) setBic(partner.bic)
  }
  const day = date ?? settings?.earliest.transfer ?? today()
  const locked = !mayWrite || p?.status === 'exported' || p?.status === 'paid'
  const debit = p?.kind === 'debit'
  return (
    <Sheet open onClose={onClose} title={p ? `${debit ? 'Lastschrift' : 'Überweisung'} ${p.name}` : 'Überweisung'} hint={p ? purposeNames[p.purpose] : 'Kommt in die Zahlungsliste und muss dort freigegeben werden.'}
      footer={<>{debit && p && <Button className="mr-auto" href={fileUrl(`bank/${client.id}/payments/${p.id}/notice`)}>Vorabankündigung</Button>}<Button onClick={onClose}>{locked ? 'Schließen' : 'Abbrechen'}</Button>{!locked && <Button look="primary" type="submit" form="payment" busy={save.isPending}>{p ? 'Speichern' : 'In die Zahlungsliste'}</Button>}</>}>
      <div className="grid gap-5">
        {p?.checks.map((c) => <Callout key={c.text} tone={c.level === 'block' ? 'bad' : 'warn'}>{c.text}</Callout>)}
        {p?.status === 'approved' && !locked && <Callout>Freigegeben{p.approvedName && ` von ${p.approvedName}`}. Eine Änderung nimmt die Freigabe zurück.</Callout>}
        {p?.status === 'open' && p.releaseRef && !locked && <Callout>Der Mandant ist um Freigabe gebeten. Eine Änderung zieht die ganze Anfrage zurück.</Callout>}
        <Form id="payment" className="grid gap-3.5" onSubmit={() => (setError(null), save.mutate({ clientId: client.id, id: p?.id, kind: p?.kind ?? 'transfer', purpose: p?.purpose ?? (partnerId ? 'supplier' : 'other'), name, iban: abroad ? cleanAccount(iban) : compact, amount: amount ?? 0, text, date: day, partnerId, account: account || null, currency, ...(abroad ? { bic: bic || null, abroad: place } : {}) }))}>
          <Field label={debit ? 'Zahler' : 'Empfänger'} error={error?.field === 'name' && error.text}>{p ? <TextInput value={name} disabled={locked} onChange={setName} maxLength={70} /> : <Combobox value={name} onChange={pick} options={names} free placeholder="Name wie auf der Rechnung" />}</Field>
          <Field label={abroad ? 'IBAN oder Kontonummer' : 'IBAN'} error={(error?.field === 'iban' && error.text) || (!abroad && compact.length >= 15 && check?.problem)} hint={valid ? check.bank?.name : undefined}><TextInput value={iban} disabled={locked} onChange={setIban} maxLength={42} autoComplete="off" /></Field>
          <Fields>
            <Field label="Betrag" error={error?.field === 'amount' && error.text}><MoneyInput value={amount} disabled={locked} onChange={setAmount} /></Field>
            {!debit && <Field label="Währung" error={error?.field === 'currency' && error.text}><Select value={currency} disabled={locked || p?.purpose === 'salary' || p?.purpose === 'social' || Boolean(p?.items.length)} onChange={setCurrency} options={(currencies.includes(currency) ? currencies : [...currencies, currency]).map((c) => ({ value: c, label: c }))} /></Field>}
            <Field label={debit ? 'Fällig am' : 'Ausführen am'}><DateInput value={day} disabled={locked} onChange={setDate} /></Field>
          </Fields>
          {abroad && <AbroadFields value={place} bic={bic} disabled={locked} onChange={setPlace} onBic={setBic} />}
          <Field label="Verwendungszweck" hint={`${text.length} von 140 Zeichen`}><TextInput value={text} disabled={locked} maxLength={140} onChange={setText} /></Field>
          {!partnerId && (!p || p.purpose === 'other') && <Field label="Gegenkonto" hint="Damit bucht sich der Umsatz vom Kontoauszug von selbst."><AccountInput value={account} disabled={locked} onChange={setAccount} /></Field>}
        </Form>
        {p && p.items.length > 0 && (
          <section><h3 className="font-semibold mb-1">Bezahlt damit</h3>
            <Facts items={p.items.map((i) => [`Rechnung ${i.doc1 ?? 'ohne Nummer'}`, `${i.fx === undefined ? '' : `${inCurrency(i.fx, p.currency)}, in den Büchern `}${formatEuro(i.amount)}${i.discount ? `, dazu ${formatCents(i.discount)} Skonto` : ''}`])} />
          </section>
        )}
        {p && <Facts items={[['Erfasst', `${moment(p.createdAt)}${p.byName ? `, ${p.byName}` : ''}`], ['Freigegeben', p.approvedAt && `${moment(p.approvedAt)}${p.approvedName ? `, ${p.approvedName}` : ''}`], ['Termin', formatDate(p.date)], ['Notiz', p.note]]} />}
        {code && (
          <section className="flex gap-4 items-center border-t border-line pt-4">
            <div className="bg-[#fff] p-2 rounded-md border border-line size-[132px] shrink-0 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: code.svg }} />
            <div><h3 className="font-semibold">GiroCode</h3><p className="text-muted">Mit der App der Bank scannen und dort freigeben. {p ? 'Löschen Sie die Zahlung danach hier, sonst geht sie doppelt hinaus.' : 'Dann hier nicht in die Zahlungsliste übernehmen, sonst geht sie doppelt hinaus.'}</p></div>
          </section>
        )}
      </div>
    </Sheet>
  )
}
