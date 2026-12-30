import { type KeyboardEvent, useMemo } from 'react'
import { flushSync } from 'react-dom'
import { formatCents } from '~/core/money.ts'
import { api, documentUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Preview, Sheet, Spinner } from '../../kit/index.ts'

export const entryCount = (n: number): string => (n === 1 ? '1 Buchung' : `${n.toLocaleString('de-DE')} Buchungen`)

export function useAccountNames(): Map<string, string> {
  const { data } = api.ledger.accounts.use({ clientId: useClient().id })
  return useMemo(() => new Map((data ?? []).map((a) => [a.nr, a.name])), [data])
}

/** Enter goes to the next field inside the element that listens; after the last one `onEnd` decides. */
export function enterToNext(e: KeyboardEvent<HTMLElement>, onEnd: () => void) {
  if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || !(e.target instanceof HTMLInputElement)) return
  e.preventDefault()
  const fields = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input:not(:disabled)')]
  const next = fields[fields.indexOf(e.target) + 1]
  // Lets a combobox close its list before the focus leaves it.
  flushSync(() => {})
  if (next) next.focus()
  else onEnd()
}

export const AccountName = ({ nr, name, max = 260 }: { nr: string; name?: string; max?: number }) => (
  <span className="block truncate" style={{ maxWidth: max }} title={name ? `${nr} ${name}` : nr}>
    {nr} {name && <span className="text-muted">{name}</span>}
  </span>
)

/** Amount with its side; a reversal shows as negative. */
export const Turnover = ({ amount, side, reversal }: { amount: number; side: 'S' | 'H'; reversal?: number | boolean }) => (
  <span className="whitespace-nowrap tabular-nums">
    {formatCents(reversal ? -amount : amount)}
    <span className="inline-block w-4 text-right text-faint">{side}</span>
  </span>
)

export const StateBadge = ({ entry }: { entry: { reversedBy?: number | null; reversalOf?: number | null } }) =>
  entry.reversalOf ? <Badge>Storno</Badge> : entry.reversedBy ? <Badge>storniert</Badge> : null

/** The picture behind an entry. */
export function DocumentSheet({ id, onClose }: { id: number | null; onClose: () => void }) {
  const client = useClient()
  const { data } = api.files.get.use(id ? { clientId: client.id, id } : false)
  return (
    <Sheet open={id !== null} onClose={onClose} title={data?.title ?? data?.name ?? 'Beleg'} size="lg">
      {data && data.id === id ? <Preview url={documentUrl(client.id, data.id)} mime={data.mime} name={data.name} className="min-h-[80vh]" /> : <Spinner />}
    </Sheet>
  )
}
