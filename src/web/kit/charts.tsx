import { useId, useState } from 'react'
import { formatWhole } from '~/core/money.ts'
import { cx } from './cx.ts'

export interface Series {
  label: string
  values: (number | null)[]
}
interface ChartProps {
  labels: string[]
  series: Series[]
  kind?: 'bar' | 'line'
  height?: number
  /** How a value reads in the tooltip and axis; cents as whole euros by default. */
  format?: (value: number) => string
}
const colors = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)']

function ticks(min: number, max: number): number[] {
  const span = max - min || 1
  const raw = span / 4
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw)!
  const start = Math.floor(min / step) * step
  return Array.from({ length: Math.ceil((max - start) / step) + 1 }, (_, i) => start + i * step)
}

/** Bars or lines over months. Hover or focus shows the figures. */
export function Chart({ labels, series, kind = 'bar', height = 220, format = formatWhole }: ChartProps) {
  const [hover, setHover] = useState<number | null>(null)
  const id = useId()
  const values = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  const scale = ticks(Math.min(0, ...values), Math.max(1, ...values))
  const min = scale[0]!
  const max = scale.at(-1)!
  const width = 720
  const left = 62
  const bottom = 22
  const y = (v: number) => 8 + (1 - (v - min) / (max - min)) * (height - bottom - 8)
  const slot = (width - left) / Math.max(1, labels.length)
  const x = (i: number) => left + slot * (i + 0.5)
  const barWidth = Math.min(26, (slot * 0.66) / series.length)
  return (
    <figure className="relative">
      {series.length > 1 && (
        <figcaption className="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-sm text-muted">
          {series.map((s, i) => <span key={s.label} className="flex items-center gap-1.5"><i className="size-2.5 rounded-[3px]" style={{ background: colors[i] }} />{s.label}</span>)}
        </figcaption>
      )}
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto block" role="img" aria-labelledby={id} onMouseLeave={() => setHover(null)}>
        <title id={id}>{series.map((s) => s.label).join(', ')}</title>
        {scale.map((t) => (
          <g key={t}>
            <line x1={left} x2={width} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--line-strong)' : 'var(--line)'} />
            <text x={left - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--faint)">{format(t)}</text>
          </g>
        ))}
        {hover !== null && <rect x={left + slot * hover} y={0} width={slot} height={height - bottom} fill="var(--hover)" opacity="0.7" />}
        {series.map((s, si) =>
          kind === 'bar' ? (
            s.values.map((v, i) => v !== null && v !== 0 && <rect key={i} x={x(i) - (barWidth * series.length) / 2 + si * barWidth + 1} width={barWidth - 2} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))} rx="2" fill={colors[si]} />)
          ) : (
            <polyline key={s.label} fill="none" stroke={colors[si]} strokeWidth="2" strokeLinejoin="round" points={s.values.flatMap((v, i) => (v === null ? [] : [`${x(i)},${y(v)}`])).join(' ')} />
          ),
        )}
        {labels.map((l, i) => <text key={i} x={x(i)} y={height - 6} textAnchor="middle" fontSize="11" fill="var(--faint)">{l}</text>)}
        {labels.map((l, i) => <rect key={l + i} x={left + slot * i} y={0} width={slot} height={height} fill="transparent" onMouseEnter={() => setHover(i)} />)}
      </svg>
      {hover !== null && (
        <div className={cx('pop pointer-events-none absolute top-6 z-10 px-3 py-2 text-sm', hover > labels.length / 2 ? '-translate-x-full' : '')} style={{ left: `${(x(hover) / width) * 100}%` }}>
          <div className="font-medium mb-0.5">{labels[hover]}</div>
          {series.map((s, i) => <div key={s.label} className="flex items-center gap-2"><i className="size-2 rounded-[2px]" style={{ background: colors[i] }} /><span className="text-muted">{s.label}</span><span className="ml-auto pl-4">{s.values[hover] === null ? '–' : format(s.values[hover]!)}</span></div>)}
        </div>
      )}
    </figure>
  )
}

/** Parts of a whole as labelled bars; easier to compare than a pie. */
export const Shares = ({ items, format = formatWhole }: { items: { label: string; value: number }[]; format?: (value: number) => string }) => {
  const max = Math.max(1, ...items.map((i) => Math.abs(i.value)))
  return (
    <div className="grid gap-2">
      {items.map((i) => (
        <div key={i.label}>
          <div className="flex justify-between gap-3 text-sm"><span className="truncate">{i.label}</span><span className="text-muted">{format(i.value)}</span></div>
          <div className="h-1.5 mt-1 rounded-full bg-sunken"><div className="h-full rounded-full bg-c1" style={{ width: `${(Math.abs(i.value) / max) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  )
}
