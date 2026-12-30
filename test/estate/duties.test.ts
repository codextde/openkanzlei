import { describe, expect, test } from 'bun:test'
import { assessEstate } from '../../src/core/tax/estate/assess.ts'
import { deferralPlan, dutiesOf, reporters } from '../../src/core/tax/estate/duties.ts'
import { entryAid, noticeOf } from '../../src/core/tax/estate/forms.ts'
import { emptyAcquirer, emptyAsset, emptyDebt, emptyEstate, type Estate } from '../../src/core/tax/estate/types.ts'

const euro = (n: number) => n * 100
const estate = (over: Partial<Estate>): Estate => ({ ...emptyEstate('death', '2025-02-10'), acquirers: [{ ...emptyAcquirer('k'), name: 'Kind Beispiel' }], ...over })
const duties = (e: Estate) => dutiesOf(e, assessEstate(e), 'NW')
const notice = (e: Estate) => duties(e).find((d) => d.kind === 'notice')!
const bank = { ...emptyAsset('b', 'bank'), value: euro(100_000), detail: 'Stadtsparkasse' }
const house = { ...emptyAsset('h', 'land'), name: 'Haus', value: euro(400_000), total: 100 }

describe('notice of the acquisition, § 30 ErbStG', () => {
  test('three months from the day of knowledge, moved to the next working day', () => {
    // 10.02. + 3 months = 10.05.2025, a Saturday
    expect(notice(estate({ assets: [bank] })).due).toBe('2025-05-12')
    expect(notice(estate({ assets: [bank], acquirers: [{ ...emptyAcquirer('k'), knownOn: '2025-02-28' }] })).due).toBe('2025-05-28')
  })
  test('no notice with an opened will, unless land, business, unlisted shares or foreign property is in it', () => {
    const will = { will: 'will' as const, official: true }
    expect(notice(estate({ ...will, assets: [bank] })).due).toBeNull()
    expect(notice(estate({ ...will, assets: [bank, house] })).due).toBe('2025-05-12')
    expect(notice(estate({ ...will, assets: [{ ...bank, place: 'eea' }] })).due).toBe('2025-05-12')
  })
  test('the opened will of another heir decides by what this person gets', () => {
    const e = estate({ will: 'will', official: true, acquirers: [{ ...emptyAcquirer('a') }, { ...emptyAcquirer('v'), num: 0 }], assets: [house, { ...bank, to: [{ who: 'v', num: 1, den: 1 }], via: 'legacy' }] })
    expect(duties(e).filter((d) => d.kind === 'notice').map((d) => d.due)).toEqual(['2025-05-12', null])
  })
  test('a notarised gift needs none, any other gift one from both sides', () => {
    const gift = (official: boolean) => notice({ ...estate({ assets: [house], official }), kind: 'gift' })
    expect(gift(true).due).toBeNull()
    expect(gift(false).due).toBe('2025-05-12')
    expect(gift(false).text).toContain('Schenker')
  })
})

describe('return, periods and deferral', () => {
  test('the return has a date only when the office asks, a period under one month is not allowed', () => {
    expect(duties(estate({}))[0]).toMatchObject({ kind: 'return', due: null })
    expect(duties(estate({ filing: { asked: '2025-06-02', due: '2025-07-31', filed: null } }))[0]).toMatchObject({ due: '2025-07-31', text: '' })
    expect(duties(estate({ filing: { asked: '2025-06-02', due: '2025-06-25', filed: null } }))[0]!.text).toContain('ein Monat')
  })
  test('home ten years, business five or seven years, payroll six months more', () => {
    const e = estate({ assets: [{ ...house, home: { area: 100, by: ['k'] } }, { ...emptyAsset('g', 'business'), name: 'Betrieb', value: euro(1_000_000), business: { ...emptyAsset('x', 'business').business!, employees: 12, payroll: euro(400_000) } }] })
    const list = duties(e)
    expect(list.find((d) => d.key === 'home:k')!.due).toBe('2035-02-10')
    expect(list.find((d) => d.key === 'keep:k:g')!.due).toBe('2030-02-10')
    const pay = list.find((d) => d.key === 'payroll:k:g')!
    expect(pay.due).toBe('2030-08-10')
    // 11 to 15 employees: 300 % of 400,000
    expect(pay.text).toContain('1.200.000,00 €')
    e.assets[1]!.business!.option = 'full'
    expect(duties(e).find((d) => d.key === 'keep:k:g')!.due).toBe('2032-02-10')
  })
  test('gift: full allowance again after ten years', () => {
    expect(duties({ ...estate({ assets: [bank] }), kind: 'gift' }).find((d) => d.kind === 'prior')!.due).toBe('2035-02-10')
  })
  test('deferral over seven years: first amount without interest, then half a percent a month', () => {
    const plan = deferralPlan(euro(70_000), { assessedOn: '2025-03-03', deferralYears: 7 }, 'NW')!
    expect(plan.lines.map((l) => l.amount)).toEqual(Array(7).fill(euro(10_000)))
    // 12, 24 ... 72 months from 04.03.2026 on 10,000
    expect(plan.lines.map((l) => l.interest)).toEqual([0, 600, 1_200, 1_800, 2_400, 3_000, 3_600].map(euro))
    expect(plan.interest).toBe(euro(12_600))
    expect(plan.lines.map((l) => l.due)).toEqual(['2026-03-03', '2027-03-03', '2028-03-03', '2029-03-05', '2030-03-04', '2031-03-03', '2032-03-03'])
    expect(deferralPlan(euro(70_000), { assessedOn: '2025-03-03', deferralYears: 12 }, 'NW')!.lines).toHaveLength(7)
  })
  test('who reports without the client, §§ 33, 34 ErbStG', () => {
    expect(reporters(estate({ assets: [bank] })).map((r) => r.who)).toEqual(['Standesamt', 'Stadtsparkasse', 'Nachlassgericht'])
    expect(reporters({ ...estate({ official: true }), kind: 'gift' }).map((r) => r.who)).toEqual(['Notar'])
  })
})

describe('entry aid', () => {
  const line = (e: Estate, form: string, at: string) => entryAid(e, assessEstate(e)).filter((f) => f.form.startsWith(form)).flatMap((f) => f.sections).flatMap((s) => s.rows).filter((r) => r.line === at).map((r) => r.value)
  const e = estate({
    acquirers: [{ ...emptyAcquirer('k'), den: 2 }, { ...emptyAcquirer('s'), den: 2 }],
    assets: [{ ...house, home: { area: 100, by: ['k'] } }, bank, { ...emptyAsset('d', 'bank'), value: euro(50_000) }, { ...emptyAsset('i', 'insurance'), value: euro(20_000), to: [{ who: 's', num: 1, den: 1 }], via: 'contract' }],
    debts: [{ ...emptyDebt('l', 'loan'), value: euro(60_000), asset: 'h' }, { ...emptyDebt('f', 'funeral'), value: euro(9_000) }],
  })
  test('estate: totals and lines of the main form', () => {
    expect(line(e, 'Erbschaftsteuererklärung', '36')).toEqual(['1', '400.000,00 €'])
    expect(line(e, 'Erbschaftsteuererklärung', '53')).toEqual(['100.000,00 €', '50.000,00 €'])
    expect(line(e, 'Erbschaftsteuererklärung', '56')).toEqual(['150.000,00 €'])
    // The insurance goes to the son directly and is not part of the estate.
    expect(line(e, 'Erbschaftsteuererklärung', '71')).toEqual([])
    expect(line(e, 'Erbschaftsteuererklärung', '81')).toEqual(['20.000,00 €'])
    expect(line(e, 'Erbschaftsteuererklärung', '89')).toEqual(['60.000,00 €'])
    expect(line(e, 'Erbschaftsteuererklärung', '99')).toEqual(['9.000,00 €'])
  })
  test('estate: sheets of the acquirers', () => {
    expect(line(e, 'Anlage Erwerber', '23')).toEqual(['1/2', '1/2'])
    expect(line(e, 'Anlage Erwerber', '34')).toEqual(['20.000,00 €'])
    expect(line(e, 'Anlage Steuerbefreiung Familienheim', '16')).toEqual(['400.000,00 €'])
    expect(line(e, 'Anlage Steuerbefreiung Familienheim', '25')).toEqual(['30.000,00 €'])
  })
  test('gift: one form for each acquirer with the group of each debt', () => {
    const gift: Estate = { ...estate({ assets: [{ ...house, rented: 100 }], debts: [{ ...emptyDebt('l', 'assumed'), value: euro(80_000), asset: 'h' }, { ...emptyDebt('n', 'costs'), value: euro(3_000) }], acquirers: [{ ...emptyAcquirer('k'), den: 2 }, { ...emptyAcquirer('s'), den: 2 }] }), kind: 'gift' }
    expect(line(gift, 'Schenkungsteuererklärung', '37')).toEqual(['1', '200.000,00 €', '1', '200.000,00 €'])
    expect(line(gift, 'Schenkungsteuererklärung', '90')).toEqual(['1.500,00 €', '1.500,00 €'])
    // The sheet for let homes belongs to the inheritance return only.
    expect(line(gift, 'Anlage Steuerbefreiung', '2')).toEqual([])
  })
  test('business sheet: line 15 asks only heirs whether they got more than their share', () => {
    const firm = estate({ assets: [{ ...emptyAsset('f', 'business'), value: euro(500_000) }] })
    const sheet = 'Anlage Steuerentlastung für Unternehmensvermögen'
    expect([line(firm, sheet, '2'), line(firm, sheet, '15')]).toEqual([['Erbanfall'], ['nein']])
    const gift: Estate = { ...firm, kind: 'gift' }
    expect([line(gift, sheet, '2'), line(gift, sheet, '15')]).toEqual([['sonstigen Erwerb'], []])
  })
  test('notice: reason and content', () => {
    const r = assessEstate(e)
    const son = noticeOf(e, e.acquirers[1]!, r.acquirers[1]!)
    expect(son.find((s) => s.title === 'Rechtsgrund')!.rows).toEqual([['Erworben durch', 'Erbanfall, Vertrag zugunsten Dritter']])
  })
})
