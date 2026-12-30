import { useEffect, useMemo, useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import type { VatCode } from '~/core/vat/codes.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, Callout, DateInput, Details, Field, Fields, Money, Segmented, Select, Sheet, Table, TextInput } from '../../kit/index.ts'
import { type Detail, type DetailItem, typeNames } from './parts.tsx'

type Difference = 'open' | 'discount' | 'giveUp' | 'interest'

/** Choose claims and payments, decide about what is left over, done. */
export function ClearSheet({ detail, initial, onClose, onDone }: { detail: Detail; initial: number[]; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const { partner } = detail
  const customer = partner.kind === 'customer'
  const items = useMemo(() => detail.items.filter((i) => i.open !== 0), [detail])
  const [chosen, setChosen] = useState(new Set<string | number>(initial.length ? initial : suggest(items)))
  const [difference, setDifference] = useState<Difference>('open')
  const [day, setDay] = useState<string | null>(null)
  const [contra, setContra] = useState('')
  const [taxCode, setTaxCode] = useState<VatCode | ''>('')
  const [text, setText] = useState('')
  const picked = items.filter((i) => chosen.has(i.id))
  const claims = picked.filter((i) => i.open > 0)
  const credits = picked.filter((i) => i.open < 0)
  const rest = sum(picked.map((i) => i.open))
  const recovered = claims.length === 0 ? credits.find((i) => i.recovered)?.recovered : undefined
  const date = day ?? credits.map((i) => i.posted).sort().at(-1) ?? today()
  const unknownTax = claims.some((i) => i.tax.length === 0) && client.vatMethod !== 'none'
  // Less paid than owed, or more: each has its own reasons.
  const short: { value: Difference; label: string }[] = [{ value: 'open', label: 'Offen lassen' }, { value: 'discount', label: 'Skonto' }, { value: 'giveUp', label: customer ? 'Ausbuchen' : 'Nicht mehr geschuldet' }]
  const over: { value: Difference; label: string }[] = [{ value: 'open', label: 'Guthaben stehen lassen' }, { value: 'interest', label: 'Zinsen und Gebühren' }, { value: 'giveUp', label: customer ? 'Ertrag' : 'Aufwand' }]
  const kinds = rest > 0 ? short : over
  useEffect(() => {
    setContra('')
    if (!kinds.some((k) => k.value === difference)) setDifference('open')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [difference, rest > 0])
  const books = rest !== 0 && difference !== 'open'
  const input = { clientId: client.id, account: partner.account, ids: picked.map((i) => i.id), date, difference: rest === 0 ? ('open' as const) : difference, taxCode: taxCode || null, contra: contra || undefined, text: text || undefined }
  const preview = api.opos.clearPreview.use(books && picked.length > 0 ? input : false, { keepPrevious: false })
  const accounts = api.ledger.accounts.use({ clientId: client.id }).data
  const nameOf = (nr: string) => accounts?.find((a) => a.nr === nr)?.name ?? ''
  const save = api.opos.clear.useMutation({ success: books ? 'Ausgeglichen und gebucht.' : 'Ausgeglichen.', onSuccess: onDone })
  const ready = books ? picked.length > 0 && !preview.error : claims.length > 0 && credits.length > 0

  return (
    <Sheet open onClose={onClose} size="lg" title="Posten ausgleichen" hint={`${partner.account} ${partner.name}`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!ready} busy={save.isPending} onClick={() => save.mutate(input)}>{books ? 'Ausgleichen und buchen' : 'Ausgleichen'}</Button></>}>
      <div className="grid gap-5">
        <Table rows={items} rowKey={(i) => i.id} selection={{ selected: chosen, onChange: setChosen }} sort={{ key: 'date' }} columns={[
          { key: 'doc1', label: 'Beleg', width: 130, render: (i) => i.doc1 ?? typeNames[i.type] }, { key: 'date', label: 'Datum', type: 'date', width: 100 }, { key: 'text', label: 'Text', wide: true, className: 'max-w-0 truncate' },
          { key: 'open', label: 'Offen', type: 'money', width: 120, render: (i) => <Money cents={i.open} signed /> },
        ]} />
        <dl className="grid grid-cols-3 gap-3 rounded-lg bg-sunken px-4 py-3">
          <div><dt className="text-sm text-muted">Forderungen gewählt</dt><dd className="font-semibold"><Money cents={sum(claims.map((i) => i.open))} euro /></dd></div>
          <div><dt className="text-sm text-muted">Zahlungen, Gutschriften</dt><dd className="font-semibold"><Money cents={sum(credits.map((i) => Math.abs(i.open)))} euro /></dd></div>
          <div><dt className="text-sm text-muted">Differenz</dt><dd className="font-semibold"><Money cents={rest} euro signed /></dd></div>
        </dl>
        {recovered && <Callout>Die Rechnung {recovered} ist ausgebucht. {client.vatMethod === 'none' ? 'Der Eingang ist ein Ertrag.' : 'Mit dem Eingang fällt die Umsatzsteuer wieder an (§ 17 Abs. 2 Nr. 1 UStG).'} Wählen Sie dafür „Ertrag“.</Callout>}
        {picked.length > 0 && rest !== 0 && (
          <div className="grid gap-4">
            <div>
              <div className="text-sm font-medium text-muted mb-1">{rest > 0 ? 'Es fehlt Geld. Der Rest wird' : 'Es kam zu viel. Der Rest wird'}</div>
              <Segmented label="Differenz" value={difference} onChange={setDifference} items={kinds} />
              <p className="text-sm text-muted mt-1.5">{explain(difference, rest > 0, customer, client.vatMethod !== 'none')}</p>
            </div>
            {books && (
              <>
                <Fields columns={2}>
                  <Field label="Buchungstag"><DateInput value={date} onChange={setDay} /></Field>
                  {unknownTax && difference !== 'interest' && <Field label="Umsatzsteuer der Rechnung" hint="Sie steht nicht in den Büchern."><Select value={taxCode} onChange={setTaxCode} empty="Keine" options={(customer ? [['UST19', '19 %'], ['UST7', '7 %']] : [['VST19', '19 %'], ['VST7', '7 %']]).map(([value, label]) => ({ value: value as VatCode, label: label! }))} /></Field>}
                </Fields>
                {preview.error ? <Callout tone="warn">{preview.error.message}</Callout> : (
                  <div>
                    <h3 className="font-semibold mb-1">Buchung am {formatDate(date)}</h3>
                    {preview.data?.entries.map((e) => (
                      <div key={e.account + e.taxKey} className="flex justify-between gap-4 py-1 border-b border-line last:border-0">
                        <span className="min-w-0"><span className="font-medium">{e.side === 'S' ? e.account : e.contra}</span> {nameOf(e.side === 'S' ? e.account : e.contra)} <span className="text-muted">an</span> <span className="font-medium">{e.side === 'S' ? e.contra : e.account}</span> {nameOf(e.side === 'S' ? e.contra : e.account)}{e.taxKey && <span className="text-muted">, Schlüssel {e.taxKey}</span>}</span>
                        <span className="whitespace-nowrap">{formatEuro(e.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <Details label="Anderes Konto oder anderer Text">
                  <Fields>
                    <Field label="Konto"><AccountInput only="ledger" value={contra} onChange={setContra} /></Field>
                    <Field label="Buchungstext"><TextInput maxLength={60} value={text} onChange={setText} /></Field>
                  </Fields>
                </Details>
              </>
            )}
          </div>
        )}
      </div>
    </Sheet>
  )
}

/** Without a choice: the first payment together with the claim that comes closest to it, or a claim that was not paid in full. */
function suggest(items: DetailItem[]): number[] {
  const credit = items.find((i) => i.open < 0)
  const claim = credit && items.filter((i) => i.open > 0).sort((a, b) => Math.abs(a.open + credit.open) - Math.abs(b.open + credit.open))[0]
  if (credit && claim) return [credit.id, claim.id]
  const partly = items.find((i) => i.open > 0 && i.paid !== 0)
  return partly ? [partly.id] : []
}

function explain(difference: Difference, short: boolean, customer: boolean, taxed: boolean): string {
  if (difference === 'open') return short ? 'Der Rest bleibt als offener Posten stehen.' : 'Der Rest bleibt als Guthaben stehen und gleicht spätere Rechnungen aus.'
  if (difference === 'interest') return 'Verzugszinsen und Mahngebühren sind Schadensersatz, darauf fällt keine Umsatzsteuer an.'
  if (difference === 'discount') return customer ? `Gewährter Skonto mindert den Erlös${taxed ? ' und die Umsatzsteuer (§ 17 Abs. 1 UStG)' : ''}.` : `Erhaltener Skonto mindert den Einkauf${taxed ? ' und die Vorsteuer (§ 17 Abs. 1 UStG)' : ''}.`
  if (customer) return short ? `Forderungsverlust. Die Forderung gilt als uneinbringlich${taxed ? ', die Umsatzsteuer kommt zurück (§ 17 Abs. 2 Nr. 1 UStG)' : ''}.` : `Der Kunde bekommt das Geld nicht zurück. Es zählt zum Entgelt${taxed ? ', deshalb fällt Umsatzsteuer an' : ''}.`
  return short ? `Der Betrag wird Ertrag${taxed ? ', die Vorsteuer wird berichtigt (§ 17 UStG)' : ''}.` : 'Der Betrag wird Aufwand. Vorsteuer gibt es dafür nicht, es fehlt die Rechnung.'
}
