import { describe, expect, test } from 'bun:test'
import { reminderFee } from '../../src/core/public/dunning.ts'
import { byPrefix, placeOf, type StateProfile, shipped, states } from '../../src/core/public/state.ts'
import { deferralInterest } from '../../src/core/public/interest.ts'
import { booksOf } from '../../src/server/modules/public/base.ts'
import { requireBudget } from '../../src/server/modules/public/budget.ts'
import { remedyText } from '../../src/server/modules/public/noticePdf.ts'
import { statuteContent } from '../../src/server/modules/public/statute.ts'
import { getClient } from '../../src/server/access.ts'
import { world } from '../helpers.ts'
import { order, productIn, town } from './town.ts'

interface Example {
  /** Accounts and product groups in the documents of the state, without what the program adds. */
  accounts: number
  groups: number
  lives: number
  /** Accounts of the small example. */
  tax: string
  office: string
  road: string
  loan: string
  /** Where the bank, the road and the loan stand in the balance sheet. */
  places: { bank: string; road: string; loan: string }
}
const examples: Record<string, Example> = {
  NI: { accounts: 905, groups: 87, lives: 741, tax: '3012', office: '4431', road: '0350', loan: '2317', places: { bank: '4', road: '2.3', loan: '2.1.2' } },
  BB: { accounts: 866, groups: 86, lives: 0, tax: '4012', office: '5431', road: '0451', loan: '3217', places: { bank: '2.4', road: '1.2.3', loan: '4.2' } },
  BY: { accounts: 822, groups: 86, lives: 0, tax: '4012', office: '5431', road: '0482', loan: '3217', places: { bank: 'B.IV', road: 'A.II.3', loan: 'D.II' } },
  SN: { accounts: 807, groups: 102, lives: 171, tax: '3012', office: '4431', road: '0380', loan: '2317', places: { bank: '2.d', road: '1.c.cc', loan: '4.b' } },
  BW: { accounts: 810, groups: 105, lives: 495, tax: '3012', office: '4431', road: '0350', loan: '2317', places: { bank: '1.3.8', road: '1.2.3', loan: '4.2' } },
  HE: { accounts: 383, groups: 86, lives: 0, tax: '5552', office: '6810', road: '0610', loan: '4201', places: { bank: '2.4', road: '1.2.3', loan: '4.2.1' } },
  RP: { accounts: 1560, groups: 103, lives: 0, tax: '4012', office: '5631', road: '0482', loan: '3151', places: { bank: '2.4', road: '1.2.4', loan: '4.2.1' } },
  MV: { accounts: 1633, groups: 104, lives: 161, tax: '4012', office: '5631', road: '0482', loan: '3151', places: { bank: '2.4', road: '1.2.4', loan: '4.2.1' } },
  ST: { accounts: 759, groups: 88, lives: 148, tax: '4012', office: '5431', road: '0421', loan: '3217', places: { bank: '2.4.1', road: '1.2.3', loan: '4.2' } },
}
const w = await world()
const longest = (starts: string[], nr: string) => Math.max(0, ...starts.filter((s) => nr.startsWith(s)).map((s) => s.length))
function classOf(p: StateProfile, nr: string) {
  return (Object.keys(p.classes) as (keyof StateProfile['classes'])[]).filter((k) => longest(p.classes[k], nr)).sort((a, b) => longest(p.classes[b], nr) - longest(p.classes[a], nr))[0]
}

describe('Kontenrahmen der Länder', () => {
  test('jedes ausgelieferte Land hat ein Beispiel', () => expect(shipped.filter((s) => s !== 'NW')).toEqual(Object.keys(examples)))

  for (const [state, x] of Object.entries(examples)) {
    const p = states[state]!
    test(`${p.name}: vollständig nach der Quelle`, () => {
      const own = new Set(p.ownAccounts)
      expect(p.frame.filter((a) => !own.has(a.nr))).toHaveLength(x.accounts)
      expect(new Set(p.frame.map((a) => a.nr)).size).toBe(p.frame.length)
      expect(new Set(p.areas.flatMap((a) => a.groups.map((g) => g.nr))).size).toBe(x.groups)
      expect(p.areas.flatMap((a) => a.groups)).toHaveLength(x.groups)
      expect(p.lives).toHaveLength(x.lives)
    })
    test(`${p.name}: jedes Konto hat genau einen Platz`, () => {
      const lost: string[] = []
      // Rhineland-Palatinate nets income and expenses in the rows of its balances.
      const fits = (row: { kind: string; label: string } | undefined, side: 'in' | 'out') => row?.kind === side || /^(Saldo|Veränderung) /.test(row?.label ?? '')
      for (const { nr, kind } of p.frame) {
        const c = classOf(p, nr)
        if (kind === 'carry') continue
        if (c === 'income' || c === 'expense') {
          const row = p.result[placeOf(p.result, nr)] ?? p.internal[placeOf(p.internal, nr)] ?? p.resultNotes[placeOf(p.resultNotes, nr)]
          if (!fits(row, c === 'income' ? 'in' : 'out')) lost.push(nr)
        } else if (c === 'receipt' || c === 'payment') {
          const side = c === 'receipt' ? 'in' : 'out'
          const row = p.finance[placeOf(p.finance, nr)]
          if (row ? !fits(row, side) : !longest([...p.foreign[side], ...p.unclear[side]], nr)) lost.push(nr)
        } else if (placeOf(p.balance.assets, nr) >= 0 === placeOf(p.balance.liabilities, nr) >= 0 || placeOf(p.balance.assets, nr) >= 0 !== (c === 'asset')) lost.push(nr)
      }
      expect(lost).toEqual([])
    })
    test(`${p.name}: alles, worauf die Regeln zeigen, gibt es`, () => {
      const have = new Set(p.frame.map((a) => a.nr))
      const named = [...Object.values(p.accounts), ...Object.values(p.claims), ...Object.values(p.debts), ...Object.values(p.grantIncome), ...Object.values(p.levies), ...Object.values(p.flows).flat()]
      expect(named.filter((nr) => !have.has(nr))).toEqual([])
      expect(p.lives.filter((l) => !p.frame.some((a) => a.asset && a.nr.startsWith(l.account)))).toEqual([])
    })
    test(`${p.name}: Ergebnis-, Finanz- und Vermögensrechnung hängen zusammen, von Hand gerechnet`, async () => {
      const { bank, generalReserve } = p.accounts
      const t = await town(w, { state, opening: { [x.road]: 100_000_00, [bank]: 50_000_00, [generalReserve]: -110_000_00, [x.loan]: -40_000_00 } })
      const { clientId } = t
      // Taxes of 1,000 paid; office costs of 300 paid and 200 still open; a road of 5,000 paid with a loan of 4,000.
      await order(t, { direction: 'in', date: '2026-02-01', amount: 1_000_00, product: productIn(state, '611'), account: x.tax })
      await order(t, { direction: 'out', date: '2026-02-01', amount: 300_00, product: productIn(state, '111'), account: x.office })
      await order(t, { direction: 'out', date: '2026-02-01', due: '2026-12-01', amount: 200_00, product: productIn(state, '111'), account: x.office })
      await order(t, { direction: 'out', date: '2026-03-01', amount: 5_000_00, product: productIn(state, '541'), account: x.road })
      await order(t, { direction: 'in', date: '2026-03-01', amount: 4_000_00, product: productIn(state, '611'), account: x.loan })
      for (const i of await t.cashA.call('public.items', { clientId, direction: 'in' })) await t.cashA.call('public.receive', { clientId, date: '2026-03-10', account: bank, amount: i.open, reference: i.reference })
      const due = (await t.cashA.call('public.dueItems', { clientId, direction: 'out', until: '2026-03-31' })) as { id: number }[]
      const { id } = await t.cashA.call('public.prepareRun', { clientId, direction: 'out', date: '2026-03-31', account: bank, itemIds: due.map((d) => d.id) })
      await t.cashB.call('public.releaseRun', { clientId, id })

      const read = async (kind: 'result' | 'finance') => {
        const r = await w.call('public.report', { clientId, year: 2026, kind })
        return (nr: string) => [...r.rows, ...r.notes].find((y: { nr: string }) => y.nr === nr)!.values[3] as number
      }
      const [result, finance] = [await read('result'), await read('finance')]
      expect(result(p.rows.result)).toBe(500_00)
      expect([p.rows.currentIn, p.rows.currentOut, p.rows.investOut].map(finance)).toEqual([1_000_00, 300_00, 5_000_00])
      expect(p.rows.change.reduce((n, nr) => n + (nr.startsWith('-') ? -finance(nr.slice(1)) : finance(nr)), 0)).toBe(-300_00)
      expect(p.rows.loansIn.reduce((n, nr) => n + finance(nr), 0)).toBe(4_000_00)
      const sheet = await w.call('public.balanceSheet', { clientId, year: 2026 })
      const value = (side: 'assets' | 'liabilities', place: string) => sheet[side].find((y: { id: string }) => y.id === place).value as number
      expect([value('assets', x.places.bank), value('assets', x.places.road), value('liabilities', x.places.loan), value('liabilities', p.places.debts)]).toEqual([49_700_00, 105_000_00, 44_000_00, 44_200_00])
      expect(value('liabilities', p.places.equity)).toBe(110_500_00)
      expect([sheet.gap, ...sheet.total]).toEqual([0, 154_700_00, 154_700_00])
      const bad = (await w.call('public.closing', { clientId, year: 2026 })).checks.filter((c: { state: string; key: string }) => c.state === 'error' && c.key !== 'assets')
      expect(bad).toEqual([])
    })
    test(`${p.name}: Haushalt und Haushaltssatzung nach dem Muster des Landes`, async () => {
      const t = await town(w, { state, opening: { [p.accounts.bank]: 50_000_00, [p.accounts.generalReserve]: -50_000_00 } })
      const { clientId } = t
      const { id } = await t.clerk.call('public.createBudget', { clientId, year: 2026 })
      await t.clerk.call('public.saveMeasure', { clientId, nr: 'S1', name: 'Ausbau Bachstraße', product: productIn(state, '541'), total: 20_000_00 })
      const line = (product: string, account: string, amount: number, measure = '') => ({ product: productIn(state, product), account, amount, measure })
      await t.clerk.call('public.saveLines', { clientId, budgetId: id, lines: [line('611', x.tax, 10_000_00), line('111', x.office, 3_000_00), line('541', byPrefix(p.flows, x.road)![1], 20_000_00, 'S1'), line('611', byPrefix(p.flows, x.loan)![0], 15_000_00)] })
      const { totals } = await t.clerk.call('public.budget', { clientId, year: 2026 })
      expect(totals).toMatchObject({ income: 10_000_00, expenses: 3_000_00, result: 7_000_00, currentIn: 10_000_00, currentOut: 3_000_00, investOut: 20_000_00, loansIn: 15_000_00, loans: 15_000_00, change: 2_000_00 })
      await t.chief.call('public.adoptBudget', { clientId, id, adoptedOn: '2026-01-15' })
      const books = booksOf(w.db, getClient(w.db, clientId))
      const text = JSON.stringify(statuteContent(books, requireBudget(books, id)))
      for (const part of ['10.000,00', '3.000,00', '20.000,00', '15.000,00', p.texts.council, '15.01.2026']) expect(text).toContain(part)
      expect(text).not.toContain('{{')
      if (p.remedy.text) expect(remedyText(books)).toContain('innerhalb eines Monats')
      else expect(() => remedyText(books)).toThrow()
    })
  }
})

/** Result of a year with the given orders, as it stands in the opening balance of the next. */
async function carried(state: string, year: number, opening: Record<string, number>, orders: { direction: 'in' | 'out'; account: string; amount: number }[]) {
  const t = await town(w, { state, start: `${year}-01-01`, opening })
  for (const o of orders) await order(t, { date: `${year}-05-01`, product: productIn(state, '111'), ...o })
  w.db.run('INSERT INTO fiscalYears (clientId, name, start, end) VALUES (?, ?, ?, ?)', [t.clientId, `${year + 1}`, `${year + 1}-01-01`, `${year + 1}-12-31`])
  await w.call('public.carryForward', { clientId: t.clientId, year })
  const { balances } = await w.call('public.opening', { clientId: t.clientId, year: year + 1 })
  return { t, of: (account: string) => 0 - (balances.find((x: { account: string }) => x.account === account)?.amount ?? 0) }
}

describe('Jahresergebnis nach Landesrecht', () => {
  test('§ 24 Abs. 1 SächsKomHVO: ein Fehlbetrag nimmt beide Rücklagen, der Rest wird vorgetragen', async () => {
    const { of } = await carried('SN', 2026, { 1711: 1_000_00, 2010: -920_00, 2021: -30_00, 2022: -50_00 }, [{ direction: 'out', account: '4431', amount: 100_00 }])
    expect(['2010', '2021', '2022', '2051'].map(of)).toEqual([920_00, 0, 0, -20_00])
  })
  test('§ 24 Abs. 1 SächsKomHVO: der Überschuss des Sonderergebnisses deckt den ordentlichen Fehlbetrag', async () => {
    const { of } = await carried('SN', 2026, { 1711: 1_000_00, 2010: -1_000_00 }, [{ direction: 'out', account: '4431', amount: 100_00 }, { direction: 'in', account: '5012', amount: 70_00 }])
    expect(['2021', '2022', '2051', '2052'].map(of)).toEqual([0, 0, -30_00, 0])
  })
  test('§ 25 Abs. 4 GemHVO BW: ein Fehlbetrag beim Sonderergebnis geht nach der Rücklage auf das Basiskapital', async () => {
    const { of } = await carried('BW', 2026, { 1711: 1_000_00, 2001: -900_00, 2010: -60_00, 2020: -40_00 }, [{ direction: 'out', account: '5113', amount: 100_00 }])
    expect(['2001', '2010', '2020', '2061'].map(of)).toEqual([840_00, 60_00, 0, 0])
  })
  test('§ 25 Abs. 1 bis 3 GemHVO BW: ein ordentlicher Fehlbetrag wird nach beiden Rücklagen vorgetragen', async () => {
    const { of } = await carried('BW', 2026, { 1711: 1_000_00, 2001: -900_00, 2010: -60_00, 2020: -40_00 }, [{ direction: 'out', account: '4431', amount: 130_00 }])
    expect(['2001', '2010', '2020', '2061'].map(of)).toEqual([900_00, 0, 0, -30_00])
  })
  test('§§ 22, 23 KomHKV: bis 2026 zwei Rücklagen, ab 2027 eine Rücklage des Gesamtergebnisses', async () => {
    const orders = [{ direction: 'in' as const, account: '4012', amount: 80_00 }, { direction: 'out' as const, account: '5911', amount: 30_00 }]
    const old = await carried('BB', 2026, { 1811: 1_000_00, 2011: -1_000_00 }, orders)
    expect(['2021', '2022', '2026', '2031', '2032', '2033'].map(old.of)).toEqual([80_00, 0, 0, 0, -30_00, 0])
    const now = await carried('BB', 2027, { 1811: 1_000_00, 2011: -980_00, 2026: -20_00 }, orders)
    expect(['2021', '2022', '2026', '2031', '2032', '2033'].map(now.of)).toEqual([0, 0, 70_00, 0, 0, 0])
  })
  test('ein Überschuss deckt zuerst den vorgetragenen Fehlbetrag', async () => {
    const { of } = await carried('BB', 2027, { 1811: 1_000_00, 2011: -1_050_00, 2033: 50_00 }, [{ direction: 'in', account: '4012', amount: 80_00 }])
    expect(['2026', '2033'].map(of)).toEqual([30_00, 0])
  })
  test('Niedersachsen: ordentliches und außerordentliches Ergebnis haben je eine Überschussrücklage', async () => {
    const { t, of } = await carried('NI', 2026, { 1711: 1_000_00, 2001: -900_00, 2010: -100_00 }, [{ direction: 'in', account: '3012', amount: 80_00 }])
    expect(of(states.NI!.accounts.result)).toBe(80_00)
    const { suggestion } = await w.call('public.closing', { clientId: t.clientId, year: 2027 })
    expect(suggestion).toEqual({ equalisation: 80_00, general: 0, lossCarried: 0 })
  })
  test('Rheinland-Pfalz und Mecklenburg-Vorpommern: ohne Ausgleichsrücklage geht das ganze Ergebnis an einen Posten', async () => {
    for (const state of ['RP', 'MV']) {
      const { accounts } = states[state]!
      const { t, of } = await carried(state, 2026, { [accounts.bank]: 1_000_00, [accounts.generalReserve]: -1_000_00 }, [{ direction: 'out', account: '5631', amount: 100_00 }])
      expect([accounts.result, accounts.generalReserve].map(of)).toEqual([-100_00, 1_000_00])
      const { suggestion } = await w.call('public.closing', { clientId: t.clientId, year: 2027 })
      expect(suggestion).toEqual({ equalisation: 0, general: -100_00, lossCarried: 0 })
      await t.chief.call('public.useResult', { clientId: t.clientId, date: '2027-06-30', ...suggestion })
      expect((await w.call('public.closing', { clientId: t.clientId, year: 2027 })).waiting).toBe(0)
    }
  })
  test('Sachsen-Anhalt, Muster 17: ein Fehlbetrag nimmt die Rücklage aus dem ordentlichen Ergebnis, der Rest wird vorgetragen', async () => {
    const { t } = await carried('ST', 2026, { 1811: 1_000_00, 2010: -940_00, 2011: -60_00 }, [{ direction: 'out', account: '5431', amount: 130_00 }])
    expect((await w.call('public.closing', { clientId: t.clientId, year: 2027 })).suggestion).toEqual({ equalisation: -60_00, general: 0, lossCarried: -70_00 })
  })
})

describe('Mahngebühr nach Landesrecht', () => {
  const fee = (state: string, claims: number, own: number | null = null) => reminderFee(claims, states[state]!.dunning, false, own)
  test('§ 2 VwVKostVO Niedersachsen: Stufen', () => expect([1_00, 10_000_00].map((n) => fee('NI', n))).toEqual([4_00, 20_00]))
  test('§ 4 BbgKostO: 5 Euro bis 500 Euro, darüber 1 Prozent, höchstens 100 Euro', () => expect([500_00, 1_500_00, 50_000_00].map((n) => fee('BB', n))).toEqual([5_00, 15_00, 100_00]))
  test('§ 1 LVwVGKO Baden-Württemberg: 0,5 Prozent, mindestens 4 und höchstens 75 Euro', () => expect([100_00, 800_00, 2_000_00, 100_000_00].map((n) => fee('BW', n))).toEqual([4_00, 4_00, 10_00, 75_00]))
  test('Sachsen und Bayern: der eigene Betrag bleibt im Rahmen des Landes', () => expect([fee('SN', 1_00), fee('SN', 1_00, 12_00), fee('SN', 1_00, 90_00), fee('BY', 1_00)]).toEqual([8_00, 12_00, 40_00, 5_00]))
})

describe('Wahl des Landes', () => {
  test('lässt sich bis zur ersten Buchung ändern, danach nicht mehr', async () => {
    const t = await town(w, { state: 'NI' })
    const { clientId } = t
    await w.call('public.setUp', { clientId, state: 'SN' })
    const info = await w.call('public.info', { clientId })
    expect([info.state, info.changeable]).toEqual(['SN', true])
    expect(w.db.value("SELECT COUNT(*) FROM accountOverrides WHERE clientId = ? AND source = 'public:ni'", [clientId])).toBe(0)
    await expect(w.call('public.setUp', { clientId, state: 'BW' })).rejects.toThrow('Diese Produkte kennt der Produktrahmen für Baden-Württemberg nicht')
    await order(t, { direction: 'out', date: '2026-02-01', amount: 10_00, product: '111', account: '4431' })
    await expect(w.call('public.setUp', { clientId, state: 'NI' })).rejects.toThrow()
  })
  test('ein Land ohne Kontenrahmen wird abgelehnt', async () => {
    const { clientId } = await town(w)
    await expect(w.call('public.setUp', { clientId, state: 'SH' })).rejects.toThrow('Rechtsportal')
  })
})

describe('Abgaben nach Landesrecht', () => {
  test('Stundungszinsen: 0,5 Prozent im Monat oder 2 Prozentpunkte über dem Basiszins', () => {
    const plan = { from: '2025-12-31', to: '2026-06-30', amount: 10_000_00 }
    expect(deferralInterest([plan])).toBe(300_00)
    // § 12 KAG Brandenburg, Art. 13 KAG Bayern: base rate of 1.27 percent and 2 points for half a year.
    expect(deferralInterest([{ ...plan, aboveBase: 2 }])).toBe(163_00)
  })
  test('Kalkulationszeitraum: § 5 Abs. 2 NKAG drei Jahre, § 14 Abs. 2 KAG BW fünf Jahre', async () => {
    const save = async (state: string, years: number) => {
      const t = await town(w, { state })
      const data = { years, costs: [], income: [], depreciation: 0, capital: 0, foreignCapital: 0, interestRate: 0, publicShare: 0, carried: 0, tariffs: [{ key: 'schmutz', label: 'Schmutzwasser', unit: 'm³', quantity: 100, weight: 1, fixed: null }] }
      return t.clerk.call('public.saveFeeCalc', { clientId: t.clientId, name: 'Abwasser', product: productIn(state, '538'), from: 2027, to: 2026 + years, data })
    }
    await expect(save('NI', 4)).rejects.toThrow('höchstens 3 Jahre')
    await save('NI', 3)
    await save('BW', 5)
  })
})
