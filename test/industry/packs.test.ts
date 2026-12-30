import { describe, expect, test } from 'bun:test'
import { refineBwa } from '../../src/core/industry/bwa.ts'
import { packs, suggested } from '../../src/core/industry/packs.ts'
import { schemeProblems, schemeRemarks } from '../../src/core/reports/scheme.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { getChart, standardChart } from '../../src/server/modules/ledger/chart.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const w = await world()
const { db, call } = w

describe('Pakete', () => {
  test('Konten liegen in freien Bereichen, kein Paket nimmt einem anderen eine Nummer weg', () => {
    for (const chart of ['skr03', 'skr04'] as const) {
      const standard = new Set(standardChart(chart).map((a) => a.nr))
      const all = packs.flatMap((p) => p.accounts?.[chart] ?? [])
      expect(all.filter((a) => standard.has(a.nr)).map((a) => a.nr)).toEqual([])
      expect(all.filter((a) => !/^\d{4}$/.test(a.nr) || !/^(5|6|8)/.test(a.nr)).map((a) => a.nr)).toEqual([])
      expect(new Set(all.map((a) => a.nr)).size).toBe(all.length)
    }
  })
  test('jede Grenze nennt Gesetz, Quelle und Lesedatum, Werte stehen nach Datum', () => {
    for (const p of packs) {
      for (const r of p.rates ?? []) {
        expect([p.id, r.key, Boolean(r.law && r.source && /^\d{4}-\d\d-\d\d$/.test(r.checked) && r.values.length)]).toEqual([p.id, r.key, true])
        expect(r.values.map((v) => v.from)).toEqual(r.values.map((v) => v.from).toSorted())
      }
    }
  })
  test('jede BWA geht auf wie die Standard-BWA', () => {
    for (const p of packs) {
      for (const b of p.bwa ?? []) expect([b.key, schemeProblems(refineBwa(b.detail)), schemeRemarks(refineBwa(b.detail))]).toEqual([b.key, [], []])
    }
  })
  test('Vorschlag aus Rechtsform und Branche', () => {
    expect(suggested({ name: 'TSV Kochertal', legalForm: 'verein', industry: null })).toEqual(['nonprofit'])
    expect(suggested({ name: 'Müller', legalForm: 'einzelunternehmen', industry: 'Restaurant' })).toEqual(['hotel'])
    expect(suggested({ name: 'Nordlicht', legalForm: 'ug', industry: 'Softwareentwicklung' })).toEqual([])
  })
})

describe('Einschalten', () => {
  const setup = (chart: 'skr03' | 'skr04', accountLength = 4) => testClient(db, { chart, accountLength })
  test('legt Konten in der Länge des Mandanten an; ein zweites Mal ändert nichts', async () => {
    const c = setup('skr04', 6)
    const first = await call('industry.activatePack', { clientId: c.id, pack: 'hotel' })
    expect(first.added).toBeGreaterThan(20)
    expect(getChart(db, c).get('845000')?.auto).toBe('UST7')
    expect((await call('industry.activatePack', { clientId: c.id, pack: 'hotel' })).added).toBe(0)
  })
  test('ein eigenes Konto auf derselben Nummer bleibt und wird gemeldet', async () => {
    const c = setup('skr03')
    await call('ledger.saveAccount', { clientId: c.id, nr: '5900', name: 'Mein Konto', basedOn: '8400' })
    const r = await call('industry.activatePack', { clientId: c.id, pack: 'hotel' })
    expect(r.kept.map((k: any) => k.nr)).toEqual(['5900'])
    expect(getChart(db, c).get('5900')?.name).toBe('Mein Konto')
  })
  test('Ausschalten nimmt unbenutzte Konten heraus und lässt bebuchte stehen', async () => {
    const c = setup('skr03')
    await call('industry.activatePack', { clientId: c.id, pack: 'hotel' })
    post(db, c.id, [{ date: '2026-02-03', amount: 107_00, side: 'S', account: '1200', contra: '5900' }])
    await call('industry.deactivatePack', { clientId: c.id, pack: 'hotel' })
    expect(getChart(db, c).get('5900')?.name).toBe('Erlöse Übernachtung 7 %')
    expect(getChart(db, c).get('5901')).toBeUndefined()
  })
  test('die BWA zeigt die Zeilen der Branche, das Ergebnis bleibt', async () => {
    const c = setup('skr03')
    const fy = fiscalYearAt(db, c.id, '2026-01-01')!
    await call('industry.activatePack', { clientId: c.id, pack: 'hotel' })
    post(db, c.id, [{ date: '2026-02-03', amount: 107_00, side: 'S', account: '1200', contra: '5900' }, { date: '2026-02-03', amount: 119_00, side: 'S', account: '1200', contra: '8400' }])
    const mine = await call('reports.bwa', { clientId: c.id, fiscalYearId: fy.id, month: '2026-02' })
    const plain = await call('reports.bwa', { clientId: c.id, fiscalYearId: fy.id, month: '2026-02', scheme: 'standard' })
    const month = (b: any, id: string) => b.rows.find((r: any) => r.id === id)?.month
    expect(mine.scheme).toEqual({ key: 'hotel', name: 'Gastronomie' })
    expect([month(mine, 'umsatz'), month(mine, 'umsatz_lodging'), month(mine, 'umsatz_drinks')]).toEqual([200_00, 100_00, 100_00])
    expect(month(mine, 'vorl_ergebnis')).toBe(month(plain, 'vorl_ergebnis'))
    await call('industry.deactivatePack', { clientId: c.id, pack: 'hotel' })
    expect((await call('reports.bwa', { clientId: c.id, fiscalYearId: fy.id, month: '2026-02' })).scheme.key).toBe('standard')
  })
  test('fremde Mandanten und unbekannte Pakete werden abgelehnt', async () => {
    await expect(call('industry.activatePack', { clientId: 999_999, pack: 'hotel' })).rejects.toThrow()
    await expect(call('industry.activatePack', { clientId: setup('skr03').id, pack: 'bank' })).rejects.toThrow()
  })
})
