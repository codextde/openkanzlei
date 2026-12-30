import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { buildSlides, defaultPlan, type SlidePlan } from '../../src/core/reports/talk.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { talkFacts, talkPdf } from '../../src/server/modules/reports/talk.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch } = await world()
const at = (date: string, account: string, contra: string, amount: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: amount * 100, side: 'S', account, contra, ...extra })
const net = { taxKey: '40' }
const c = testClient(db, { name: 'Muster GmbH', fiscalYearStart: '2024-01-01', tradeTaxRate: 400 })
addFiscalYear(db, c.id, '2025-01-01')
post(db, c.id, [
  at('2024-01-01', '1200', '0800', 25_000), at('2024-05-01', '1200', '8200', 80_000, net), at('2024-05-02', '4120', '1200', 50_000), at('2024-05-03', '4210', '1200', 10_000),
  at('2025-03-01', '1200', '8200', 100_000, net), at('2025-03-02', '4120', '1200', 55_000), at('2025-03-03', '4210', '1200', 12_000), at('2025-04-03', '3200', '1200', 3_000, net), at('2025-06-01', '0410', '1200', 6_000, net),
])
const fy = fiscalYearAt(db, c.id, '2025-06-01')!
const facts = talkFacts(db, c, fy, '2026-05-10')
const slide = (kind: string, plan: SlidePlan[] = defaultPlan()) => buildSlides(plan, facts).find((s) => s.kind === kind)!

test('figures of the year by hand', () => {
  expect(facts).toMatchObject({ client: 'Muster GmbH', year: '2025', before: '2024', until: '2025-12', complete: true, turnover: { now: 10_000_000, before: 8_000_000 }, result: { now: 3_000_000, before: 2_000_000 } })
  // Bank: 25,000 + 80,000 - 60,000 = 45,000; then + 100,000 - 70,000 - 6,000 = 69,000.
  expect(facts.money).toMatchObject({ start: 4_500_000, end: 6_900_000 })
  expect(facts.flow).toEqual({ operating: 3_000_000, investing: -600_000, financing: 0 })
  expect(facts.years.map((y) => [y.name, y.turnover, y.result])).toEqual([['2024', 8_000_000, 2_000_000], ['2025', 10_000_000, 3_000_000]])
})

test('headlines say what happened', () => {
  expect(slide('result').title).toBe('2025 blieben 30.000 € übrig, 10.000 € mehr als 2024')
  expect(slide('revenue').title).toBe('Der Umsatz ist um 25 % gestiegen')
  expect(slide('costs').title).toBe('Größter Posten: Personalkosten mit 55.000 €')
  expect(slide('liquidity').title).toBe('Am Jahresende waren 69.000 € auf Bank und Kasse')
  // § 23 KStG 15 % = 4,500, § 4 SolzG 5.5 % of it = 247.50; § 11 GewStG 3.5 % times 400 % = 4,200.
  expect(slide('tax').figures.map((f) => f.value)).toEqual(['4.748 €', '4.200 €'])
  expect(slide('tax').title).toBe('Auf das Ergebnis entfallen 8.948 € Steuern')
})

test('a year that is still running is named as such', () => {
  addFiscalYear(db, c.id, '2026-01-01')
  post(db, c.id, [at('2026-02-01', '1200', '8200', 5_000, net)])
  const now = talkFacts(db, c, fiscalYearAt(db, c.id, '2026-02-01')!, '2026-04-10')
  expect(now).toMatchObject({ until: '2026-02', complete: false })
  // Two months of 2026 against twelve of 2025 would say "gesunken"; only full years are compared: 80,000 to 100,000.
  const compared = buildSlides(defaultPlan(), now).find((x) => x.kind === 'comparison')!
  expect(compared).toMatchObject({ title: 'Von 2024 bis 2025 ist der Umsatz um 25 % gestiegen', text: '2026 nur bis Februar.' })
  expect(buildSlides(defaultPlan(), now).find((s) => s.kind === 'result')!.title).toBe('Bis Februar 2026 blieben 5.000 € übrig, 5.000 € mehr als 2025')
})

test('one year alone is not compared', () => {
  const alone = { ...facts, years: facts.years.slice(1) }
  expect(buildSlides(defaultPlan(), alone).some((s) => s.kind === 'comparison')).toBe(false)
  expect(buildSlides(defaultPlan(), alone, true).some((s) => s.kind === 'comparison')).toBe(true)
})

test('beside other businesses only with a group', () => {
  expect(facts.others).toBeNull()
  const row = (id: 'staffShare' | 'margin' | 'dso', value: number | null, mid: number) => ({ id, label: id, unit: id === 'dso' ? 'days' as const : 'percent' as const, value, low: null, mid, high: null, count: 6, place: null, verdict: null })
  const seen = buildSlides(defaultPlan(), { ...facts, others: { source: 'Handwerk: 6 Mandanten der Kanzlei, ohne Namen', rows: [row('staffShare', 55, 40), row('margin', 30, 12), row('dso', 20, 30)] } }).find((s) => s.kind === 'industry')!
  // Lower wages and earlier payment are better: margin and days, not the wages.
  expect(seen.title).toBe('2 Kennzahlen besser als die Mitte, 1 schlechter')
  expect(seen.chart).toMatchObject({ unit: 'percent', labels: ['staffShare', 'margin'], series: [{ label: 'Muster GmbH', values: [55, 30] }, { label: 'Mitte der Gruppe', values: [40, 12] }] })
  expect(seen.text).toBe('Handwerk: 6 Mandanten der Kanzlei, ohne Namen')
})

test('order, hidden slides, own headline and own slide', () => {
  const plan: SlidePlan[] = [
    { id: 'x', kind: 'text', hidden: false, title: 'Neue Halle', text: 'Baubeginn im Mai', note: 'Bank ansprechen' },
    { id: 'a', kind: 'revenue', hidden: false, title: 'Ein gutes Jahr', text: '', note: '' }, { id: 'b', kind: 'costs', hidden: true, title: '', text: '', note: '' },
    { id: 'm', kind: 'measures', hidden: false, title: '', text: '', note: '', measures: [{ what: 'Preise prüfen', who: 'Muster', until: '2026-06-30' }, { what: ' ', who: '', until: null }] },
  ]
  const slides = buildSlides(plan, facts)
  expect(slides.map((s) => s.title)).toEqual(['Neue Halle', 'Ein gutes Jahr', 'Was wir uns vornehmen'])
  expect(slides[2]!.measures).toEqual([{ what: 'Preise prüfen', who: 'Muster', until: '2026-06-30' }])
})

test('PDF has one page per shown slide, the notes come only when asked for', async () => {
  const pages = (pdf: Uint8Array) => (new TextDecoder('latin1').decode(pdf).match(/\/Type \/Page\b/g) ?? []).length
  const plan = defaultPlan().map((s) => (s.kind === 'result' ? { ...s, note: 'Erst loben' } : s))
  const count = buildSlides(plan, facts).length
  expect(pages(await talkPdf(db, c, plan, facts))).toBe(count)
  expect(pages(await talkPdf(db, c, plan, facts, true))).toBe(count + 1)
})

test('saved per year, only for the firm, another client is refused', async () => {
  const { plan } = await call('reports.talk', { clientId: c.id, fiscalYearId: fy.id })
  expect(plan.map((s: SlidePlan) => s.kind)).toEqual(['title', 'result', 'revenue', 'costs', 'liquidity', 'tax', 'comparison', 'industry', 'measures'])
  const turned = [plan[1], { ...plan[0], hidden: true }]
  await call('reports.saveTalk', { clientId: c.id, fiscalYearId: fy.id, slides: turned })
  expect((await call('reports.talk', { clientId: c.id, fiscalYearId: fy.id })).plan).toEqual(turned)
  const stranger = testClient(db)
  await expect(call('reports.talk', { clientId: stranger.id, fiscalYearId: fy.id })).rejects.toThrow()
  await expect(call('reports.saveTalk', { clientId: stranger.id, fiscalYearId: fy.id, slides: turned })).rejects.toThrow()
  const { invite } = await call('system.saveUser', { email: 'muster@test.example', name: 'Muster', kind: 'client', role: 'client', clients: [{ clientId: c.id, perms: { rewe: 'write' } }] })
  const accepted = await fetch('system.acceptInvite', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ token: invite, password: 'noch-geheimer-2' }) })
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
  const own = await fetch('reports.talk', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: c.id, fiscalYearId: fy.id }) })
  expect(own.status).toBe(403)
  expect((await fetch(`reports/${c.id}/${fy.id}/talk`, { headers: { cookie } })).status).toBe(403)
  expect((await fetch(`reports/${c.id}/${fy.id}/talk`)).headers.get('content-type')).toBe('application/pdf')
})
