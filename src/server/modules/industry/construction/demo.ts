import { addDays, addMonths, diffDays, makeDate } from '../../../../core/dates.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { percentOf, round } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { demoClient, demoEnd, demoIban, demoYear } from '../../../demo.ts'
import { type Batch, commitBatch, post, savePartner } from '../../ledger/service.ts'
import { createRetention } from './retentions.ts'
import { withhold } from './withholding.ts'
import type { Activate } from '../types.ts'

/** Tischlerei Brandt: four building jobs beside the orders of the workshop, with two subcontractors. */
export async function demo(db: Db, activatePack: Activate): Promise<void> {
  const c = demoClient(db, 'brandt')
  const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
  const y = demoYear()
  const end = demoEnd()
  const first = makeDate(y, 1, 8)
  /** Day at a share of the time since January, so that the story also fits early in a year. */
  const at = (share: number) => addDays(first, round(diffDays(first, end) * share))
  db.tx(() => {
    activatePack(db, c, 'construction', userId)
    const id = (account: string) => db.value<number>('SELECT id FROM partners WHERE clientId = ? AND account = ?', [c.id, account])!
    const metal = savePartner(db, c, { kind: 'supplier', account: '70021', name: 'Metallbau Ostertag GmbH', street: 'Gewerbestraße 9', zip: '74532', city: 'Ilshofen', taxNumber: '57072/04811', iban: demoIban('60050101', 7021), termDays: 14 })
    const fitter = savePartner(db, c, { kind: 'supplier', account: '70022', name: 'Montageservice Rieger', street: 'Lindenweg 3', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84113/20764', iban: demoIban('60050101', 7022), termDays: 14 })
    const office = { office: 'Finanzamt Schwäbisch Hall', officeIban: demoIban('60000000', 84) }
    for (const partnerId of [metal, fitter]) db.insert('buildPartners', { clientId: c.id, partnerId, ...office })
    const certificate = (row: Record<string, string | number | null>) => db.insert('buildCertificates', { clientId: c.id, office: office.office, checkedOn: row.validFrom, ...row })
    certificate({ kind: 'builder', partnerId: null, number: 'UST1TG-9198-0311', validFrom: makeDate(y - 1, 7, 1), validTo: addDays(end, 45) })
    certificate({ kind: 'exemption', partnerId: metal, number: '57072-FB-2208', validFrom: makeDate(y, 1, 1), validTo: makeDate(y + 2, 12, 31) })
    certificate({ kind: 'exemption', partnerId: fitter, number: '84113-FB-1190', validFrom: makeDate(y - 3, 4, 1), validTo: at(0.45) })

    const project = (nr: string, name: string, account: string, contract: number, estimate: number, more: Record<string, string | number | null> = {}) => {
      db.insert('costCenters', { clientId: c.id, dimension: 2, nr, name })
      db.insert('costCenterInfo', { clientId: c.id, dimension: 2, nr, type: 'Projekt', groupName: 'Bauprojekte', partnerId: id(account), planRevenue: contract, planCost: estimate, start: first, status: more.acceptedOn ? 'abgeschlossen' : 'laufend' })
      return db.insert('buildProjects', { clientId: c.id, nr, partnerId: id(account), contract, estimate, ...more })
    }
    const flats = project('B-201', 'Wohnanlage Am Kocher, Türen und Geländer', '10003', 5_840_000, 4_420_000, { retentionPercent: 5 })
    const nursery = project('B-202', 'Kindergarten Rosengarten, Einbauten', '10004', 1_380_000, 1_120_000, { retentionPercent: 5, acceptedOn: at(0.55), finalDoc1: 'B202-SR' })
    const kitchen = project('B-203', 'Haus Vogt, Einbauküche', '10006', 1_190_000, 920_000, { consumer: 1, acceptedOn: at(0.93) })
    project('B-204', 'Rathaus Rosengarten, Saaldecke', '10004', 1_290_000, 1_470_000)
    db.insert('buildSupplements', { clientId: c.id, projectId: flats, date: at(0.4), text: 'Handlauf Edelstahl statt Eiche', amount: 310_000, agreedOn: at(0.44) })
    db.insert('buildSupplements', { clientId: c.id, projectId: flats, date: at(0.88), text: 'Zwei Brandschutztüren im Keller', amount: 268_000, agreedOn: null })

    const book = (entries: EntryInput[]) => post(db, c.id, entries.filter((e) => e.date <= end), { userId, origin: 'manual', batchName: `Bauprojekte ${entries[0]!.date.slice(5, 7)}/${entries[0]!.date.slice(0, 4)}` })
    /** Down payment as invoicing books it: billed, paid, and only then taxed. */
    const advance = (projectId: number, account: string, name: string, doc1: string, date: string, text: string, percent: number, net: number, paidOn: string | null) => {
      db.insert('buildSteps', { clientId: c.id, projectId, text, percent, dueDate: addDays(date, 14), doc1 })
      const gross = net + percentOf(net, 19)
      const [entry] = book([{ date, amount: gross, side: 'S', account, contra: '1593', doc1, dueDate: addDays(date, 14), text: `${text} ${name}` }])
      return { entry: entry!, pay: (amount = gross) => paidOn && [book([{ date: paidOn, amount, side: 'S', account: '1200', contra: account, doc1, text: `Zahlung ${name}` }]), book([{ date: paidOn, amount, side: 'S', account: '1593', contra: '1718', doc1, text: `Erhaltene Anzahlung ${name}` }])], gross }
    }
    const order = 6_150_000
    const flat1 = advance(flats, '10003', 'Wohnbau Hohenlohe', 'B201-A1', at(0.18), 'Türen geliefert', 30, percentOf(order, 30), at(0.24))
    const security = percentOf(flat1.gross, 5)
    createRetention(db, c, { partnerId: id('10003'), projectId: flats, doc1: 'B201-A1', date: at(0.18), amount: security, kind: 'performance', dueDate: at(0.97), vatRate: 19, guaranteeImpossible: false, reason: null, note: null }, userId)
    flat1.pay(flat1.gross - security)
    advance(flats, '10003', 'Wohnbau Hohenlohe', 'B201-A2', at(0.94), 'Türen eingebaut', 30, percentOf(order, 30), null)
    db.insert('buildSteps', { clientId: c.id, projectId: flats, text: 'Geländer montiert', percent: 30, dueDate: addDays(end, 40) })
    db.insert('buildSteps', { clientId: c.id, projectId: flats, text: 'Nach der Abnahme', percent: 10, dueDate: addDays(end, 90) })
    advance(kitchen, '10006', 'Sabine Vogt', 'B203-A1', at(0.6), 'Auftrag erteilt', 40, 476_000, at(0.63)).pay()
    advance(kitchen, '10006', 'Sabine Vogt', 'B203-A2', at(0.85), 'Küche geliefert', 45, 535_500, at(0.88)).pay()

    const material = (nr: string, share: number, supplier: string, gross: number, text: string) => book([
      { date: at(share), amount: gross, side: 'S', account: '3400', contra: supplier, doc1: `M${nr.slice(2)}-${round(share * 100)}`, text, cost1: '100', cost2: nr, dueDate: addDays(at(share), 14) },
      { date: addDays(at(share), 12), amount: gross, side: 'H', account: '1200', contra: supplier, doc1: `M${nr.slice(2)}-${round(share * 100)}`, text: `Zahlung ${text}` },
    ])
    material('B-201', 0.12, '70001', 1_142_400, 'Türblätter Eiche')
    material('B-202', 0.22, '70001', 583_100, 'Multiplex Birke')
    material('B-203', 0.66, '70002', 487_900, 'Beschläge und Fronten')
    material('B-204', 0.82, '70001', 416_500, 'Akustikplatten')

    /** Subcontractors bill without VAT, Brandt owes it: § 13b Abs. 5 Satz 2 UStG. */
    const work = (nr: string, share: number, account: string, net: number, doc1: string, text: string) => ({
      entry: book([{ date: at(share), amount: net, side: 'S', account: '3120', contra: account, doc1, text, cost1: '200', cost2: nr, dueDate: addDays(at(share), 14) }])[0]!,
      pay: (amount: number, days = 13) => book([{ date: addDays(at(share), days), amount, side: 'H', account: '1200', contra: account, doc1, text: `Zahlung ${text}` }]),
    })
    const railing = work('B-201', 0.5, '70021', 980_000, 'MO-118', 'Geländer gefertigt')
    createRetention(db, c, { partnerId: metal, projectId: flats, doc1: 'MO-118', date: at(0.5), amount: 49_000, kind: 'warranty', dueDate: addMonths(at(0.5), 48), vatRate: 0, guaranteeImpossible: false, reason: null, note: null }, userId)
    railing.pay(931_000)
    work('B-202', 0.38, '70022', 310_000, 'RI-204', 'Montage Kindergarten').pay(310_000)
    const late = work('B-203', 0.8, '70022', 240_000, 'RI-231', 'Montage Küche')
    // Together with this one the fitter is above the limit of the year; the first job was paid while its certificate was valid.
    work('B-201', 0.96, '70022', 260_000, 'RI-240', 'Montage Türen')
    const kept = withhold(db, c, { partnerId: fitter, entryId: late.entry, paidOn: addDays(at(0.8), 10) }, userId)
    late.pay(240_000 - kept.amount, 10)

    const bill = 1_380_000 + percentOf(1_380_000, 19)
    const accepted = addDays(at(0.55), 6)
    book([{ date: accepted, amount: bill, side: 'H', account: '8400', contra: '10004', doc1: 'B202-SR', text: 'Kindergarten Rosengarten', cost1: '200', cost2: 'B-202', dueDate: addDays(accepted, 30) }])
    const warranty = percentOf(bill, 5)
    createRetention(db, c, { partnerId: id('10004'), projectId: nursery, doc1: 'B202-SR', date: accepted, amount: warranty, kind: 'warranty', dueDate: addMonths(at(0.55), 60), vatRate: 19, guaranteeImpossible: true, reason: 'Die Hausbank hat eine Bürgschaft schriftlich abgelehnt.', note: null }, userId)
    book([{ date: addDays(accepted, 24), amount: bill - warranty, side: 'S', account: '1200', contra: '10004', doc1: 'B202-SR', text: 'Zahlung Gemeinde Rosengarten' }])

    // Statement for a small job that is paid; its amounts add up to the invoice.
    const small = db.one<{ doc1: string; date: string; amount: number }>("SELECT doc1, date, amount FROM entries WHERE clientId = ? AND account = '10006' AND contra = '8400' AND side = 'S' AND doc1 IS NOT NULL AND date < ? ORDER BY date DESC LIMIT 1", [c.id, addDays(end, -40)])
    if (small) {
      const net = small.amount - round((small.amount * 19) / 119)
      const [labour, travel, machine] = [percentOf(net, 46), 4_500, percentOf(net, 6)]
      db.insert('buildLabour', { clientId: c.id, partnerId: id('10006'), doc1: small.doc1, docDate: small.date, paidOn: addDays(small.date, 12), text: 'Treppe abgeschliffen und geölt', labour, travel, machine, material: net - labour - travel - machine, vatRate: 19, byTransfer: 1 })
    }
    const before = addMonths(`${end.slice(0, 7)}-01`, -2)
    for (const b of db.all<Batch>(`SELECT * FROM batches WHERE clientId = ? AND status = 'open' AND origin IN ('manual', 'invoices') AND "end" < ? ORDER BY start, id`, [c.id, before])) commitBatch(db, c.id, b.id, userId)
  })
}
