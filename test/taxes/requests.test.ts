import { beforeAll, describe, expect, test } from 'bun:test'
import { type Client, legalForms } from '../../src/server/module.ts'
import { requests } from '../../src/server/modules/taxes/forms/requests.ts'
import { allGroups } from '../../src/server/modules/taxes/forms/types.ts'
import { saveShareholder, type ShareholderInput } from '../../src/server/modules/closing/shareholders.ts'
import { seal } from '../../src/server/secrets.ts'
import { person } from '../documents/person.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

const address = { street: 'Hafenstraße 4', zip: '89073', city: 'Ulm' }
/** An onboarding form the firm has taken over. */
function intake(client: Client, form: Record<string, unknown>) {
  w.db.insert('intakes', { tokenHash: crypto.randomUUID(), name: client.name, clientId: client.id, status: 'done', expiresAt: '2027-01-01T00:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z', data: seal(w.db, JSON.stringify({ name: client.name, legalForm: client.legalForm, ...address, truth: true, ...form })) })
}
const open = async (client: Client, form: string, year: number) => (await w.call('taxes.openRequest', { clientId: client.id, form, year })).id as number
const read = (client: Client, id: number) => w.call('taxes.return', { clientId: client.id, id })
const save = (client: Client, id: number, values: Record<string, unknown>) => w.call('taxes.save', { clientId: client.id, id, changes: Object.entries(values).map(([path, value]) => ({ path, value })) })
const offered = async (client: Client) => (await w.call('taxes.requests', { clientId: client.id })).map((r: { form: string }) => r.form)
const partner = (values: Partial<ShareholderInput>): ShareholderInput => ({ name: 'Weber', firstName: 'Anna', role: 'unlimited', person: 'natural', manager: true, numerator: 1, denominator: 3, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, ...address, since: null, until: null, ...values })
const levels = (r: { hints: { level: string; text: string }[] }, level: string) => r.hints.filter((h) => h.level === level).map((h) => h.text).join(' ')

describe('Fragebogen zur steuerlichen Erfassung', () => {
  test('Einzelunternehmen: Stammdaten und Aufnahmebogen, Frist einen Monat nach Beginn', async () => {
    const shop = testClient(w.db, { name: 'Café Linde', contact: 'Anna Weber', legalForm: 'einzelunternehmen', profitMethod: 'euer', vatMethod: 'ist', iban: 'DE02120300000000202051', ...address })
    intake(shop, {
      start: '2026-11-02', founding: 'new', activity: 'Café mit eigener Konditorei', profitFirst: 2_000_00, profitNext: 24_000_00, revenueFirst: 12_000_00, revenueNext: 90_000_00, smallBusiness: 'no', employees: 2, wagesFrom: '2026-12-01', wantsVatId: true, church: 'rk', married: true,
      people: [{ name: 'Anna Weber', role: 'owner', birthDate: '1990-05-04', taxId: '12345678911', ...address }],
    })
    expect(await offered(shop)).toEqual(['registerPerson', 'wageRelief', 'taxClass', 'nv', 'exemption48b', 'clearance'])
    const id = await open(shop, 'registerPerson', 2026)
    const r = await read(shop, id)
    expect(r).toMatchObject({ name: 'Fragebogen zur steuerlichen Erfassung 2026', form: 'registerPerson', due: '2026-12-02', outcome: null })
    const at = (path: string) => r.suggestions[path]
    expect(at('person:A/1/lastName')).toEqual({ value: 'Weber', source: 'Stammdaten' })
    expect(at('person:A/1/birthDate')).toEqual({ value: '1990-05-04', source: 'Aufnahmebogen' })
    expect(at('business/1/start').value).toBe('2026-11-02')
    expect(at('activity/1/text').value).toBe('Café mit eigener Konditorei')
    expect([at('forecastFirst:A/1/trade').value, at('forecastNext:A/1/trade').value]).toEqual([2_000_00, 24_000_00])
    expect(at('forecastFirst:A/1/free')).toBeUndefined()
    expect([at('profit/1/method').value, at('vat/1/method').value, at('vat/1/small').value, at('vat/1/vatId').value]).toEqual(['euer', 'ist', 'waive', true])
    expect(at('bank/1/iban').value).toBe('DE02120300000000202051')
    // The questionnaire has no printed form, so there are no lines to name.
    expect(r.lines).toEqual({})
  })

  test('Lohnsteuer: Zeitraum aus der erwarteten Steuer, § 41a Abs. 2 EStG', async () => {
    const c = testClient(w.db, { name: 'Praxis Nord', legalForm: 'freiberufler' })
    const id = await open(c, 'registerPerson', 2026)
    for (const [tax, rhythm] of [[1_080_00, 'year'], [1_080_01, 'quarter'], [5_000_00, 'quarter'], [5_000_01, 'month']] as const) {
      await save(c, id, { 'wages/1/tax': tax })
      expect((await read(c, id)).suggestions['wages/1/rhythm'].value).toBe(rhythm)
    }
  })

  test('ein neuer Beginn verschiebt die Frist, am Wochenende auf den nächsten Werktag', async () => {
    const c = testClient(w.db, { name: 'Neu, Nora', legalForm: 'freiberufler' })
    const id = await open(c, 'registerPerson', 2026)
    expect((await read(c, id)).due).toBeNull()
    expect(levels(await read(c, id), 'wrong')).toContain('Beginn')
    await save(c, id, { 'business/1/start': '2026-04-01' })
    expect((await read(c, id)).due).toBe('2026-05-04')
    await save(c, id, { 'business/1/start': '2026-04-13' })
    expect((await read(c, id)).due).toBe('2026-05-13')
  })

  test('Umsatzgrenzen: 25.000 € für Kleinunternehmer im Gründungsjahr, 800.000 € für die Istversteuerung', async () => {
    const c = testClient(w.db, { name: 'Klein, Karl', legalForm: 'freiberufler' })
    const id = await open(c, 'registerPerson', 2026)
    await save(c, id, { 'vat/1/small': 'use', 'vat/1/first': 25_000_00 })
    expect(levels(await read(c, id), 'check')).not.toContain('25.000')
    await save(c, id, { 'vat/1/first': 25_000_01 })
    expect(levels(await read(c, id), 'check')).toContain('25.000')
    await save(c, id, { 'vat/1/small': 'waive', 'vat/1/method': 'ist', 'vat/1/reason': 'turnover', 'vat/1/first': 800_000_01 })
    expect(levels(await read(c, id), 'check')).toContain('800.000')
  })

  test('Kapitalgesellschaft: Gesellschafter und Geschäftsführung aus den Stammdaten, überschreibbar', async () => {
    const c = testClient(w.db, { name: 'Linde GmbH', legalForm: 'gmbh', ...address, registerCourt: 'Ulm', registerNumber: 'HRB 12' })
    const anna = saveShareholder(w.db, c, partner({ role: 'shareholder', numerator: 3, denominator: 5, nominal: 15_000_00, taxId: '12345678911' }))
    const ben = saveShareholder(w.db, c, partner({ name: 'Bauer', firstName: 'Ben', role: 'shareholder', manager: false, numerator: 2, denominator: 5, nominal: 10_000_00 }))
    expect(await offered(c)).toEqual(['registerCompany', 'registerForeign', 'exemption48b', 'clearance'])
    const id = await open(c, 'registerCompany', 2026)
    const r = await read(c, id)
    expect(r.data.holder.map((x: { id: string }) => x.id)).toEqual([`buch-${anna}`, `buch-${ben}`])
    expect(r.data.manager.map((x: { id: string }) => x.id)).toEqual([`buch-${anna}`])
    expect(r.suggestions[`holder/buch-${anna}/nominal`]).toEqual({ value: 15_000_00, source: 'Gesellschafter' })
    expect(r.suggestions[`holder/buch-${anna}/share`].value).toBe(60)
    expect(r.suggestions['capital/1/amount'].value).toBe(25_000_00)
    expect(r.suggestions['register/1/state'].value).toBe('entered')
    await save(c, id, { [`holder/buch-${ben}/birthDate`]: '1980-01-02' })
    expect((await read(c, id)).data.holder.find((x: { id: string }) => x.id === `buch-${ben}`).values).toEqual({ birthDate: '1980-01-02' })
    await expect(w.call('taxes.openRequest', { clientId: c.id, form: 'wageRelief', year: 2026 })).rejects.toThrow('Rechtsform')
  })

  test('Personengesellschaft: der erwartete Gewinn verteilt sich ohne Rundungsrest', async () => {
    const c = testClient(w.db, { name: 'Weber und andere GbR', legalForm: 'gbr' })
    const ids = ['Anna', 'Ben', 'Cem'].map((firstName) => saveShareholder(w.db, c, partner({ firstName })))
    intake(c, { start: '2026-10-01', profitFirst: 100_00, profitNext: 30_000_00 })
    const r = await read(c, await open(c, 'registerPartnership', 2026))
    const shares = ids.map((id) => r.suggestions[`partner/buch-${id}/profitFirst`].value)
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100_00)
    expect(shares.toSorted()).toEqual([33_33, 33_33, 33_34])
    expect(r.suggestions[`partner/buch-${ids[0]}/profitNext`].value).toBe(10_000_00)
  })
})

describe('Antrag auf Lohnsteuer-Ermäßigung, § 39a EStG', () => {
  let eva: Client
  let id: number
  beforeAll(async () => {
    eva = testClient(w.db, { name: 'Muster, Eva', contact: 'Eva Muster', legalForm: 'privat', state: 'BY' })
    id = await open(eva, 'wageRelief', 2026)
  })
  const item = async (key: string) => (await w.call('taxes.addEntry', { clientId: eva.id, id, key })).item as string

  test('unter 600 € ist der Antrag unzulässig, Abs. 2 Satz 4', async () => {
    expect(await read(eva, id)).toMatchObject({ due: '2026-11-30' })
    await save(eva, id, { 'income:A/1/gross': 50_000_00, 'costs:A/1/tools': 1_830_00 })
    const r = await read(eva, id)
    // 1,830 less the lump sum of 1,230 is exactly 600, which does not exceed the limit.
    expect(r.outcome.headline).toEqual([{ label: 'Zählt für die Grenze von 600 €', amount: 600_00 }, { label: 'Freibetrag im Jahr, geschätzt', amount: 600_00 }])
    expect(levels(r, 'wrong')).toContain('600 €')
  })

  test('Freibetrag: Werbungskosten, Sonderausgaben, Behinderung, das Vierfache der Handwerkerermäßigung', async () => {
    const way = await item('commute:A')
    const gift = await item('donation')
    const bill = await item('household')
    await save(eva, id, {
      [`commute:A/${way}/days`]: 220, [`commute:A/${way}/km`]: 40, [`commute:A/${way}/car`]: true, 'costs:A/1/tools': 500_00, 'costs:A/1/union': 300_00,
      [`donation/${gift}/amount`]: 400_00, 'disability:A/1/degree': 50, [`household/${bill}/kind`]: 'craftsmen', [`household/${bill}/labour`]: 2_000_00,
    })
    const r = await read(eva, id)
    // Way: 220 x 40 x 0.38 = 3,344; with tools 3,844, over the lump sum 2,614; union dues 300 on top; donations 400.
    // Allowance: 2,914 + (400 - 36) + 1,140 (§ 33b) + 4 x 20 % of 2,000.
    expect(r.outcome.headline.map((h: { amount: number }) => h.amount)).toEqual([3_314_00, 6_018_00])
    expect(levels(r, 'wrong')).toBe('')
    expect(r.lines['special/1/churchRefund']).toBeUndefined()
    expect([r.lines[`commute:A/${way}/days`].line, r.lines['disability:A/1/degree'].line, r.lines[`household/${bill}/labour`].line]).toEqual(['7', '16', '6 bis 8'])
  })

  test('außergewöhnliche Kosten zählen für die Grenze ganz, für den Freibetrag über der zumutbaren Belastung', async () => {
    const c = testClient(w.db, { name: 'Krank, Kai', legalForm: 'privat' })
    const request = await open(c, 'wageRelief', 2026)
    const entry = (await w.call('taxes.addEntry', { clientId: c.id, id: request, key: 'burden' })).item
    await save(c, request, { 'income:A/1/gross': 41_230_00, [`burden/${entry}/amount`]: 3_000_00 })
    // Total income 40,000; § 33 Abs. 3 EStG: 5 % of 15,340 and 6 % of the rest = 767.00 + 1,479.60.
    expect((await read(c, request)).outcome.headline.map((h: { amount: number }) => h.amount)).toEqual([3_000_00, 754_00])
  })

  test('beginnt mit den Angaben der letzten Einkommensteuererklärung', async () => {
    const c = testClient(w.db, { name: 'Vor, Jana', contact: 'Jana Vor', legalForm: 'privat' })
    const est = (await w.call('taxes.open', { clientId: c.id, year: 2025, kind: 'est' })).id
    const job = (await w.call('taxes.addEntry', { clientId: c.id, id: est, key: 'job:A' })).item
    await save(c, est, { [`job:A/${job}/gross`]: 48_000_00, 'costs:A/1/homeOffice': 90, 'special/1/churchPaid': 800_00 })
    const r = await read(c, await open(c, 'wageRelief', 2027))
    expect(r.suggestions['income:A/1/gross']).toEqual({ value: 48_000_00, source: 'Einkommensteuer 2025' })
    expect(r.suggestions['costs:A/1/homeOffice'].value).toBe(90)
    expect(r.suggestions['special/1/churchPaid'].value).toBe(800_00)
    expect(r.name).toBe('Antrag auf Lohnsteuer-Ermäßigung 2027')
  })
})

describe('Nichtveranlagungsbescheinigung, § 44a Abs. 2 EStG', () => {
  test('rechnet, ob Steuer anfällt, und kennt die Zeilen des Vordrucks', async () => {
    const c = testClient(w.db, { name: 'Alt, Alma', contact: 'Alma Alt', legalForm: 'privat' })
    const id = await open(c, 'nv', 2026)
    await save(c, id, { 'expected:A/1/pension': 14_000_00, 'expected:A/1/pensionStart': '2010-03-01', 'expected:A/1/dividends': 3_000_00 })
    const low = await read(c, id)
    // 60 % of 14,000 less 102, 3,000 less 1,000, less 36.
    expect(low.outcome.headline).toEqual([{ label: 'Zu versteuerndes Einkommen', amount: 10_262_00 }, { label: 'Grundfreibetrag', amount: 12_348_00 }, { label: 'Einkommensteuer', amount: 0 }])
    expect(low.lines['expected:A/1/pension'].line).toBe('44')
    expect(low.lines['person:A/1/taxId'].line).toBe('3')
    expect(levels(low, 'wrong')).toBe('')
    await save(c, id, { 'expected:A/1/pension': 30_000_00 })
    expect(levels(await read(c, id), 'wrong')).toContain('Grundfreibetrag')
    await save(c, id, { 'expected:A/1/pension': 14_000_00, 'expected:A/1/dividends': 900_00 })
    expect(levels(await read(c, id), 'check')).toContain('Freistellungsauftrag')
  })
  test('Eingabehilfe als PDF und CSV', async () => {
    const c = testClient(w.db, { name: 'Neu, Nils', legalForm: 'privat' })
    const id = await open(c, 'nv', 2026)
    await save(c, id, { 'expected:A/1/dividends': 1_200_00 })
    const csv = await (await w.fetch(`taxes/${c.id}/${id}/entry-aid.csv`)).text()
    expect(csv).toMatch(/"40";;"Dividenden, Zinsen";"1\.200,00"/)
    expect(new TextDecoder().decode((await (await w.fetch(`taxes/${c.id}/${id}/entry-aid.pdf`)).arrayBuffer()).slice(0, 5))).toBe('%PDF-')
  })
})

describe('Schreiben an das Finanzamt', () => {
  let bau: Client
  beforeAll(() => void (bau = testClient(w.db, { name: 'Bau Süd GmbH', legalForm: 'gmbh', taxNumber: '88123/45678', ...address })))

  test('Freistellungsbescheinigung: höchstens drei Jahre, Brief mit Zeitraum', async () => {
    const id = await open(bau, 'exemption48b', 2026)
    await save(bau, id, { 'scope/1/from': '2026-07-01', 'scope/1/until': '2029-07-01' })
    expect(levels(await read(bau, id), 'wrong')).toContain('drei Jahre')
    await save(bau, id, { 'scope/1/until': '2029-06-30' })
    expect(levels(await read(bau, id), 'wrong')).toBe('')
    const draft = await w.call('taxes.requestLetter', { clientId: bau.id, id })
    expect(draft.subject).toContain('88123/45678')
    expect(draft.body).toContain('vom 01.07.2026 bis zum 30.06.2029')
    expect(draft.body).toContain('§ 48b')
    const { documentId } = await w.call('taxes.sendRequestLetter', { clientId: bau.id, id, ...draft, channel: 'post' })
    expect(w.db.value('SELECT clientId FROM documents WHERE id = ?', [documentId])).toBe(bau.id)
    await w.call('taxes.markFiled', { clientId: bau.id, id, date: '2026-06-20', ticket: null })
    expect((await read(bau, id)).status).toBe('filed')
    // The next one of the same year is a new application.
    const next = await open(bau, 'exemption48b', 2026)
    expect(next).not.toBe(id)
    expect((await read(bau, next)).title).toBe('Freistellungsbescheinigung für Bauleistungen (2)')
  })
  test('ein einzelner Auftrag nennt den Leistungsempfänger', async () => {
    const id = await open(bau, 'exemption48b', 2027)
    await save(bau, id, { 'scope/1/kind': 'order' })
    expect(levels(await read(bau, id), 'wrong')).toContain('Auftrag')
    const order = (await w.call('taxes.addEntry', { clientId: bau.id, id, key: 'order' })).item
    await save(bau, id, { [`order/${order}/customer`]: 'Stadt Ulm', [`order/${order}/work`]: 'Rohbau Kita', [`order/${order}/amount`]: 120_000_00 })
    expect((await w.call('taxes.requestLetter', { clientId: bau.id, id })).body).toMatch(/Stadt Ulm.*Rohbau Kita.*120\.000,00/)
  })
  test('Bescheinigung in Steuersachen', async () => {
    const id = await open(bau, 'clearance', 2026)
    await save(bau, id, { 'use/1/recipient': 'Vergabestelle Ulm', 'use/1/reason': 'Vergabe 2026-14', 'use/1/copies': 2 })
    const { body, subject } = await w.call('taxes.requestLetter', { clientId: bau.id, id })
    expect(subject).toContain('Bescheinigung in Steuersachen')
    expect(body).toContain('Vergabestelle Ulm')
    expect(body).toContain('in 2 Ausfertigungen')
  })
  test('für ELSTER-Anträge gibt es keinen Brief', async () => {
    const c = testClient(w.db, { name: 'Ohne, Olga', legalForm: 'privat' })
    await expect(w.call('taxes.requestLetter', { clientId: c.id, id: await open(c, 'nv', 2026) })).rejects.toThrow('Vordruck')
  })
})

test('Rechte: Mandanten sehen die Anträge, anlegen und schreiben kann sie die Kanzlei', async () => {
  const c = testClient(w.db, { name: 'Recht, Rita', legalForm: 'privat' })
  const other = testClient(w.db, { name: 'Fremd, Fritz', legalForm: 'privat' })
  const id = await open(c, 'nv', 2026)
  const reader = person(w, 'client', [[c.id, { steuern: 'read' }]])
  const writer = person(w, 'client', [[c.id, { steuern: 'write' }]])
  expect((await reader.call('taxes.return', { clientId: c.id, id })).form).toBe('nv')
  for (const who of [reader, writer]) await expect(who.call('taxes.openRequest', { clientId: c.id, form: 'nv', year: 2027 })).rejects.toThrow()
  await expect(writer.call('taxes.sendRequestLetter', { clientId: c.id, id, subject: 'Antrag', body: 'Ein Text, der lang genug ist.', channel: 'post' })).rejects.toThrow()
  await expect(w.call('taxes.return', { clientId: other.id, id })).rejects.toThrow('gibt es nicht')
})

test('jede Vorlage ist in sich stimmig', () => {
  for (const { form, legalForms: fits } of Object.values(requests)) {
    const groups = allGroups(form)
    expect(new Set(groups.map((g) => g.id)).size).toBe(groups.length)
    for (const g of groups) {
      expect(new Set(g.fields.map((f) => f.id)).size).toBe(g.fields.length)
      for (const annex of [g.form, ...g.fields.flatMap((f) => f.form ?? [])]) expect(Object.keys(form.forms)).toContain(annex)
      if (g.name) expect(g.fields.map((f) => f.id)).toContain(g.name)
    }
    for (const f of fits) expect(Object.keys(legalForms)).toContain(f)
  }
})
