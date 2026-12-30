import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { plainPayment } from '../../src/server/modules/withholding/payments.ts'
import { blank } from '../../src/server/modules/withholding/parties.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let owner: Client
let other: Client
const euro = (n: number) => Math.round(n * 100)
const call = (name: string, input: object = {}) => w.call(`withholding.${name}`, { clientId: owner.id, ...input })
const party = async (p: object) => ((await call('saveParty', { ...blank, ...p })) as { id: number }).id
const pay = async (p: object) => ((await call('savePayment', { ...plainPayment, ...p })) as { id: number }).id
const deadline = (ref: string) => w.db.one<{ due: string; status: string; title: string }>('SELECT due, status, title FROM deadlines WHERE ref = ?', [ref])

/** Text of a PDF is spread over many operators; that it renders and has pages is enough here. */
const isPdf = async (path: string) => {
  const response = await w.fetch(path)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!response.ok) throw new Error((JSON.parse(new TextDecoder().decode(bytes)) as { error: string }).error)
  return new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-' && bytes.length > 5_000
}

beforeAll(async () => {
  w = await world()
  owner = testClient(w.db, { name: 'Musterbau GmbH', street: 'Hauptstraße 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '9198011310010' })
  other = testClient(w.db, { name: 'Fremde GmbH' })
})

describe('§ 50a EStG', () => {
  test('from the payee to the filed quarter, the certificate and a correction', async () => {
    const id = await party({ kind: 'foreign', organisation: 'Pixel AB', country: 'SE', street: 'Storgatan 5', city: 'Stockholm', eea: true })
    const licence = await pay({ partyId: id, kind: 'rights', right: 'copyright', paidOn: '2026-05-04', amount: euro(4_000) })
    let data = await call('overview', { year: 2026 })
    expect(data.payments[0]).toMatchObject({ tax: euro(600), soli: euro(33), payout: euro(3_367), key: 'ausland-2026-Q2', state: 'open' })
    expect(data.returns[0]).toMatchObject({ key: 'ausland-2026-Q2', title: '2. Quartal 2026', due: '2026-07-10', tax: euro(600), soli: euro(33), state: 'open' })
    expect(deadline(`withholding:${owner.id}:ausland-2026-Q2`)).toMatchObject({ due: '2026-07-10', status: 'open' })

    await expect(isPdf(`withholding/${owner.id}/payments/${licence}/certificate.pdf`)).rejects.toThrow('erst, wenn die Anmeldung')
    await call('fileReturn', { key: 'ausland-2026-Q2', date: '2026-07-08', ticket: 'BZ-1', paidOn: '2026-07-09' })
    expect(deadline(`withholding:${owner.id}:ausland-2026-Q2`)!.status).toBe('done')
    expect(await isPdf(`withholding/${owner.id}/payments/${licence}/certificate.pdf`)).toBe(true)
    expect(await isPdf(`withholding/${owner.id}/returns/ausland-2026-Q2/entry-aid.pdf`)).toBe(true)

    await expect(pay({ partyId: id, kind: 'rights', right: 'copyright', paidOn: '2026-06-04', amount: euro(100) })).rejects.toThrow('zur Berichtigung')
    await expect(call('removePayment', { id: licence })).rejects.toThrow('zur Berichtigung')
    await expect(call('saveCertificate', { partyId: id, number: 'FB-1', validFrom: '2026-01-01', validTo: '2028-12-31', receivedOn: '2026-08-01', onlyFor: null, rate: 1_000, share: null, earlier: true, checkedOn: null, revokedOn: null })).rejects.toThrow('zur Berichtigung')

    const corrected = async () => (await call('period', { key: 'ausland-2026-Q2' })).sections[1].rows[2]
    expect(await corrected()).toEqual(['Berichtigte Anmeldung', 'Nein'])
    await call('reopenReturn', { key: 'ausland-2026-Q2' })
    expect(await corrected()).toEqual(['Berichtigte Anmeldung', 'Ja'])
    // § 50c Abs. 2 Satz 3 EStG: the certificate came later and also covers the payment before; 10 % stay without solidarity surcharge.
    await call('saveCertificate', { partyId: id, number: 'FB-1', validFrom: '2026-01-01', validTo: '2028-12-31', receivedOn: '2026-08-01', onlyFor: null, rate: 1_000, share: null, earlier: true, checkedOn: null, revokedOn: null })
    data = await call('overview', { year: 2026 })
    expect(data.returns[0]).toMatchObject({ state: 'reopened', tax: euro(400), soli: 0 })
    await call('fileReturn', { key: 'ausland-2026-Q2', date: '2026-08-05', ticket: null, paidOn: null })
    expect((await call('period', { key: 'ausland-2026-Q2' })).filed).toMatchObject({ version: 2, tax: euro(400) })
  })

  test('small amounts under § 50c: the third payment breaks the limit, all three are registered', async () => {
    const id = await party({ kind: 'foreign', organisation: 'Icons GmbH', country: 'CH', street: 'Weg 1', city: 'Zürich', treatyRate: 0 })
    for (const [day, amount] of [['2025-02-03', 5_000], ['2025-03-03', 5_000], ['2025-03-10', 5_000]] as const) await pay({ partyId: id, kind: 'rights', right: 'industrial', paidOn: day, amount: euro(amount) })
    const { payments, returns } = await call('overview', { year: 2025 })
    expect(payments.map((p: { tax: number }) => p.tax).reverse()).toEqual([0, 0, euro(750)])
    expect(returns[0]).toMatchObject({ key: 'ausland-2025-Q1', due: '2025-04-10', count: 3, tax: euro(750), soli: euro(41.25) })
    const text = await (await w.fetch(`withholding/${owner.id}/returns/ausland-2025-Q1/bzst.csv`)).text()
    expect(text.match(/Freigrenze im Sinne von § 50c \(2\) Nummer 2 EStG wird in Anspruch genommen\./g)).toHaveLength(2)
    expect(await (await w.fetch(`withholding/${owner.id}/returns/ausland-2025-Q1/entry-aid.csv`)).text()).toContain('"Zu zahlen";"791,25 €"')
  })

  test('expenses only for the EU and EEA; the preview shows both ways', async () => {
    const id = await party({ kind: 'foreign', form: 'person', salutation: 'Herr', first: 'Luca', last: 'Bianchi', country: 'IT', street: 'Via 1', city: 'Rom', eea: true })
    const show = { ...plainPayment, partyId: id, kind: 'performance', paidOn: '2026-10-05', amount: euro(5_000), expenses: euro(1_000), shows: [{ date: '2026-10-01', count: 1 }] }
    // 30 % of 4,000 = 1,200 is dearer than 15 % of 5,000 = 750
    expect(await call('previewPayment', show)).toMatchObject({ tax: euro(1_200), without: { tax: euro(750) } })
    const abroad = await party({ kind: 'foreign', form: 'person', first: 'Ann', last: 'Lee', country: 'US', street: '1 St', city: 'Boston' })
    await expect(call('savePayment', { ...show, partyId: abroad })).rejects.toThrow('EU oder dem EWR')
    await expect(party({ kind: 'foreign', organisation: 'X', country: 'US', eea: true })).rejects.toThrow('nicht in der EU')
    await expect(call('savePayment', { ...show, paidOn: addDays(today(), 1) })).rejects.toThrow('Zukunft')
  })

  test('a deadline of a period that became empty comes back with the next payment', async () => {
    const id = await party({ kind: 'foreign', organisation: 'Board Ltd', country: 'GB', street: '1 Rd', city: 'London' })
    const first = await pay({ partyId: id, kind: 'board', paidOn: '2024-05-02', amount: euro(1_000) })
    await call('removePayment', { id: first })
    expect(deadline(`withholding:${owner.id}:ausland-2024-Q2`)!.status).toBe('done')
    await pay({ partyId: id, kind: 'board', paidOn: '2024-05-03', amount: euro(1_000) })
    expect(deadline(`withholding:${owner.id}:ausland-2024-Q2:1`)).toMatchObject({ status: 'open', due: '2024-07-10' })
  })
})

describe('§§ 48 to 48d EStG', () => {
  test('certificate on the day of payment, reverse charge, return and statement', async () => {
    const id = await party({ kind: 'builder', organisation: 'Dach GmbH', country: 'DE', street: 'Weg 2', zip: '74564', city: 'Crailsheim', state: 'BW', taxOffice: '2884', taxNumber: '84/310/54321' })
    await call('saveCertificate', { partyId: id, number: 'F-1', validFrom: '2025-07-01', validTo: '2026-06-30', receivedOn: '2025-07-05', onlyFor: null, rate: 0, share: null, earlier: false, checkedOn: '2025-07-05', revokedOn: null })
    const work = { partyId: id, kind: 'building', description: 'Dachstuhl' }
    await pay({ ...work, paidOn: '2026-06-30', amount: euro(20_000) })
    const taxed = await pay({ ...work, paidOn: '2026-07-01', amount: euro(100_000), reverse: true, invoiceNo: 'R-9', invoiceDate: '2026-06-20' })
    const { payments, parties } = await call('overview', { year: 2026 })
    const own = payments.filter((p: { partyId: number }) => p.partyId === id)
    expect(own[1]).toMatchObject({ tax: 0, free: 'certificate', key: null })
    // Leaflet of the Federal Ministry of Finance, example 11: 15 % of 119,000 euro, 82,150 euro are paid out
    expect(own[0]).toMatchObject({ base: euro(119_000), tax: euro(17_850), payout: euro(82_150), key: `bau-${id}-2026-07` })
    expect(parties.find((p: { id: number }) => p.id === id).certificate).toMatchObject({ state: 'ended', to: '2026-06-30' })
    expect(deadline(`withholding:${owner.id}:bau-${id}-2026-07`)).toMatchObject({ due: '2026-08-10', status: 'open' })
    expect(await isPdf(`withholding/${owner.id}/payments/${taxed}/certificate.pdf`)).toBe(true)
    const { sections, gaps, noSending } = await call('period', { key: `bau-${id}-2026-07` })
    expect(gaps).toEqual([])
    expect(noSending).toContain('Mein ELSTER')
    expect(sections.flatMap((s: { rows: string[][] }) => s.rows)).toContainEqual(['Steuerabzug, zu zahlen', '17.850,00 €'])
    await expect(call('removeParty', { id })).rejects.toThrow('Zahlungen oder Anmeldungen')
  })

  test('a certificate for one job covers only the payment that names it', async () => {
    const id = await party({ kind: 'builder', organisation: 'Tiefbau GmbH', country: 'DE' })
    const { id: certificateId } = await call('saveCertificate', { partyId: id, number: 'F-2', validFrom: '2026-01-01', validTo: '2026-12-31', receivedOn: '2026-01-05', onlyFor: 'Kanal Hauptstraße', rate: 0, share: null, earlier: false, checkedOn: null, revokedOn: null })
    const work = { ...plainPayment, partyId: id, kind: 'building', paidOn: '2026-03-02', amount: euro(10_000), description: 'Kanal' }
    expect(await call('previewPayment', work)).toMatchObject({ tax: euro(1_500) })
    expect(await call('previewPayment', { ...work, certificateId })).toMatchObject({ tax: 0, free: 'certificate' })
  })

  test('the higher limit with tax-free rents only (§ 48 Abs. 2 Satz 1 Nr. 1 EStG)', async () => {
    const id = await party({ kind: 'builder', organisation: 'Gala GmbH', country: 'DE' })
    const work = { ...plainPayment, partyId: id, kind: 'building', paidOn: '2026-03-02', amount: euro(12_000), description: 'Garten' }
    expect((await call('previewPayment', work)).tax).toBe(euro(1_800))
    const rent = testClient(w.db, { name: 'Vermietung GbR', legalForm: 'gbr' })
    const mine = (name: string, input: object) => w.call(`withholding.${name}`, { clientId: rent.id, ...input })
    await mine('saveOptions', { rentOnly: true, bzstNumber: '' })
    const { id: theirs } = await mine('saveParty', { ...blank, kind: 'builder', organisation: 'Gala GmbH' })
    expect(await mine('previewPayment', { ...work, partyId: theirs })).toMatchObject({ tax: 0, free: 'limit' })
  })

  test('suppliers abroad who were paid for rights are pointed out until they are a recipient (§ 50a Abs. 1 Nr. 3 EStG)', async () => {
    const shop = testClient(w.db, { name: 'Grafik GmbH', fiscalYearStart: '2026-01-01' })
    const mine = (name: string, input: object) => w.call(`withholding.${name}`, { clientId: shop.id, ...input })
    const swede = savePartner(w.db, shop, { kind: 'supplier', name: 'Pixel AB', account: '70001', country: 'SE', city: 'Lund' })
    savePartner(w.db, shop, { kind: 'supplier', name: 'Papier AG', account: '70002', country: 'CH' })
    savePartner(w.db, shop, { kind: 'supplier', name: 'Bilder GmbH', account: '70003' })
    const book = (account: string, contra: string, amount: number) => ({ date: '2026-02-10', amount: euro(amount), side: 'S' as const, account, contra })
    // 4964 Lizenzen und Konzessionen, 3200 Wareneingang
    post(w.db, shop.id, [book('4964', '70001', 900), book('70001', '1200', 900), book('3200', '70002', 500), book('70002', '1200', 500), book('4964', '70003', 300), book('70003', '1200', 300)])
    const { abroad } = await mine('overview', { year: 2026 })
    expect(abroad).toMatchObject([{ id: swede, name: 'Pixel AB', country: 'SE', city: 'Lund', total: euro(900) }])
    await mine('saveParty', { ...blank, kind: 'foreign', partnerId: swede, organisation: 'Pixel AB', country: 'SE' })
    expect((await mine('overview', { year: 2026 })).abroad).toEqual([])
  })

  test('payments from the books above the limit without a certificate are pointed out and can be taken over', async () => {
    const supplier = savePartner(w.db, owner, { kind: 'supplier', name: 'Zimmerei Holz', account: '70001' })
    const wood = savePartner(w.db, owner, { kind: 'supplier', name: 'Holzhandel', account: '70002' })
    const book = (account: string, contra: string, date: string, amount: number) => ({ date, amount: euro(amount), side: 'S' as const, account, contra })
    post(w.db, owner.id, [
      book('3109', '70001', '2026-02-02', 3_000), book('70001', '1200', '2026-02-10', 3_000), book('3109', '70001', '2026-04-02', 2_500), book('70001', '1200', '2026-04-10', 2_500),
      book('3200', '70002', '2026-02-02', 30_000), book('70002', '1200', '2026-02-10', 30_000),
    ])
    const { suggestions } = await call('overview', { year: 2026 })
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]).toMatchObject({ partnerId: supplier, name: 'Zimmerei Holz', total: euro(5_500), reverse: false })
    expect(suggestions[0].payments).toHaveLength(2)

    const entryIds = suggestions[0].payments.map((p: { entryId: number }) => p.entryId)
    const { ids } = await call('adoptPayments', { partnerId: supplier, entryIds, description: 'Zimmererarbeiten' })
    const after = await call('overview', { year: 2026 })
    expect(after.suggestions).toEqual([])
    // Nothing on the first 3,000; then 15 % of 5,500 with the second payment.
    expect(ids.map((id: number) => after.payments.find((p: { id: number }) => p.id === id).tax)).toEqual([0, euro(825)])
    await expect(isPdf(`withholding/${owner.id}/payments/${ids[1]}/certificate.pdf`)).rejects.toThrow('nichts einbehalten')

    await call('saveOptions', { rentOnly: false, bzstNumber: '' })
    await call('ignorePartner', { partnerId: wood })
    await expect(call('adoptPayments', { partnerId: wood, entryIds, description: 'Nichts' })).rejects.toThrow('geändert')
  })
})

test('the scan of a certificate goes to the documents, only for the own client', async () => {
  const id = await party({ kind: 'builder', organisation: 'Scan GmbH' })
  const { id: certificate } = await call('saveCertificate', { partyId: id, number: 'F-9', validFrom: '2026-01-01', validTo: '2028-12-31', receivedOn: '2026-01-05', onlyFor: null, rate: 0, share: null, earlier: false, checkedOn: null, revokedOn: null })
  const send = (clientId: number) => {
    const body = new FormData()
    body.append('file', new File(['%PDF-1.4'], 'bescheinigung.pdf', { type: 'application/pdf' }))
    return w.fetch(`withholding/${clientId}/certificates/${certificate}/file`, { method: 'POST', body })
  }
  expect((await send(other.id)).status).toBe(404)
  const { id: documentId } = (await (await send(owner.id)).json()) as { id: number }
  expect(w.db.one<{ clientId: number; title: string }>('SELECT clientId, title FROM documents WHERE id = ?', [documentId])).toEqual({ clientId: owner.id, title: 'Freistellungsbescheinigung Scan GmbH bis 31.12.2028' })
  await expect(call('saveCertificate', { partyId: id, number: 'F-10', validFrom: '2026-01-01', validTo: '2030-01-01', receivedOn: '2026-01-05', onlyFor: null, rate: 0, share: null, earlier: false, checkedOn: null, revokedOn: null })).rejects.toThrow('höchstens 3 Jahre')
  // The reminder goes into the deadline book a month before the end.
  expect(deadline(`withholding:${owner.id}:bescheinigung-${certificate}-2028-12-31`)).toMatchObject({ due: '2028-12-01', status: 'open' })
})

test('nothing of another client can be read or changed', async () => {
  const id = await party({ kind: 'foreign', organisation: 'Secret Ltd', country: 'GB', street: '1 Rd', city: 'London' })
  const payment = await pay({ partyId: id, kind: 'board', paidOn: '2024-08-01', amount: euro(1_000) })
  const foreign = (name: string, input: object) => w.call(`withholding.${name}`, { clientId: other.id, ...input })
  await expect(foreign('saveParty', { ...blank, id, organisation: 'Mine', country: 'GB' })).rejects.toThrow('gibt es nicht')
  await expect(foreign('removeParty', { id })).rejects.toThrow('gibt es nicht')
  await expect(foreign('savePayment', { ...plainPayment, partyId: id, kind: 'board', paidOn: '2024-08-01', amount: 1 })).rejects.toThrow('gibt es nicht')
  await expect(foreign('removePayment', { id: payment })).rejects.toThrow('gibt es nicht')
  await expect(foreign('fileReturn', { key: 'ausland-2024-Q4', date: '2024-10-01', ticket: null, paidOn: null })).rejects.toThrow('nichts anzumelden')
  await expect(foreign('ignorePartner', { partnerId: 1 })).rejects.toThrow('gibt es nicht')
  expect((await w.fetch(`withholding/${other.id}/payments/${payment}/certificate.pdf`)).status).toBe(404)
  expect((await w.fetch(`withholding/${other.id}/returns/ausland-2024-Q4/entry-aid.pdf`)).status).toBe(404)
  expect((await foreign('overview', { year: 2024 })).payments).toEqual([])
})

test('an exemption kept in the construction pack counts here too', async () => {
  const supplier = savePartner(w.db, other, { kind: 'supplier', name: 'Gerüst GmbH', account: '70001' })
  const book = (account: string, contra: string, date: string) => ({ date, amount: euro(8_000), side: 'S' as const, account, contra })
  post(w.db, other.id, [book('3109', '70001', '2026-02-02'), book('70001', '1200', '2026-02-10')])
  const mine = (name: string, input: object) => w.call(`withholding.${name}`, { clientId: other.id, ...input })
  expect((await mine('overview', { year: 2026 })).suggestions).toHaveLength(1)
  w.db.insert('buildCertificates', { clientId: other.id, partnerId: supplier, kind: 'exemption', number: 'P-7', validFrom: '2026-01-01', validTo: '2026-12-31' })
  expect((await mine('overview', { year: 2026 })).suggestions).toEqual([])
  const { id } = await mine('saveParty', { ...blank, kind: 'builder', partnerId: supplier, organisation: 'Gerüst GmbH' })
  expect(await mine('previewPayment', { ...plainPayment, partyId: id, kind: 'building', paidOn: '2026-02-10', amount: euro(8_000), description: 'Gerüst' })).toMatchObject({ tax: 0, free: 'certificate' })
})

describe('§ 50a Abs. 4 EStG, zweite Stufe', () => {
  test('erst ohne Abzug angemeldet, später nachgeholt', async () => {
    const id = await party({ kind: 'foreign', form: 'person', last: 'Moreau', first: 'Anne', country: 'FR', street: 'Rue 1', city: 'Lyon', eea: true })
    const payment = await pay({ partyId: id, kind: 'rights', right: 'copyright', paidOn: '2024-02-04', amount: euro(10_000), secondStage: true })
    const free = { tax: 0, soli: 0, payout: euro(10_000), free: 'stage', key: 'ausland-2024-Q1' }
    const mine = async () => (await call('overview', { year: 2024 })).payments.filter((p: { id: number }) => p.id === payment)
    expect(await mine()).toMatchObject([free])
    // Still to be registered (§ 50a Abs. 5 Satz 4 EStG).
    expect((await call('period', { key: 'ausland-2024-Q1' })).lines).toContainEqual(expect.objectContaining(free))
    expect((await call('period', { key: 'ausland-2024-Q1' })).gaps.join()).toContain('zweiten Stufe')
    await call('fileReturn', { key: 'ausland-2024-Q1', date: '2024-04-08', ticket: null, paidOn: null })

    await expect(call('claimStage', { id: payment, date: '2024-01-01' })).rejects.toThrow('vor der Zahlung')
    await call('claimStage', { id: payment, date: '2024-11-12' })
    expect(await mine()).toMatchObject([{ tax: euro(1_500), soli: euro(82.5), key: 'ausland-2024-Q4' }])
    expect((await call('period', { key: 'ausland-2024-Q1' })).state).toBe('filed')
    expect(await call('period', { key: 'ausland-2024-Q4' })).toMatchObject({ tax: euro(1_500), due: '2025-01-10', state: 'open' })
    await call('claimStage', { id: payment, date: null })
    await expect(call('period', { key: 'ausland-2024-Q4' })).rejects.toThrow('nichts anzumelden')
  })
})

test('§ 50 Abs. 4 Nr. 2 EStG, Kulturorchestererlass: ohne Abzug, in der Importdatei in eigener Spalte', async () => {
  const id = await party({ kind: 'foreign', form: 'transparent', organisation: 'Orkiestra Miejska', country: 'PL', street: 'Rynek 1', city: 'Kraków', eea: true })
  const single = await party({ kind: 'foreign', form: 'person', last: 'Nowak', first: 'Jan', country: 'PL', street: 'Rynek 2', city: 'Kraków', eea: true })
  const certificate = { number: 'S 2411-7', validFrom: '2025-05-01', validTo: '2025-07-31', receivedOn: '2025-05-02', onlyFor: null, rate: 0, share: null, earlier: false, checkedOn: null, revokedOn: null, orchestra: true }
  await expect(call('saveCertificate', { ...certificate, partyId: single })).rejects.toThrow('nicht für einzelne Personen')
  await call('saveCertificate', { ...certificate, partyId: id })
  const concert = { partyId: id, kind: 'performance', paidOn: '2025-06-10', amount: euro(30_000), shows: [{ date: '2025-06-07', count: 1 }], members: 40 }
  await pay(concert)
  // The decree covers the concert, not a licence of the same orchestra.
  await pay({ partyId: id, kind: 'rights', right: 'copyright', paidOn: '2025-06-10', amount: euro(12_000) })
  const { lines, gaps } = await call('period', { key: 'ausland-2025-Q2' })
  expect(lines).toMatchObject([{ kind: 'performance', tax: 0, soli: 0, payout: euro(30_000), free: 'certificate', reason: expect.stringContaining('Kulturorchestererlass') }, { kind: 'rights', tax: euro(1_800) }])
  expect(gaps.join()).not.toContain('Freistellungssatz')
  const text = await (await w.fetch(`withholding/${owner.id}/returns/ausland-2025-Q2/bzst.csv`)).text()
  const [heads, first, second] = text.split('\r\n').slice(9).map((l) => l.split(';'))
  const at = heads!.findIndex((h) => h.includes('Kulturorchestererlass'))
  expect([first![at], first![at + 1], second![at]]).toEqual(['x', '', ''])
})

describe('§ 50a Abs. 7 EStG, Anordnung', () => {
  test('eigene Anmeldung beim Finanzamt der Anordnung, monatlich', async () => {
    const id = await party({ kind: 'foreign', organisation: 'Alpenhof AG', country: 'CH', street: 'Seestrasse 1', city: 'Zug' })
    const order = { partyId: id, number: 'S 2411', orderedOn: '2026-04-01', validTo: null, income: 'Kaufpreis Grundstück', rate: null, rhythm: 'month', state: 'BW', taxNumber: null, taxOffice: '2884' }
    const { id: orderId } = await call('saveOrder', order)
    const payment = { partyId: id, kind: 'ordered', orderId, amount: euro(400_000), description: 'Erste Rate' }
    await expect(pay({ ...payment, paidOn: '2026-03-30' })).rejects.toThrow('außerhalb der Anordnung')
    await expect(pay({ ...payment, paidOn: '2026-05-04', orderId: null })).rejects.toThrow('Diese Anordnung gibt es nicht')
    await pay({ ...payment, paidOn: '2026-05-04' })
    const key = `anordnung-${orderId}-2026-05`
    // 15 % of 400,000 euro and 5.5 % of that; the 10 June 2026 is a Wednesday.
    const period = await call('period', { key })
    expect(period).toMatchObject({ kind: 'order', title: 'Mai 2026, Alpenhof AG', due: '2026-06-10', tax: euro(60_000), soli: euro(3_300), pay: null })
    expect(period.gaps).toEqual(['Alpenhof AG: Steuernummer fehlt'])
    expect(deadline(`withholding:${owner.id}:${key}`)).toMatchObject({ due: '2026-06-10', status: 'open' })
    expect(await isPdf(`withholding/${owner.id}/returns/${key}/entry-aid.pdf`)).toBe(true)
    expect((await w.fetch(`withholding/${owner.id}/returns/${key}/bzst.csv`)).status).toBe(404)
    await expect(call('removeOrder', { id: orderId })).rejects.toThrow('gibt es Zahlungen')
    await expect(w.call('withholding.saveOrder', { clientId: other.id, ...order })).rejects.toThrow('Diesen Empfänger gibt es nicht')
  })
})
