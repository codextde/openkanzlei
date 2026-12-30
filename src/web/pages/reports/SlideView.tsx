import { type ChartTheme, chartSvg } from '~/core/reports/chart.ts'
import type { Slide } from '~/core/reports/talk.ts'
import { formatDate } from '~/core/dates.ts'
import { cx } from '../../kit/index.ts'

const theme: ChartTheme = {
  text: 'var(--text)', muted: 'var(--muted)', grid: 'var(--line)', base: 'var(--line-strong)', surface: 'var(--surface)', font: 'inherit',
  tones: { main: 'var(--c1)', compare: 'var(--faint)', second: 'var(--c2)', third: 'var(--c4)' },
}

/** A slide in 16:9. Every size follows its width, so preview and projector look the same; the smallest text is 1.5 % of it. */
export function SlideView({ slide, className }: { slide: Slide; className?: string }) {
  const lines = slide.text ? slide.text.split('\n') : []
  const text = lines.length > 0 && <div className="grid content-start gap-[0.7cqw] text-[1.75cqw] leading-[1.4]">{lines.map((l, i) => <p key={i}>{l}</p>)}</div>
  const beside = Boolean(slide.chart && lines.length)
  const bars = slide.chart?.kind === 'bars'
  return (
    <section className={cx('aspect-video w-full bg-surface text-text overflow-hidden', className)} style={{ containerType: 'inline-size' }} aria-label={slide.title}>
      {slide.kind === 'title' ? (
        <div className="h-full flex flex-col justify-center px-[6cqw]">
          <p className="text-[2.1cqw] text-muted">{slide.eyebrow}</p>
          <h2 className="text-[4.8cqw] leading-tight font-semibold tracking-tight mt-[0.6cqw] mb-[2.6cqw]">{slide.title}</h2>
          {text}
        </div>
      ) : (
        <div className="h-full flex flex-col px-[6cqw] pt-[4cqw] pb-[3.4cqw]">
          <p className="text-[1.5cqw] text-muted">{slide.eyebrow}</p>
          <h2 className="text-[3cqw] leading-tight font-semibold tracking-tight text-balance">{slide.title}</h2>
          {slide.figures.length > 0 && (
            <dl className="flex flex-wrap gap-x-[4.5cqw] gap-y-[1cqw] mt-[1.8cqw]">
              {slide.figures.map((f) => (
                <div key={f.label}>
                  <dt className="text-[1.5cqw] text-muted">{f.label}</dt>
                  <dd className="text-[2.7cqw] leading-tight font-semibold whitespace-nowrap">{f.value}</dd>
                  {f.hint && <dd className="text-[1.5cqw] text-muted">{f.hint}</dd>}
                </div>
              ))}
            </dl>
          )}
          <div className={cx('mt-[2cqw] min-h-0 flex-1 grid gap-[3cqw]', beside && 'grid-cols-[2fr_1fr]')}>
            {/* The SVG comes from our own generator, which escapes every text. */}
            {slide.chart && <div className="min-w-0 [&>svg]:w-full [&>svg]:h-auto" dangerouslySetInnerHTML={{ __html: chartSvg({ ...slide.chart, width: beside ? 650 : 1000, height: slide.figures.length ? 325 : 420, fontSize: bars ? 15.5 : 17 }, theme) }} />}
            {slide.measures && <Measures measures={slide.measures} />}
            {text}
          </div>
        </div>
      )}
    </section>
  )
}

const Measures = ({ measures }: { measures: NonNullable<Slide['measures']> }) =>
  measures.length === 0 ? null : (
    <table className="w-full self-start text-[1.9cqw] [&_td]:py-[0.9cqw] [&_td]:pr-[2cqw] [&_td]:align-top">
      <thead className="text-[1.5cqw] text-muted text-left [&_th]:font-normal"><tr><th>Maßnahme</th><th>Wer</th><th>Bis</th></tr></thead>
      <tbody>{measures.map((m, i) => <tr key={i} className="border-t border-line"><td>{m.what}</td><td>{m.who}</td><td className="whitespace-nowrap">{formatDate(m.until)}</td></tr>)}</tbody>
    </table>
  )
