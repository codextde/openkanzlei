import { beforeAll, describe, expect, test } from 'bun:test'
import { today, year } from '../../src/core/dates.ts'
import { opinionText } from '../../src/core/audit/opinion.ts'
import { equityInOneRow, publicityDocuments } from '../../src/core/closing/disclosure.ts'
import { entityOf, legalFormKeys } from '../../src/core/closing/entity.ts'
import { publicityCoverage, publicityDates, publicityMarks, publicityRules } from '../../src/core/closing/publicity.ts'
import type { Client, LegalForm } from '../../src/server/module.ts'
import { auditedAccounts } from '../../src/server/modules/audit/opinion.ts'
import { type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { findPublicityDuties, publicationXhtml } from '../../src/server/modules/closing/disclosure.ts'
import { helperView } from '../../src/server/modules/closing/helpers/index.ts'
import { partsOf, reportSettings } from '../../src/server/modules/closing/reportParts.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

const million = 1_000_000_00

describe('Publizitätsgesetz: Regeln', () => {
  test('mehr als 65 Mio. Bilanzsumme, 130 Mio. Umsatz, 5.000 Arbeitnehmer (§ 1 Abs. 1 PublG)', () => {
    expect(publicityMarks({ total: 65 * million, revenue: 130 * million, employees: 5000 })).toBe(0)
    expect(publicityMarks({ total: 65 * million + 1, revenue: 130 * million, employees: 5000.1 })).toBe(2)
    expect(publicityMarks({ total: 65 * million + 1, revenue: 130 * million + 1, employees: 5001 })).toBe(3)
  })

  const run = (marks: number[], o: { earlier?: 0 | 1 | 2 | 3; takeover?: number; listed?: number } = {}) => publicityDates(marks.map((m, i) => ({ marks: m, takeover: o.takeover === i, listed: o.listed === i })), o.earlier ?? 0)
  test('Pflicht ab dem dritten Stichtag hintereinander, Ende nach drei Stichtagen ohne zwei Merkmale (§ 2 Abs. 1 PublG)', () => {
    expect(run([2, 3, 2, 2]).map((d) => d.duty)).toEqual([false, false, true, true])
    // Two in a row, then a break: counting starts again.
    expect(run([2, 2, 1, 2, 2, 2]).map((d) => d.duty)).toEqual([false, false, false, false, false, true])
    expect(run([2, 2, 2, 1, 1, 1]).map((d) => d.duty)).toEqual([false, false, true, true, true, false])
    expect(run([2, 2, 2, 1, 1, 2, 1, 1, 1]).map((d) => d.duty)).toEqual([false, false, true, true, true, true, true, true, false])
  })
  test('Übergang eines ganzen Unternehmens: schon am ersten Stichtag; kapitalmarktorientiert: immer (§ 1 Abs. 3, § 2 Abs. 1 Satz 2 PublG)', () => {
    expect(run([2, 2], { takeover: 0 }).map((d) => d.duty)).toEqual([true, true])
    expect(run([1, 2], { takeover: 0 }).map((d) => d.duty)).toEqual([false, false])
    expect(run([0, 0], { listed: 1 })).toMatchObject([{ duty: false }, { duty: true, declare: false }])
  })
  test('Stichtage vor den Büchern zählen mit', () => {
    expect(run([2], { earlier: 2 })[0]).toMatchObject({ duty: true, declare: true, met: 3 })
    expect(run([2, 2], { earlier: 1 }).map((d) => d.duty)).toEqual([false, true])
    expect(run([0, 0, 0], { earlier: 3 }).map((d) => d.duty)).toEqual([true, true, false])
  })
  test('Erklärung an das Unternehmensregister für den ersten Stichtag und die beiden folgenden (§ 2 Abs. 2 PublG)', () => {
    expect(run([2, 2, 2, 2]).map((d) => d.declare)).toEqual([true, true, true, false])
    expect(run([2, 1, 2]).map((d) => d.declare)).toEqual([true, false, true])
    // In the middle of the duty nothing is new.
    expect(run([2, 2, 2, 1, 2]).map((d) => d.declare)).toEqual([true, true, true, false, false])
    expect(run([2, 2, 2, 2], { takeover: 0 }).map((d) => d.declare)).toEqual([true, true, true, false])
  })
  test('wer unter das Gesetz fällt (§ 3 PublG)', () => {
    const kinds = (kind: string) => legalFormKeys.filter((f) => publicityCoverage(f).kind === kind).sort()
    expect(kinds('always')).toEqual(['einzelunternehmen', 'kg', 'ohg'])
    expect(kinds('if')).toEqual(['bga', 'stiftung', 'verein'])
  })
  test('was folgt: Kaufleute ohne Anhang und Lagebericht, aber mit Prüfung; andere mit beidem (§§ 5, 6, 9 PublG)', () => {
    const rules = (legalForm: LegalForm, listed = false) => publicityRules(entityOf({ legalForm }), { listed })
    const text = (legalForm: LegalForm, listed = false) => rules(legalForm, listed).map((r) => `${r.title} ${r.law} ${r.text}`).join('\n')
    for (const f of ['einzelunternehmen', 'ohg', 'kg', 'verein', 'stiftung', 'bga'] as LegalForm[]) for (const law of ['§ 5 Abs. 1 PublG', '§ 6', '§ 9 Abs. 1 PublG', '§ 10']) expect(text(f)).toContain(law)
    expect(text('einzelunternehmen')).toContain('§ 5 Abs. 4 PublG')
    expect(text('einzelunternehmen')).toContain('§ 9 Abs. 2 PublG')
    expect(text('einzelunternehmen')).not.toContain('§ 9 Abs. 3')
    expect(text('ohg')).toContain('§ 9 Abs. 3')
    expect(text('stiftung')).not.toContain('Privatvermögen')
    expect(rules('kg').some((r) => r.title === 'Anhang und Lagebericht')).toBe(false)
    expect(rules('kg', true).some((r) => r.title.startsWith('Anhang') && r.law.includes('§ 5 Abs. 2a PublG'))).toBe(true)
    expect(rules('verein').some((r) => r.title === 'Anhang und Lagebericht')).toBe(true)
  })
})

test('Eigenkapital in einem Posten: was die Gesellschafter schulden, wird abgezogen, auch von der Bilanzsumme (§ 9 Abs. 3 PublG)', () => {
  const row = (id: string, amount: number, previous: number) => ({ id, label: id, amount, previous, children: [], accounts: [] })
  const one = equityInOneRow([row('aktiva.B', 900, 800), row('aktiva.G', 100, 0)], [row('passiva.A', 400, 300), row('passiva.C', 600, 500)])
  expect(one.less).toEqual({ amount: 100, previous: 0 })
  expect(one.aktiva.map((n) => n.id)).toEqual(['aktiva.B'])
  expect(one.passiva.map((n) => [n.label, n.amount, n.previous])).toEqual([['Eigenkapital', 300, 300], ['passiva.C', 600, 500]])
  expect(publicityDocuments(entityOf({ legalForm: 'einzelunternehmen' }), { listed: false, shortIncome: false, oneEquity: true, board: false })[0]!.note).toBe('Alle Posten.')
})

describe('Publizitätsgesetz: Programm', () => {
  let w: World
  /** Balance total and revenue above the limits at the end of 2024, 2025 and 2026. */
  async function large(legalForm: LegalForm, over: { years?: number; amount?: number; from?: number } = {}): Promise<{ client: Client; years: FiscalYear[] }> {
    const client = testClient(w.db, { legalForm, name: legalForm === 'stiftung' ? 'Nordlicht-Stiftung' : 'Nordlicht Handel', fiscalYearStart: `${over.from ?? 2024}-01-01`, city: 'Ulm' })
    for (let i = 1; i < (over.years ?? 3); i++) await w.call('clients.addYear', { clientId: client.id })
    const years = fiscalYears(w.db, client.id).sort((a, b) => a.start.localeCompare(b.start))
    const amount = over.amount ?? 140 * million
    years.forEach((y, i) => post(w.db, client.id, [
      { date: `${y.name}-06-01`, amount, side: 'S', account: '1200', contra: '8200', taxKey: '40' },
      { date: `${y.name}-07-01`, amount: i === 0 ? amount / 2 : amount, side: 'S', account: '4980', contra: '1200' },
    ], { userId: 1 }))
    return { client, years }
  }
  const at = (client: Client, fy: FiscalYear) => ({ clientId: client.id, fiscalYearId: fy.id })
  const settle = (client: Client, fy: FiscalYear, facts: object) => w.call('closing.savePublicity', { ...at(client, fy), employees: null, excise: 0, revenueExcise: 0, takeover: false, covered: null, listed: false, exempt: false, winding: false, shortIncome: false, oneEquity: false, declaredOn: null, earlier: 0, ...facts })

  beforeAll(async () => { w = await world() })

  test('OHG: erster und zweiter Stichtag, Pflicht am dritten; Fristen, Offenlegung und Prüfung folgen', async () => {
    const { client, years } = await large('ohg')
    const [y24, y25, y26] = years as [FiscalYear, FiscalYear, FiscalYear]
    const state = async (fy: FiscalYear) => (await w.call('closing.publicity', at(client, fy))).state
    expect([await state(y24), await state(y25), await state(y26)]).toEqual(['first', 'second', 'duty'])
    const view = await w.call('closing.publicity', at(client, y26))
    expect(view.dates.map((d: { marks: number }) => d.marks)).toEqual([2, 2, 2])
    expect(view.dates[2].figures).toMatchObject({ total: 70 * million, revenue: 140 * million })
    expect(view).toMatchObject({ due: '2027-03-31', publication: '2027-12-31' })

    expect(await w.call('closing.disclosure', at(client, y25))).toMatchObject({ must: false })
    const d = await w.call('closing.disclosure', at(client, y26))
    expect(d).toMatchObject({ must: true, canDeposit: false, due: '2027-12-31' })
    expect(d.documents.map((x: { key: string }) => x.key)).toEqual(['bilanz', 'guv', 'pruefung'])
    expect((await w.call('closing.overview', at(client, y26))).due).toBe('2027-03-31')
    expect((await w.call('closing.overview', at(client, y25))).due).toBeNull()
    expect(partsOf(client, null, reportSettings(w.db, y26)).anhang).toMatchObject({ possible: false, must: false })

    const { deadlines } = await w.call('practice.planOf', { clientId: client.id, year: 2027 })
    const of = (kind: string) => deadlines.find((x: { kind: string }) => x.kind === kind)
    expect(of('accounts')).toMatchObject({ due: '2027-03-31', law: '§ 5 Abs. 1 PublG' })
    expect(of('publication')).toMatchObject({ due: '2027-12-31', law: '§ 9 Abs. 1 PublG, § 325 Abs. 1a HGB' })
    // Saving other choices does not turn what the test found into a setting.
    const { options } = await w.call('practice.planOf', { clientId: client.id, year: 2027 })
    expect(options.accounts).toBe('publicity')
    await w.call('practice.savePlan', { clientId: client.id, options })
    expect((await w.call('practice.planOf', { clientId: client.id, year: 2026 })).options.accounts).not.toBe('publicity')
    // Deferred taxes: § 274 HGB applies without the relief for small companies.
    expect(helperView(w.db, client, y26, 'deferredTax').notes.join()).not.toContain('freiwillig')

    const text = JSON.stringify(opinionText({ accounts: auditedAccounts(w.db, client, y26, 'statutory', { samples: true, goingConcern: true })!, kind: 'unqualified', client: client.name, city: 'Ulm', start: y26.start, end: y26.end, report: false, reason: '', concern: '', emphasis: '', exhausted: false }))
    expect(text).toContain('§ 6 PublG')
    expect(text).toContain('Privatvermögen')
    expect(text).not.toContain('in entsprechender Anwendung')
  })

  test('OHG: die Gewinn- und Verlustrechnung darf im Haus bleiben, wenn die Anlage zur Bilanz ihre Angaben hat (§ 5 Abs. 5, § 9 Abs. 2, 3 PublG)', async () => {
    const { client, years } = await large('ohg')
    const y26 = years[2]!
    post(w.db, client.id, [{ date: '2026-08-01', amount: 9 * million, side: 'S', account: '4120', contra: '1740' }, { date: '2026-08-01', amount: 2 * million, side: 'S', account: '4130', contra: '1740' }], { userId: 1 })
    expect(publicationXhtml(w.db, client, y26)).toContain('Gewinn- und Verlustrechnung')
    await settle(client, y26, { shortIncome: true, oneEquity: true, employees: 320 })
    const d = await w.call('closing.disclosure', at(client, y26))
    expect(d.documents.map((x: { key: string }) => x.key)).toEqual(['bilanz', 'anlage', 'pruefung'])
    const xhtml = publicationXhtml(w.db, client, y26)
    expect(xhtml).toContain('Anlage zur Bilanz')
    expect(xhtml).not.toContain('<h2>Gewinn- und Verlustrechnung</h2>')
    for (const figure of ['140.000.000,00', '9.000.000,00', '2.000.000,00', '320']) expect(xhtml).toContain(figure)
    const equity = d.values[1].rows.filter((r: { no: string; depth: number }) => r.depth === 0)[0]
    expect(equity.label).toBe('Eigenkapital')
    expect(d.values[1].rows[1].depth).toBe(0)
    // Without the methods the annex is not complete (§ 5 Abs. 5 Satz 3 Nr. 4 PublG).
    expect(d.missing.length).toBeGreaterThan(0)
  })

  test('kapitalmarktorientierte KG: Anhang und Lagebericht auch als Kaufmann, Offenlegung in vier Monaten (§ 1 Abs. 3, § 5 Abs. 2a PublG)', async () => {
    const { client, years: [y24] } = await large('kg', { years: 1, amount: 2 * million }) as { client: Client; years: [FiscalYear] }
    expect((await w.call('closing.disclosure', at(client, y24))).must).toBe(false)
    await settle(client, y24, { listed: true })
    const parts = partsOf(client, null, reportSettings(w.db, y24))
    expect([parts.anhang.must, parts.lage.must]).toEqual([true, true])
    const d = await w.call('closing.disclosure', at(client, y24))
    expect(d).toMatchObject({ must: true, due: '2025-04-30' })
    expect(d.documents.map((x: { key: string }) => x.key)).toEqual(['bilanz', 'guv', 'anhang', 'lage', 'pruefung'])
    expect(d.documents.find((x: { key: string }) => x.key === 'anhang').law).toContain('§ 5 Abs. 2a')
  })

  test('Stiftung: nur mit Gewerbe; dann Anhang und Lagebericht wie eine große Kapitalgesellschaft (§ 3 Abs. 1 Nr. 4, § 5 Abs. 2 PublG)', async () => {
    const { client, years } = await large('stiftung')
    const y26 = years[2]!
    expect(await w.call('closing.publicity', at(client, y26))).toMatchObject({ state: 'ask', rules: [] })
    expect(await w.call('closing.disclosure', at(client, y26))).toMatchObject({ must: false })
    await settle(client, y26, { covered: true })
    expect((await w.call('closing.publicity', at(client, y26))).state).toBe('duty')
    expect(partsOf(client, null, reportSettings(w.db, y26))).toMatchObject({ anhang: { must: true, on: true }, lage: { must: true, on: true } })
    const notes = await w.call('closing.notes', { ...at(client, y26), kind: 'anhang' })
    const items = notes.sections.flatMap((s: { items: object[] }) => s.items)
    expect(items.some((i: { id: string }) => i.id === 'sonst.mitarbeiter')).toBe(true)
    expect(items.find((i: { id: string }) => i.id === 'sonst.mitarbeiter').law).toBe('§ 5 Abs. 2 PublG, § 285 Nr. 7 HGB')
    expect(items.some((i: { text: string }) => i.text.includes('Publizitätsgesetz'))).toBe(true)
    const d = await w.call('closing.disclosure', at(client, y26))
    expect(d.documents.map((x: { key: string }) => x.key)).toEqual(['bilanz', 'guv', 'anhang', 'lage', 'pruefung'])
    // In a group that publishes instead (§ 5 Abs. 6 PublG).
    await settle(client, y26, { covered: true, exempt: true })
    expect((await w.call('closing.publicity', at(client, y26))).state).toBe('exempt')
    expect(await w.call('closing.disclosure', at(client, y26))).toMatchObject({ must: false })
  })

  test('das Programm trägt beide Fristen von selbst ein, sobald der dritte Stichtag vorbei ist', async () => {
    const now = year(today())
    const { client } = await large('kg', { from: now - 3 })
    const book = () => w.db.all<{ kind: string; due: string }>("SELECT kind, due FROM deadlines WHERE clientId = ? AND status = 'open' ORDER BY due", [client.id])
    expect(book()).toEqual([])
    findPublicityDuties(w.db)
    findPublicityDuties(w.db)
    expect(book()).toEqual([{ kind: 'accounts', due: `${now}-03-31` }, { kind: 'publication', due: `${now}-12-31` }])
  })

  test('kleine Kaufleute merken nichts davon; GmbH und eG haben den Test nicht', async () => {
    const { client, years } = await large('einzelunternehmen', { years: 1, amount: 200_000_00 })
    expect(await w.call('closing.publicity', at(client, years[0]!))).toMatchObject({ state: 'none', dates: [{ marks: 0 }] })
    expect((await w.call('closing.overview', at(client, years[0]!))).publicity).toBe('none')
    expect((await w.call('practice.planOf', { clientId: client.id, year: 2025 })).deadlines.some((x: { kind: string }) => x.kind === 'accounts')).toBe(false)
    const eg = testClient(w.db, { legalForm: 'eg' })
    expect(await w.call('closing.publicity', at(eg, fiscalYears(w.db, eg.id)[0]!))).toBeNull()
  })

  test('Verbrauchsteuern zählen nicht mit (§ 1 Abs. 2 PublG); das neue Jahr behält, was bleibt', async () => {
    const { client, years } = await large('kg', { years: 2 })
    const [y24, y25] = years as [FiscalYear, FiscalYear]
    await settle(client, y24, { excise: 6 * million, shortIncome: true, declaredOn: '2025-02-01' })
    const view = await w.call('closing.publicity', at(client, y24))
    expect(view.dates[0]).toMatchObject({ marks: 1, figures: { total: 64 * million } })
    expect((await w.call('closing.publicity', at(client, y25))).facts).toMatchObject({ excise: 0, shortIncome: true, declaredOn: null })
    await settle(client, y25, { earlier: 2 })
    expect((await w.call('closing.publicity', at(client, y24))).state).toBe('none')
  })
})
