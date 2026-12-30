import { afterAll, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { readCertificates } from '../../src/core/tax/certificates.ts'
import type { Client } from '../../src/server/module.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { person } from '../documents/person.ts'
import { testClient, type World, world } from '../helpers.ts'

// Invented certificates, laid out as Mein ELSTER prints them: the label on the left, the value beside it.
const head = (id = '65929970489', year = 2026) => `Identifikationsnummer: ${id}\nAbfragedatum: 20.05.2027\nVeranlagungszeitraum: ${year}\n`
const wage = (id = '65929970489', first = 'Eva', employer = 'Beispiel Technik GmbH') => `${head(id)}
Lohnsteuerbescheinigung
Arbeitnehmer
Identifikationsnummer  ${id}
Vorname  ${first}
Name  Muster
Arbeitgeber
Name des Arbeitgebers  ${employer}
Betroffenes Jahr
Beschäftigungsjahr  2026
vom  01.01
bis  31.12
Besteuerungsmerkmale
Besteuerungsmerkmale gültig ab  01.01
Steuerklasse  4
Kirchensteuermerkmal (Konfession)  evangelisch
Besteuerungsgrundlagen
bescheinigter Großbuchstabe  F
Arbeitslohn
Bruttoarbeitslohn  55.000,00
Einbehaltene Lohnsteuer  8.900,00
Einbehaltener Solidaritätszuschlag  0,00
Einbehaltene Kirchensteuer des Arbeitnehmers  712,00
Arbeitslohn für mehrere Kalenderjahre, Entschädigungen, z. B. Abfindungen
(in Bruttoarbeitslohn enthalten)  5.000,00
Steuerfreie Arbeitgeberleistungen, die auf die Entfernungspauschale anzurechnen sind  240,00
Versicherungsbeiträge
Arbeitgeberanteil zur gesetzlichen Rentenversicherung  5.115,00
Arbeitnehmeranteil zur gesetzlichen Rentenversicherung  5.115,00
Steuerfreie Arbeitgeberzuschüsse zur gesetzlichen Krankenversicherung  0,00
Arbeitnehmerbeiträge zur gesetzlichen Krankenversicherung  4.592,50
Arbeitnehmerbeiträge zur sozialen Pflegeversicherung  990,00
Arbeitnehmerbeiträge zur Arbeitslosenversicherung  715,00
Steuerfreie Verpflegungszuschüsse bei Auswärtstätigkeit  84,00`
const pension = `${head()}
Rentenbezugsmitteilung
Leistungsempfänger
Identifikationsnummer 65 929 970 489
Vorname Eva
Name Muster
Mitteilungspflichtige Stelle
Name Deutsche Rentenversicherung Musterland
Rechtsgrund der Rente Leibrente aus der gesetzlichen Rentenversicherung
Beginn der Rente 01.04.2021
Rentenbetrag 14.400,00 €
Anpassungsbetrag 1.310,40 €
Beiträge zur Krankenversicherung 1.137,60 €
Zuschuss zur Krankenversicherung 100,00 €
Beiträge zur Pflegeversicherung 489,60 €`
const health = `${head()}
Krankenversicherung
Versicherungsnehmer
Identifikationsnummer  65929970489
Versicherungsunternehmen
Name des Versicherers  Beispiel Kranken AG
Beiträge zur Basiskrankenversicherung  3.600,00
Beitragserstattungen zur Basiskrankenversicherung  400,00
Beiträge zur Pflege-Pflichtversicherung  420,00
Beiträge für Wahlleistungen  610,00`

const of = (c: ReturnType<typeof readCertificates>[number]) => Object.fromEntries(c.values.map((v) => [`${v.group}.${v.field}`, v.value]))

describe('reading', () => {
  test('wage tax certificate: every amount on its field, the rest named', () => {
    const [c, ...others] = readCertificates(wage())
    expect(others).toEqual([])
    expect(c).toMatchObject({ kind: 'wage', year: 2026, taxId: '65929970489', firstName: 'Eva', lastName: 'Muster', issuer: 'Beispiel Technik GmbH' })
    // What is part of the gross wage and has a field of its own must not count twice.
    expect(of(c!)).toEqual({
      'person.religion': 'ev', 'job.gross': 5_000_000, 'job.extraordinary': 500_000, 'job.wageTax': 890_000, 'job.church': 71_200, 'job.travelFree': 24_000,
      'job.pensionEmployer': 511_500, 'job.pensionOwn': 511_500, 'job.health': 459_250, 'job.care': 99_000, 'job.unemployment': 71_500,
    })
    expect(c!.values.find((v) => v.field === 'wageTax')!.text).toBe('Einbehaltene Lohnsteuer 8.900,00')
    expect(c!.unclear).toEqual(['Steuerfreie Verpflegungszuschüsse bei Auswärtstätigkeit 84,00'])
  })

  test('the printed form with numbers: two columns, parts a and b, cents apart, a pension of the employer', () => {
    const [c] = readCertificates(`Ausdruck der elektronischen Lohnsteuerbescheinigung für 2024
Datum:  15.01.2025  3. Bruttoarbeitslohn einschl. Sachbezüge ohne 9. und 10.  30.000  00
Identifikationsnummer:  4. Einbehaltene Lohnsteuer von 3.  2.500  00
65 929 970 489  5. Einbehaltener Solidaritätszuschlag von 3.
6. Einbehaltene Kirchensteuer des Arbeitnehmers von 3.  200  00
7. Einbehaltene Kirchensteuer des Ehegatten von 3. (nur bei Konfessionsverschiedenheit)  25  00
8. In 3. enthaltene Versorgungsbezüge  12.000  00
10. Ermäßigt besteuerter Arbeitslohn für mehrere Kalenderjahre (ohne 9.) und ermäßigt besteuerte Entschädigungen  9.000  00
11. Einbehaltene Lohnsteuer von 9. und 10.  1.000  00
22. Arbeitgeberanteil/-zuschuss  a) zur gesetzlichen Rentenversicherung  1.674  00
b) an berufsständische Versorgungseinrichtungen  100  00
23. Arbeitnehmeranteil  a) zur gesetzlichen Rentenversicherung  1.674  00
Anschrift und Steuernummer des Arbeitgebers:  29. Bemessungsgrundlage für den Versorgungsfreibetrag zu 8.  11.400  00
Beispielwerk AG  30. Maßgebendes Kalenderjahr des Versorgungsbeginns zu 8. und/oder 9.  2019
Werkstraße 1`)
    expect(c).toMatchObject({ kind: 'wage', year: 2024, taxId: '65929970489', issuer: 'Beispielwerk AG', unclear: [] })
    expect(of(c!)).toEqual({
      'job.gross': 1_800_000, 'job.extraordinary': 900_000, 'job.wageTax': 350_000, 'job.church': 22_500, 'job.pensionEmployer': 177_400, 'job.pensionOwn': 167_400,
      'civil.amount': 1_200_000, 'civil.base': 1_140_000, 'civil.startYear': 2019,
    })
  })

  test('labels over two lines, the amount beside the first or the last', () => {
    const [c] = readCertificates(`Lohnsteuerbescheinigung für 2026\n3.  Bruttoarbeitslohn einschl. Sachbezüge  40.000,00
15.  (Saison-)Kurzarbeitergeld, Zuschuss zum Mutterschaftsgeld,
Verdienstausfallentschädigung (Infektionsschutzgesetz)  300,00
22b.  Arbeitgeberzuschuss an berufsständische  120,00\nVersorgungseinrichtungen
24a.  Steuerfreie Arbeitgeberzuschüsse zur gesetzlichen  70,00\nKrankenversicherung
25.  Arbeitnehmerbeiträge zur gesetzlichen  3.300,00\nKrankenversicherung`)
    expect(of(c!)).toEqual({ 'job.gross': 4_000_000, 'job.benefits': 30_000, 'job.pensionEmployer': 12_000, 'job.health': 330_000 })
    expect(c!.unclear).toEqual(['24a. Steuerfreie Arbeitgeberzuschüsse zur gesetzlichen 70,00 Krankenversicherung'])
  })

  test('only a pension of the employer: the tax belongs to it, health and care to the insurances', () => {
    const [c] = readCertificates(`${head()}\nLohnsteuerbescheinigung\nArbeitnehmer\nVorname  Eva\nBruttoarbeitslohn  12.000,00\nDarin enthaltene Versorgungsbezüge  12.000,00\nEinbehaltene Lohnsteuer  600,00\nArbeitnehmerbeiträge zur gesetzlichen Krankenversicherung  900,00`)
    expect(of(c!)).toEqual({ 'civil.amount': 1_200_000, 'civil.wageTax': 60_000, 'insurance.health': 90_000 })
  })

  test('pension, health insurance and others in one file, each with its own person and issuer', () => {
    const list = readCertificates(`${pension}\n${health}\n${head()}\nVermögensbildungsbescheinigung\nArbeitnehmer\nIdentifikationsnummer  65929970489\nVermögenswirksame Leistungen  480,00\n${head()}
Lohnersatzleistungen\nLeistungsempfänger\nVorname  Eva\nLeistungsträger\nName  Elterngeldstelle Musterstadt\nArt der Leistung  Elterngeld\nHöhe der Leistung  6.200,00
Kapitalerträge\nGläubiger\nVorname  Eva\nKreditinstitut\nName  Musterbank eG\nErteilter Freistellungsauftrag  1.000,00\nFreigestellte Zinsen  312,45\nFreigestellte Dividenden  100,00
Altersvorsorgebeiträge\nAnbieter\nName des Anbieters  Beispiel Leben AG\nVertragsinhaber\nIdentifikationsnummer  65929970489\nGeleistete Altersvorsorgebeiträge  1.925,00`)
    expect(list.map((c) => [c.kind, c.issuer, of(c), c.unclear])).toEqual([
      ['pension', 'Deutsche Rentenversicherung Musterland', { 'pension.kind': 'statutory', 'pension.start': '2021-04-01', 'pension.amount': 1_440_000, 'pension.adjusted': 131_040, 'insurance.health': 103_760, 'insurance.care': 48_960 }, []],
      ['health', 'Beispiel Kranken AG', { 'insurance.health': 320_000, 'insurance.care': 42_000, 'insurance.extra': 61_000 }, []],
      ['savings', null, {}, ['Vermögenswirksame Leistungen 480,00']],
      ['replacement', 'Elterngeldstelle Musterstadt', { 'replacement.parental': 620_000 }, []],
      ['capital', 'Musterbank eG', { 'bank.allowance': 41_245 }, ['Erteilter Freistellungsauftrag 1.000,00']],
      ['riester', 'Beispiel Leben AG', { 'riester.contribution': 192_500 }, []],
    ])
    expect(list.every((c) => c.year === 2026 && c.taxId === '65929970489')).toBe(true)
  })

  test('another paper gives nothing', () => expect(readCertificates('Rechnung 4711 vom 01.02.2026\nKrankenversicherung und Rente erklärt\nSumme  119,00')).toEqual([]))
})

describe('into the return', () => {
  setSystemTime(new Date('2027-05-21T09:00:00Z'))
  afterAll(() => void setSystemTime())
  let w: World
  let c: Client
  let id: number
  beforeAll(async () => void (w = await world()))
  beforeEach(async () => {
    c = testClient(w.db, { name: 'Muster, Eva', legalForm: 'privat' })
    id = (await w.call('taxes.open', { clientId: c.id, year: 2026, kind: 'est' })).id
  })
  const file = (text: string, owner = c) => saveDocument(w.db, { clientId: owner.id, name: 'Bescheinigung.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode(`%PDF-1.4 ${crypto.randomUUID()}`), kind: 'tax', status: 'filed', source: 'upload', text, userId: null })
  const read = (documentIds: number[], persons: ('A' | 'B' | null)[] = []) => w.call('taxes.readCertificates', { clientId: c.id, id, documentIds, persons })
  const take = (documentIds: number[], choices: Record<string, string> = {}, persons: ('A' | 'B' | null)[] = []) => w.call('taxes.takeCertificates', { clientId: c.id, id, documentIds, persons, choices })
  const page = () => w.call('taxes.return', { clientId: c.id, id })
  const save = (values: Record<string, unknown>) => w.call('taxes.save', { clientId: c.id, id, changes: Object.entries(values).map(([path, value]) => ({ path, value })) })
  const set = (data: object) => w.db.update('taxReturns', id, { data: JSON.stringify(data) })
  const line = (r: { certificates: { lines: { path: string }[] }[] }, end: string) => r.certificates.flatMap((x) => x.lines).find((l) => l.path.endsWith(end)) as Record<string, unknown>

  test('an empty return: a new employer, the person, and the origin at every field', async () => {
    const doc = file(wage())
    const r = await read([doc])
    expect(r.certificates).toMatchObject([{ kind: 'wage', issuer: 'Beispiel Technik GmbH', year: 2026, person: 'A', problem: null }])
    expect(line(r, '/gross')).toMatchObject({ label: 'Bruttoarbeitslohn', value: 5_000_000, current: null, choice: 'take' })
    expect(await take([doc])).toEqual({ taken: 13 })
    const p = await page()
    const job = p.data['job:A'][0]
    expect(job.values).toMatchObject({ employer: 'Beispiel Technik GmbH', gross: 5_000_000, wageTax: 890_000 })
    expect(p.data['person:A'][0].values).toMatchObject({ taxId: '65929970489', religion: 'ev' })
    expect(p.documents.find((d: { path: string }) => d.path === `job:A/${job.id}/gross`)).toMatchObject({ id: doc, origin: 'Lohnsteuerbescheinigung', taken: 5_000_000 })
    expect(p.papers.find((x: { key: string }) => x.key === `job:A:${job.id}`)).toMatchObject({ state: 'received', documents: [{ id: doc }] })
    // Once more changes nothing.
    expect((await read([doc])).certificates[0].lines.every((l: { choice: string; taken: boolean }) => l.choice === 'leave' && l.taken)).toBe(true)
    expect(await take([doc])).toEqual({ taken: 0 })
    expect((await page()).data['job:A']).toHaveLength(1)
  })

  test('nothing is overwritten unless somebody says so', async () => {
    set({ 'job:A': [{ id: 'alt', values: { employer: 'Beispiel Technik', gross: 4_900_000, wageTax: 890_000 } }] })
    const doc = file(wage())
    const r = await read([doc])
    expect(line(r, 'alt/gross')).toMatchObject({ value: 5_000_000, current: 4_900_000, choice: 'leave' })
    expect(line(r, 'alt/wageTax')).toMatchObject({ current: 890_000, choice: 'take' })
    expect(r.certificates[0].lines.some((l: { path: string }) => l.path.endsWith('/employer'))).toBe(false)
    await take([doc])
    expect((await page()).data['job:A']).toMatchObject([{ id: 'alt', values: { employer: 'Beispiel Technik', gross: 4_900_000, church: 71_200 } }])
    await take([doc], { '0:job:A/alt/gross': 'take' })
    expect((await page()).data['job:A'][0].values.gross).toBe(5_000_000)
  })

  test('contributions from two certificates are added, also when the second comes later', async () => {
    const [a, b] = [file(pension), file(health)]
    const r = await read([a, b])
    expect(r.certificates.map((x: { lines: { path: string; value: number; current: number; choice: string }[] }) => x.lines.find((l) => l.path === 'insurance:A/1/health'))).toMatchObject([{ value: 103_760, current: null, choice: 'take' }, { value: 320_000, current: 103_760, choice: 'add' }])
    await take([a])
    expect(line(await read([b]), '/health')).toMatchObject({ current: 103_760, choice: 'add' })
    await take([b])
    const p = await page()
    expect(p.data['insurance:A'][0].values).toMatchObject({ health: 423_760, care: 90_960, extra: 61_000 })
    expect(p.data['pension:A'][0].values).toMatchObject({ payer: 'Deutsche Rentenversicherung Musterland', kind: 'statutory', start: '2021-04-01', amount: 1_440_000, adjusted: 131_040 })
    expect(p.documents.filter((d: { path: string }) => d.path === 'insurance:A/1/health').map((d: { taken: number; origin: string }) => [d.origin, d.taken])).toEqual([['Rentenbezugsmitteilung, Deutsche Rentenversicherung Musterland', 103_760], ['Kranken- und Pflegeversicherung, Beispiel Kranken AG', 320_000]])
  })

  test('typed amounts of an insurance stay', async () => {
    await save({ 'insurance:A/1/health': 50_000 })
    expect(line(await read([file(health)]), '/health')).toMatchObject({ current: 50_000, choice: 'leave' })
  })

  test('couples: the number says whose it is; nobody known: the firm chooses', async () => {
    set({ couple: [{ id: '1', values: { assessment: 'joint' } }], 'person:A': [{ id: '1', values: { firstName: 'Eva', taxId: '65929970489' } }], 'person:B': [{ id: '1', values: { firstName: 'Max', taxId: '57549285017' } }] })
    const [his, unknown] = [file(wage('57549285017', 'Max', 'Buchhandlung Beispiel')), file(wage('12345678911', 'Ute', 'Fremde GmbH'))]
    const r = await read([his, unknown])
    expect(r.joint).toBe(true)
    expect(r.certificates.map((x: { person: string | null; lines: unknown[] }) => [x.person, x.lines.length > 0])).toEqual([['B', true], [null, false]])
    await take([his, unknown])
    expect((await page()).data).toMatchObject({ 'job:B': [{ values: { employer: 'Buchhandlung Beispiel' } }] })
    expect((await page()).data['job:A'] ?? []).toEqual([])
    expect((await read([unknown], ['A'])).certificates[0]).toMatchObject({ person: 'A' })
  })

  test('the year, the file and the rights have to fit', async () => {
    const old = file(wage().replaceAll('2026', '2025'))
    expect((await read([old])).certificates).toMatchObject([{ year: 2025, lines: [], problem: 'Diese Bescheinigung gilt für 2025, die Erklärung für 2026.' }])
    expect(read([file('Eine Rechnung über gar nichts, die auch lang genug ist, um Text zu haben.')])).rejects.toThrow('keine Bescheinigung')
    const other = testClient(w.db, { name: 'Andere, Udo', legalForm: 'privat' })
    expect(read([file(wage(), other)])).rejects.toThrow()
    const eva = person(w, 'client', [[c.id, { steuern: 'write' }]])
    expect(eva.call('taxes.takeCertificates', { clientId: c.id, id, documentIds: [file(wage())], persons: [], choices: {} })).rejects.toThrow()
  })
})
