import type { ReactNode } from 'react'
import { formatEuro } from '~/core/money.ts'
import type { Out } from '../../api.ts'
import { SumRow } from '../taxes/shared.tsx'

export type Data = Out<'reliefs', 'research'>
export type Project = Data['projects'][number]
export type Person = Data['people'][number]

export const hoursText = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** Table cell: what it is, and below it, muted, what it is about. */
export const TwoLine = ({ title, note }: { title: ReactNode; note?: ReactNode }) => (
  <>
    <span className="block">{title}</span>
    {note && <span className="block text-sm text-muted">{note}</span>}
  </>
)

/** An official form as pairs of label and value. */
export const FormView = ({ sections }: { sections: Data['form'] }) => (
  <>
    {sections.filter((s) => s.rows.length).map((s, i) => (
      <section key={i}>
        <h3 className="font-semibold mb-1">{s.title}</h3>
        {s.rows.map((r, n) => <SumRow key={n} label={r.label}>{typeof r.value === 'number' ? formatEuro(r.value) : <span className="whitespace-normal break-words text-right block">{r.value}</span>}</SumRow>)}
      </section>
    ))}
  </>
)
