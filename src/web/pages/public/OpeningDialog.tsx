import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { AccountInput, Button, Callout, MoneyInput, Select, Sheet, Spinner, Table } from '../../kit/index.ts'
import { type TownScope } from './shared.tsx'

interface Line {
  account: string
  side: 'S' | 'H'
  amount: number | null
}
/** Opening balance: carried over from the year before, or typed for the first year. */
export function OpeningDialog({ scope: { clientId, year }, onClose }: { scope: TownScope; onClose: () => void }) {
  const { data } = api.public.opening.use({ clientId, year })
  const mayWrite = useCan('rewe:write')
  const [lines, setLines] = useState<Line[] | null>(null)
  const save = api.public.saveOpening.useMutation({ success: 'Eröffnungsbilanz gebucht', onSuccess: onClose })
  if (!data) return <Sheet open title="Eröffnungsbilanz" onClose={onClose}><Spinner /></Sheet>
  const typed = !data.carried && mayWrite
  const shown = lines ?? (data.balances.length ? data.balances.map((b): Line => ({ account: b.account, side: b.amount > 0 ? 'S' : 'H', amount: Math.abs(b.amount) })) : [{ account: '', side: 'S', amount: null }])
  const sum = (side: 'S' | 'H') => shown.reduce((n, l) => n + (l.side === side ? l.amount ?? 0 : 0), 0)
  const gap = sum('S') - sum('H')
  const change = (k: number, part: Partial<Line>) => setLines(shown.map((l, n) => (n === k ? { ...l, ...part } : l)))
  return (
    <Sheet
      open size="lg" title={`Eröffnungsbilanz ${year}`} onClose={onClose}
      footer={typed && <Button look="primary" disabled={!lines || gap !== 0} busy={save.isPending} onClick={() => save.mutate({ clientId, year, balances: shown.filter((l) => l.account && l.amount).map((l) => ({ account: l.account, amount: (l.side === 'S' ? 1 : -1) * l.amount! })) })}>Buchen</Button>}
    >
      {!typed && <><p className="text-muted mb-3">{data.carried ? 'Die Salden kommen aus dem Abschluss des Vorjahres.' : 'Sie können die Eröffnungsbilanz ansehen.'}</p><Table rows={data.balances} rowKey={(b) => b.account} columns={[{ key: 'account', label: 'Konto', render: (b) => <span><span className="tabular-nums text-muted mr-2">{b.account}</span>{b.name}</span> }, { key: 's', label: 'Aktiva', type: 'money', value: (b) => Math.max(0, b.amount), render: (b) => (b.amount > 0 ? formatEuro(b.amount) : '') }, { key: 'h', label: 'Passiva', type: 'money', value: (b) => Math.max(0, -b.amount), render: (b) => (b.amount < 0 ? formatEuro(-b.amount) : '') }]} /></>}
      {typed && (
        <div className="flex flex-col gap-2">
          <p className="text-muted">Tragen Sie die geprüften Werte zum 1. Januar ein. Summen, die zu Anlagen oder offenen Posten gehören, übernehmen Sie dort noch einmal im Einzelnen.</p>
          {shown.map((l, k) => (
            <div key={k} className="grid grid-cols-[1fr_110px_140px_32px] gap-2 items-center max-sm:grid-cols-2">
              <AccountInput only="ledger" value={l.account} onChange={(account) => change(k, { account })} />
              <Select value={l.side} onChange={(side) => change(k, { side: side ?? 'S' })} options={{ S: 'Aktiva', H: 'Passiva' }} />
              <MoneyInput value={l.amount} onChange={(amount) => change(k, { amount })} aria-label="Betrag" />
              <Button look="quiet" icon={X} aria-label="Zeile entfernen" onClick={() => setLines(shown.filter((_, n) => n !== k))} />
            </div>
          ))}
          <div><Button size="sm" icon={Plus} onClick={() => setLines([...shown, { account: '', side: gap > 0 ? 'H' : 'S', amount: null }])}>Zeile</Button></div>
          <Callout tone={gap ? 'warn' : 'good'}>{gap ? `Aktiva ${formatEuro(sum('S'))}, Passiva ${formatEuro(sum('H'))}, Unterschied ${formatEuro(gap)}` : `Beide Seiten ergeben ${formatEuro(sum('S'))}.`}</Callout>
        </div>
      )}
    </Sheet>
  )
}
