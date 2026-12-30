import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { type Contract, partKeys, planProblem, receivable, shares, stagesOf, securityFor, usualPlan } from '../../src/core/industry/developer/plan.ts'
import { inputTax } from '../../src/core/industry/developer/vat.ts'
import { sum } from '../../src/core/money.ts'
import { getClient } from '../../src/server/access.ts'
import { cancelInvoice, finalize } from '../../src/server/modules/invoicing/finish.ts'
import { commitBatch, post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { vatOf } from '../../src/server/modules/vat/service.ts'
import { testClient, world } from '../helpers.ts'

const date = '2026-05-04'
const flat: Contract = { price: 500_000_00, leasehold: false, missing: [] }

describe('Zahlungsplan nach § 3 Abs. 2 MaBV', () => {
  test('30 % und vom Rest 40, 8, 3, 3, 3, 10, 6, 3, 4, 12, 3 und 5 %', () => {
    // 30 % of 500,000 are 150,000; of the other 350,000: 40 % are 140,000, 8 % 28,000 and so on.
    expect([...shares(flat, date).values()]).toEqual([150_000_00, 140_000_00, 28_000_00, 10_500_00, 10_500_00, 10_500_00, 35_000_00, 21_000_00, 10_500_00, 14_000_00, 42_000_00, 10_500_00, 17_500_00])
    expect(sum(shares({ ...flat, price: 333_333_33 }, date).values())).toBe(333_333_33)
  })
  test('Erbbaurecht: 20 % zuerst, der Rest von 80 %', () => {
    const s = shares({ ...flat, leasehold: true }, date)
    expect([s.get('start'), s.get('shell')]).toEqual([100_000_00, 160_000_00])
  })
  test('fällt ein Gewerk weg, verteilt sich sein Anteil auf die anderen', () => {
    // Without the façade the other shares of the rest are 97: 40/97 of 350,000 for the shell.
    const s = shares({ ...flat, missing: ['facade'] }, date)
    expect(s.has('facade')).toBe(false)
    expect(Math.abs(s.get('shell')! - Math.round((350_000_00 * 40) / 97))).toBeLessThanOrEqual(1)
    expect(sum(s.values())).toBe(500_000_00)
  })
  test('üblicher Plan: sieben Raten von 30, 28, 11,9, 7, 6,3, 11,2 und 5,6 %', () => {
    const stages = stagesOf(flat, usualPlan([]), { security: 0, progress: {}, date })
    expect(stages.map((s) => s.percent)).toEqual([30, 28, 11.9, 7, 6.3, 11.2, 5.6])
    expect(planProblem(usualPlan([]), [], date)).toBeNull()
    expect(planProblem(usualPlan(['tiles', 'facade']), ['tiles', 'facade'], date)).toBeNull()
  })
  test('höchstens sieben Raten, jeder Abschnitt genau einmal', () => {
    expect(planProblem(partKeys.map((p) => [p]), [], date)).toContain('Mehr als 7 Raten')
    expect(planProblem([['start'], ['shell', 'shell']], [], date)).toContain('zwei Raten')
    expect(planProblem([['start']], [], date)).toContain('Rohbau')
    expect(planProblem([...usualPlan(['facade']).slice(0, 6), ['facade', 'done']], ['facade'], date)).toContain('kommt bei diesem Bauvorhaben nicht vor')
  })
  test('§ 650m Abs. 2 BGB: 5 % vom ganzen Preis bleiben bei der ersten Rate stehen, nur bei Verbrauchern', () => {
    expect([securityFor(500_000_00, true, date), securityFor(500_000_00, false, date)]).toEqual([25_000_00, 0])
    const [first, second] = stagesOf(flat, usualPlan([]), { security: 25_000_00, progress: {}, date })
    expect([first!.amount, first!.kept, second!.kept]).toEqual([150_000_00, 25_000_00, 0])
  })
})

describe('Sicherheit bei einem höheren Preis (§ 650m Abs. 2 Satz 2 BGB)', () => {
  test('erst über 10 % Erhöhung: 5 % des zusätzlichen Betrags', () => {
    // 5 % of 500,000 are 25,000. 50,000 more are exactly 10 %, 60,000 are 12 %: 5 % of 60,000 are 3,000.
    expect([securityFor(500_000_00, true, date, 50_000_00), securityFor(500_000_00, true, date, 60_000_00), securityFor(500_000_00, false, date, 60_000_00)]).toEqual([25_000_00, 28_000_00, 0])
    expect(securityFor(500_000_00, true, date, -80_000_00)).toBe(25_000_00)
  })
  test('die nächste Rate holt den Anteil der früheren nach und trägt die weitere Sicherheit', () => {
    const plan = usualPlan([])
    const paid = { amount: 150_000_00, kept: 25_000_00 }
    const list = stagesOf(flat, plan, { security: 28_000_00, extra: 60_000_00, billed: [paid], progress: { start: '2026-02-01', shell: '2026-04-01' }, date })
    // Of 560,000: 30 % are 168,000, so 18,000 behind; 28 % are 156,800.
    expect(list.slice(0, 3).map((s) => [s.amount, s.target, s.kept])).toEqual([[150_000_00, 168_000_00, 25_000_00], [174_800_00, 156_800_00, 3_000_00], [66_640_00, 66_640_00, 0]])
    expect(sum(list.map((s) => s.amount))).toBe(560_000_00)
    const dates = { notaryOn: '2026-01-10', noticeOn: '2026-01-10', releaseOn: '2026-01-10', permitOn: '2026-01-10' }
    expect(receivable({ stages: list, price: 560_000_00, dates, guaranteed: false, day: '2026-05-01' }).amount).toBe(296_800_00)
  })
  test('eine Senkung nach der ersten Rate kürzt die nächsten', () => {
    const list = stagesOf({ ...flat, price: 100_000_00 }, usualPlan([]), { security: 0, extra: -10_000_00, billed: [{ amount: 30_000_00, kept: 0 }], progress: {}, date })
    // 30 % of 90,000 are 27,000: 3,000 too much so far, 28 % are 25,200.
    expect([list[1]!.amount, sum(list.map((s) => s.amount))]).toEqual([22_200_00, 90_000_00])
  })
})

describe('Geld der Erwerber', () => {
  const dates = { notaryOn: '2026-01-10', noticeOn: '2026-02-01', releaseOn: '2026-02-01', permitOn: '2025-11-01' }
  const stages = stagesOf(flat, usualPlan([]), { security: 25_000_00, progress: { start: '2026-02-10', shell: '2026-06-30', roof: '2026-08-01' }, date })
  test('erlaubt ist der erreichte Bautenstand, ohne die Sicherheit; vorher und ohne Vormerkung nichts (§ 3 Abs. 1 MaBV)', () => {
    const at = (day: string, change: Partial<Parameters<typeof receivable>[0]> = {}) => receivable({ stages, price: flat.price, dates, guaranteed: false, day, ...change })
    expect(at('2026-02-09').amount).toBe(0)
    expect(at('2026-03-01').amount).toBe(125_000_00)
    // The roof alone does not complete the third instalment.
    expect(at('2026-08-15').amount).toBe(265_000_00)
    expect(at('2026-08-15', { dates: { ...dates, noticeOn: null } })).toEqual({ amount: 0, missing: ['noticeOn'] })
    expect(at('2026-01-01', { guaranteed: true })).toEqual({ amount: 500_000_00, missing: [] })
  })
  test('nach vollständiger Fertigstellung auch die Sicherheit', () => {
    const progress = Object.fromEntries(partKeys.map((p) => [p, '2026-10-01']))
    const all = stagesOf(flat, usualPlan([]), { security: 25_000_00, progress, date })
    expect(receivable({ stages: all, price: flat.price, dates, guaranteed: false, day: '2026-10-01' }).amount).toBe(500_000_00)
  })
})

describe('Vorsteuer (§ 15a Abs. 2 UStG)', () => {
  const unit = (id: number, planned: 'exempt' | 'option', sold = planned) => ({ id, share: 100, planned, sold })
  test('wie geplant verkauft: nichts zu berichtigen', () => {
    expect(inputTax([unit(1, 'exempt'), unit(2, 'option')], { deducted: 38_000_00, open: 38_000_00 }, date).map((r) => [r.total, r.deducted, r.correction])).toEqual([[38_000_00, 0, 0], [38_000_00, 38_000_00, 0]])
  })
  test('mit Option geplant, steuerfrei verkauft: alles zurück; umgekehrt kommt alles dazu', () => {
    expect(inputTax([unit(1, 'option', 'exempt'), unit(2, 'exempt', 'option')], { deducted: 38_000_00, open: 38_000_00 }, date).map((r) => [r.correction, r.annual])).toEqual([[-38_000_00, false], [38_000_00, false]])
  })
  test('abgezogen, obwohl alles steuerfrei verkauft werden sollte: der Abzug war falsch (§ 15 Abs. 2 Nr. 1 UStG)', () => {
    expect(inputTax([unit(1, 'exempt'), unit(2, 'exempt')], { deducted: 10_000_00, open: 0 }, date).map((r) => [r.correction, r.wrong])).toEqual([[0, 5_000_00], [0, 5_000_00]])
  })
  test('§ 44 UStDV: bis 1.000 € Vorsteuer keine Berichtigung, bis 6.000 € erst in der Jahreserklärung', () => {
    expect(inputTax([unit(1, 'option', 'exempt')], { deducted: 1_000_00, open: 0 }, date)[0]!.correction).toBe(0)
    expect(inputTax([unit(1, 'option', 'exempt')], { deducted: 6_000_00, open: 0 }, date)[0]).toMatchObject({ correction: -6_000_00, annual: true })
    expect(inputTax([unit(1, 'option', 'exempt')], { deducted: 6_000_01, open: 0 }, date)[0]).toMatchObject({ annual: false })
  })
})

describe('Bauvorhaben von der ersten Rate bis zur Übergabe', () => {
  beforeAll(() => void setSystemTime(new Date('2026-12-15T10:00:00Z')))
  afterAll(() => void setSystemTime())
  const site = { nr: 'BV-1', name: 'Wohnen am Kocher', street: 'Uferweg 3', zip: '74523', city: 'Schwäbisch Hall', leasehold: false, missing: [], permitOn: '2025-11-01', estimate: 800_000_00, openTax: 0, costBefore: 0, escrow: null, note: null }
  const base = { name: 'Wohnung', share: 100, price: 500_000_00, consumer: true, contractOn: '2026-01-05', notaryOn: '2026-01-20', noticeOn: '2026-01-25', releaseOn: '2026-01-25', guaranteed: false, security: 'kept', planned: 'exempt', sale: 'exempt', handoverOn: null, registeredOn: null }
  async function start(overrides: Parameters<typeof testClient>[1] = {}) {
    const w = await world()
    const db = w.db
    const c = testClient(db, { street: 'Werkstraße 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '28/123/45678', ...overrides })
    const run = <T = { id: number }>(name: string, input: object = {}, clientId = c.id): Promise<T> => w.call(`industry.${name}`, { clientId, ...input })
    await run('activatePack', { pack: 'developer' })
    const buyer = savePartner(db, c, { kind: 'customer', name: 'Familie Ott', vatId: 'DE136695976', street: 'Hofweg 2', zip: '74523', city: 'Schwäbisch Hall' })
    const account = db.value<string>('SELECT account FROM partners WHERE id = ?', [buyer])!
    const siteId = (await run('devSaveSite', site)).id
    const unit = async (more: object) => (await run('devSaveUnit', { ...base, siteId, partnerId: buyer, ...more })).id
    const book = (date: string, account: string, amount: number, more: object = {}) => post(db, c.id, [{ date, amount, side: 'S', account, contra: '1200', text: 'Kosten', cost2: 'BV-1', taxKey: '40', ...more }], {})
    const finish = async (docId: number, date: string) => {
      db.update('salesDocs', docId, { date })
      await finalize(db, getClient(db, c.id), docId, null)
      return db.one<{ number: string; entryIds: string }>('SELECT number, entryIds FROM salesDocs WHERE id = ?', [docId])!
    }
    return { db, c, run, account, siteId, unit, book, finish, fiscalYearId: db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])! }
  }
  type Sites = { units: { id: number; received: number; excess: number; open: string[]; stages: { id: number; amount: number; bill: { state: string; paid: number; doc1: string } }[] }[] }[]

  test('Rate erst nach Bautenstand und Vormerkung, Zahlung wartet als Anzahlung, Gewinn erst mit der Übergabe', async () => {
    const { db, c, run, account, siteId, unit, book, finish, fiscalYearId } = await start()
    const sold = await unit({ nr: '1', noticeOn: null })
    await unit({ nr: '2', partnerId: null, contractOn: null })
    const first = async () => (await run<Sites>('devSites'))[0]!.units[0]!
    const stageId = (await first()).stages[0]!.id
    await expect(run('devDraftStage', { stageId })).rejects.toThrow('Auflassungsvormerkung')
    await unit({ id: sold, nr: '1' })
    await expect(run('devDraftStage', { stageId })).rejects.toThrow('noch nicht fertig')
    await run('devSaveProgress', { id: siteId, progress: { start: '2026-02-02' } })
    const { docId } = await run<{ docId: number }>('devDraftStage', { stageId })
    const { number: doc1 } = await finish(docId, '2026-02-10')
    // 30 % of 500,000 less 5 % security.
    post(db, c.id, [{ date: '2026-02-20', amount: 125_000_00, side: 'S', account: '1200', contra: account, doc1, text: 'Zahlung' }], {})
    expect(await first()).toMatchObject({ received: 125_000_00, excess: 0, stages: [{ bill: { state: 'paid', paid: 125_000_00 } }, {}, {}, {}, {}, {}, {}] })
    expect(db.value<number>("SELECT SUM(credit - debit) FROM postings WHERE clientId = ? AND account = '1710'", [c.id])).toBe(125_000_00)

    book('2026-01-10', '6450', 200_000_00)
    book('2026-03-10', '3400', 300_000_00)
    // Advertising is no cost of production, § 255 Abs. 2 Satz 4 HGB.
    book('2026-03-11', '4600', 9_000_00)
    expect(await run('devStock', { fiscalYearId })).toMatchObject({ value: 500_000_00, provision: 0, selling: 9_000_00 })
    await run('devBookStock', { fiscalYearId })
    await run('devBookStock', { fiscalYearId })
    expect(db.value<number>("SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = '6451'", [c.id])).toBe(500_000_00)

    await unit({ id: sold, nr: '1', handoverOn: '2026-06-30' })
    const final = await run<{ docId: number }>('devDraftFinal', { unitId: sold })
    const { entryIds } = await finish(final.docId, '2026-07-01')
    const total = (nr: string) => db.value<number>(`SELECT SUM(credit - debit) FROM postings WHERE entryId IN (${JSON.parse(entryIds).join(',')}) AND account = ?`, [nr])
    expect([total('8100'), total('1710'), total(account)]).toEqual([500_000_00, -125_000_00, -375_000_00])
    expect(new Set(db.all<{ cost2: string }>('SELECT cost2 FROM costAssignments WHERE clientId = ?', [c.id]).map((a) => a.cost2))).toEqual(new Set(['BV-1']))
    // The half that was handed over leaves the stock with its cost. The estimate of 800,000 leaves 150,000 to come for it.
    expect(await run('devStock', { fiscalYearId })).toMatchObject({ value: 250_000_00, released: 250_000_00, later: 150_000_00 })
    await expect(run('devDraftFinal', { unitId: sold })).rejects.toThrow('schon eine Schlussrechnung')
  })

  test('mehr erhalten als erlaubt: es gehört auf das Sonderkonto und steht in den Hinweisen', async () => {
    const { db, c, run, account, siteId, unit } = await start()
    await unit({ nr: '1' })
    await run('devSaveProgress', { id: siteId, progress: { start: '2026-02-02' } })
    post(db, c.id, [{ date: '2026-02-20', amount: 200_000_00, side: 'S', account: '1200', contra: account, text: 'Zahlung' }], {})
    expect((await run<{ rows: object[] }>('devTrust')).rows[0]).toMatchObject({ received: 200_000_00, allowed: 125_000_00, excess: 75_000_00, missing: 75_000_00, unused: 200_000_00 })
  })

  test('§ 4 MaBV: Sonderkonto und Baukosten kommen aus dem laufenden Jahr, auch wenn es ältere und jüngere gibt', async () => {
    const { db, c, run, account, siteId, unit } = await start({ fiscalYearStart: '2025-01-01' })
    for (const y of [2026, 2027]) addFiscalYear(db, c.id, `${y}-01-01`)
    await unit({ nr: '1' })
    await run('devSaveSite', { ...site, id: siteId, escrow: '1210' })
    await run('devSaveProgress', { id: siteId, progress: { start: '2026-02-02' } })
    post(db, c.id, [{ date: '2026-02-20', amount: 200_000_00, side: 'S', account: '1210', contra: account, text: 'Zahlung' }], {})
    expect((await run<{ rows: object[] }>('devTrust')).rows[0]).toMatchObject({ excess: 75_000_00, escrowBalance: 200_000_00, missing: 0 })
  })

  test('Verlust: erst sinkt der Bestand, eine Rückstellung nur mit Kaufvertrag und nur in der Handelsbilanz', async () => {
    const { db, c, run, siteId, unit, book, fiscalYearId } = await start()
    await run('devSaveSite', { ...site, id: siteId, estimate: 1_300_000_00 })
    await unit({ nr: '1' })
    await unit({ nr: '2', partnerId: null, contractOn: null })
    book('2026-03-10', '3400', 200_000_00)
    // Each half costs 650,000 and brings 500,000: 150,000 loss, 100,000 of it on the stock.
    expect((await run<{ rows: object[] }>('devStock', { fiscalYearId })).rows).toMatchObject([{ loss: 150_000_00, value: 0, provision: 50_000_00 }, { loss: 150_000_00, value: 0, provision: 0 }])
    await run('devBookStock', { fiscalYearId })
    expect(db.all("SELECT book, SUM(credit) AS amount FROM postings WHERE clientId = ? AND account = '6454' GROUP BY book", [c.id])).toEqual([{ book: 'hgb', amount: 50_000_00 }])
  })

  test('mit Option geplant, steuerfrei übergeben: Vorsteuer geht einmal zurück, Kennzahl 64', async () => {
    const { db, c, run, unit, book } = await start()
    const id = await unit({ nr: '1', planned: 'option', handoverOn: '2026-06-30' })
    book('2026-03-10', '3400', 119_000_00, { taxKey: '9' })
    expect(await run<object[]>('devTaxes')).toMatchObject([{ deducted: 19_000_00, correction: -19_000_00, annual: false }])
    await run('devBookTax', { unitId: id })
    await expect(run('devBookTax', { unitId: id })).rejects.toThrow('schon gebucht')
    expect(db.all("SELECT date, account, credit FROM postings WHERE clientId = ? AND account = '1529'", [c.id])).toEqual([{ date: '2026-06-30', account: '1529', credit: 19_000_00 }])
    await run('devUndoTax', { unitId: id })
    expect(await run<object[]>('devTaxes')).toMatchObject([{ entryId: null, deducted: 19_000_00 }])
  })

  /** Handed over on 15 December 2025, first instalment of 125,000 paid in November, final invoice in 2026. */
  async function turn(more: object = {}) {
    const s = await start({ fiscalYearStart: '2025-01-01' })
    const { db, c, run, siteId, account, unit, book, finish } = s
    db.insert('fiscalYears', { clientId: c.id, name: '2026', start: '2026-01-01', end: '2026-12-31' })
    const id = await unit({ nr: '1', contractOn: '2025-02-05', notaryOn: '2025-02-20', noticeOn: '2025-02-25', releaseOn: '2025-02-25', ...more })
    await run('devSaveSite', { ...site, id: siteId, permitOn: '2025-01-15' })
    await run('devSaveProgress', { id: siteId, progress: { start: '2025-10-20' } })
    const stageId = (await run<Sites>('devSites'))[0]!.units[0]!.stages[0]!.id
    const { number: doc1 } = await finish((await run<{ docId: number }>('devDraftStage', { stageId })).docId, '2025-11-03')
    const kept = db.value<number>('SELECT kept FROM devStages WHERE id = ?', [stageId])!
    post(db, c.id, [{ date: '2025-11-20', amount: 150_000_00 - kept, side: 'S', account: '1200', contra: account, doc1, text: 'Zahlung' }], {})
    book('2025-03-10', '6450', 100_000_00)
    book('2025-09-10', '3400', 280_000_00)
    await unit({ id, nr: '1', contractOn: '2025-02-05', notaryOn: '2025-02-20', noticeOn: '2025-02-25', releaseOn: '2025-02-25', handoverOn: '2025-12-15', ...more })
    const final = async (date: string) => {
      const { docId } = await run<{ docId: number }>('devDraftFinal', { unitId: id })
      await finish(docId, date)
      return docId
    }
    const [last, now] = [2025, 2026].map((y) => db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ? AND name = ?', [c.id, String(y)])!) as [number, number]
    const total = (year: number, nr: string) => db.value<number>("SELECT COALESCE(SUM(credit - debit), 0) FROM postings WHERE clientId = ? AND fiscalYearId = ? AND account = ? AND book IN ('all', 'hgb')", [c.id, year, nr])!
    const kz = (period: string, nr: string) => vatOf(db, getClient(db, c.id), period).values[nr] ?? 0
    return { ...s, id, final, last, now, total, kz }
  }

  test('§ 252 Abs. 1 Nr. 4 HGB: übergeben im Dezember, berechnet im Februar: der Umsatz steht im Jahr der Übergabe', async () => {
    const { db, c, run, final, last, now, total, kz } = await turn()
    expect(await run('devStock', { fiscalYearId: last })).toMatchObject({ claims: 500_000_00, value: 0, released: 380_000_00 })
    await run('devBookStock', { fiscalYearId: last })
    await run('devBookStock', { fiscalYearId: last })
    // 500,000 revenue; the 125,000 already paid come off the claim.
    expect([total(last, '8100'), total(last, '6456'), total(last, '1710')]).toEqual([500_000_00, -375_000_00, 0])
    expect(kz('2025-12', '48')).toBe(500_000_00)
    const docId = await final('2026-02-10')
    expect([total(now, '8100'), total(now, '6456')]).toEqual([0, 375_000_00])
    expect(kz('2026-02', '48')).toBe(0)
    // Cancelled and written again: the claim comes back in between, the year of the handover keeps its revenue.
    await cancelInvoice(db, getClient(db, c.id), docId, { date: '2026-03-02' }, null)
    expect([total(now, '8100'), total(now, '6456'), total(now, '1710')]).toEqual([0, 0, 0])
    await final('2026-03-05')
    expect([total(last, '8100'), total(now, '8100'), total(now, '6456')]).toEqual([500_000_00, 0, 375_000_00])
    await run('devBookStock', { fiscalYearId: last })
    expect([total(last, '8100'), total(now, '8100'), total(last, '6456') + total(now, '6456'), total(last, '1710') + total(now, '1710')]).toEqual([500_000_00, 0, 0, 0])
    await run('devUndoStock', { fiscalYearId: last })
    expect([total(last, '8100'), total(now, '8100'), total(last, '6456') + total(now, '6456')]).toEqual([0, 500_000_00, 0])
  })

  test('der Abschluss kommt nach der Schlussrechnung, und seine Buchungen sind schon festgeschrieben', async () => {
    const { db, c, run, final, last, now, total } = await turn()
    await final('2026-02-10')
    expect(total(now, '8100')).toBe(500_000_00)
    const missing = async () => (await run<{ id: string }[]>('checks', { fiscalYearId: last })).some((x) => x.id === 'dev-claim')
    expect(await missing()).toBe(true)
    await run('devBookStock', { fiscalYearId: last })
    expect(await missing()).toBe(false)
    expect([total(last, '8100'), total(now, '8100'), total(last, '6456') + total(now, '6456')]).toEqual([500_000_00, 0, 0])
    for (const { id } of db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [c.id])) commitBatch(db, c.id, id)
    await run('devBookStock', { fiscalYearId: last })
    expect([total(last, '8100'), total(now, '8100'), total(last, '6456') + total(now, '6456')]).toEqual([500_000_00, 0, 0])
  })

  test('§ 13b Abs. 4 Satz 2 UStG: mit Option steht jede Rate im Monat der Zahlung in Kennzahl 60, die Schlussrechnung bringt den Rest', async () => {
    const { run, final, last, now, total, kz } = await turn({ consumer: false, planned: 'option', sale: 'option' })
    expect([kz('2025-11', '60'), kz('2025-12', '60')]).toEqual([150_000_00, 0])
    await run('devBookStock', { fiscalYearId: last })
    expect([total(last, '8337'), total(last, '6456')]).toEqual([500_000_00, -350_000_00])
    // The tax on the rest arises with the invoice, § 13b Abs. 2 UStG.
    expect(kz('2025-12', '60')).toBe(0)
    await final('2026-01-12')
    expect([kz('2026-01', '60'), total(now, '8337')]).toEqual([350_000_00, 0])
  })

  test('§ 13b Abs. 4 Satz 2 UStG beim Käufer: Steuer und Vorsteuer entstehen mit der Zahlung vor der Übergabe', async () => {
    const { db } = await start()
    const buyer = testClient(db)
    post(db, buyer.id, [{ date: '2026-03-20', amount: 150_000_00, side: 'S', account: '1510', contra: '1200', taxKey: '521', text: '1. Rate Büro' }], {})
    expect(vatOf(db, buyer, '2026-03').values).toMatchObject({ 73: 150_000_00, 74: 28_500_00, 67: 28_500_00 })
  })

  test('nach der Schlussrechnung oder der Berichtigung stehen Preis und Option fest', async () => {
    const { db, c, run, id, final, unit } = await turn()
    const data = { id, nr: '1', contractOn: '2025-02-05', notaryOn: '2025-02-20', noticeOn: '2025-02-25', releaseOn: '2025-02-25', handoverOn: '2025-12-15' }
    // Without instalments nothing else holds them.
    db.run('UPDATE devStages SET docId = NULL')
    const docId = await final('2026-02-10')
    await expect(unit({ ...data, price: 510_000_00 })).rejects.toThrow('stornieren')
    await expect(unit({ ...data, consumer: false, sale: 'option' })).rejects.toThrow('stornieren')
    await expect(unit({ ...data, handoverOn: '2026-01-02' })).rejects.toThrow('stornieren')
    await expect(run('devSaveExtras', { unitId: id, extras: [{ date: '2026-01-02', text: 'Küche', amount: 1_000_00 }] })).rejects.toThrow('steht damit fest')
    await unit({ ...data, registeredOn: '2026-04-01' })
    await cancelInvoice(db, getClient(db, c.id), docId, { date: '2026-03-02' }, null)
    await unit({ ...data, price: 510_000_00 })
  }, 20_000)

  test('nach der Berichtigung der Vorsteuer steht der Verkauf fest, bis sie zurückgenommen ist', async () => {
    const other = await start()
    const sold = await other.unit({ nr: '1', planned: 'option', handoverOn: '2026-06-30' })
    other.book('2026-03-10', '3400', 119_000_00, { taxKey: '9' })
    await other.run('devBookTax', { unitId: sold })
    await expect(other.unit({ id: sold, nr: '1', planned: 'exempt', handoverOn: '2026-06-30' })).rejects.toThrow('§ 15a')
    await expect(other.unit({ id: sold, nr: '1', planned: 'option', handoverOn: '2026-06-30', price: 1_00 })).rejects.toThrow('§ 15a')
    await other.run('devUndoTax', { unitId: sold })
    await other.unit({ id: sold, nr: '1', planned: 'exempt', handoverOn: '2026-06-30' })
  })

  test('Nachtrag nach der ersten Rate: die zweite holt nach und behält die weitere Sicherheit, die Schlussrechnung nennt ihn', async () => {
    const { db, run, siteId, unit, finish } = await start()
    const id = await unit({ nr: '1' })
    await run('devSaveProgress', { id: siteId, progress: { start: '2026-02-02' } })
    const look = async () => (await run<{ units: { total: number; secured: number; stages: { id: number; amount: number; kept: number }[] }[] }[]>('devSites'))[0]!.units[0]!
    await finish((await run<{ docId: number }>('devDraftStage', { stageId: (await look()).stages[0]!.id })).docId, '2026-02-10')
    await expect(run('devSaveExtras', { unitId: id, extras: [{ date: '2025-12-01', text: 'Küche', amount: 1_00 }] })).rejects.toThrow('zwischen dem Kaufvertrag und heute')
    await run('devSaveExtras', { unitId: id, extras: [{ date: '2026-03-02', text: 'Gehobene Ausstattung', amount: 60_000_00 }] })
    expect(await look()).toMatchObject({ total: 560_000_00, secured: 28_000_00, stages: [{ amount: 150_000_00, kept: 25_000_00 }, { amount: 174_800_00, kept: 3_000_00 }, {}, {}, {}, {}, {}] })
    await run('devSaveProgress', { id: siteId, progress: { start: '2026-02-02', shell: '2026-05-04' } })
    const { docId } = await run<{ docId: number }>('devDraftStage', { stageId: (await look()).stages[1]!.id })
    expect(db.all<{ net: number }>('SELECT net FROM salesLines WHERE docId = ? ORDER BY position', [docId]).map((l) => l.net)).toEqual([156_800_00, 18_000_00, -3_000_00])
    db.run('UPDATE devStages SET docId = NULL')
    await unit({ id, nr: '1', handoverOn: '2026-09-30' })
    const final = await run<{ docId: number }>('devDraftFinal', { unitId: id })
    expect(db.all('SELECT name, net FROM salesLines WHERE docId = ? ORDER BY position', [final.docId])).toEqual([{ name: 'Wohnung', net: 500_000_00 }, { name: 'Gehobene Ausstattung', net: 60_000_00 }])
  })

  test('Regeln beim Speichern: Option nur an Unternehmen, Plan nach § 3 MaBV, fremde Einheiten bleiben zu', async () => {
    const { db, run, siteId, unit } = await start()
    await expect(unit({ nr: '9', sale: 'option' })).rejects.toThrow('nur beim Verkauf an ein Unternehmen')
    const id = await unit({ nr: '1' })
    await expect(run('devSavePlan', { unitId: id, stages: [{ parts: ['start'] }] })).rejects.toThrow('fehlt im Plan')
    const other = testClient(db)
    await run('activatePack', { pack: 'developer' }, other.id)
    const strange = [['devSavePlan', { unitId: id, stages: [] }], ['devRemoveUnit', { id }], ['devDraftFinal', { unitId: id }], ['devBookTax', { unitId: id }], ['devSaveProgress', { id: siteId, progress: {} }], ['devRemoveSite', { id: siteId }]] as const
    for (const [name, input] of strange) await expect(run(name, input, other.id), name).rejects.toThrow('gibt es nicht')
  })
})
