import { beforeAll, describe, expect, test } from 'bun:test'
import { sendable } from '../../src/core/elster/envelope.ts'
import { today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { saveShareholder, type ShareholderInput } from '../../src/server/modules/closing/shareholders.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { person } from '../documents/person.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let kern: Client
let other: Client
let portal: ReturnType<typeof person>
beforeAll(async () => {
  w = await world()
  kern = testClient(w.db, { name: 'Muster, Eva', legalForm: 'privat', chart: 'skr03', city: 'Ulm', zip: '89073', street: 'Weg 1', taxNumber: '57123/45678' })
  other = testClient(w.db, { name: 'Andere, Udo', legalForm: 'privat' })
  portal = person(w, 'client', [[kern.id, { stammdaten: 'read', steuern: 'read', belege: 'write' }]])
  w.db.update('users', portal.id, { passwordHash: await Bun.password.hash('sehr-geheim-1') })
})
const c = () => ({ clientId: kern.id })
const deadline = (ref: string) => w.db.one<{ due: string; status: string }>('SELECT due, status FROM deadlines WHERE ref = ?', [ref])
const status = (id: number) => w.db.value<string>('SELECT status FROM taxReturns WHERE id = ?', [id])

describe('Einkommensteuer von der Anlage bis zum Einspruch', () => {
  let id: number
  test('anlegen mit Frist für beratene Fälle, § 149 Abs. 3 AO', async () => {
    id = (await w.call('taxes.open', { ...c(), year: 2025, kind: 'est' })).id
    // Last day of February 2027 is a Sunday (§ 108 Abs. 3 AO)
    expect(deadline(`return:${kern.id}:est:2025`)).toEqual({ due: '2027-03-01', status: 'open' })
    expect((await w.call('taxes.open', { ...c(), year: 2025, kind: 'est' })).id).toBe(id)
    await expect(w.call('taxes.open', { ...c(), year: 2025, kind: 'kst' })).rejects.toThrow('Rechtsform')
  })
  test('Angaben speichern und rechnen', async () => {
    const { item } = await w.call('taxes.addEntry', { ...c(), id, key: 'job:A' })
    await w.call('taxes.save', { ...c(), id, changes: [{ path: 'person:A/1/firstName', value: 'Eva' }, { path: `job:A/${item}/employer`, value: 'Werk' }, { path: `job:A/${item}/gross`, value: 60_000_00 }, { path: `job:A/${item}/wageTax`, value: 14_000_00 }] })
    const r = await w.call('taxes.return', { ...c(), id })
    expect(r.outcome.est.taxableIncome).toBe(58_734_00)
    expect(r.outcome.payable).toBe(r.outcome.total - 14_000_00)
    expect(r.lines[`job:A/${item}/gross`].line).toBeTruthy()
    for (const [change, message] of [[{ path: 'job:A/weg/gross', value: 1 }, 'gibt es nicht mehr'], [{ path: `job:A/${item}/gross`, value: 1.5 }, 'passt hier nicht'], [{ path: 'quatsch/1/x', value: 1 }, 'Abschnitt'], [{ path: 'couple/1/assessment', value: 'irgendwie' }, 'passt hier nicht']] as const)
      await expect(w.call('taxes.save', { ...c(), id, changes: [change] })).rejects.toThrow(message)
  })
  test('Unterlagen anfordern', async () => {
    const { papers } = await w.call('taxes.return', { ...c(), id })
    const paper = papers.find((p: { title: string }) => /Lohnsteuerbescheinigung/.test(p.title))
    expect(await w.call('taxes.requestPapers', { ...c(), id, keys: papers.map((p: { key: string }) => p.key), due: null })).toEqual({ asked: papers.length })
    expect(w.db.value('SELECT COUNT(*) FROM portalRequests WHERE clientId = ? AND ref LIKE ?', [kern.id, `tax:${id}:%`])).toBe(papers.length)
    const form = new FormData()
    form.set('path', `paper:${paper.key}`)
    form.append('file', new File(['%PDF-1.4'], 'lohn.pdf', { type: 'application/pdf' }))
    const { ids } = (await (await w.fetch(`taxes/${kern.id}/${id}/upload`, { method: 'POST', body: form })).json()) as { ids: number[] }
    const after = await w.call('taxes.return', { ...c(), id })
    expect(after.papers.find((p: { key: string }) => p.key === paper.key)).toMatchObject({ state: 'received', documents: [{ id: ids[0] }] })
    for (const p of papers) await w.call('taxes.paper', { ...c(), id, key: p.key, title: p.title, state: 'received' })
    expect(w.db.value("SELECT COUNT(*) FROM portalRequests WHERE ref LIKE ? AND status = 'open'", [`tax:${id}:%`])).toBe(0)
  })
  test('Freigabe: eine Änderung zieht sie zurück, eine Ablehnung gibt die Erklärung zurück', async () => {
    await w.call('taxes.sendForApproval', { ...c(), id, due: null })
    expect(status(id)).toBe('client')
    await w.call('taxes.save', { ...c(), id, changes: [{ path: 'person:A/1/lastName', value: 'Muster' }] })
    expect(status(id)).toBe('working')
    expect(w.db.value("SELECT COUNT(*) FROM approvals WHERE ref = ? AND status = 'open'", [`tax:${id}`])).toBe(0)

    const again = await w.call('taxes.sendForApproval', { ...c(), id, due: null })
    await portal.call('portal.answerApproval', { ...c(), id: again.approvalId, decision: 'rejected', comment: 'Homeoffice fehlt', password: 'sehr-geheim-1' })
    expect(status(id)).toBe('working')
    await w.call('taxes.save', { ...c(), id, changes: [{ path: 'costs:A/1/homeOffice', value: 100 }] })
    const third = await w.call('taxes.sendForApproval', { ...c(), id, due: null })
    await portal.call('portal.answerApproval', { ...c(), id: third.approvalId, decision: 'approved', password: 'sehr-geheim-1' })
    expect(status(id)).toBe('client')
  })
  test('Abgabe friert die Zahlen ein und erledigt die Frist', async () => {
    const before = await w.call('taxes.return', { ...c(), id })
    await w.call('taxes.markFiled', { ...c(), id, date: today(), ticket: 'et123' })
    expect(status(id)).toBe('filed')
    expect(deadline(`return:${kern.id}:est:2025`)?.status).toBe('done')
    // Recorded as done by hand; nothing waits in the list of filings, and the file does not look like an official one.
    expect(['ESt', 'KSt', 'GewSt', 'Feststellung'].map(sendable)).toEqual([false, false, false, false])
    const [filing] = w.db.all<{ status: string; xml: string }>('SELECT status, xml FROM filings WHERE clientId = ?', [kern.id])
    expect(filing!.status).toBe('manual')
    expect(filing!.xml).not.toContain('finkonsens')
    await expect(w.call('taxes.prepareFiling', { ...c(), id })).rejects.toThrow()
    const after = await w.call('taxes.return', { ...c(), id })
    expect(after.outcome.total).toBe(before.outcome.total)
    await expect(w.call('taxes.save', { ...c(), id, changes: [{ path: 'person:A/1/lastName', value: 'X' }] })).rejects.toThrow('abgegeben')
    await expect(w.call('taxes.remove', { ...c(), id })).rejects.toThrow()
    // Changed master data or a later return do not change what went out.
    const next = (await w.call('taxes.open', { ...c(), year: 2026, kind: 'est' })).id
    const fresh = await w.call('taxes.return', { ...c(), id: next })
    expect(fresh.previousOutcome.total).toBe(before.outcome.total)
    expect(fresh.data['job:A'][0].values).toEqual({ employer: 'Werk' })
    const { taken } = await w.call('taxes.takeOver', { ...c(), id: next, topic: 'arbeit' })
    expect(taken).toBeGreaterThan(1)
    expect((await w.call('taxes.return', { ...c(), id: next })).data['job:A'][0].values.gross).toBe(60_000_00)
  })

  let assessment: number
  test('Bescheid: Frist mit Vier-Tage-Vermutung, Unterschied, Steuerkonto', async () => {
    const t = await w.call('taxes.assessmentTemplate', { ...c(), kind: 'est', year: 2025 })
    const lines = t.lines.map((l: { label: string; theirs: number }) => (/^Werbungskosten|Arbeitnehmer-Pauschbetrag/.test(l.label.replace(/^[^:]+: /, '')) ? { ...l, theirs: l.theirs + 370_00 } : l))
    const input = { ...c(), kind: 'est', year: 2025, date: '2026-12-01', lines, main: t.main + 120_00, soli: t.soli, church: 0, credited: t.credited }
    assessment = (await w.call('taxes.saveAssessment', input)).id
    const a = await w.call('taxes.assessment', { ...c(), id: assessment })
    // 01.12. + 4 days is a Saturday, so Monday 07.12. (§§ 122 Abs. 2, 108 Abs. 3 AO); one month on is Thursday
    expect([a.delivered, a.objectionEnd]).toEqual(['2026-12-07', '2027-01-07'])
    expect(a.difference).toBe(120_00)
    expect(deadline(`assessment:${kern.id}:${assessment}`)).toEqual({ due: '2027-01-07', status: 'open' })
    expect(status(id)).toBe('assessed')
    const account = await w.call('taxes.account', c())
    expect(account.dues).toHaveLength(1)
    expect(account.dues[0]).toMatchObject({ main: t.main + 120_00 + t.soli - t.credited, due: '2027-01-07' })
  })
  test('Einspruch und Aussetzung der Vollziehung', async () => {
    const draft = await w.call('taxes.letterDraft', { ...c(), id: assessment, kind: 'objection' })
    expect(draft.body).toContain('Einspruch')
    if (today() <= '2027-01-07') {
      const { documentId } = await w.call('taxes.createLetter', { ...c(), id: assessment, kind: 'objection', ...draft, channel: 'post' })
      expect(w.db.value('SELECT clientId FROM documents WHERE id = ?', [documentId])).toBe(kern.id)
      // A second person still looks at the finished statutory deadline.
      expect(deadline(`assessment:${kern.id}:${assessment}`)?.status).toBe('check')
      const stay = await w.call('taxes.letterDraft', { ...c(), id: assessment, kind: 'suspension' })
      await w.call('taxes.createLetter', { ...c(), id: assessment, kind: 'suspension', ...stay, channel: 'post' })
      expect((await w.call('taxes.account', c())).toPay).toBe(0)
      await w.call('taxes.decideObjection', { ...c(), id: assessment, date: today(), outcome: 'Zurückgewiesen' })
      expect(deadline(`assessment:${kern.id}:${assessment}:court`)?.status).toBe('open')
    }
  })
  test('ein Änderungsbescheid fordert nur den Unterschied', async () => {
    const t = await w.call('taxes.assessmentTemplate', { ...c(), kind: 'est', year: 2025 })
    const changed = (await w.call('taxes.saveAssessment', { ...c(), kind: 'est', year: 2025, date: today(), lines: t.lines, main: t.main, soli: t.soli, credited: t.credited, amends: assessment, basis: '§ 172 AO' })).id
    const due = w.db.one<{ main: number }>('SELECT main FROM taxDues WHERE assessmentId = ?', [changed])
    expect(due?.main).toBe(-120_00)
    expect((await w.call('taxes.assessment', { ...c(), id: assessment })).status).toBe('decided')
  })
  test('alle Ausdrucke entstehen', async () => {
    for (const path of [`${id}/calculation.pdf`, `${id}/return.pdf`, `${id}/entry-aid.pdf`, `assessments/${assessment}/report.pdf`, 'account.pdf']) {
      const response = await w.fetch(`taxes/${kern.id}/${path}`)
      expect([path, response.status]).toEqual([path, 200])
      expect(new TextDecoder().decode((await response.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    }
    const csv = await (await w.fetch(`taxes/${kern.id}/${id}/entry-aid.csv`)).text()
    expect(csv).toContain('"Bruttoarbeitslohn";"60.000,00"')
    expect(w.db.value<string>("SELECT xml FROM filings WHERE clientId = ? AND type = 'ESt'", [kern.id])).toContain('60.000,00')
  })
})

describe('Steuerkonto', () => {
  test('Vorauszahlungen, Zahlung, Überweisung', async () => {
    const { quarters } = await w.call('taxes.prepayments', { clientId: other.id, tax: 'est', year: 2098 })
    expect(quarters.map((q: { due: string }) => q.due.slice(5, 7))).toEqual(['03', '06', '09', '12'])
    await w.call('taxes.savePrepayments', { clientId: other.id, tax: 'est', year: 2098, quarters: quarters.map((q: object) => ({ ...q, main: 1_000_00 })) })
    const [first, second] = (await w.call('taxes.account', { clientId: other.id })).dues
    await w.call('taxes.pay', { clientId: other.id, id: first.id, date: today(), amount: 1_000_00, note: null })
    expect((await w.call('taxes.account', { clientId: other.id })).toPay).toBe(3_000_00)
    await expect(w.call('taxes.orderPayments', { clientId: other.id, ids: [second.id] })).rejects.toThrow('IBAN')
    await w.call('taxes.savePayees', { clientId: other.id, office: { name: 'Finanzamt Ulm', iban: 'DE89 3704 0044 0532 0130 00', bic: '' }, city: { name: 'Stadt Ulm', iban: '', bic: '' } })
    expect(await w.call('taxes.orderPayments', { clientId: other.id, ids: [second.id] })).toEqual({ count: 1 })
    expect(w.db.one('SELECT name, amount FROM bankPayments WHERE clientId = ?', [other.id])).toEqual({ name: 'Finanzamt Ulm', amount: 1_000_00 })
    await expect(w.call('taxes.orderPayments', { clientId: other.id, ids: [first.id] })).rejects.toThrow('nichts zu zahlen')
  })
})

describe('Kapitalgesellschaft', () => {
  test('Ausschüttung mit Kapitalertragsteuer', async () => {
    const gmbh = testClient(w.db, { tradeTaxRate: 400 })
    const holders = [{ name: 'Ina Berg', street: 'Weg 2', city: '89073 Ulm', numerator: 1, denominator: 1, church: false }]
    const input = { clientId: gmbh.id, profitYear: 2025, resolvedOn: '2026-05-04', paidOn: '2026-05-05', amount: 10_000_00, holders, note: null }
    await expect(w.call('taxes.saveDistribution', { ...input, holders: [{ ...holders[0], numerator: 0.5 }] })).rejects.toThrow('100 %')
    const { id } = await w.call('taxes.saveDistribution', input)
    const [due] = (await w.call('taxes.account', { clientId: gmbh.id })).dues
    expect(due).toMatchObject({ tax: 'kapest', amount: 2_637_50, due: '2026-05-05' })
    await w.call('taxes.fileDistribution', { clientId: gmbh.id, id, date: '2026-05-05', ticket: null })
    await expect(w.call('taxes.removeDistribution', { clientId: gmbh.id, id })).rejects.toThrow('angemeldet')
    expect((await w.fetch(`taxes/${gmbh.id}/distributions/${id}/0/certificate.pdf`)).status).toBe(200)
    await expect(w.call('taxes.saveDistribution', { ...input, clientId: kern.id })).rejects.toThrow('Kapitalgesellschaften')
  })
  test('Verlust des Vorjahres kommt von selbst in die nächste Erklärung', async () => {
    const gmbh = testClient(w.db, { tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
    post(w.db, gmbh.id, [{ date: '2025-06-01', amount: 20_000_00, side: 'S', account: '4900', contra: '1200', taxKey: '40' }])
    const { id } = await w.call('taxes.open', { clientId: gmbh.id, year: 2025, kind: 'kst' })
    await w.call('taxes.markFiled', { clientId: gmbh.id, id, date: today(), ticket: null })
    const next = (await w.call('taxes.open', { clientId: gmbh.id, year: 2026, kind: 'kst' })).id
    expect((await w.call('taxes.return', { clientId: gmbh.id, id: next })).suggestions['loss/1/forward']).toEqual({ value: 20_000_00, source: 'Berechnung zum 31.12.2025' })
    await w.call('taxes.saveAssessment', { clientId: gmbh.id, kind: 'vkst', year: 2025, date: today(), lines: [{ key: 'Verlustvortrag', label: 'Verbleibender Verlustvortrag', law: '§ 10d Abs. 4 EStG', ours: 20_000_00, theirs: 19_000_00 }] })
    expect((await w.call('taxes.return', { clientId: gmbh.id, id: next })).suggestions['loss/1/forward']).toEqual({ value: 19_000_00, source: 'Verlustfeststellung zum 31.12.2025' })
  })
})

test('Erstattungs- und Nachzahlungszinsen laufen auf die Körperschaftsteuer, nicht auf den Soli, § 233a AO', async () => {
  const gmbh = testClient(w.db, { fiscalYearStart: '2023-01-01' })
  const save = (main: number, more = {}) => w.call('taxes.saveAssessment', { clientId: gmbh.id, kind: 'kst', year: 2023, date: '2026-01-05', delivery: 'electronic', lines: [], main, soli: Math.floor(main * 0.055), credited: 0, ...more })
  const interest = async (id: number) => (await w.call('taxes.assessment', { clientId: gmbh.id, id })).expectedInterest
  const first = await save(15_000_00)
  // 1 July 2025 to delivery on 9 January 2026: 6 full months, 0,9 % of 15.000
  expect(await interest(first.id)).toMatchObject({ months: 6, amount: 135_00 })
  // Changed to 25.000: only on the 10.000 more
  expect(await interest((await save(25_000_00, { amends: first.id })).id)).toMatchObject({ amount: 90_00 })
})

describe('Personengesellschaft', () => {
  test('Anteil geht in die Erklärung des Beteiligten und folgt der Feststellung', async () => {
    const gbr = testClient(w.db, { name: 'Berg GbR', legalForm: 'gbr', profitMethod: 'euer', fiscalYearStart: '2025-01-01', tradeTaxRate: null })
    const holder = (name: string): ShareholderInput => ({ name, firstName: null, role: 'unlimited', person: 'natural', manager: false, numerator: 1, denominator: 2, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null })
    for (const name of ['Andere, Udo', 'Berg, Ina']) saveShareholder(w.db, gbr, holder(name))
    post(w.db, gbr.id, [{ date: '2025-06-01', amount: 30_000_00, side: 'H', account: '8400', contra: '1200', taxKey: '40' }])
    const { id } = await w.call('taxes.open', { clientId: gbr.id, year: 2025, kind: 'fest' })
    const { data, outcome } = await w.call('taxes.return', { clientId: gbr.id, id })
    expect(outcome.partners.map((p: { total: number }) => p.total)).toEqual([15_000_00, 15_000_00])
    const partner = data.partner[0].id
    await expect(w.call('taxes.handOver', { clientId: gbr.id, id, partner })).rejects.toThrow('Mandanten eintragen')
    await w.call('taxes.save', { clientId: gbr.id, id, changes: [{ path: `partner/${partner}/client`, value: other.id }] })
    const { returnId, already } = await w.call('taxes.handOver', { clientId: gbr.id, id, partner })
    expect(already).toBe(false)
    const share = async () => (await w.call('taxes.return', { clientId: other.id, id: returnId })).suggestions[`partnership:A/p${gbr.id}/profit`].value
    expect(await share()).toBe(15_000_00)
    const { item } = await w.call('taxes.addEntry', { clientId: gbr.id, id, key: 'special' })
    await w.call('taxes.save', { clientId: gbr.id, id, changes: [{ path: `special/${item}/partner`, value: partner }, { path: `special/${item}/kind`, value: 'pay' }, { path: `special/${item}/amount`, value: 2_000_00 }] })
    expect(await share()).toBe(17_000_00)
    expect((await w.call('taxes.handOver', { clientId: gbr.id, id, partner })).already).toBe(true)
  })
})

describe('Rechte', () => {
  test('Nummern anderer Mandanten werden abgelehnt', async () => {
    const id = w.db.value<number>('SELECT id FROM taxReturns WHERE clientId = ? AND year = 2025', [kern.id])!
    const assessment = w.db.value<number>('SELECT id FROM taxAssessments WHERE clientId = ? LIMIT 1', [kern.id])!
    const due = w.db.value<number>('SELECT id FROM taxDues WHERE clientId = ? LIMIT 1', [kern.id])!
    const wrong = { clientId: other.id }
    for (const [name, input] of [['return', { id }], ['save', { id, changes: [{ path: 'person:A/1/firstName', value: 'X' }] }], ['optimise', { id }], ['markFiled', { id, date: today(), ticket: null }], ['compare', { id, changes: [] }], ['assessment', { id: assessment }], ['acceptAssessment', { id: assessment, note: null }], ['pay', { id: due, date: today(), amount: 1, note: null }]] as [string, object][])
      await expect(w.call(`taxes.${name}`, { ...wrong, ...input })).rejects.toThrow('gibt es nicht')
    expect((await w.fetch(`taxes/${other.id}/${id}/return.pdf`)).status).toBe(404)
    expect((await w.fetch(`taxes/${other.id}/assessments/${assessment}/report.pdf`)).status).toBe(404)
    // A foreign document can neither prove a figure nor be read.
    const document = w.db.value<number>('SELECT id FROM documents WHERE clientId = ? LIMIT 1', [kern.id])!
    await expect(w.call('taxes.readAssessment', { ...wrong, documentId: document })).rejects.toThrow()
  })
  test('ohne Recht an einem Mandanten kommt niemand über die Verknüpfung an dessen Zahlen', async () => {
    const staff = person(w, 'staff', [[kern.id, { steuern: 'write' }]])
    w.db.update('users', staff.id, { perms: JSON.stringify({ steuern: 'read' }) })
    const id = w.db.value<number>('SELECT id FROM taxReturns WHERE clientId = ? AND year = 2026', [kern.id])!
    const { item } = await staff.call('taxes.addEntry', { ...c(), id, key: 'business:A' })
    await expect(staff.call('taxes.save', { ...c(), id, changes: [{ path: `business:A/${item}/client`, value: other.id }] })).rejects.toThrow('fehlt Ihnen das Recht')
    await expect(staff.call('taxes.markFiled', { ...c(), id, date: today(), ticket: null })).rejects.toThrow()
    await expect(staff.call('taxes.returns', { clientId: other.id })).rejects.toThrow()
    const { rows } = await staff.call('taxes.board', { year: 2025 })
    expect(new Set(rows.map((r: { clientId: number }) => r.clientId))).toEqual(new Set([kern.id]))
  })
  test('Mandanten sehen ihre Erklärung ohne interne Notizen und ändern keinen Stand', async () => {
    const id = w.db.value<number>('SELECT id FROM taxReturns WHERE clientId = ? AND year = 2026', [kern.id])!
    await w.call('taxes.assign', { ...c(), id, userId: null, note: 'intern' })
    expect(await portal.call('taxes.return', { ...c(), id })).toMatchObject({ note: null, log: [] })
    await expect(portal.call('taxes.setStatus', { ...c(), id, status: 'review' })).rejects.toThrow()
    await expect(portal.call('taxes.board', { year: 2026 })).rejects.toThrow()
  })
})
