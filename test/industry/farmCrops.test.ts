import { afterAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear, type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { closeChecks } from '../../src/server/modules/closing/close.ts'
import { statementOf, steps } from '../../src/server/modules/closing/workbench.ts'
import { testClient, type World, world } from '../helpers.ts'

setSystemTime(new Date('2027-08-20T09:00:00Z'))
afterAll(() => void setSystemTime())

let w: World
let c: Client
let year: FiscalYear
const call = <T = any>(name: string, input = {}) => w.call<T>(`industry.${name}`, { clientId: c.id, fiscalYearId: year.id, ...input })
const view = () => call('farmCrops')
const settings = { vat: 'flat', optionYear: null, consumers: 50, inputTax: {}, fieldStock: 'waived', books: true, optedOut: false }
const parcel = async (name: string, area: number, use = 'arable', over = {}): Promise<number> =>
  (await call('farmSaveParcel', { parcel: { name, municipality: 'Musterhusen', district: 'Musterhusen', field: '3', parcel: '41/2', area, use, held: 'own', partner: null, rent: null, from: '2020-07-01', until: null, notes: null, ...over } })).id
const crop = (over = {}) => ({ parcelId: null, name: 'Acker', place: null, area: 1, crop: 'Winterweizen', extra: false, sown: null, harvested: null, notes: null, ...over })
const yearAt = (start: string) => fiscalYears(w.db, c.id).find((y) => y.start === start)!

beforeEach(async () => {
  w = await world()
  c = testClient(w.db, { legalForm: 'einzelunternehmen', fiscalYearStart: '2025-07-01' })
  for (const y of [2026, 2027]) addFiscalYear(w.db, c.id, `${y}-07-01`)
  await w.call('industry.activatePack', { clientId: c.id, pack: 'farming' })
  await w.call('industry.farmSaveSettings', { clientId: c.id, settings })
  year = yearAt('2026-07-01')
})

describe('§ 142 Abs. 1 AO: which crops stood on the land the farm works itself', () => {
  test('every plot of the year needs its crop; let land and the yard do not', async () => {
    const field = await parcel('Hofacker', 3.2)
    await parcel('Weide', 4.5, 'grass', { held: 'leased', partner: 'Kirchengemeinde', rent: 380_00 })
    await parcel('Verpachtet', 9, 'arable', { held: 'out' })
    await parcel('Hofstelle', 0.6, 'yard')
    await parcel('Abgegeben', 2, 'arable', { until: '2026-06-30' })
    expect(await view()).toMatchObject({ duty: true, rows: [], open: [{ name: 'Hofacker', place: 'Musterhusen, Flur 3, Flurstück 41/2', area: 3.2 }, { name: 'Weide' }] })
    await call('farmSaveCrop', { crop: crop({ parcelId: field, name: 'Hofacker', area: 3.2 }) })
    expect(await view()).toMatchObject({ open: [{ name: 'Weide' }], rows: [{ name: 'Hofacker', crop: 'Winterweizen', place: 'Musterhusen, Flur 3, Flurstück 41/2' }] })
  })
  test('one plot with two crops, and a crop sown and harvested within the year (BMF 15.12.1981, Tz. 3.3)', async () => {
    const field = await parcel('Hofacker', 3.2)
    await call('farmSaveCrop', { crop: crop({ parcelId: field, name: 'Hofacker', area: 2, crop: 'Winterweizen' }) })
    expect((await view()).off).toMatchObject([{ name: 'Hofacker', area: 3.2, listed: 2 }])
    await call('farmSaveCrop', { crop: crop({ parcelId: field, name: 'Hofacker', area: 1.2, crop: 'Kartoffeln' }) })
    await call('farmSaveCrop', { crop: crop({ parcelId: field, name: 'Hofacker', area: 2, crop: 'Senf', extra: true, sown: '2026-08-05', harvested: '2026-11-10' }) })
    expect(await view()).toMatchObject({ off: [], open: [], total: 3.2, sums: [{ crop: 'Winterweizen', area: 2, extra: 0 }, { crop: 'Kartoffeln', area: 1.2, extra: 0 }, { crop: 'Senf', area: 0, extra: 2 }] })
    await expect(call('farmSaveCrop', { crop: crop({ sown: '2026-09-01', harvested: '2026-08-01' }) })).rejects.toThrow('Ernte')
  })
  test('last year as a start: only plots still there and still open, with their size of today', async () => {
    const [field, gone, grass] = [await parcel('Hofacker', 3.2), await parcel('Pachtacker', 5, 'arable', { held: 'leased', until: '2026-06-30' }), await parcel('Weide', 4.5, 'grass')]
    year = yearAt('2025-07-01')
    for (const [id, name, area, what] of [[field, 'Hofacker', 3, 'Kartoffeln'], [gone, 'Pachtacker', 5, 'Hafer'], [grass, 'Weide', 4.5, 'Grünland']] as const) await call('farmSaveCrop', { crop: crop({ parcelId: id, name, area, crop: what, sown: '2025-09-20' }) })
    await call('farmSaveCrop', { crop: crop({ parcelId: field, name: 'Hofacker', area: 3, crop: 'Senf', extra: true }) })
    year = yearAt('2026-07-01')
    await call('farmSaveCrop', { crop: crop({ parcelId: grass, name: 'Weide', area: 4.5, crop: 'Kleegras' }) })
    expect((await view()).lastYear).toBe(1)
    expect(await call('farmCropsFrom', { source: 'lastYear' })).toEqual({ rows: 1 })
    expect((await view()).rows.map((r: any) => [r.name, r.area, r.crop, r.sown])).toEqual([['Hofacker', 3.2, 'Kartoffeln', null], ['Weide', 4.5, 'Kleegras', null]])
    await expect(call('farmCropsFrom', { source: 'lastYear' })).rejects.toThrow('schon')
  })
  test('grass, vines and wood follow from the use of the plot, arable land is asked for', async () => {
    await parcel('Hofacker', 3.2)
    await parcel('Weide', 4.5, 'grass')
    await parcel('Wäldchen', 2.4, 'forest')
    expect(await call('farmCropsFrom', { source: 'parcels' })).toEqual({ rows: 2 })
    expect((await view()).rows.map((r: any) => [r.name, r.crop])).toEqual([['Wäldchen', 'Forst'], ['Weide', 'Grünland']])
    expect((await view()).open).toMatchObject([{ name: 'Hofacker' }])
  })
  test('nothing of another client, nothing in a closed year', async () => {
    const field = await parcel('Hofacker', 3.2)
    const { id } = await call('farmSaveCrop', { crop: crop({ parcelId: field }) })
    const other = testClient(w.db)
    await w.call('industry.activatePack', { clientId: other.id, pack: 'farming' })
    const theirs = { clientId: other.id, fiscalYearId: fiscalYears(w.db, other.id)[0]!.id }
    await expect(w.call('industry.farmSaveCrop', { ...theirs, crop: crop({ parcelId: field }) })).rejects.toThrow()
    await expect(w.call('industry.farmRemoveCrop', { clientId: other.id, id })).rejects.toThrow('nicht')
    w.db.run("UPDATE fiscalYears SET status = 'closed' WHERE id = ?", [year.id])
    await expect(call('farmRemoveCrop', { id })).rejects.toThrow('abgeschlossen')
    await expect(call('farmSaveCrop', { crop: crop() })).rejects.toThrow('abgeschlossen')
  })
})

describe('§ 142 Abs. 2 und 3 AO, Art. 100 EGAO: the two reliefs', () => {
  test('only for years that begin after 1 September 2026', async () => {
    expect((await view()).reliefPossible).toBe(false)
    await expect(call('farmSaveCropYear', { relief: 'released' })).rejects.toThrow('01.09.2026')
    year = yearAt('2027-07-01')
    expect((await view()).reliefPossible).toBe(true)
  })
  test('a plan for the forest frees the forest, a release of the tax office the whole farm, for this year only', async () => {
    addFiscalYear(w.db, c.id, '2028-07-01')
    year = yearAt('2027-07-01')
    await parcel('Hofacker', 3.2)
    await parcel('Wäldchen', 2.4, 'forest')
    await call('farmSaveCropYear', { relief: 'forest' })
    expect(await view()).toMatchObject({ duty: true, relief: 'forest', open: [{ name: 'Hofacker' }] })
    await call('farmSaveCropYear', { relief: 'released' })
    expect(await view()).toMatchObject({ duty: false, relief: 'released' })
    year = yearAt('2028-07-01')
    expect(await view()).toMatchObject({ duty: true, relief: null })
  })
})

describe('the reminder', () => {
  const checks = async () => (await w.call<any[]>('industry.checks', { clientId: c.id, fiscalYearId: year.id })).filter((x) => x.tab === 'anbauverzeichnis')
  const step = () => { const owner = getClient(w.db, c.id); return steps(w.db, owner, year, statementOf(w.db, year), null).find((s) => s.key === 'ja.anbauverzeichnis') }
  const close = () => closeChecks(w.db, getClient(w.db, c.id), year).find((x) => x.key === 'crops')
  test('only for a farm that has to keep books, after the year is over', async () => {
    const field = await parcel('Hofacker', 3.2)
    expect(await checks()).toMatchObject([{ tone: 'warn', text: expect.stringContaining('Hofacker') }])
    expect(step()).toMatchObject({ law: '§ 142 AO', auto: { ok: false, page: 'branche?paket=farming&ansicht=anbauverzeichnis' } })
    expect(close()).toMatchObject({ state: 'hint' })
    await call('farmSaveCrop', { crop: crop({ parcelId: field, name: 'Hofacker', area: 3.2 }) })
    expect([await checks(), step()!.auto!.ok, close()!.state]).toEqual([[], true, 'ok'])
    year = yearAt('2027-07-01')
    expect(await checks()).toEqual([])
  })
  test('a closed year is left alone: nothing can be entered there any more', async () => {
    await parcel('Hofacker', 3.2)
    expect(await checks()).toHaveLength(1)
    w.db.run("UPDATE fiscalYears SET status = 'closed' WHERE id = ?", [year.id])
    expect(await checks()).toEqual([])
  })
  test('a farm without that duty hears nothing', async () => {
    await call('farmSaveSettings', { settings: { ...settings, books: false } })
    await parcel('Hofacker', 3.2)
    expect([await checks(), step(), close(), (await view()).duty]).toEqual([[], undefined, undefined, false])
  })
  test('a list that was started before gets the step as well, once', async () => {
    await call('farmSaveSettings', { settings: { ...settings, books: false } })
    expect(step()).toBeUndefined()
    await call('farmSaveSettings', { settings })
    expect(step()).toBeDefined()
    step()
    expect(w.db.value("SELECT COUNT(*) FROM closingSteps WHERE fiscalYearId = ? AND key = 'ja.anbauverzeichnis'", [year.id])).toBe(1)
  })
})

test('the record as PDF, Excel and CSV', async () => {
  const field = await parcel('Hofacker', 3.25)
  await call('farmSaveCrop', { crop: crop({ parcelId: field, name: 'Hofacker', area: 3.25, sown: '2026-10-05', harvested: '2027-08-01' }) })
  const file = (format: string) => w.fetch(`industry/farming/${c.id}/anbauverzeichnis?fy=${year.id}&format=${format}`)
  const csv = await (await file('csv')).text()
  expect(csv).toContain('"Hofacker";"Musterhusen, Flur 3, Flurstück 41/2";"3,25";"Winterweizen"')
  expect(csv).toContain('"05.10.2026";"01.08.2027"')
  expect((await file('pdf')).headers.get('content-type')).toBe('application/pdf')
  expect((await file('xlsx')).status).toBe(200)
})
