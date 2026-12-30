import { expect, test } from 'bun:test'
import { type ChartSpec, chartSvg, scaleOf } from '../../src/core/reports/chart.ts'
import { chart, chartRow } from '../../src/server/charts.ts'
import { renderPdf } from '../../src/server/pdf.ts'

const bars = (svg: string) => [...svg.matchAll(/<path class="bar" data-v="(-?\d+)" data-y="([\d.]+)" data-h="([\d.]+)"/g)].map((m) => ({ v: Number(m[1]), y: Number(m[2]), h: Number(m[3]) }))
const columns: ChartSpec = { kind: 'columns', labels: ['Jan', 'Feb', 'Mär'], series: [{ label: '2026', values: [100_000, 200_000, null] }, { label: '2025', values: [50_000, -100_000, 25_000], tone: 'compare' }] }

test('the axis has clean steps, holds every value and always the zero', () => {
  expect(scaleOf([100_000, 200_000, -100_000])).toEqual([-100_000, 0, 100_000, 200_000])
  expect(scaleOf([7_574_521])).toEqual([0, 2_000_000, 4_000_000, 6_000_000, 8_000_000])
  expect(scaleOf([])).toEqual([0, 1])
  expect(scaleOf([0, 0])).toEqual([0, 1])
  expect(scaleOf([-500])[0]).toBeLessThanOrEqual(-500)
})

test('bars are as long as their values; a missing month has none, a loss hangs below zero', () => {
  const found = bars(chartSvg(columns))
  expect(found.map((b) => b.v)).toEqual([100_000, 50_000, 200_000, -100_000, 25_000])
  const per = found[0]!.h / 100_000
  for (const b of found) expect(b.h).toBeCloseTo(Math.abs(b.v) * per, 0)
  const zero = found[0]!.y + found[0]!.h
  expect(found[3]!.y).toBeCloseTo(zero, 1)
  expect(found[2]!.y + found[2]!.h).toBeCloseTo(zero, 1)
})

test('lines stop where a month is missing, a limit carries its name', () => {
  const svg = chartSvg({ kind: 'line', labels: ['1', '2', '3', '4', '5'], series: [{ label: 'Bank', values: [1, 2, null, 4, 5] }], limit: { value: 3, label: 'Grenze' } })
  expect(svg.match(/class="line"/g)).toHaveLength(2)
  expect(svg).toContain('stroke-dasharray')
  expect(svg).toContain('Grenze')
})

test('names of clients and accounts cannot break out of the picture', () => {
  const svg = chartSvg({ kind: 'bars', labels: ['Müller & Söhne <script>"'], series: [{ label: '"><script>', values: [100] }] })
  expect(svg).not.toContain('<script>')
  expect(svg).toContain('Müller &amp; Söhne')
})

test('ranked bars print every value beside the bar', () => {
  const svg = chartSvg({ kind: 'bars', labels: ['Personal', 'Miete'], series: [{ label: 'Anteil', values: [36.8, 7.5] }], unit: 'percent' })
  expect(svg).toContain('36,8 %')
  expect(svg).toContain('7,5 %')
})

test('pdfmake draws every kind, alone and side by side', async () => {
  const line: ChartSpec = { kind: 'line', labels: ['Jan', 'Feb'], series: [{ label: 'Bank', values: [100, -50] }] }
  const pdf = await renderPdf({ content: [chart({ title: 'Umsatz', ...columns }), chartRow([{ title: 'Bank', ...line }, { title: 'Kosten', kind: 'bars', labels: ['Personal'], series: [{ label: 'Kosten', values: [100] }] }])] })
  expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-')
  expect(pdf.length).toBeGreaterThan(5_000)
})
