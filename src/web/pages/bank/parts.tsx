import { useSearchParams } from 'wouter'
import { formatIban } from '~/core/checks.ts'
import { sure } from '~/core/bank/match.ts'
import { today } from '~/core/dates.ts'
import { formatCents, formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Select } from '../../kit/index.ts'
import { useShown } from '../../lib/shown.ts'

export type Account = Out<'bank', 'accounts'>[number]
export type Transaction = Out<'bank', 'transactions'>['rows'][number]
export type Line = NonNullable<Transaction['proposal']>['lines'][number]
export type Payment = Out<'bank', 'payments'>['rows'][number]
/** Wages for people who may only know their sum. */
export type Wages = Out<'bank', 'payments'>['wages'][number]
export type Run = Out<'bank', 'runs'>[number]

/** An amount in the currency of its account. */
export const inCurrency = (cents: number, currency: string) => (currency === 'EUR' ? formatEuro(cents) : `${formatCents(cents)} ${currency}`)
/** Sums of payments, one for each currency. */
export const sumsText = (list: { amount: number; currency: string }[]) => [...Map.groupBy(list, (p) => p.currency)].map(([currency, part]) => inCurrency(sum(part.map((p) => p.amount)), currency)).join(' und ') || formatEuro(0)
export const runName = (run: Pick<Run, 'kind' | 'scheme'>) => (run.scheme === 'AXZ' ? 'Auslandszahlungen' : run.kind === 'transfer' ? 'Überweisungen' : `Lastschriften ${run.scheme === 'B2B' ? 'Firmen' : 'Basis'}`)
export const rateText = (rate: number) => rate.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })

export const kindNames: Record<Account['kind'], string> = { giro: 'Girokonto', savings: 'Tagesgeld, Festgeld', loan: 'Darlehen', card: 'Kreditkarte', wallet: 'PayPal, Stripe und andere' }
export const purposeNames: Record<Payment['purpose'], string> = { supplier: 'Lieferant', salary: 'Lohn', tax: 'Steuer', social: 'Sozialversicherung', customer: 'Kunde', other: 'Sonstiges' }

export const Confidence = ({ value }: { value: number }) => (value >= sure ? <Badge tone="good">sicher</Badge> : value >= 0.7 ? <Badge>wahrscheinlich</Badge> : <Badge tone="warn">prüfen</Badge>)

export const isSure = (t: Transaction) => t.proposal !== null && t.proposal.confidence >= sure

export const State = ({ payment }: { payment: Pick<Payment, 'status' | 'releaseRef' | 'returnedOn' | 'recalled'> }) =>
  payment.recalled ? <Badge tone="warn">{{ recall: 'zurückgerufen', reversal: 'storniert', waiting: 'Storno wartet' }[payment.recalled]}</Badge>
  : payment.returnedOn ? <Badge tone="warn">zurückgegeben</Badge>
  : payment.status === 'paid' ? <Badge tone="good">bezahlt</Badge>
  : payment.status === 'exported' ? <Badge tone="accent">in Datei</Badge>
  : payment.status === 'approved' ? <Badge tone="good">freigegeben</Badge>
  : payment.releaseRef ? <Badge tone="accent">beim Mandanten</Badge>
  : <Badge>offen</Badge>

/** The chosen bank account; it stays in the address, so a link leads to the same one. */
export function useAccount(): { accounts: Account[] | undefined; account: Account | undefined; choose: (id: number) => void } {
  const client = useClient()
  const [params, setParams] = useSearchParams()
  const { data: accounts } = api.bank.accounts.use({ clientId: client.id })
  const wanted = Number(params.get('konto'))
  const id = useShown<number>((shown) => (accounts?.find((a) => a.id === wanted) ?? accounts?.find((a) => a.id === shown) ?? accounts?.find((a) => a.open > 0) ?? accounts?.[0])?.id)
  const account = accounts?.find((a) => a.id === id)
  return {
    accounts, account,
    choose: (id) => setParams((p) => (p.set('konto', String(id)), p), { replace: true }),
  }
}

export const AccountSelect = ({ accounts, account, choose }: { accounts: Account[]; account: Account; choose: (id: number) => void }) =>
  accounts.length > 1 ? (
    <Select aria-label="Bankkonto" className="w-auto! max-w-72" value={account.id} onChange={choose} options={accounts.filter((a) => a.active || a.id === account.id).map((a) => ({ value: a.id, label: `${a.name}${a.currency === 'EUR' ? '' : `, ${a.currency}`}${a.open ? ` (${a.open} offen)` : ''}` }))} />
  ) : (
    <span className="font-medium">{account.name}{account.iban && <span className="text-muted font-normal ml-2 max-md:hidden">{formatIban(account.iban)}</span>}</span>
  )

/** End of the chosen period, but not in the future. */
export function useUntil(): string {
  const { to } = usePeriod()
  return to < today() ? to : today()
}

/** A stored moment as "29.12.26, 08:15". */
export const moment = (iso: string) => new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })
