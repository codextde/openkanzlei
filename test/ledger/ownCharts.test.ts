import { expect, test } from 'bun:test'
import { matcher } from '../../src/core/ledger/chartMatch.ts'
import { readChart } from '../../src/core/ledger/chartTable.ts'
import { readWorkbook } from '../../src/core/xlsxRead.ts'
import type { Client } from '../../src/server/module.ts'
import { places } from '../../src/server/modules/ledger/accounts.ts'
import { getChart, standardChart } from '../../src/server/modules/ledger/chart.ts'
import { assignChart, chartAccounts, chartGaps, chartLines, copyChart, createChart, exportRows, importChart, removeChart, removeChartAccount, saveChartAccount } from '../../src/server/modules/ledger/ownCharts.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { balances, post } from '../../src/server/modules/ledger/service.ts'
import { getClient } from '../../src/server/access.ts'
import { xlsx } from '../../src/server/xlsx.ts'
import { testClient, world } from '../helpers.ts'

const { db, call, fetch: request } = await world()
const state = (id: number) => Object.fromEntries([...balances(db, id, fiscalYearAt(db, id, '2026-06-01')!)].flatMap(([k, v]) => (v.balance ? [[k, v.balance]] : [])))
const line = (nr: string, like: string | null, name = `Konto ${nr}`, more: object = {}) => ({ nr, name, like, main: false, guess: false, props: {}, ...more })

/** SKR03 with other numbers: every number is used, but means something else. */
const turn = (nr: string) => `${(Number(nr[0]) + 1) % 10}${(Number(nr[1]) + 3) % 10}${nr.slice(2)}`
const back = new Map(standardChart('skr03').map((a) => [turn(a.nr), a.nr]))
const turned = createChart(db, { name: 'Gedreht', base: 'skr03', length: 4, lines: standardChart('skr03').map((a) => line(turn(a.nr), a.nr, a.name)) }, null)
const fresh = (overrides = {}): Client => testClient(db, overrides)
const withChart = (chartId: number, overrides = {}): Client => {
  const c = fresh(overrides)
  assignChart(db, c, chartId)
  return getClient(db, c.id)
}

test('the same business in a chart with other numbers gives the same books, returns and reports', async () => {
  const numbers = (c: Client) => (nr: string) => (c.id === own.id && nr.length === 4 ? turn(nr) : nr)
  const usual = fresh({ vatMethod: 'ist' })
  const own = withChart(turned, { vatMethod: 'ist' })
  const year = (c: Client) => fiscalYearAt(db, c.id, '2026-06-01')!.id
  const read = async (c: Client) => {
    const n = numbers(c)
    const e = (date: string, amount: number, side: 'S' | 'H', account: string, contra: string, more = {}) => ({ date, amount, side, account: n(account), contra: n(contra), ...more })
    await call('ledger.post', { clientId: c.id, entries: [
      e('2026-01-02', 5_000_000, 'S', '1200', '0800', { phase: 'open' }),
      e('2026-02-03', 1_190_000, 'S', '10001', '8400', { doc1: 'R1' }),
      e('2026-02-04', 107_000, 'S', '10002', '8300', { doc1: 'R2' }),
      e('2026-02-10', 119_000, 'H', '70001', '3200', { taxKey: '9', doc1: 'E1' }),
      e('2026-02-11', 100_000, 'H', '70002', '4806', { taxKey: '506', doc1: 'E2' }),
      e('2026-02-12', 23_800, 'H', '1200', '4650', { taxKey: '9' }),
      e('2026-02-20', 1_166_200, 'S', '1200', '10001', { doc1: 'R1', discount: 23_800 }),
      e('2026-02-21', 116_620, 'S', '70001', '1200', { doc1: 'E1', discount: 2_380 }),
      e('2026-02-25', 300_000, 'H', '1200', '4100'),
    ] })
    const clientId = c.id
    const fiscalYearId = year(c)
    return {
      balances: state(c.id),
      vat: await call('vat.period', { clientId, period: '2026-02' }),
      bwa: await call('reports.bwa', { clientId, fiscalYearId, month: '2026-02' }),
      trial: await call('reports.trial', { clientId, fiscalYearId, month: null }),
      statement: await call('reports.statement', { clientId, fiscalYearId }),
      eur: await call('reports.eur', { clientId, fiscalYearId }),
      items: await call('opos.items', { clientId }),
      ratios: await call('reports.ratios', { clientId, fiscalYearId }),
    }
  }
  const sorted = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(sorted).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([k]) => !/^(id|entryId|clientId|fiscalYearId|createdAt|partnerId|itemId)$/.test(k)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]))
    : value
  const a = await read(usual)
  const text = JSON.stringify(await read(own))
  const b = JSON.parse(text.replace(/"(\d{4})(?=["\s])/g, (all, nr: string) => (back.has(nr) ? `"${back.get(nr)}` : all)))
  expect(a.balances['1776']).toBe(-186_200)
  for (const part of Object.keys(a)) expect({ [part]: sorted(b[part]) }).toEqual({ [part]: sorted(a[part as keyof typeof a]) })
})

test('a small chart: the program adds what it needs under free numbers, people see only their own accounts', async () => {
  const id = createChart(db, { name: 'Klein', base: 'skr03', length: 4, lines: [line('1000', '1200', 'Bank'), line('4000', '4980', 'Kosten'), line('8000', '8400', 'Umsatz'), line('8001', '8400', 'Umsatz Laden', { main: true })] }, null)
  const c = withChart(id)
  const chart = getChart(db, c)
  expect(chart.std('8400')).toBe('8001')
  expect(chart.std('1776')).toBe('1776')
  expect(chart.own).toEqual({ id, name: 'Klein' })
  await call('ledger.post', { clientId: c.id, entries: [{ date: '2026-03-01', amount: 11900, side: 'S', account: '1000', contra: '8000' }] })
  expect(state(c.id)).toEqual({ '1000': 11900, '8000': -10000, '1776': -1900 })
  const list = (await call<{ nr: string }[]>('ledger.accounts', { clientId: c.id })).map((a) => a.nr)
  expect(list).toEqual(['1000', '1776', '4000', '8000', '8001'])
  expect(call('ledger.post', { clientId: c.id, entries: [{ date: '2026-03-01', amount: 100, side: 'S', account: '4980', contra: '1000' }] })).rejects.toThrow('4980')
})

test('work without an account is named before the chart can be used', () => {
  const id = createChart(db, { name: 'Lücke', base: 'skr03', length: 4, lines: [line('1776', '4980', 'Reinigung'), line('1200', '1200', 'Bank'), line('4711', null, 'Rätsel')] }, null)
  expect(chartGaps(db, id)).toEqual([{ nr: '1776', name: 'Umsatzsteuer 19 %' }])
  const c = fresh()
  expect(() => assignChart(db, c, id)).toThrow('4711')
  saveChartAccount(db, id, line('4711', null, 'Rätsel', { props: { kind: 'expense', bwa: 'sonstige', hgb: 'guv.8' } }))
  expect(() => assignChart(db, c, id)).toThrow('Umsatzsteuer 19 % (SKR03 1776)')
  saveChartAccount(db, id, line('1777', '1776', 'USt 19'))
  assignChart(db, c, id)
  post(db, c.id, [{ date: '2026-03-01', amount: 11900, side: 'S', account: '1200', contra: '8400' }, { date: '2026-03-02', amount: 500, side: 'S', account: '4711', contra: '1200' }])
  expect(state(c.id)).toEqual({ '1200': 11400, '8400': -10000, '1777': -1900, '4711': 500 })
})

test('booked accounts keep their meaning', () => {
  const id = copyChart(db, 'Eigene Kopie', { from: 'standard', base: 'skr03' }, null)
  const booked = fresh()
  post(db, booked.id, [{ date: '2026-03-01', amount: 11900, side: 'S', account: '1200', contra: '8400' }])
  // Same numbers, so a client with postings can change over; a chart that gives them another meaning is refused.
  assignChart(db, booked, id)
  expect(getChart(db, booked).own?.id).toBe(id)
  expect(() => assignChart(db, booked, turned)).toThrow('1200')
  expect(getChart(db, booked).own?.id).toBe(id)
  saveChartAccount(db, id, line('8400', '8400', 'Erlöse Werkstatt'))
  expect(getChart(db, booked).get('8400')!.name).toBe('Erlöse Werkstatt')
  expect(() => saveChartAccount(db, id, line('8400', '8300', 'Erlöse 7 %'))).toThrow('8400')
  expect(() => removeChartAccount(db, id, '1776')).toThrow('1776')
  expect(() => saveChartAccount(db, id, line('1799', '1776', 'Andere USt', { main: true }))).toThrow('1776')
  expect(chartLines(db, id).some((l) => l.nr === '1799')).toBe(false)
  removeChartAccount(db, id, '4980')
  expect(getChart(db, booked).get('4980')!.filled).toBe(true)
  expect(() => removeChart(db, id)).toThrow('Test GmbH')
  assignChart(db, booked, null)
  expect(getChart(db, booked).get('8400')!.name).toBe('Erlöse 19 % USt')
  removeChart(db, id)
})

test('length and base follow the chart until something is booked', () => {
  const six = createChart(db, { name: 'Sechs', base: 'skr04', length: 6, lines: [line('180000', '1800', 'Bank'), line('440010', '4400', 'Erlöse')] }, null)
  const c = withChart(six)
  expect(c).toMatchObject({ chart: 'skr04', accountLength: 6 })
  post(db, c.id, [{ date: '2026-03-01', amount: 11900, side: 'S', account: '180000', contra: '440010' }])
  expect(state(c.id)).toEqual({ '180000': 11900, '440010': -10000, '380600': -1900 })
  const old = fresh()
  post(db, old.id, [{ date: '2026-03-01', amount: 100, side: 'S', account: '1200', contra: '8400' }])
  expect(() => assignChart(db, old, six)).toThrow('SKR04')
})

test('names find their standard account; rates decide', () => {
  const match = matcher(standardChart('skr03'))
  expect(match('8400', 'Erlöse 19 % USt')).toEqual({ nr: '8400', sure: true })
  expect(match('5001', 'Bewirtungskosten')?.nr).toBe('4650')
  expect(match('2000', 'Umsatzst. 7 %')?.nr).toBe('1771')
  expect(match('2001', 'Umsatzsteuer 19%')?.nr).toBe('1776')
  expect(match('6200', 'Abschreibungen auf Sachanlagen')?.nr).toBe('4830')
  expect(match('9999', 'Quastenflosser')).toBeNull()
})

test('a chart from a table: headings in any order, lost zeros, own words for tax and kind', () => {
  const read = readChart([
    ['Kontenrahmen Musterverband'], [],
    ['Bezeichnung', 'Konto', 'Steuer', 'Art', 'Wie Konto', 'BWA'],
    ['Kasse', '27', '', '', '1000', ''],
    ['Eintritt', '4100', '7 %', 'Ertrag', '', 'umsatz'],
    ['Druckkosten', '6100', '19 %', 'Aufwand', '', 'sonstige'],
    ['Quastenflosser', '6200', '', '', '', ''],
    ['Zauber', '6300', '23 %', 'Aufwand', '', 'spass'],
    ['Muster, Eva', '10001', '', '', '', ''],
  ], standardChart('skr03'), places)!
  expect(read.length).toBe(4)
  expect(read.lines).toEqual([
    { nr: '0027', name: 'Kasse', like: '1000', main: false, guess: false, props: {} },
    { nr: '4100', name: 'Eintritt', like: null, main: false, guess: false, props: { kind: 'revenue', auto: 'UST7', bwa: 'umsatz' } },
    { nr: '6100', name: 'Druckkosten', like: null, main: false, guess: false, props: { kind: 'expense', auto: 'VST19', bwa: 'sonstige' } },
    { nr: '6200', name: 'Quastenflosser', like: null, main: false, guess: false, props: {} },
    { nr: '6300', name: 'Zauber', like: null, main: false, guess: false, props: { kind: 'expense' } },
  ])
  expect(read.problems).toEqual(['Zeile 8, Konto 6300: Die Steuer „23 %“ ist unbekannt.', 'Zeile 8, Konto 6300: Die Position „spass“ gibt es nicht.', 'Ein Konto hat mehr als 4 Stellen, also Debitoren oder Kreditoren. Diese kommen über Adressen.'])
  expect(readChart([['Guten', 'Tag']], standardChart('skr03'), places)).toBeNull()
})

test('Excel there and back leaves the chart as it was', () => {
  const id = copyChart(db, 'Hin', { from: 'standard', base: 'skr04' }, null)
  saveChartAccount(db, id, line('4405', '4400', 'Erlöse & „Zubehör“ <neu>', { props: { bwa: 'sonst_erloese', auto: null } }))
  saveChartAccount(db, id, line('6805', '6805', 'Telefon', { props: { auto: 'VST19' } }))
  const file = xlsx([{ name: 'Konten', columns: ['Konto', 'Bezeichnung', 'Wie Konto', 'Steuer', 'Art', 'Bilanz und GuV', 'BWA', 'EÜR', 'Bank', 'Kasse', 'Hauptkonto'].map((label) => ({ label })), rows: exportRows(db, id) }])
  const again = importChart(db, 'Zurück', 'skr04', readChart(readWorkbook(file)![0]!.rows, standardChart('skr04'), places), null)
  expect(again.problems).toEqual([])
  expect(chartLines(db, again.id)).toEqual(chartLines(db, id))
})

test('the chart of a client with their own accounts, on request only what they use', async () => {
  const c = fresh()
  await call('ledger.saveAccount', { clientId: c.id, nr: '8405', name: 'Erlöse Online', basedOn: '8400', props: { bwa: 'sonst_erloese' } })
  post(db, c.id, [{ date: '2026-03-01', amount: 11900, side: 'S', account: '1200', contra: '8400' }])
  const id = copyChart(db, 'Vom Mandanten', { from: 'client', client: c, onlyUsed: true }, null)
  expect(chartLines(db, id)).toEqual([line('1200', '1200', 'Bank'), line('1776', '1776', 'Umsatzsteuer 19 %'), line('8400', '8400', 'Erlöse 19 % USt'), line('8405', '8400', 'Erlöse Online', { props: { bwa: 'sonst_erloese' } })])
  expect(chartAccounts(db, id).find((a) => a.nr === '8405')).toMatchObject({ kind: 'revenue', auto: 'UST19', bwa: 'sonst_erloese', likeName: 'Erlöse 19 % USt', open: false })
})

test('templates for all clients stay with their chart', async () => {
  const [standard, own, twin] = [fresh(), withChart(turned), withChart(turned)]
  await call('booking.saveTemplate', { clientId: standard.id, name: 'Porto', firmWide: true, entry: { contra: '4910' } })
  await call('booking.saveTemplate', { clientId: own.id, name: 'Porto', firmWide: true, entry: { contra: turn('4910') } })
  expect((await call('booking.templates', { clientId: twin.id })).map((t: any) => t.entry.contra)).toEqual([turn('4910')])
  expect((await call('booking.templates', { clientId: fresh().id })).map((t: any) => t.entry.contra)).toEqual(['4910'])
})

test('taking over the setup of another client brings its chart along', async () => {
  const own = withChart(turned)
  const next = fresh()
  await call('clients.copySetup', { clientId: next.id, fromId: own.id })
  expect(getChart(db, next).own?.name).toBe('Gedreht')
  const other = withChart(createChart(db, { name: 'Anders', base: 'skr03', length: 4, lines: standardChart('skr03').map((a) => line(a.nr, a.nr, a.name)) }, null))
  expect(call('clients.copySetup', { clientId: other.id, fromId: own.id })).rejects.toThrow('verschiedene Kontenrahmen')
})

test('only staff of the firm sees and changes charts', async () => {
  const c = fresh()
  const { invite } = await call('system.saveUser', { email: 'kundin@test.example', name: 'Kundin', kind: 'client', role: 'client', clients: [{ clientId: c.id, perms: { rewe: 'commit' } }] })
  const accepted = await request('system.acceptInvite', { method: 'POST', headers: { cookie: '', 'content-type': 'application/json' }, body: JSON.stringify({ token: invite, password: 'noch-geheimer-2' }) })
  const cookie = accepted.headers.get('set-cookie')!.split(';')[0]!
  const as = (name: string, input: object) => request(name, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(input) }).then((r) => r.status)
  expect(await as('ledger.clientChart', { clientId: c.id })).toBe(200)
  for (const [name, input] of [['charts', {}], ['chart', { id: turned }], ['removeChart', { id: turned }], ['copyChart', { name: 'Meiner', source: { from: 'standard', base: 'skr03' } }], ['assignChart', { clientId: c.id, chartId: turned }]] as const) expect([name, await as(`ledger.${name}`, input)]).toEqual([name, 403])
})
