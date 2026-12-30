import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import { labourTotals } from '../../src/core/industry/construction/labour.ts'
import { figures, finalInvoice, steps } from '../../src/core/industry/construction/project.ts'
import { deferVat, retention } from '../../src/core/industry/construction/retention.ts'
import { valueProject } from '../../src/core/industry/construction/valuation.ts'
import { declarationDue, deduction, needsWithholding, withheld } from '../../src/core/industry/construction/withholding.ts'
import { getClient } from '../../src/server/access.ts'
import { activatePack } from '../../src/server/modules/industry/packs.ts'
import { getDoc } from '../../src/server/modules/invoicing/docs.ts'
import { finalize } from '../../src/server/modules/invoicing/finish.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { person } from '../admin/actors.ts'
import { testClient, world } from '../helpers.ts'

describe('Projekt', () => {
  const base = { contract: 10_000_00, supplements: 2_000_00, cost: 4_500_00, estimate: 9_000_00, percentDone: null, billed: 5_000_00 }
  test('Fertigstellungsgrad nach Kosten: 4.500 von 9.000 € sind 50 %, geleistet sind 6.000 von 12.000 €', () => {
    expect(figures(base)).toMatchObject({ orderValue: 12_000_00, completion: 50, earned: 6_000_00, unbilled: 1_000_00, costToCome: 4_500_00, result: 3_000_00 })
  })
  test('ein eingetragener Leistungsstand geht vor, Kosten über der Schätzung senken das Ergebnis', () => {
    expect(figures({ ...base, percentDone: 80, cost: 9_600_00 })).toMatchObject({ completion: 80, earned: 9_600_00, costToCome: 0, totalCost: 9_600_00, result: 2_400_00 })
  })
  test('nach der Abnahme ist die ganze Leistung erbracht (§ 641 Abs. 1 BGB)', () => {
    expect(figures({ ...base, accepted: true })).toMatchObject({ completion: 100, earned: 12_000_00, unbilled: 7_000_00, result: 7_500_00 })
  })
  test('ohne Schätzung gibt es keinen gerechneten Stand', () => {
    expect(figures({ ...base, estimate: 0, cost: 0 })).toMatchObject({ completion: null, earned: null, result: null })
  })
  test('Zahlungsplan: Prozente ergeben die Auftragssumme auf den Cent', () => {
    expect(steps(1_000_01, [{ percent: 33.33 }, { percent: 33.33 }, { percent: 33.34 }])).toEqual([333_30, 333_30, 333_41])
    expect(steps(10_000_00, [{ percent: 30 }, { amount: 2_500_00 }])).toEqual([3_000_00, 2_500_00])
  })
  test('Schlussrechnung zieht alle Abschläge ab und zeigt, was fehlt (§ 14 Abs. 5 Satz 2 UStG)', () => {
    const r = finalInvoice({ orderValue: 10_000_00, vatRate: 19, advances: [{ doc: 'A1', net: 3_000_00, tax: 570_00, paid: 3_570_00 }, { doc: 'A2', net: 2_000_00, tax: 380_00, paid: 0 }] })
    expect(r).toMatchObject({ gross: 11_900_00, net: 10_000_00, tax: 1_900_00, deductedNet: 3_000_00, deductedTax: 570_00, rest: 8_330_00 })
    expect(r.unpaid).toEqual(['A2'])
  })
})

describe('Einbehalte', () => {
  test('§ 17 Abs. 6 Nr. 1 VOB/B: bei § 13b bleibt die Umsatzsteuer außer Ansatz', () => {
    expect(retention({ net: 10_000_00, tax: 1_900_00, percent: 5, reverse: false })).toBe(595_00)
    expect(retention({ net: 10_000_00, tax: 0, percent: 5, reverse: true })).toBe(500_00)
  })
  test('UStAE 17.1 Abs. 5: die Steuer wartet nur bei mehr als zwei Jahren und ohne mögliche Bürgschaft', () => {
    const r = { date: '2026-03-10', dueDate: '2031-03-10', amount: 595_00, vatRate: 19, guaranteeImpossible: true, soll: true }
    expect(deferVat(r)).toEqual({ deferred: true, net: 500_00, tax: 95_00 })
    expect(deferVat({ ...r, guaranteeImpossible: false }).deferred).toBe(false)
    expect(deferVat({ ...r, dueDate: '2028-03-10' }).deferred).toBe(false)
    expect(deferVat({ ...r, dueDate: '2028-03-11' }).deferred).toBe(true)
    expect(deferVat({ ...r, soll: false }).deferred).toBe(false)
  })
})

describe('Bauabzugsteuer', () => {
  test('§ 48 Abs. 1 und 3 EStG: 15 % von 100.000 € zuzüglich 19 % sind 17.850 €, auch wenn der Kunde die Steuer schuldet', () => {
    expect(withheld({ paid: 119_000_00, owed: 0, date: '2026-05-04' })).toEqual({ base: 119_000_00, amount: 17_850_00 })
    expect(withheld({ paid: 100_000_00, owed: 19_000_00, date: '2026-05-04' })).toEqual({ base: 119_000_00, amount: 17_850_00 })
  })
  test('BMF 27.12.2002 Tz. 52 und 53: den Abzug nachholen, höchstens bis zur Höhe der Zahlung, der Rest folgt bei der nächsten', () => {
    const d = { owed: 0, date: '2026-11-04' }
    // 10,000 paid without deduction, then 6,000: all 16,000 are subject to it.
    expect(deduction({ ...d, paid: 6_000_00, before: { base: 10_000_00, declared: 0, kept: 0 } })).toEqual({ base: 16_000_00, amount: 2_400_00, late: 10_000_00 })
    // 14,000 without deduction, then 2,000: 2,400 are due, 2,000 can be kept. Then 1,000: 2,550 less 2,000.
    expect(deduction({ ...d, paid: 2_000_00, before: { base: 14_000_00, declared: 0, kept: 0 } })).toEqual({ base: 16_000_00, amount: 2_000_00, late: 14_000_00 })
    expect(deduction({ ...d, paid: 1_000_00, before: { base: 16_000_00, declared: 16_000_00, kept: 2_000_00 } })).toEqual({ base: 1_000_00, amount: 550_00, late: 0 })
  })
  test('§ 48 Abs. 2 EStG: bis 5.000 € im Jahr kein Abzug, 15.000 € bei nur steuerfreier Vermietung, nie mit Freistellung', () => {
    const d = { date: '2026-05-04', certificate: false, rentOnly: false }
    expect(needsWithholding({ ...d, yearTotal: 5_000_00 })).toBe(false)
    expect(needsWithholding({ ...d, yearTotal: 5_000_01 })).toBe(true)
    expect(needsWithholding({ ...d, yearTotal: 15_000_00, rentOnly: true })).toBe(false)
    expect(needsWithholding({ ...d, yearTotal: 15_000_01, rentOnly: true })).toBe(true)
    expect(needsWithholding({ ...d, yearTotal: 90_000_00, certificate: true })).toBe(false)
  })
  test('§ 48a Abs. 1 EStG: anmelden bis zum 10. des Folgemonats, sonst am nächsten Werktag (§ 108 Abs. 3 AO)', () => {
    expect(declarationDue('2026-05', 'BW')).toBe('2026-06-10')
    expect(declarationDue('2026-12', 'BW')).toBe('2027-01-11')
  })
})

describe('Unfertige Leistungen', () => {
  const rates = { material: 10, production: 20, admin: 5, withAdmin: false }
  test('§ 255 Abs. 2 HGB: Einzelkosten und angemessene Gemeinkosten, Vertrieb nie', () => {
    const v = valueProject({ orderValue: 50_000_00, estimate: 30_000_00, revenue: 0, material: 10_000_00, wages: 5_000_00, other: 1_000_00, accepted: false }, rates)
    expect(v).toMatchObject({ production: 18_000_00, value: 18_000_00, writeDown: 0, provision: 0 })
    expect(valueProject({ orderValue: 50_000_00, estimate: 30_000_00, revenue: 0, material: 10_000_00, wages: 5_000_00, other: 1_000_00, accepted: false }, { ...rates, withAdmin: true }).value).toBe(18_900_00)
  })
  test('verlustfreie Bewertung: erst Abschlag auf den Bestand, der Rest ist Drohverlust (§ 249 Abs. 1 HGB)', () => {
    // Order 20,000, cost so far 18,000, still 12,000 to come: loss of 10,000 is taken off the stock.
    const p = { orderValue: 20_000_00, estimate: 30_000_00, revenue: 0, material: 10_000_00, wages: 5_000_00, other: 1_000_00, accepted: false }
    expect(valueProject(p, rates)).toMatchObject({ production: 18_000_00, loss: 10_000_00, writeDown: 10_000_00, value: 8_000_00, provision: 0 })
    // Cost so far 1,100, still 28,900 to come: 1,100 off the stock, 8,900 provision.
    expect(valueProject({ ...p, material: 1_000_00, wages: 0, other: 0 }, rates)).toMatchObject({ production: 1_100_00, loss: 10_000_00, writeDown: 1_100_00, value: 0, provision: 8_900_00 })
  })
  test('§ 252 Abs. 1 Nr. 4 HGB: abgenommene Projekte und abgerechnete Teile stehen nicht mehr im Bestand', () => {
    const p = { orderValue: 40_000_00, estimate: 30_000_00, revenue: 0, material: 10_000_00, wages: 0, other: 0, accepted: true }
    expect(valueProject(p, rates).value).toBe(0)
    // A quarter is accepted and billed: a quarter of the whole cost of 30,000 left the stock.
    expect(valueProject({ ...p, accepted: false, revenue: 10_000_00 }, rates)).toMatchObject({ production: 11_000_00, sold: 7_500_00, value: 3_500_00 })
  })
})

describe('Bescheinigung für Kunden', () => {
  test('§ 35a Abs. 3 und 5 EStG: Arbeit, Fahrt und Maschinen mit Steuer, höchstens 1.200 €, nur mit Überweisung', () => {
    const lines = { labour: 1_000_00, travel: 100_00, machine: 200_00, material: 3_000_00, vatRate: 19, date: '2026-05-04' }
    expect(labourTotals({ ...lines, byTransfer: true })).toEqual({ net: 1_300_00, tax: 247_00, eligible: 1_547_00, total: 5_117_00, benefit: 309_40 })
    expect(labourTotals({ ...lines, labour: 10_000_00, byTransfer: true }).benefit).toBe(1_200_00)
    expect(labourTotals({ ...lines, byTransfer: false }).benefit).toBe(0)
  })
})

describe('Bauprojekte in der Buchhaltung', () => {
  // The current year counts what is still to be paid, a past one does not.
  beforeAll(() => void setSystemTime(new Date('2026-12-15T10:00:00Z')))
  afterAll(() => void setSystemTime())
  async function site() {
    const w = await world()
    const c = testClient(w.db, { street: 'Werkstraße 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '28/123/45678' })
    activatePack(w.db, c, 'construction')
    const customer = savePartner(w.db, c, { kind: 'customer', account: '10001', name: 'Bauherr GmbH', street: 'Am Bau 2', zip: '74523', city: 'Schwäbisch Hall' })
    const supplier = savePartner(w.db, c, { kind: 'supplier', account: '70001', name: 'Rohbau Nord' })
    const { id } = await w.call('industry.buildSaveProject', {
      clientId: c.id, nr: 'P1', name: 'Halle', partnerId: customer, contract: 100_000_00, estimate: 80_000_00, percentDone: null, reverse: false, consumer: false, retentionPercent: 5, warrantyMonths: 60, acceptedOn: null, finalDoc1: null, start: '2026-01-10', note: null,
    })
    const balance = (nr: string) => w.db.value<number>("SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ? AND book IN ('all', 'hgb')", [c.id, nr])
    return { ...w, c, customer, supplier, project: id as number, balance }
  }

  test('Abschlag bis Schlussrechnung: Kosten, geleistete Arbeit und die Steuer im Monat der Zahlung (§ 13 Abs. 1 Nr. 1 a UStG)', async () => {
    const { db, call, c, project } = await site()
    await call('industry.buildSaveSupplement', { clientId: c.id, projectId: project, date: '2026-02-01', text: 'Tor', amount: 10_000_00, agreedOn: '2026-02-03' })
    await call('industry.buildSavePlan', { clientId: c.id, projectId: project, steps: [{ text: 'Fundament', percent: 30, amount: null, dueDate: null, doc1: null }, { text: 'Rest', percent: 70, amount: null, dueDate: null, doc1: null }] })
    post(db, c.id, [{ date: '2026-02-10', amount: 23_800_00, side: 'S', account: '3400', contra: '70001', doc1: 'L1', cost2: 'P1' }])
    const before = await call('industry.buildProject', { clientId: c.id, id: project })
    expect(before).toMatchObject({ orderValue: 110_000_00, costTotal: 20_000_00, completion: 25, earned: 27_500_00, billedNet: 0 })
    const { docId } = await call('industry.buildDraftAdvance', { clientId: c.id, stepId: before.steps[0].id })
    await finalize(db, getClient(db, c.id), docId, null)
    const doc1 = db.value<string>('SELECT number FROM salesDocs WHERE id = ?', [docId])!
    post(db, c.id, [{ date: '2026-03-05', amount: 39_270_00, side: 'S', account: '1200', contra: '10001', doc1 }])
    const after = await call('industry.buildProject', { clientId: c.id, id: project })
    expect(after.steps[0].bill).toMatchObject({ state: 'paid', net: 33_000_00, tax: 6_270_00, paid: 39_270_00 })
    expect(after.taxMonths).toEqual([{ month: '2026-03', paid: 39_270_00, tax: 6_270_00 }])
    expect(after).toMatchObject({ billedNet: 33_000_00, unbilled: -5_500_00 })
    await expect(call('industry.buildDraftFinal', { clientId: c.id, id: project })).rejects.toThrow('nach der Abnahme')
    db.update('buildProjects', project, { acceptedOn: '2026-05-01' })
    const final = await call('industry.buildDraftFinal', { clientId: c.id, id: project })
    expect(getDoc(db, c.id, final.docId)).toMatchObject({ net: 110_000_00, gross: 130_900_00, prepaid: 39_270_00 })
    await finalize(db, getClient(db, c.id), final.docId, null)
    expect(await call('industry.buildProject', { clientId: c.id, id: project })).toMatchObject({ billedNet: 110_000_00, cost: { revenue: 110_000_00 } })
  })

  test('§ 650m Abs. 1 BGB: ein Verbraucher zahlt vor der Abnahme höchstens 90 %', async () => {
    const { db, call, c, project } = await site()
    db.update('buildProjects', project, { consumer: 1 })
    await call('industry.buildSavePlan', { clientId: c.id, projectId: project, steps: [{ text: 'Eins', percent: 50, amount: null, dueDate: null, doc1: null }, { text: 'Zwei', percent: 45, amount: null, dueDate: null, doc1: null }] })
    const { steps } = await call('industry.buildProject', { clientId: c.id, id: project })
    await call('industry.buildDraftAdvance', { clientId: c.id, stepId: steps[0].id })
    await expect(call('industry.buildDraftAdvance', { clientId: c.id, stepId: steps[1].id })).rejects.toThrow('90 %')
  })

  test('Einbehalt: eigenes Konto, Steuer wartet bis zur Zahlung (UStAE 17.1 Abs. 5)', async () => {
    const { db, call, c, customer, project, balance } = await site()
    post(db, c.id, [{ date: '2026-04-01', amount: 11_900_00, side: 'S', account: '10001', contra: '8400', doc1: 'R1' }])
    const input = { clientId: c.id, partnerId: customer, projectId: project, doc1: 'R1', date: '2026-04-01', amount: 595_00, kind: 'warranty', dueDate: '2031-04-01', vatRate: 19, guaranteeImpossible: true, reason: null, note: null }
    await expect(call('industry.buildSaveRetention', input)).rejects.toThrow('warum keine Bürgschaft')
    const { id, deferred } = await call('industry.buildSaveRetention', { ...input, reason: 'Bank lehnt ab' })
    expect(deferred).toBe(true)
    expect([balance('10001'), balance('6401'), balance('1776'), balance('1766')]).toEqual([11_305_00, 595_00, -1_805_00, -95_00])
    const { doc1 } = await call('industry.buildEndRetention', { clientId: c.id, id, date: '2026-10-01', termDays: 14, guarantee: { guarantor: 'Sparkasse', nr: 'AV 7' } })
    expect([balance('10001'), balance('6401'), balance('1766')]).toEqual([11_900_00, 0, -95_00])
    post(db, c.id, [{ date: '2026-10-12', amount: 595_00, side: 'S', account: '1200', contra: '10001', doc1 }])
    expect([balance('1776'), balance('1766')]).toEqual([-1_900_00, 0])
    await call('industry.buildRemoveRetention', { clientId: c.id, id })
    expect(balance('6401')).toBe(0)
  })

  test('§ 48 EStG: ohne Freistellung 15 % an das Finanzamt, mit Freistellung nicht', async () => {
    const { db, call, c, supplier, balance } = await site()
    await call('industry.buildSaveSupplier', { clientId: c.id, partnerId: supplier, builder: true, office: 'Finanzamt Nord', officeIban: null })
    const [entryId] = post(db, c.id, [{ date: '2026-05-02', amount: 119_000_00, side: 'S', account: '3400', contra: '70001', doc1: 'N7' }])
    const { suppliers } = await call('industry.buildWithholding', { clientId: c.id, year: 2026 })
    expect(suppliers[0]).toMatchObject({ needed: true, total: 119_000_00, bills: [{ amount: 17_850_00 }] })
    await call('industry.buildWithhold', { clientId: c.id, partnerId: supplier, entryId, paidOn: '2026-05-20' })
    expect([balance('70001'), balance('1749')]).toEqual([-101_150_00, -17_850_00])
    const { months } = await call('industry.buildWithholding', { clientId: c.id, year: 2026 })
    expect(months).toMatchObject([{ month: '2026-05', amount: 17_850_00, due: '2026-06-10', declared: false }])
    await expect(call('industry.buildPayTax', { clientId: c.id, month: '2026-05' })).rejects.toThrow('IBAN')
    await call('industry.buildSaveCertificate', { clientId: c.id, kind: 'exemption', partnerId: supplier, number: 'F1', office: null, validFrom: '2026-01-01', validTo: '2028-12-31', onlyFor: null, checkedOn: null })
    post(db, c.id, [{ date: '2026-06-02', amount: 50_000_00, side: 'S', account: '3400', contra: '70001', doc1: 'N8' }])
    expect((await call('industry.buildWithholding', { clientId: c.id, year: 2026 })).suppliers[0].needed).toBe(false)
  })

  describe('§ 48 EStG, Grundlage aus der Buchung', () => {
    async function builder() {
      const s = await site()
      await s.call('industry.buildSaveSupplier', { clientId: s.c.id, partnerId: s.supplier, builder: true, office: 'Finanzamt Nord', officeIban: null })
      const bill = (doc1: string, amount: number, account: string, date = '2026-05-02', dueDate = date) => post(s.db, s.c.id, [{ date, amount, side: 'S', account, contra: '70001', doc1, dueDate }])[0]!
      const pay = (doc1: string | null, amount: number, date: string) => post(s.db, s.c.id, [{ date, amount, side: 'S', account: '70001', contra: '1200', doc1 }])[0]!
      const credit = (doc1: string, amount: number, account: string, date: string) => post(s.db, s.c.id, [{ date, amount, side: 'H', account, contra: '70001', doc1 }])[0]!
      const look = async () => (await s.call('industry.buildWithholding', { clientId: s.c.id, year: 2026 })).suppliers[0]
      const withhold = (entryId: number, paidOn: string, more: object = {}) => s.call('industry.buildWithhold', { clientId: s.c.id, partnerId: s.supplier, entryId, paidOn, ...more })
      const preview = (entryId: number, paidOn: string, more: object = {}) => s.call('industry.buildWithholdPreview', { clientId: s.c.id, partnerId: s.supplier, entryId, paidOn, ...more })
      const certificate = (kind: 'exemption' | 'builder', validFrom: string, validTo: string, onlyFor: string | null = null) =>
        s.call('industry.buildSaveCertificate', { clientId: s.c.id, kind, partnerId: kind === 'builder' ? null : s.supplier, number: 'F1', office: null, validFrom, validTo, onlyFor, checkedOn: null })
      const rows = async () => (await s.call('industry.buildWithholding', { clientId: s.c.id, year: 2026 })).months.flatMap((m: any) => m.rows)
      return { ...s, bill, pay, credit, look, withhold, preview, certificate, rows }
    }

    for (const own of [false, true]) test(`netto 10.000 € nach § 13b und brutto 11.900 € ergeben je 1.785 €, ${own ? 'mit' : 'ohne'} eigenen Nachweis USt 1 TG`, async () => {
      const { bill, look, certificate, withhold, balance } = await builder()
      if (own) await certificate('builder', '2026-01-01', '2028-12-31')
      const reverse = bill('RE80', 10_000_00, '3120')
      bill('RE81', 11_900_00, '3400')
      expect(await look()).toMatchObject({ needed: true, total: 23_800_00, bills: [{ doc1: 'RE80', open: 10_000_00, base: 11_900_00, amount: 1_785_00 }, { doc1: 'RE81', open: 11_900_00, base: 11_900_00, amount: 1_785_00 }] })
      await withhold(reverse, '2026-05-20')
      expect(balance('1749')).toBe(-1_785_00)
      expect((await look()).total).toBe(23_800_00)
    })

    test('Rechnung ohne Steuer (Kleinunternehmer, § 19 UStG): Grundlage ist der Rechnungsbetrag', async () => {
      const { bill, look } = await builder()
      bill('K1', 6_000_00, '3200')
      expect((await look()).bills[0]).toMatchObject({ base: 6_000_00, amount: 900_00 })
    })

    test('Zahlung in Teilen: jede Zahlung hat ihren Abzug in ihrem Monat', async () => {
      const { bill, pay, look, withhold, rows, balance } = await builder()
      const id = bill('N1', 10_000_00, '3120')
      await withhold(id, '2026-05-20', { paid: 4_000_00 })
      expect((await look()).bills[0]).toMatchObject({ open: 9_286_00, free: 6_000_00, kept: false })
      pay('N1', 3_286_00, '2026-05-20')
      expect((await look()).bills[0]).toMatchObject({ open: 6_000_00, free: 6_000_00 })
      await withhold(id, '2026-06-15')
      expect((await look()).bills[0]).toMatchObject({ free: 0, kept: true })
      await expect(withhold(id, '2026-06-15')).rejects.toThrow('schon abgezogen')
      pay('N1', 4_929_00, '2026-06-15')
      expect((await rows()).map((r: any) => [r.paidOn, r.base, r.amount])).toEqual([['2026-06-15', 7_140_00, 1_071_00], ['2026-05-20', 4_760_00, 714_00]])
      expect([balance('70001'), balance('1749')]).toEqual([0, -1_785_00])
      expect(await look()).toMatchObject({ total: 11_900_00, late: 0 })
    })

    test('Rechnung ohne Nummer: ein zweiter Abzug von demselben Betrag geht nicht', async () => {
      const { db, c, look, withhold } = await builder()
      const [id] = post(db, c.id, [{ date: '2026-05-02', amount: 10_000_00, side: 'S', account: '3120', contra: '70001' }])
      await withhold(id!, '2026-05-20')
      expect(await look()).toMatchObject({ total: 11_900_00, late: 0, bills: [{ free: 0, kept: true }] })
    })

    test('die Schlussrechnung überschreitet die Grenze: der Abzug auf den Abschlag wird nachgeholt, auf Wunsch nicht', async () => {
      const { bill, pay, look, preview, withhold } = await builder()
      bill('A1', 4_000_00, '3400', '2026-03-02')
      expect(await look()).toMatchObject({ needed: false, total: 4_000_00 })
      pay('A1', 4_000_00, '2026-03-10')
      const last = bill('S1', 2_000_00, '3400', '2026-06-02')
      expect(await look()).toMatchObject({ needed: true, total: 6_000_00, late: 4_000_00 })
      expect(await preview(last, '2026-06-10')).toMatchObject({ base: 6_000_00, amount: 900_00, late: 4_000_00 })
      expect(await preview(last, '2026-06-10', { catchUp: false })).toMatchObject({ base: 2_000_00, amount: 300_00 })
      await withhold(last, '2026-06-10')
      expect(await look()).toMatchObject({ late: 0, kept: 900_00, total: 6_000_00 })
    })

    test('eine Freistellung zählt am Tag der Zahlung; was unter ihr bezahlt wurde, zählt nicht für die Grenze', async () => {
      const { bill, pay, look, withhold, certificate } = await builder()
      await certificate('exemption', '2026-01-01', '2026-04-30')
      bill('F1', 50_000_00, '3400', '2026-04-02')
      pay('F1', 30_000_00, '2026-04-20')
      const small = bill('F2', 4_000_00, '3400', '2026-05-02')
      // What is left of F1 is paid after the certificate has ended.
      expect(await look()).toMatchObject({ needed: true, total: 24_000_00, late: 0 })
      await expect(withhold(small, '2026-04-25')).rejects.toThrow('Freistellung')
      pay('F1', 20_000_00, '2026-04-30')
      expect(await look()).toMatchObject({ needed: false, total: 4_000_00, exempt: 50_000_00 })
    })

    test('eine Freistellung nur für einen Auftrag gilt nicht für die anderen Rechnungen', async () => {
      const { bill, look, certificate, db, withhold } = await builder()
      await certificate('exemption', '2026-01-01', '2026-12-31', 'Halle Süd')
      const hall = bill('H1', 20_000_00, '3400')
      db.run("UPDATE entries SET text = 'Estrich Halle Süd' WHERE id = ?", [hall])
      bill('H2', 8_000_00, '3400')
      expect(await look()).toMatchObject({ needed: true, total: 8_000_00, bills: [{ doc1: 'H1', exempt: true }, { doc1: 'H2', exempt: false, amount: 1_200_00 }] })
      await expect(withhold(hall, '2026-05-20')).rejects.toThrow('Freistellung')
    })

    test('Grenze von 5.000 €: die Steuer nach § 13b zählt mit, eine Rechnung für das nächste Jahr nicht', async () => {
      const { bill, look, call, c } = await builder()
      bill('G1', 4_201_68, '3120')
      expect(await look()).toMatchObject({ total: 5_000_00, needed: false })
      bill('G2', 9_000_00, '3120', '2026-12-20', '2027-01-19')
      expect((await look()).needed).toBe(false)
      bill('G3', 1_00, '3120')
      expect((await look()).needed).toBe(true)
      await call('industry.buildSaveWithholding', { clientId: c.id, rentOnly: true })
      expect((await look()).needed).toBe(false)
    })

    test('Gutschrift mindert, was noch zu zahlen ist; nach dem Abzug bleibt die Anmeldung, wie sie ist (Tz. 69)', async () => {
      const { bill, credit, look, withhold, rows } = await builder()
      const id = bill('C1', 10_000_00, '3120')
      credit('C1', 2_000_00, '3120', '2026-05-10')
      expect(await look()).toMatchObject({ total: 9_520_00, bills: [{ open: 8_000_00, base: 9_520_00, amount: 1_428_00 }] })
      await withhold(id, '2026-05-20')
      credit('C9', 500_00, '3120', '2026-06-10')
      expect((await rows()).map((r: any) => [r.base, r.amount])).toEqual([[9_520_00, 1_428_00]])
    })

    test('ein ausgezahlter Einbehalt folgt der Steuer seiner Rechnung (Tz. 82)', async () => {
      const { bill, pay, look, withhold, call, c, supplier, db, certificate } = await builder()
      bill('E1', 100_000_00, '3120', '2026-02-02')
      const { id } = await call('industry.buildSaveRetention', { clientId: c.id, partnerId: supplier, projectId: null, doc1: 'E1', date: '2026-02-02', amount: 10_000_00, kind: 'warranty', dueDate: '2026-10-01', vatRate: 0, guaranteeImpossible: false, reason: null, note: null })
      await certificate('exemption', '2026-01-01', '2026-06-30')
      pay('E1', 90_000_00, '2026-03-02')
      expect(await look()).toMatchObject({ total: 0, needed: false })
      await call('industry.buildEndRetention', { clientId: c.id, id, date: '2026-10-01', termDays: 14, guarantee: null })
      const back = (await look()).bills[0]
      expect(back).toMatchObject({ open: 10_000_00, base: 11_900_00, amount: 1_785_00 })
      await withhold(back.entryId, '2026-10-05')
      expect(db.value('SELECT base FROM buildWithheld')).toBe(11_900_00)
    })

    /** Invoice of December 2025 over 119,000 with its deduction on the 30th; the supplier gets the rest in January. */
    const turn = async (doc1: string | null = 'N1') => {
      const w = await world()
      const c = testClient(w.db, { fiscalYearStart: '2025-01-01', taxNumber: '28/123/45678' })
      const { db, call } = w
      db.insert('fiscalYears', { clientId: c.id, name: '2026', start: '2026-01-01', end: '2026-12-31' })
      activatePack(db, c, 'construction')
      const partnerId = savePartner(db, c, { kind: 'supplier', account: '70001', name: 'Rohbau Nord' })
      await call('industry.buildSaveSupplier', { clientId: c.id, partnerId, builder: true, office: null, officeIban: null })
      const bill = (nr: string | null, amount: number, date: string) => post(db, c.id, [{ date, amount, side: 'S', account: '3400', contra: '70001', doc1: nr, dueDate: date }])[0]!
      const pay = (nr: string | null, amount: number, date: string) => post(db, c.id, [{ date, amount, side: 'S', account: '70001', contra: '1200', doc1: nr }])[0]!
      const look = async (year: number) => (await call('industry.buildWithholding', { clientId: c.id, year })).suppliers[0]
      const preview = (entryId: number, paidOn: string, more: object = {}) => call('industry.buildWithholdPreview', { clientId: c.id, partnerId, entryId, paidOn, ...more })
      const withhold = (entryId: number, paidOn: string, more: object = {}) => call('industry.buildWithhold', { clientId: c.id, partnerId, entryId, paidOn, ...more })
      const first = bill(doc1, 119_000_00, '2025-12-10')
      await withhold(first, '2025-12-30')
      return { db, call, c, bill, pay, look, preview, withhold, first }
    }

    test('Jahreswechsel: die Zahlung im Januar gehört zum Abzug vom Dezember, das neue Jahr beginnt bei null', async () => {
      const { bill, pay, look, preview, withhold } = await turn()
      const before = await look(2025)
      expect(before).toMatchObject({ total: 119_000_00, late: 0, kept: 17_850_00, open: 101_150_00, bills: [{ free: 0, kept: true, settled: false }] })
      expect(await look(2026)).toMatchObject({ total: 0, late: 0, earlier: 0, needed: false })
      pay('N1', 101_150_00, '2026-01-02')
      expect(await look(2026)).toMatchObject({ total: 0, late: 0, earlier: 101_150_00, paid: 101_150_00, needed: false, bills: [] })
      expect(await look(2025)).toEqual({ ...before, bills: [{ ...before.bills[0], settled: true }] })
      const small = bill('N2', 4_000_00, '2026-02-01')
      expect(await look(2026)).toMatchObject({ total: 4_000_00, needed: false })
      const next = bill('N3', 6_000_00, '2026-03-01')
      pay('N2', 4_000_00, '2026-02-20')
      // 15 % of 6,000 are 900; with the 4,000 paid in the same year 1,500.
      expect(await preview(next, '2026-03-10', { catchUp: false })).toMatchObject({ base: 6_000_00, amount: 900_00 })
      expect(await preview(next, '2026-03-10')).toMatchObject({ base: 10_000_00, amount: 1_500_00, late: 4_000_00, rest: 4_500_00 })
      await withhold(next, '2026-03-10')
      expect(await look(2025)).toMatchObject({ total: 119_000_00, late: 0, kept: 17_850_00 })
      await expect(preview(small, '2026-03-10')).rejects.toThrow('nicht mehr offen')
    })
    test('Jahreswechsel: 900 € von der ersten Rechnung über 6.000 € im neuen Jahr, nicht 6.000 €', async () => {
      const { bill, pay, preview } = await turn()
      pay('N1', 101_150_00, '2026-01-02')
      expect(await preview(bill('N2', 6_000_00, '2026-03-01'), '2026-03-10')).toMatchObject({ base: 6_000_00, amount: 900_00, late: 0, rest: 5_100_00 })
    })
    test('Jahreswechsel: noch nicht ausgezahlt zählt das Geld im neuen Jahr ebenfalls nicht mit', async () => {
      const { bill, look, preview, first } = await turn()
      const next = bill('N2', 6_000_00, '2026-03-01')
      expect(await look(2026)).toMatchObject({ total: 6_000_00, late: 0 })
      expect(await preview(next, '2026-03-10')).toMatchObject({ amount: 900_00 })
      await expect(preview(first, '2026-03-10')).rejects.toThrow('schon abgezogen')
    })
    test('Jahreswechsel bei einer Teilzahlung: der Teil ohne Abzug zählt im Jahr, in dem er fließt', async () => {
      const { db, bill, pay, look, withhold, preview } = await turn()
      const half = bill('T1', 20_000_00, '2025-12-12')
      await withhold(half, '2025-12-31', { paid: 10_000_00 })
      pay('T1', 8_500_00, '2026-01-05')
      expect(await look(2025)).toMatchObject({ total: 129_000_00, kept: 19_350_00 })
      expect(await look(2026)).toMatchObject({ earlier: 8_500_00, total: 10_000_00, late: 0 })
      expect(await preview(half, '2026-02-02')).toMatchObject({ base: 10_000_00, amount: 1_500_00 })
      pay('T1', 10_000_00, '2026-02-02')
      expect(await look(2026)).toMatchObject({ late: 10_000_00, total: 10_000_00 })
      expect(db.value('SELECT COUNT(*) FROM buildWithheld')).toBe(2)
    })
    test('ein Jahr, das vorbei ist: was am 31.12. offen war, zählt erst im nächsten', async () => {
      const { bill, pay, look, preview } = await turn()
      const late = bill('N0', 7_000_00, '2025-12-15')
      expect(await look(2025)).toMatchObject({ total: 119_000_00, open: 108_150_00 })
      // A payment of last year that is booked now still gets its deduction there.
      expect(await preview(late, '2025-12-31')).toMatchObject({ base: 7_000_00, amount: 1_050_00 })
      pay('N0', 7_000_00, '2026-01-20')
      expect(await look(2025)).toMatchObject({ total: 119_000_00, late: 0 })
      expect(await look(2026)).toMatchObject({ total: 7_000_00, late: 7_000_00 })
    })
    test('Abzüge aus früheren Fassungen: ohne Rechnung oder mit dem falschen Eintrag findet sich die Rechnung wieder', async () => {
      for (const [doc1, link] of [['N1', null], [null, null], ['N1', 'tax']] as const) {
        const { db, bill, pay, look, preview, first } = await turn(doc1)
        db.run(`UPDATE buildWithheld SET part = base, invoiceId = ${link ? 'entryId' : 'NULL'}`)
        expect(await look(2026)).toMatchObject({ total: 0, bills: [{ entryId: first, free: 0, kept: true }] })
        pay(doc1, 101_150_00, '2026-01-02')
        expect(await look(2026)).toMatchObject({ total: 0, late: 0, earlier: 101_150_00 })
        expect(await look(2025)).toMatchObject({ total: 119_000_00, late: 0 })
        expect(await preview(bill('N2', 6_000_00, '2026-03-01'), '2026-03-10')).toMatchObject({ base: 6_000_00, amount: 900_00 })
      }
    })
    test('Abzug aus einer früheren Fassung nach § 13b: der Teil der Rechnung ohne die eigene Umsatzsteuer', async () => {
      const { db, bill, pay, look, withhold } = await builder()
      const id = bill('R1', 10_000_00, '3120')
      await withhold(id, '2026-05-20')
      db.run('UPDATE buildWithheld SET part = base, invoiceId = NULL')
      expect(await look()).toMatchObject({ total: 11_900_00, bills: [{ open: 8_215_00, free: 0, kept: true }] })
      pay('R1', 8_215_00, '2026-05-21')
      expect(await look()).toMatchObject({ total: 11_900_00, late: 0 })
    })
  })

  test('§ 13b Abs. 5 Satz 2 UStG: Steuer auf Eingangsrechnung, Nachweis USt 1 TG höchstens drei Jahre', async () => {
    const { db, call, c, customer, supplier } = await site()
    const fiscalYearId = db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
    const own = { clientId: c.id, kind: 'builder', partnerId: null, number: 'U1', office: null, validFrom: '2025-06-01', validTo: '2028-06-01', onlyFor: null, checkedOn: null }
    await expect(call('industry.buildSaveCertificate', { ...own, validTo: '2028-06-02' })).rejects.toThrow('höchstens 3 Jahre')
    await call('industry.buildSaveCertificate', own)
    await call('industry.buildSaveSupplier', { clientId: c.id, partnerId: supplier, builder: true, office: null, officeIban: null })
    post(db, c.id, [
      { date: '2026-03-01', amount: 1_190_00, side: 'S', account: '3400', contra: '70001', doc1: 'W1' },
      { date: '2026-03-02', amount: 595_00, side: 'S', account: '3400', contra: '70001', doc1: 'W2' },
      { date: '2026-03-03', amount: 1_000_00, side: 'S', account: '3120', contra: '70001', doc1: 'W3' },
      { date: '2026-03-04', amount: 5_000_00, side: 'H', account: '8337', contra: '10001', doc1: 'A1' },
    ])
    const findings = await call('industry.buildReverseCheck', { clientId: c.id, fiscalYearId })
    expect(findings.map((f: { kind: string; doc1: string }) => [f.kind, f.doc1])).toEqual([['inputTax', 'W1'], ['proof', 'A1']])
    await call('industry.buildSaveCertificate', { ...own, partnerId: customer })
    post(db, c.id, [{ date: '2026-03-05', amount: 5_950_00, side: 'H', account: '8400', contra: '10001', doc1: 'A2' }])
    expect((await call('industry.buildReverseCheck', { clientId: c.id, fiscalYearId })).map((f: { kind: string }) => f.kind)).toEqual(['inputTax', 'outputTax'])
  })

  test('Bewertung zum Jahresende: Bestand in allen Büchern, Drohverlust nur in der Handelsbilanz (§ 5 Abs. 4a EStG)', async () => {
    const { db, call, c, project, balance } = await site()
    const fiscalYearId = db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
    post(db, c.id, [{ date: '2026-02-10', amount: 23_800_00, side: 'S', account: '3400', contra: '70001', doc1: 'L1', cost2: 'P1' }])
    await call('industry.buildBookValuation', { clientId: c.id, fiscalYearId, withAdmin: false })
    expect([balance('6410'), balance('6411')]).toEqual([20_000_00, -20_000_00])
    db.update('buildProjects', project, { estimate: 130_000_00 })
    await call('industry.buildBookValuation', { clientId: c.id, fiscalYearId, withAdmin: false })
    expect([balance('6410'), balance('6411'), balance('6415'), balance('6416')]).toEqual([0, 0, -10_000_00, 10_000_00])
    expect(db.value<number>("SELECT SUM(debit) FROM postings WHERE clientId = ? AND account = '6416' AND book = 'all'", [c.id]) ?? 0).toBe(0)
    await call('industry.buildUndoValuation', { clientId: c.id, fiscalYearId })
    expect(balance('6415')).toBe(0)
  })

  test('Bescheinigung nach § 35a EStG als PDF, fremder Mandant und fehlendes Recht abgewiesen', async () => {
    const w = await site()
    const { db, call, c, customer, project } = w
    const row = { clientId: c.id, partnerId: customer, projectId: null, doc1: 'R9', docDate: '2026-05-01', paidOn: '2026-05-10', place: null, text: 'Fenster', labour: 500_00, travel: 50_00, machine: 0, material: 900_00, vatRate: 19, byTransfer: true, funded: false }
    const { id } = await call('industry.buildSaveLabour', row)
    const letter = await w.fetch(`industry/construction/${c.id}/labour/${id}`)
    expect(letter.headers.get('content-type')).toContain('pdf')
    expect((await letter.arrayBuffer()).byteLength).toBeGreaterThan(5_000)
    for (const path of ['report/projects', 'report/retentions?format=xlsx', `valuation/${db.value('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])}`, 'withheld/2026-05']) expect((await w.fetch(`industry/construction/${c.id}/${path}`)).status).toBe(200)

    const other = testClient(db)
    activatePack(db, other, 'construction')
    await expect(call('industry.buildProject', { clientId: other.id, id: project })).rejects.toThrow('gibt es nicht')
    await expect(call('industry.buildSaveLabour', { ...row, clientId: other.id })).rejects.toThrow('gibt es nicht')
    expect((await w.fetch(`industry/construction/${other.id}/labour/${id}`)).status).toBe(404)
    const reader = await person(w, { email: 'leser@test.example', clients: [{ clientId: c.id, perms: { rewe: 'read' } }] })
    await expect(reader.call('industry.buildSaveLabour', row)).rejects.toThrow()
    await expect(reader.call('industry.buildProjects', { clientId: other.id })).rejects.toThrow()
  })
})
