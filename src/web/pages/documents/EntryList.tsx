import type { ReactNode } from 'react'
import { Link } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { useCan } from '../../context.tsx'
import { Money } from '../../kit/index.ts'

interface Entry {
  id?: number
  entryId?: number
  date: string
  amount: number
  side: string
  account: string
  contra: string
  text: string | null
  journalNo?: number | null
}
/** Entries that belong to a document, each with its accounts. */
export function EntryList({ entries, action }: { entries: Entry[]; action?: (id: number) => ReactNode }) {
  const mayOpen = useCan('rewe:read')
  const account = (nr: string) => (mayOpen ? <Link className="text-accent" href={`/konten/${nr}`}>{nr}</Link> : nr)
  return (
    <ul className="divide-y divide-line border border-line rounded-lg">
      {entries.map((e) => {
        const id = (e.id ?? e.entryId)!
        return (
          <li key={id} className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate">{e.text ?? 'Buchung'}</div>
              <div className="text-sm text-muted">{formatDate(e.date)}, {account(e.side === 'S' ? e.account : e.contra)} an {account(e.side === 'S' ? e.contra : e.account)}{e.journalNo ? ', festgeschrieben' : ''}</div>
            </div>
            <Money cents={e.amount} euro />
            {action?.(id)}
          </li>
        )
      })}
    </ul>
  )
}
