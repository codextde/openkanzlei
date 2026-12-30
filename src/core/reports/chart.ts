import { formatWhole, round } from '../money.ts'

/** The figure of the story is `main`; last year, the plan or the trade beside it is `compare` (grey). */
export type Tone = 'main' | 'compare' | 'second' | 'third'
export interface ChartSeries {
  label: string
  values: (number | null)[]
  tone?: Tone
}
export interface ChartSpec {
  /** columns: amounts over months. line: a level over time. bars: ranked parts with long names, one below the other. */
  kind: 'columns' | 'line' | 'bars'
  labels: string[]
  series: ChartSeries[]
  /** euro: values are cents (default). */
  unit?: 'euro' | 'percent' | 'number'
  /** A dashed line across: a limit, a target. */
  limit?: { value: number; label: string }
  width?: number
  /** Not for bars: their height follows from the rows. */
  height?: number
  fontSize?: number
}
export interface ChartTheme {
  text: string
  muted: string
  grid: string
  base: string
  surface: string
  font: string
  tones: Record<Tone, string>
}
export const paperTheme: ChartTheme = {
  text: '#1b1c1f', muted: '#62646b', grid: '#e3e3dd', base: '#a9aaa4', surface: '#ffffff', font: 'Roboto',
  tones: { main: '#2a4bb5', compare: '#a9abb3', second: '#c9761b', third: '#8f4aa8' },
}

const order: Tone[] = ['main', 'second', 'third']
const toneOf = (series: ChartSeries[], index: number): Tone => series[index]!.tone ?? order[series.slice(0, index).filter((s) => !s.tone).length % order.length]!
const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const esc = (text: string) => text.replace(/[&<>"']/g, (c) => entities[c]!)
const n = (value: number) => String(round(value, 2))

/** Steps of the axis: 1, 2, 2.5 or 5 times a power of ten, always with the zero. */
export function scaleOf(values: number[]): number[] {
  const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)]
  if (low === high) return [0, 1]
  const raw = (high - low) / 4
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw * 0.999)!
  const [first, last] = [Math.floor(low / step + 1e-9), Math.ceil(high / step - 1e-9)]
  return Array.from({ length: last - first + 1 }, (_, i) => round((first + i) * step, 6))
}

const decimal = (value: number, digits: number) => value.toLocaleString('de-DE', { maximumFractionDigits: digits })
export function chartValue(value: number, unit: ChartSpec['unit'] = 'euro'): string {
  if (unit === 'percent') return `${decimal(value, 1)} %`
  if (unit === 'number') return decimal(value, 1)
  return Math.abs(value) >= 100_000_000 ? `${decimal(value / 100_000_000, 2)} Mio.` : formatWhole(value)
}

/** Rough width of a text; there is no canvas to measure with. */
const widthOf = (text: string, size: number) => text.length * size * 0.54

type End = 'top' | 'bottom' | 'left' | 'right'
/** A bar with a rounded far end and a square foot on the zero line. */
function barPath(x: number, y: number, w: number, h: number, end: End): string {
  const upright = end === 'top' || end === 'bottom'
  const r = Math.min(3, (upright ? w : h) / 2, upright ? h : w)
  const at = (...ends: End[]) => (ends.includes(end) ? r : 0)
  const [tl, tr, br, bl] = [at('top', 'left'), at('top', 'right'), at('bottom', 'right'), at('bottom', 'left')]
  const curve = (size: number, cx: number, cy: number, tx: number, ty: number) => (size ? `Q${n(cx)},${n(cy)} ${n(tx)},${n(ty)}` : '')
  return `M${n(x + tl)},${n(y)}H${n(x + w - tr)}${curve(tr, x + w, y, x + w, y + tr)}V${n(y + h - br)}${curve(br, x + w, y + h, x + w - br, y + h)}H${n(x + bl)}${curve(bl, x, y + h, x, y + h - bl)}V${n(y + tl)}${curve(tl, x, y, x + tl, y)}Z`
}

interface Pen {
  theme: ChartTheme
  size: number
  parts: string[]
}
const write = (pen: Pen, x: number, y: number, text: string, o: { anchor?: 'start' | 'middle' | 'end'; color?: string; bold?: boolean } = {}) =>
  void pen.parts.push(`<text x="${n(x)}" y="${n(y)}" font-family="${pen.theme.font}" font-size="${n(pen.size)}" text-anchor="${o.anchor ?? 'start'}"${o.bold ? ' font-weight="bold"' : ''} fill="${o.color ?? pen.theme.muted}">${esc(text)}</text>`)
const rule = (pen: Pen, x1: number, y1: number, x2: number, y2: number, color: string, width = 0.6, dashed = false) =>
  void pen.parts.push(`<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${color}" stroke-width="${width}"${dashed ? ' stroke-dasharray="5 3"' : ''}/>`)
const drawBar = (pen: Pen, value: number, x: number, y: number, w: number, h: number, end: End, tone: Tone) =>
  void pen.parts.push(`<path class="bar" data-v="${value}" data-y="${n(y)}" data-h="${n(h)}" d="${barPath(x, y, w, h, end)}" fill="${pen.theme.tones[tone]}"/>`)

/** Names of the series with a swatch; one series needs none. Returns the height it took. */
function legend(pen: Pen, spec: ChartSpec): number {
  if (spec.series.length < 2 && !spec.limit) return 0
  let x = 0
  spec.series.forEach((s, i) => {
    pen.parts.push(`<rect x="${n(x)}" y="${n(pen.size * 0.2)}" width="${n(pen.size * 0.85)}" height="${n(pen.size * 0.85)}" rx="2" fill="${pen.theme.tones[toneOf(spec.series, i)]}"/>`)
    write(pen, x + pen.size * 1.25, pen.size * 0.95, s.label)
    x += pen.size * 2.9 + widthOf(s.label, pen.size)
  })
  if (spec.limit) {
    rule(pen, x, pen.size * 0.62, x + pen.size * 2, pen.size * 0.62, pen.theme.muted, 1.2, true)
    write(pen, x + pen.size * 2.4, pen.size * 0.95, `${spec.limit.label}: ${chartValue(spec.limit.value, spec.unit)}`)
  }
  return pen.size * 2
}

/** Longest rows first is up to the caller; here every row gets its name, its bars and the value beside them. */
function rows(pen: Pen, spec: ChartSpec, width: number, top: number): number {
  const names = Math.min(width * 0.42, Math.max(0, ...spec.labels.map((l) => widthOf(l, pen.size))) + pen.size)
  const values = spec.series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  const [low, high] = [Math.min(0, ...values), Math.max(0, ...values)]
  const room = Math.max(0, ...values.map((v) => widthOf(chartValue(v, spec.unit), pen.size))) + pen.size * 0.6
  const [left, right] = [names + (low < 0 ? room : 0), width - room]
  const x = (v: number) => left + ((v - low) / (high - low || 1)) * (right - left)
  const thick = Math.min(pen.size * 1.3, 16)
  const group = spec.series.length * (thick + 2) - 2
  const step = group + pen.size * 1.1
  const fit = Math.floor(names / (pen.size * 0.54))
  spec.labels.forEach((label, row) => {
    const y = top + row * step + pen.size * 0.3
    write(pen, 0, y + group / 2 + pen.size * 0.35, label.length > fit ? `${label.slice(0, fit - 1).trimEnd()}…` : label, { color: pen.theme.text })
    spec.series.forEach((s, i) => {
      const value = s.values[row] ?? null
      if (value === null) return
      const at = y + i * (thick + 2)
      if (value !== 0) drawBar(pen, value, Math.min(x(0), x(value)), at, Math.max(0.5, Math.abs(x(value) - x(0))), thick, value < 0 ? 'left' : 'right', toneOf(spec.series, i))
      write(pen, value < 0 ? x(value) - pen.size * 0.4 : x(value) + pen.size * 0.4, at + thick / 2 + pen.size * 0.35, chartValue(value, spec.unit), { anchor: value < 0 ? 'end' : 'start', ...(i === 0 ? { color: pen.theme.text } : {}) })
    })
  })
  const bottom = top + spec.labels.length * step
  rule(pen, x(0), top, x(0), bottom - pen.size * 0.6, pen.theme.base)
  return bottom
}

function plot(pen: Pen, spec: ChartSpec, width: number, height: number, top: number): void {
  const values = spec.series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  const scale = scaleOf(spec.limit ? [...values, spec.limit.value] : values)
  const [low, high] = [scale[0]!, scale.at(-1)!]
  const left = Math.max(...scale.map((v) => widthOf(chartValue(v, spec.unit), pen.size))) + pen.size * 0.9
  const [from, to] = [top + pen.size * 1.1, height - pen.size * 1.7]
  const y = (v: number) => from + (1 - (v - low) / (high - low)) * (to - from)
  const slot = (width - left) / Math.max(1, spec.labels.length)
  const x = (i: number) => left + slot * (i + 0.5)
  for (const v of scale) {
    rule(pen, left, y(v), width, y(v), v === 0 ? pen.theme.base : pen.theme.grid)
    write(pen, left - pen.size * 0.6, y(v) + pen.size * 0.35, chartValue(v, spec.unit), { anchor: 'end' })
  }
  const every = Math.ceil(Math.max(0, ...spec.labels.map((l) => widthOf(l, pen.size) + pen.size * 0.5)) / slot)
  spec.labels.forEach((l, i) => i % every === 0 && write(pen, x(i), height - pen.size * 0.4, l, { anchor: 'middle' }))

  if (spec.kind === 'columns') {
    const thick = Math.min(24, (slot * 0.74 - 2 * (spec.series.length - 1)) / spec.series.length)
    const start = -(spec.series.length * (thick + 2) - 2) / 2
    spec.labels.forEach((_, i) => spec.series.forEach((s, k) => {
      const value = s.values[i] ?? null
      if (value) drawBar(pen, value, x(i) + start + k * (thick + 2), Math.min(y(0), y(value)), thick, Math.max(0.5, Math.abs(y(value) - y(0))), value < 0 ? 'bottom' : 'top', toneOf(spec.series, k))
    }))
  }
  if (spec.limit) rule(pen, left, y(spec.limit.value), width, y(spec.limit.value), pen.theme.muted, 1.2, true)
  if (spec.kind !== 'line') return
  // Last year first, so that the line of the story lies on top.
  for (const [k, s] of [...spec.series.entries()].reverse()) {
    const color = pen.theme.tones[toneOf(spec.series, k)]
    const runs: string[][] = [[]]
    s.values.forEach((v, i) => (v === null ? runs.push([]) : runs.at(-1)!.push(`${n(x(i))},${n(y(v))}`)))
    for (const run of runs) if (run.length) pen.parts.push(`<polyline class="line" points="${run.join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`)
    const last = s.values.findLastIndex((v) => v !== null)
    if (k > 0 || last < 0) continue
    const value = s.values[last]!
    pen.parts.push(`<circle cx="${n(x(last))}" cy="${n(y(value))}" r="4" fill="${color}" stroke="${pen.theme.surface}" stroke-width="2"/>`)
    // On the side the line does not come from, if there is room.
    const below = (s.values.slice(0, last).findLast((v) => v !== null) ?? value) > value && y(value) + pen.size * 1.8 < to
    write(pen, Math.min(x(last), width - widthOf(chartValue(value, spec.unit), pen.size) / 2), y(value) + pen.size * (below ? 1.6 : -0.9), chartValue(value, spec.unit), { anchor: 'middle', color: pen.theme.text, bold: true })
  }
}

/** The chart as an SVG text: vector, no script, every text escaped. */
export function chartSvg(spec: ChartSpec, theme: ChartTheme = paperTheme): string {
  const width = spec.width ?? 507
  const pen: Pen = { theme, size: spec.fontSize ?? 8, parts: [] }
  const top = legend(pen, spec)
  let height = spec.height ?? 150
  if (spec.kind === 'bars') height = rows(pen, spec, width, top)
  else plot(pen, spec, width, height, top)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(width)} ${n(height)}" width="${n(width)}" height="${n(height)}">${pen.parts.join('')}</svg>`
}
