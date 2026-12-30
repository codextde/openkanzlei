import { ArrowRight } from 'lucide-react'
import { readSecondField } from '~/core/booking/line.ts'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import type { Out } from '../../api.ts'
import { cx, Saldo } from '../../kit/index.ts'
import type { Line, Suggestion } from './line.ts'

type Preview = Out<'booking', 'preview'>

const Heading = ({ children }: { children: string }) => <h3 className="text-xs font-medium text-faint mb-1.5">{children}</h3>

/** What the line will do: postings, both balances, and earlier entries that fit. */
export function Outcome({ line, preview, suggestions, active, onTake, month }: { line: Line; preview: Preview | undefined; suggestions: Suggestion[]; active: number; onTake: (s: Suggestion) => void; month: string | null }) {
  const due = line.second ? readSecondField(line.second, line.date).dueDate : null
  const notes = [...(preview?.notes ?? []), ...(month && line.date.slice(0, 7) !== month ? [`Das Datum liegt nicht im ${formatMonth(month)}, zu dem der Stapel gehört.`] : [])]
  return (
    <div className="grid grid-cols-1 gap-x-8 gap-y-4 mt-4 pt-3 border-t border-line text-sm @lg:grid-cols-[1.2fr_1fr] @4xl:grid-cols-[1.3fr_1fr_1.2fr] min-h-[158px]">
      <section>
        <Heading>Buchungssatz</Heading>
        {preview && preview.postings.length > 0 ? (
          <table className="w-full">
            <tbody>
              {preview.postings.map((p, i) => (
                <tr key={i}>
                  <td className="py-px pr-2 max-w-0 w-full truncate" title={`${p.account} ${p.name}`}>{p.account} <span className="text-muted">{p.name}</span></td>
                  <td className="py-px pl-3 text-right whitespace-nowrap">{p.debit ? formatCents(p.debit) : ''}</td>
                  <td className="py-px pl-3 text-right whitespace-nowrap min-w-[84px]">{p.credit ? formatCents(p.credit) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-faint">{preview?.problem ? '' : 'Erscheint, sobald Umsatz, Gegenkonto und Konto stehen.'}</p>
        )}
        {preview?.problem && <p className="text-bad">{preview.problem.message}</p>}
        {due && <p className="text-muted mt-1">Fällig am {formatDate(due)}</p>}
        {notes.map((n) => <p key={n} className="text-warn mt-1">{n}</p>)}
      </section>
      <section>
        <Heading>Salden</Heading>
        {preview?.balances.map((b) => (
          <div key={b.account} className="flex flex-wrap items-baseline justify-between gap-x-3 py-px">
            <span className="text-muted">{b.account}</span>
            <span className="flex items-center gap-1.5"><Saldo cents={b.before} className="text-muted" /><ArrowRight size={12} className="text-faint" /><Saldo cents={b.after} className="font-medium" /></span>
          </div>
        ))}
      </section>
      <section className="@lg:col-span-2 @4xl:col-span-1">
        <Heading>Vorschläge</Heading>
        <div role="listbox" aria-label="Vorschläge" className="-mx-1.5">
          {suggestions.map((s, i) => (
            <button key={`${s.contra}${s.taxKey}${s.doc1}`} type="button" role="option" aria-selected={i === active} tabIndex={-1} onPointerDown={(e) => (e.preventDefault(), onTake(s))}
              className={cx('w-full flex items-baseline gap-2 px-1.5 py-0.5 rounded-sm text-left hover:bg-hover', i === active && 'bg-accent-soft')}>
              <span className="font-medium shrink-0">{s.contra}</span>
              <span className="truncate flex-1">{s.text || s.name}</span>
              <span className="text-faint text-xs shrink-0">{s.taxKey ? `Schl. ${s.taxKey} · ` : ''}{s.note}</span>
            </button>
          ))}
          {suggestions.length === 0 && <p className="text-faint px-1.5">{line.account ? 'Auf diesem Konto noch nichts Passendes.' : 'Erscheint, sobald das Konto steht.'}</p>}
        </div>
      </section>
    </div>
  )
}
