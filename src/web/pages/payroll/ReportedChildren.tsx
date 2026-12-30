import { Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import type { ChildReport } from '~/core/payroll/record.ts'
import { Button, Field } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

const many = (n: number) => (n === 1 ? '1 Kind' : n ? `${n} Kinder` : 'kein Kind unter 25')
const text = (r: ChildReport) =>
  [r.to ? `${formatDate(r.from)} bis ${formatDate(r.to)}` : `Ab ${formatDate(r.from)}`, [...(r.parentFrom ? [] : ['keine Elterneigenschaft bekannt']), ...r.counts.map((c) => (c.from === r.from ? many(c.count) : `ab ${formatDate(c.from)} ${many(c.count)}`))].join(', ')].join(': ')

/** What the Bundeszentralamt has said about children, once somebody has taken it over: it counts instead of the own proofs. */
export function ReportedChildren({ r, set, disabled }: FormProps) {
  const list = r.childCount ?? []
  if (!list.length) return null
  return (
    <Field label="Kinder laut Bundeszentralamt" hint="Zählt in dieser Zeit statt der Angaben darüber. Wird die Auskunft entfernt, gelten wieder die eigenen Nachweise">
      <ul className="flex flex-col gap-1 max-w-[640px]">
        {list.map((x) => (
          <li key={`${x.from}${x.to ?? ''}`} className="flex items-start gap-2">
            <span className="flex-1 py-1">{text(x)}</span>
            {!disabled && <Button look="quiet" size="sm" icon={Trash2} aria-label={`Auskunft ab ${formatDate(x.from)} entfernen`} onClick={() => set({ childCount: list.filter((y) => y !== x) })} />}
          </li>
        ))}
      </ul>
    </Field>
  )
}
