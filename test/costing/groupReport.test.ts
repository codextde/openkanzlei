import { describe, expect, test } from 'bun:test'
import { statementFigures } from '../../src/core/costing/consolidation.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { requireGroup } from '../../src/server/modules/costing/members.ts'
import { assetTotal, groupAssets, groupDebts } from '../../src/server/modules/costing/groupSchedules.ts'
import { yearStatements } from '../../src/server/modules/costing/groupStatements.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

const w = await world()
const { db, call } = w
const end = '2026-12-31'
const entry = (date: string, amount: number, account: string, contra: string, more: Partial<EntryInput> = {}): EntryInput => ({ date, amount, side: 'S', account, contra, ...more })
const company = (name: string) => {
  const c = testClient(db, { name })
  if (!fiscalYearAt(db, c.id, '2025-06-30')) addFiscalYear(db, c.id, '2025-01-01')
  return c
}
const member = { share: 100, acquired: '2025-01-01', reserves: 0, reserveYears: 10, goodwillYears: 10, currency: 'EUR', equityRate: 1, rates: [] }
const group = async (parentId: number) => (await call('costing.saveGroup', { name: 'Gruppe', parentId, taxRate: 30 })).id as number
const statements = (id: number, day = end) => {
  const s = yearStatements(db, requireGroup({ db, can: () => true }, id, 'read'), day, { cash: [], equity: [] })
  const row = (r: string) => s.equity.rows.find((x) => x.id === r)!.values
  return { ...s, at: (...ids: string[]) => ids.map((r) => s.cash.find((x) => x.id === r)!.amount), row }
}

describe('Kapitalfluss und Eigenkapital aus den Büchern', () => {
  test('erstes Jahr mit dem Kauf einer Tochter', async () => {
    const mother = testClient(db, { name: 'Mutter GmbH' })
    const daughter = testClient(db, { name: 'Tochter GmbH' })
    savePartner(db, mother, { kind: 'supplier', account: '70001', name: 'Tochter GmbH' })
    savePartner(db, mother, { kind: 'customer', account: '10002', name: 'Fremde AG' })
    savePartner(db, daughter, { kind: 'customer', account: '10001', name: 'Mutter GmbH' })
    post(db, mother.id, [
      entry('2026-01-01', 30_000_000, '1200', '0800'), entry('2026-01-01', 10_000_000, '0500', '1200'), entry('2026-05-05', 1_190_000, '3400', '70001', { doc1: 'T1' }),
      entry('2026-06-01', 833_000, '10002', '8400', { doc1: 'M1' }), entry(end, 400_000, '3980', '3960'),
    ])
    post(db, daughter.id, [entry('2026-01-01', 10_000_000, '1200', '0800'), entry('2026-05-05', 1_190_000, '10001', '8400', { doc1: 'T1' }), entry('2026-06-30', 600_000, '4120', '1200')])
    const id = await group(mother.id)
    await call('costing.saveMember', { ...member, groupId: id, clientId: daughter.id, share: 80, acquired: '2026-01-01', price: 10_000_000, equity: 10_000_000 })
    await call('costing.saveStock', { groupId: id, year: end, sellerId: daughter.id, buyerId: mother.id, position: 'aktiva.B.I.3', amount: 400_000, margin: 25 })
    const s = statements(id)
    // Result 2.300 and goodwill write-off 2.000 as in the group accounts; receivable 8.330, stock 3.000 and the mother's claim of 1.900 − 1.330 on the tax office; the daughter owes it 1.900; deferred tax is no payment.
    expect(s.at('result', 'depreciation', 'assets', 'liabilities', 'taxExpense', 'taxPaid', 'operating')).toEqual([230_000, 200_000, -1_190_000, 190_000, -30_000, 0, -600_000])
    // The price of 100.000 bought a bank account of 100.000.
    expect(s.acquired).toEqual([{ id: daughter.id, name: 'Tochter GmbH', booked: 10_000_000, entered: 10_000_000, price: 10_000_000, paid: 10_000_000, cash: 10_000_000 }])
    expect(s.at('scopeOut', 'investIntangible', 'investing', 'equityInParent', 'change', 'closing')).toEqual([0, 0, 0, 30_000_000, 29_400_000, 29_400_000])
    expect([s.fund.bank, s.fund.overdraft]).toEqual([29_400_000, 0])
    expect(s.row('capital')).toMatchObject({ capital: 30_000_000, group: 30_000_000 })
    expect(s.row('scope')).toMatchObject({ minority: 2_000_000, group: 2_000_000 })
    expect(s.row('result')).toMatchObject({ result: 150_000, minorityResult: 80_000 })
    expect(s.row('closing').group).toBe(32_230_000)
  })

  test('was die Tochter ausschüttet, ist kein Ertrag und keine Einnahme des Konzerns', async () => {
    const mother = company('Holding GmbH')
    const daughter = company('Werk GmbH')
    post(db, mother.id, [entry('2025-01-01', 6_000_000, '1200', '0800'), entry('2025-01-01', 5_000_000, '0500', '1200')])
    post(db, daughter.id, [entry('2025-01-01', 5_000_000, '1200', '0800'), entry('2025-06-01', 1_000_000, '1200', '8100')])
    post(db, daughter.id, [entry('2026-03-01', 1_000_000, '0860', '1200'), entry('2026-06-01', 400_000, '1200', '8100')])
    post(db, mother.id, [
      entry('2026-03-01', 1_000_000, '1200', '2619'), entry('2026-04-01', 600_000, '0860', '1200'), entry('2026-05-01', 1_200_000, '0400', '1200'), entry(end, 200_000, '4830', '0400'), entry('2026-05-01', 2_000_000, '1200', '0650'),
    ])
    const id = await group(mother.id)
    await call('costing.saveMember', { ...member, groupId: id, clientId: daughter.id, price: 5_000_000, equity: 5_000_000 })
    const s = statements(id)
    expect(s.now.checks.map((c) => [c.group, c.claim, c.debt, c.difference])).toEqual([['dividends', 1_000_000, 1_000_000, 0]])
    expect(s.now.notes).toEqual([])
    // 4.000 earned less 2.000 depreciation; machine 12.000, loan 20.000, 6.000 to the owner.
    expect(s.at('result', 'depreciation', 'operating', 'investTangible', 'dividendsReceived', 'loansTaken', 'dividendsParent', 'change')).toEqual([200_000, 200_000, 400_000, -1_200_000, 0, 2_000_000, -600_000, 600_000])
    expect(s.at('opening', 'closing')).toEqual([7_000_000, 7_600_000])
    expect(s.row('opening')).toMatchObject({ capital: 6_000_000, retained: 0, result: 1_000_000 })
    expect(s.row('closing')).toMatchObject({ capital: 6_000_000, retained: 400_000, result: 200_000, group: 6_600_000 })
    expect(s.row('other').group).toBe(0)
  })

  test('Anlagenspiegel und Restlaufzeiten enden bei der Konzernbilanz', async () => {
    const mother = company('Mühle GmbH')
    const daughter = company('Bäckerei GmbH')
    // 100.000 for equity of 60.000 and hidden reserves of 20.000 less 6.000 tax: goodwill 26.000, ten years; reserves over five.
    post(db, mother.id, [entry('2025-01-01', 13_000_000, '1200', '0800'), entry('2025-01-01', 10_000_000, '0500', '1200')])
    post(db, daughter.id, [entry('2025-01-01', 6_000_000, '1200', '0800'), entry('2025-01-01', 4_000_000, '0400', '1200'), entry('2025-12-31', 400_000, '4830', '0400')])
    post(db, daughter.id, [entry('2026-05-01', 1_200_000, '0400', '1200'), entry('2026-05-01', 2_000_000, '1200', '0650'), entry(end, 500_000, '4830', '0400')])
    const id = await group(mother.id)
    await call('costing.saveMember', { ...member, groupId: id, clientId: daughter.id, price: 10_000_000, equity: 6_000_000, reserves: 2_000_000, reserveYears: 5 })
    const s = statements(id)
    const assets = groupAssets(db, s)
    const row = (position: string) => assets.find((r) => r.position === position)!
    expect(row('aktiva.A.I.3')).toMatchObject({ costOpening: 2_600_000, additions: 0, writtenOpening: 260_000, written: 260_000, bookValue: 2_080_000, previous: 2_340_000 })
    // Reserves of 20.000 over five years; equipment of 40.000 with 4.000 written off last year, 5.000 now, and 12.000 bought.
    expect(row('aktiva.A.II.2')).toMatchObject({ costOpening: 2_000_000, additions: 0, writtenOpening: 400_000, written: 400_000, bookValue: 1_200_000, previous: 1_600_000 })
    expect(row('aktiva.A.II.3')).toMatchObject({ costOpening: 4_000_000, additions: 1_200_000, writtenOpening: 400_000, written: 500_000, bookValue: 4_300_000, previous: 3_600_000 })
    expect(assets.some((r) => r.position === 'aktiva.A.III.1')).toBe(false)
    const total = assetTotal(assets)
    const figures = statementFigures(s.now.group)
    expect([total.bookValue, total.previous]).toEqual([figures['aktiva.A']!, statementFigures(s.before.group)['aktiva.A']!])
    expect(s.at('depreciation', 'investTangible', 'taxPaid')).toEqual([1_160_000, -1_200_000, 0])
    const debts = groupDebts(db, s, () => false)
    expect(debts.rows.map((r) => [r.position, r.total, r.upTo1 + r.from1To5 + r.over5])).toEqual([['passiva.C.2', 2_000_000, 2_000_000]])
  })

  test('eine Tochter in fremder Währung: der Kurs steht für sich', async () => {
    const mother = company('Übersee GmbH')
    const daughter = company('Filiale Zürich GmbH')
    post(db, mother.id, [entry('2025-01-01', 10_000_000, '1200', '0800'), entry('2025-01-01', 10_000_000, '0500', '1200')])
    post(db, daughter.id, [entry('2025-01-01', 10_000_000, '1200', '0800'), entry('2026-06-01', 1_000_000, '1200', '8100')])
    const id = await group(mother.id)
    await call('costing.saveMember', { ...member, groupId: id, clientId: daughter.id, price: 10_000_000, equity: 10_000_000, currency: 'CHF', rates: [{ year: '2025-12-31', closing: 1, average: 1 }, { year: end, closing: 1.25, average: 1.25 }] })
    const s = statements(id)
    // 10.000 francs earned are 8.000 euros; the 100.000 of last year are worth 20.000 less.
    expect(s.at('result', 'operating', 'change', 'currencyEffect', 'opening', 'closing')).toEqual([800_000, 800_000, 800_000, -2_000_000, 10_000_000, 8_800_000])
    expect(s.row('currency')).toMatchObject({ currency: -2_000_000, group: -2_000_000 })
  })

  test('Anteile, die schon in der Eröffnungsbilanz stehen, sind im Jahr nicht bezahlt worden', async () => {
    const mother = company('Stamm GmbH')
    const daughter = company('Zweig GmbH')
    const opening = (account: string, amount: number, side: 'S' | 'H') => entry('2025-01-01', amount, account, '9000', { phase: 'open', side })
    post(db, mother.id, [opening('0500', 4_000_000, 'S'), opening('1200', 1_000_000, 'S'), opening('0800', 5_000_000, 'H')])
    post(db, daughter.id, [opening('0400', 2_500_000, 'S'), opening('1200', 1_500_000, 'S'), opening('0800', 4_000_000, 'H')])
    const id = await group(mother.id)
    await call('costing.saveMember', { ...member, groupId: id, clientId: daughter.id, price: 4_000_000, equity: 4_000_000 })
    const s = statements(id, '2025-12-31')
    expect(s.at('investFinancial', 'scopeOut', 'change', 'scopeEffect', 'opening', 'closing')).toEqual([0, 0, 0, 1_500_000, 1_000_000, 2_500_000])
    expect(groupAssets(db, s).map((r) => [r.position, r.costOpening, r.scope, r.additions, r.bookValue])).toEqual([['aktiva.A.II.3', 0, 2_500_000, 0, 2_500_000], ['aktiva.A.III.1', 4_000_000, -4_000_000, 0, 0]])
  })

  test('das Vorjahr beginnt mit der Eröffnungsbilanz', async () => {
    const mother = company('Altbau GmbH')
    post(db, mother.id, [entry('2025-01-01', 3_000_000, '1200', '9000', { phase: 'open' }), entry('2025-01-01', 3_000_000, '0800', '9000', { phase: 'open', side: 'H' }), entry('2025-02-01', 500_000, '1200', '8100')])
    const s = statements(await group(mother.id), '2025-12-31')
    expect(s.at('opening', 'operating', 'equityInParent', 'closing')).toEqual([3_000_000, 500_000, 0, 3_500_000])
    expect(s.row('opening').capital).toBe(3_000_000)
  })
})

describe('Konzernabschluss mit Anhang und Lagebericht', () => {
  async function pair() {
    const mother = company('Quelle GmbH')
    const daughter = company('Bach GmbH')
    post(db, mother.id, [entry('2025-01-01', 6_000_000, '1200', '0800'), entry('2025-01-01', 5_000_000, '0500', '1200')])
    post(db, daughter.id, [entry('2025-01-01', 5_000_000, '1200', '0800'), entry('2025-06-01', 1_000_000, '1200', '8100'), entry('2026-06-01', 3_000_000, '1200', '8100'), entry('2026-07-01', 900_000, '4120', '1200')])
    const id = await group(mother.id)
    await call('costing.saveMember', { ...member, groupId: id, clientId: daughter.id, price: 5_000_000, equity: 5_000_000 })
    return { mother, daughter, id, key: { id, end } }
  }
  const block = (notes: any, id: string) => notes.sections.flatMap((s: any) => s.items).find((i: any) => i.id === id)

  test('alle Prüfungen gehen auf, die Texte tragen die Konzernzahlen', async () => {
    const { key } = await pair()
    const r = await call('costing.groupReport', key)
    expect(r.checks.filter((c: any) => !c.ok)).toEqual([])
    expect(r.checks.map((c: any) => c.id)).toEqual(['balance', 'fund', 'equity', 'equityBefore', 'result', 'assets', 'depreciation', 'mutual'])
    expect([r.previousEnd, r.cash.find((x: any) => x.id === 'operating')]).toMatchObject(['2025-12-31', { amount: 2_100_000, previous: 1_000_000 }])
    const lage = await call('costing.groupNotes', { ...key, paper: 'lage' })
    expect(block(lage, 'lage.verlauf').parts[0].text).toStartWith('Der Konzernumsatz beträgt 30.000,00 EUR nach 10.000,00 EUR im Vorjahr (+200 %). Der Konzern schließt mit einem Konzernjahresüberschuss von 21.000,00 EUR, im Vorjahr 10.000,00 EUR.')
    expect(block(lage, 'lage.ertrag').parts[0].text).toContain('der Personalaufwand 30,0 % (Vorjahr 0,0 %)'.replaceAll(',0', ''))
    // The first year has nothing to compare with.
    const first = await call('costing.groupNotes', { ...key, end: '2025-12-31', paper: 'lage' })
    expect(block(first, 'lage.verlauf').parts[0].text).toStartWith('Der Konzernumsatz beträgt 10.000,00 EUR. Der Konzern schließt mit einem Konzernjahresüberschuss von 10.000,00 EUR. Die')
    const anhang = await call('costing.groupNotes', { ...key, paper: 'anhang' })
    expect(anhang.tables.kreis.rows.map((x: any) => x.cells[0])).toEqual(['Bach GmbH'])
    expect(anhang.missing).toContain('Registergericht')
    expect(block(anhang, 'kreis.neu')).toBeUndefined()
    expect(block(await call('costing.groupNotes', { ...key, end: '2025-12-31', paper: 'anhang' }), 'kreis.neu').parts[0].text).toContain('zusammen 50.000,00 EUR')
  })

  test('Antworten, eigene Texte und Umgliederungen; das Folgejahr übernimmt Texte, aber keine Beträge', async () => {
    const { mother, daughter, key } = await pair()
    await call('costing.saveGroupAnswers', { ...key, flags: { haftung: true, einheitlich: true, nachtrag: false }, values: { haftung_betrag: '12.000,00' }, tables: { taetigkeiten: [['Handel', '30.000,00'], ['', '']] } })
    await call('costing.editGroupBlock', { ...key, paper: 'anhang', block: 'meth.verbindlichkeiten', section: 'methoden', title: 'Schulden', text: 'Schulden stehen zum Erfüllungsbetrag, zusammen {{verpflichtungen}} EUR.', included: true })
    await call('costing.editGroupBlock', { ...key, paper: 'anhang', block: 'allg.gkv', section: 'allgemein', title: 'Darstellung', text: null, included: false })
    await call('costing.editGroupBlock', { ...key, paper: 'anhang', block: null, section: 'sonstiges', title: 'Standort', text: 'Der Konzern hat {{mitarbeiter}} Beschäftigte.', included: true })
    const notes = await call('costing.groupNotes', { ...key, paper: 'anhang' })
    expect(block(notes, 'bil.haftung')).toMatchObject({ missing: ['haftung_art', 'haftung_risiko'], source: 'library' })
    expect([block(notes, 'meth.verbindlichkeiten').title, block(notes, 'meth.verbindlichkeiten').source, block(notes, 'allg.gkv').included, block(notes, 'eigen.1').parts[0].text]).toEqual(['Schulden', 'edited', false, 'Der Konzern hat [Arbeitnehmer im Durchschnitt] Beschäftigte.'])
    expect(notes.tables.taetigkeiten.rows).toHaveLength(1)
    await expect(call('costing.saveGroupAnswers', { ...key, flags: { unfug: true } })).rejects.toThrow('gibt es nicht')

    for (const c of [mother, daughter]) addFiscalYear(db, c.id, '2027-01-01')
    const next = await call('costing.groupNotes', { ...key, end: '2027-12-31', paper: 'anhang' })
    expect([block(next, 'eigen.1').title, block(next, 'bil.haftung').missing]).toEqual(['Standort', ['haftung_betrag', 'haftung_art', 'haftung_risiko']])
    // The methods stay as they are; whether something happened after the day is asked anew.
    expect([block(next, 'meth.einheitlich')?.id, block(next, 'sonst.kein_nachtrag')]).toEqual(['meth.einheitlich', undefined])
    await call('costing.resetGroupBlock', { ...key, block: 'meth.verbindlichkeiten' })
    expect(block(await call('costing.groupNotes', { ...key, paper: 'anhang' }), 'meth.verbindlichkeiten').source).toBe('library')

    await call('costing.saveCashMove', { ...key, from: 'result', to: 'nonCash', amount: 100_000, text: 'Test' })
    const r = await call('costing.groupReport', key)
    expect([r.cashMoves.length, r.cash.find((x: any) => x.id === 'operating').amount, r.checks.find((c: any) => c.id === 'result').ok]).toEqual([1, 2_100_000, false])
    await call('costing.removeGroupMove', { ...key, kind: 'cash', index: 0 })
    expect((await call('costing.groupReport', key)).cashMoves).toEqual([])
  })

  test('ein PDF für alles; die Endfassung erst, wenn nichts mehr fehlt', async () => {
    const { key } = await pair()
    const path = `consolidation/${key.id}/report?end=${end}`
    const draft = await w.fetch(path)
    expect([draft.status, draft.headers.get('content-type')]).toEqual([200, 'application/pdf'])
    const refused = await w.fetch(`${path}&final=1`)
    expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([400, expect.stringContaining('fehlen noch')])
    for (const paper of ['anhang', 'lage']) {
      const notes = await call('costing.groupNotes', { ...key, paper })
      await call('costing.saveGroupAnswers', { ...key, values: Object.fromEntries(notes.values.filter((v: any) => v.computed === null).map((v: any) => [v.name, 'steht fest'])), tables: Object.fromEntries(notes.ownTables.map((t: any) => [t.name, [['Wert', '1']]])) })
    }
    // Nobody has said yet that nothing happened after the day, so the document may not claim it.
    const silent = await w.fetch(`${path}&final=1`)
    expect([silent.status, ((await silent.json()) as { error: string }).error]).toEqual([400, expect.stringContaining('nach dem Stichtag')])
    await call('costing.saveGroupAnswers', { ...key, flags: { freiwillig: false, einheitlich: true, nachtrag: false } })
    expect((await w.fetch(`${path}&final=1`)).status).toBe(200)
    expect((await w.fetch(`consolidation/${key.id}?end=${end}&format=xlsx`)).status).toBe(200)
  })

  test('fremde Augen und Hände bleiben draußen', async () => {
    const { mother, daughter, key } = await pair()
    const staff = (email: string, clients: number[], level: string) => person(w, { email, kind: 'staff', role: 'staff', perms: { abschluss: level }, clients: clients.map((clientId) => ({ clientId, perms: {} })) })
    const half = await staff('konzern-halb@test.example', [mother.id], 'write')
    await expect(half.call('costing.groupReport', key)).rejects.toThrow('gibt es nicht')
    await expect(half.call('costing.saveGroupAnswers', { ...key, flags: { haftung: true } })).rejects.toThrow('gibt es nicht')
    expect((await half.fetch(`consolidation/${key.id}/report?end=${end}`)).status).toBe(404)
    const reader = await staff('konzern-liest@test.example', [mother.id, daughter.id], 'read')
    expect((await reader.call('costing.groupNotes', { ...key, paper: 'lage' })).title).toBe('Konzernlagebericht')
    for (const [name, input] of [['saveCashMove', { ...key, from: 'result', to: 'nonCash', amount: 1, text: 'Nein' }], ['resetGroupBlock', { ...key, block: 'allg.gkv' }]] as const) await expect(reader.call(`costing.${name}`, input)).rejects.toThrow('Recht')
  })
})
