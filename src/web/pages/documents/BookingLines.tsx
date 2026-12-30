import { Plus, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, CostInput, cx, Field, MoneyInput, TaxKeyInput, TextInput } from '../../kit/index.ts'

type Proposal = NonNullable<Out<'documents', 'propose'>['proposal']>
export interface Line {
  account: string
  taxKey: string | null
  amount: number
  text: string
  cost1: string | null
  cost2: string | null
  reason: string | null
  code: Proposal['lines'][number]['code']
}
export const linesOf = (p: Proposal): Line[] => p.lines.map(({ account, taxKey, amount, text, cost1, cost2, reason, code }) => ({ account, taxKey, amount, text, cost1, cost2, reason, code }))

/** The entry as it will be posted: one line per account, all against the supplier, customer or cash account. */
export function BookingLines({ proposal, lines, settle, disabled, onLines, onSettle }: { proposal: Proposal; lines: Line[]; settle: string; disabled: boolean; onLines: (lines: Line[]) => void; onSettle: (account: string) => void }) {
  const client = useClient()
  const { data: accounts } = api.ledger.accounts.use({ clientId: client.id })
  const { data: keys } = api.ledger.taxKeys.use({ clientId: client.id })
  const autoOf = (nr: string) => accounts?.find((a) => a.nr === nr)?.auto ?? null
  /** The key that keeps the tax of the document right on another account. */
  const keyFor = (nr: string, code: Line['code']) => {
    const auto = autoOf(nr)
    return auto === code ? null : code ? (keys?.find((k) => k.code === code)?.key ?? null) : '40'
  }
  const total = lines.reduce((n, l) => n + l.amount, 0)
  const rest = proposal.gross - total
  const change = (index: number, value: Partial<Line>) => onLines(lines.map((l, i) => (i === index ? { ...l, ...value } : l)))
  const move = (index: number, account: string) => account !== lines[index]!.account && change(index, { account, taxKey: keyFor(account, lines[index]!.code), reason: null })
  return (
    <section onKeyDown={(e) => e.key === 'Enter' && !e.ctrlKey && !e.metaKey && e.target instanceof HTMLInputElement && (e.preventDefault(), e.target.blur())}>
      <h2 className="font-semibold mb-2">Buchungsvorschlag</h2>
      <div className="flex flex-col gap-3">
        {lines.map((l, i) => (
          <div key={i} className="rounded-lg border border-line p-3 flex flex-col gap-2">
            <div className="grid gap-2 grid-cols-2 sm:grid-cols-[minmax(0,1fr)_100px_104px]">
              <Field label="Konto" className="max-sm:col-span-2"><AccountInput only="ledger" value={l.account} disabled={disabled} onChange={(account) => move(i, account)} /></Field>
              <Field label="Steuer"><TaxKeyInput value={l.taxKey} placeholder={autoOf(l.account) ? 'Automatik' : 'ohne'} disabled={disabled} onChange={(taxKey) => change(i, { taxKey: taxKey || null })} /></Field>
              <Field label="Betrag"><MoneyInput value={l.amount} disabled={disabled} onChange={(amount) => change(i, { amount: amount ?? 0 })} /></Field>
            </div>
            <div className={cx('grid gap-2 items-center', lines.length > 1 ? 'grid-cols-[minmax(0,1fr)_100px_34px]' : 'grid-cols-[minmax(0,1fr)_100px]')}>
              <TextInput aria-label="Buchungstext" placeholder="Buchungstext" value={l.text} maxLength={60} disabled={disabled} onChange={(text) => change(i, { text })} />
              <CostInput dimension={1} value={l.cost1} disabled={disabled} onChange={(cost1) => change(i, { cost1: cost1 || null })} />
              {lines.length > 1 && <Button look="quiet" icon={Trash2} aria-label="Zeile entfernen" disabled={disabled} onClick={() => onLines(lines.filter((_, n) => n !== i))} />}
            </div>
            {l.reason && <p className="text-sm text-muted">{l.reason}</p>}
          </div>
        ))}
      </div>
      <div className="flex items-end justify-between gap-3 mt-3">
        <div className="w-[min(100%,300px)]"><Field label="Gegenkonto"><AccountInput value={settle} disabled={disabled} placeholder={proposal.direction === 'in' ? 'Kreditor wird neu angelegt' : 'Debitor wird neu angelegt'} onChange={onSettle} /></Field></div>
        {!disabled && <Button size="sm" look="quiet" icon={Plus} onClick={() => onLines([...lines, { account: '', taxKey: null, amount: Math.max(0, rest), text: lines[0]?.text ?? '', cost1: null, cost2: null, reason: null, code: lines[0]?.code ?? null }])}>Aufteilen</Button>}
      </div>
      {rest !== 0 && <p className="text-sm text-bad mt-2">{rest > 0 ? `Noch ${formatEuro(rest)} zu verteilen.` : `${formatEuro(-rest)} zu viel verteilt.`}</p>}
    </section>
  )
}
