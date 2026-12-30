import { afterAll, beforeAll, expect, setDefaultTimeout, setSystemTime, test } from 'bun:test'
import { mentions, readNotice } from '../../src/core/elster/notice.ts'
import { readNoticeLines } from '../../src/core/elster/noticeLines.ts'
import { amountFields } from '../../src/core/elster/readable.ts'
import { el } from '../../src/core/xml.ts'
import type { Client } from '../../src/server/module.ts'
import { comparison } from '../../src/server/modules/elster/assessed.ts'
import { type FilingType, getFiling, prepareFiling } from '../../src/server/modules/elster/service.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
setSystemTime(new Date('2027-03-10T09:00:00Z'))
afterAll(() => void setSystemTime())
let w: World
let c: Client
let other: Client
let clerk: Actor
let owner: Actor
const german = { vatId: 'DE136695976', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '2884081508157', taxOffice: '2884' }

beforeAll(async () => {
  w = await world()
  setSetting(w.db, 'firm', { name: 'Testkanzlei', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall' })
  c = testClient(w.db, { ...german, name: 'Alpha GmbH' })
  other = testClient(w.db, { ...german, name: 'Beta GmbH' })
  post(w.db, c.id, [{ date: '2026-11-10', amount: 119_000, side: 'S', account: '10001', contra: '8400' }])
  const tax = (level: string) => ({ stammdaten: 'read', steuern: level })
  clerk = await person(w, { email: 'ust@kanzlei.example', kind: 'staff', role: 'staff', perms: { ...tax('commit'), kanzlei: 'write' }, clients: [{ clientId: other.id, perms: tax('commit') }] })
  owner = await person(w, { email: 'chef@alpha.example', clients: [{ clientId: c.id, perms: tax('commit') }] })
})

const filed = async (kind: 'ustva' | 'ust' = 'ustva') => {
  const { filingId } = kind === 'ust' ? await w.call('vat.prepareAnnual', { clientId: c.id, year: 2026 }) : await w.call('vat.prepare', { clientId: c.id, period: '2026-11' })
  const form = new FormData()
  form.append('date', '2027-01-05')
  expect((await w.fetch(`elster/${c.id}/${filingId}/manual`, { method: 'POST', body: form })).status).toBe(200)
  return filingId as number
}
const target = (id: number) => ({ clientId: c.id, id })
const send = (path: string, content = '%PDF-1.4\n%%EOF', type = 'application/pdf', from: Pick<Actor, 'fetch'> = w) => {
  const form = new FormData()
  form.append('file', new File([content], 'Bescheid.pdf', { type }))
  return from.fetch(path, { method: 'POST', body: form })
}

test('reading a notice: day, amount fixed, and nothing invented', () => {
  expect(readNotice('Finanzamt Musterstadt\nBescheid für 2026 über Umsatzsteuer\nDatum 01.03.2027\nDie Umsatzsteuer wird festgesetzt auf 12.345,67 €\nAbziehbare Vorsteuerbeträge 1.000,00 €')).toEqual({ date: '2027-03-01', amount: 1_234_567, interest: null })
  expect(readNotice('Die Umsatzsteuer-Vorauszahlung für November 2026 wird auf -310,00 Euro festgesetzt. Bescheid vom 12.02.2027')).toEqual({ date: '2027-02-12', amount: -31_000, interest: null })
  expect(readNotice('Festgesetzt werden\nUmsatzsteuer\n5.700,00 €')).toEqual({ date: null, amount: 570_000, interest: null })
  expect(readNotice('Ihre Anfrage vom gestrigen Tag, Betrag 100,00 €')).toEqual({ date: null, amount: null, interest: null })
})

test('amount and day out of the table of a notice, not the notice it changes', () => {
  expect(readNotice('Finanzamt Musterstadt  01.03.2027\nBescheid für 2026 über Umsatzsteuer\nDieser Bescheid ändert den Bescheid vom 10.02.2027.\n│  │ Umsatzsteuer │ Zinsen zur │ Insgesamt │\n│  │  │ Umsatzsteuer │  │\n│ Festgesetzt werden │ 12.345,67 │ 83,00 │ 12.428,67 │')).toEqual({ date: '2027-03-01', amount: 1_234_567, interest: 8_300 })
  expect(readNotice('Datum: 05.03.2027\nVerbleibende Umsatzsteuer-Vorauszahlung  1.900,00')).toMatchObject({ date: '2027-03-05', amount: 190_000 })
})

// Invented notices, as a scan or the portal gives them.
const annualNotice = `Finanzamt Musterstadt  Datum 01.03.2027
Bescheid für 2026 über Umsatzsteuer
Festsetzung
Festgesetzt werden  5.681,00
Berechnung der Umsatzsteuer  Bemessungsgrundlage  Umsatzsteuer
€  €
Lieferungen und sonstige Leistungen
zum Steuersatz von 19 v. H.  41.900  7.961,00
zum Steuersatz von 7 v. H.  2.000  140,00
Lieferungen nach § 3 Absatz 1b UStG zu 19 %  1.000  190,00
Innergemeinschaftliche Erwerbe
zum Steuersatz von 19 %  3.000  570,00
Umsatzsteuer, die vom Leistungsempfänger nach § 13b UStG geschuldet wird  0,00
Abziehbare Vorsteuerbeträge
Vorsteuerbeträge aus Rechnungen von anderen Unternehmern (§ 15 Abs. 1 Satz 1 Nr. 1 UStG)  2.610,00
Vorsteuerbeträge aus innergemeinschaftlichen Erwerben  570,00
Verbleibende Umsatzsteuer  5.681,00
Vorauszahlungssoll 2026 (einschließlich Sondervorauszahlung)  4.000,00
Sonstige Zurechnung nach Prüfung  55,00`

test('a notice of the annual VAT, line by line: base and tax side by side, headings above', () => {
  const { lines, unclear } = readNoticeLines(annualNotice, 'USt', amountFields('USt', '2026'))
  expect(lines).toEqual({
    E3003303: 4_190_000, E3003304: 796_100, E3004401: 200_000, E3004402: 14_000, E3003405: 100_000, E3003406: 19_000, E3100902: 300_000, E3100903: 57_000,
    E3009502: 0, E3006201: 261_000, E3006301: 57_000, E3011301: 400_000,
  })
  expect(unclear).toEqual(['Sonstige Zurechnung nach Prüfung 55,00'])
  // Base and tax do not fit: the scan got a figure wrong, so neither is taken.
  const wrong = readNoticeLines(annualNotice.replace('41.900', '14.900'), 'USt', amountFields('USt', '2026'))
  expect(wrong.lines.E3003303).toBeUndefined()
  expect(wrong.unclear).toContain('zum Steuersatz von 19 v. H. 14.900 7.961,00')
})

test('notices of an advance return and of wage tax: by the number of the field or by its words', () => {
  const advance = readNoticeLines(`Bescheid über die Festsetzung der Umsatzsteuer-Vorauszahlung für November 2026
81  Steuerpflichtige Umsätze zum Steuersatz von 19 %  1.253  238,07
Steuerpflichtige Umsätze zum Steuersatz von 7 %  300  21,00
Kz 66 Vorsteuerbeträge aus Rechnungen  10,00-
Andere Leistungen (§ 13b Abs. 2 Nr. 1, 2, 4 bis 12 UStG)  84  100  85  19,00`, 'UStVA', amountFields('UStVA', '2026'))
  expect(advance.lines).toEqual({ Kz81: 125_300, Kz86: 30_000, Kz66: -1_000, Kz84: 10_000, Kz85: 1_900 })
  const wage = readNoticeLines(`Bescheid über Lohnsteuer November 2026
42  Summe der einzubehaltenden Lohnsteuer  1.200,00
Solidaritätszuschlag  12,30
Evangelische Kirchensteuer  40,00
Römisch-Katholische Kirchensteuer  55,10
Summe der pauschalen Lohnsteuer nach § 37b EStG  60,00`, 'LStA', amountFields('LStA', '2026'))
  expect(wage.lines).toEqual({ Kz42: 120_000, Kz49: 1_230, Kz61: 4_000, Kz62: 5_510, Kz44: 6_000 })
})

test('a notice for another period is noticed', () => {
  const text = 'Bescheid Umsatzsteuer-Vorauszahlung Juli 2026, festgesetzt auf 100,00 €'
  expect([mentions(text, '2026-07'), mentions(text, '2026-06'), mentions(text, '2026'), mentions('Bescheid für 2025 über Umsatzsteuer', '2026')]).toEqual([true, false, true, false])
  expect(mentions('Umsatzsteuer für das 3. Quartal  2026', '2026-Q3')).toBe(true)
  expect(mentions('', '2026-07')).toBeNull()
})

test('assessment beside the advance return: difference, four-day rule, objection and payment dates', async () => {
  const id = await filed()
  const before = await w.call('elster.get', target(id))
  expect(before).toMatchObject({ assessable: 'here', declared: 19_000, assessments: [] })
  expect(before.lines.find((l: { key: string }) => l.key === 'Kz81')).toMatchObject({ cents: 100_000 })
  await w.call('elster.saveAssessment', { ...target(id), date: '2027-02-12', delivery: 'electronic', amount: 23_800, lines: { Kz81: 125_300 }, documentId: null, note: null })
  const [a] = (await w.call('elster.get', target(id))).assessments
  // § 122a Abs. 4 AO: 12 February + 4 days = 16 February; § 355 Abs. 1 AO: one month later; § 18 Abs. 4 Satz 2 UStG: payable the same day.
  expect(a).toMatchObject({ amount: 23_800, declared: 19_000, difference: 4_800, delivered: '2027-02-16', objectionEnd: '2027-03-16', payUntil: '2027-03-16', status: 'open', lines: [{ key: 'Kz81', ours: 100_000, theirs: 125_300 }] })
  expect(w.db.one('SELECT title, due, status, strict FROM deadlines WHERE ref = ?', [`filingAssessment:${c.id}:${a.id}`])).toEqual({ title: 'Einspruch gegen Bescheid Umsatzsteuer-Voranmeldung November 2026', due: '2027-03-16', status: 'open', strict: 1 })
  expect((await w.call('elster.list', { clientId: c.id })).find((f: { id: number }) => f.id === id)).toMatchObject({ assessed: 4_800 })
  // The filed figures stay as they went out.
  expect(getFiling(w.db, c.id, id)).toMatchObject({ status: 'manual', amount: 19_000 })
})

test('the notice beside the filing: every amount found, also one the return left empty', async () => {
  const id = w.db.value<number>("SELECT id FROM filings WHERE clientId = ? AND type = 'UStVA' ORDER BY id", [c.id])!
  const read = comparison(getFiling(w.db, c.id, id), `Bescheid Umsatzsteuer-Vorauszahlung November 2026
81  Steuerpflichtige Umsätze zum Steuersatz von 19 %  1.253  238,07
66  Vorsteuerbeträge aus Rechnungen von anderen Unternehmern  0,00
Andere Leistungen (§ 13b Abs. 2 Nr. 1, 2, 4 bis 12 UStG)  84  100  85  19,00`)
  expect(read.lines.map((l) => [l.key, l.ours, l.theirs])).toEqual([['Kz81', 100_000, 125_300], ['Kz66', 0, 0], ['Kz84', 0, 10_000], ['Kz85', 0, 1_900]])
  await w.call('elster.saveAssessment', { ...target(id), date: '2027-02-12', delivery: 'electronic', amount: 23_800, lines: { Kz81: 125_300, Kz85: 1_900, Kz66: 0, Kz83: 5 }, documentId: null, note: null })
  const saved = (await w.call('elster.get', target(id))).assessments[0]
  expect(saved.lines.map((l: { key: string }) => l.key)).toEqual(['Kz81', 'Kz85'])
  expect(saved.lines[1]).toMatchObject({ code: '85', ours: 0, theirs: 1_900 })
  w.db.run('DELETE FROM filingAssessments WHERE id = ?', [saved.id])
})

test('objection: a letter with the facts, waiting in the post; checking off ends the deadline', async () => {
  const id = (w.db.value<number>("SELECT id FROM filings WHERE clientId = ? AND type = 'UStVA'", [c.id]))!
  const a = (await w.call('elster.get', target(id))).assessments[0]
  const { postId } = await w.call('elster.objectToAssessment', { ...target(id), assessmentId: a.id })
  const letter = w.db.one<{ subject: string; body: string; status: string }>('SELECT subject, body, status FROM postItems WHERE id = ?', [postId])!
  expect(letter.status).toBe('draft')
  expect(letter.subject).toStartWith('Einspruch gegen den Bescheid über Umsatzsteuer November 2026 vom 12.02.2027')
  // Again leads to the same letter.
  expect(await w.call('elster.objectToAssessment', { ...target(id), assessmentId: a.id })).toEqual({ postId })
  await w.call('elster.acceptAssessment', { ...target(id), assessmentId: a.id })
  expect((await w.call('elster.get', target(id))).assessments[0].status).toBe('accepted')
  expect(w.db.value('SELECT status FROM deadlines WHERE ref = ?', [`filingAssessment:${c.id}:${a.id}`])).not.toBe('open')
  await expect(w.call('elster.objectToAssessment', { ...target(id), assessmentId: a.id })).rejects.toThrow('schon geprüft')
})

test('annual return: the tax of the year is compared, not the final payment', async () => {
  const id = await filed('ust')
  const f = await w.call('elster.get', target(id))
  expect(f).toMatchObject({ assessable: 'here', declared: 19_000 })
  await w.call('elster.saveAssessment', { ...target(id), date: '2027-01-15', delivery: 'post', amount: 19_000, lines: {}, documentId: null, note: null })
  const [a] = (await w.call('elster.get', target(id))).assessments
  expect(a).toMatchObject({ difference: 0, payUntil: null, lines: [] })
  // The objection period is over on 19 February; writing one now is refused.
  await expect(w.call('elster.objectToAssessment', { ...target(id), assessmentId: a.id })).rejects.toThrow('abgelaufen')
  expect(w.db.value<string>('SELECT title FROM deadlines WHERE ref = ?', [`filingAssessment:${c.id}:${a.id}`])).toBe('Einspruch gegen Bescheid Umsatzsteuer 2026')
})

test('the file becomes a document of the client, only as PDF or picture', async () => {
  const id = (w.db.value<number>("SELECT id FROM filings WHERE clientId = ? AND type = 'USt'", [c.id]))!
  const response = await send(`elster/${c.id}/${id}/assessment`)
  expect(response.status).toBe(200)
  const { documentId, read } = (await response.json()) as { documentId: number; read: unknown }
  expect(read).toEqual({ date: null, amount: null, interest: null, fits: null, lines: [], unclear: [] })
  expect(w.db.one<Record<string, unknown>>('SELECT clientId, kind, title, data FROM documents WHERE id = ?', [documentId])).toEqual({ clientId: c.id, kind: 'assessment', title: 'Bescheid Umsatzsteuererklärung 2026', data: JSON.stringify({ filing: id }) })
  await w.call('elster.saveAssessment', { ...target(id), date: '2027-03-01', delivery: 'electronic', amount: 20_000, lines: {}, documentId, note: 'Schätzung' })
  expect((await w.call('elster.get', target(id))).assessments[0]).toMatchObject({ documentId, note: 'Schätzung', difference: 1_000 })
  expect((await send(`elster/${c.id}/${id}/assessment`, 'PK', 'application/zip')).status).toBe(400)
})

test('not before the return is filed, not for reports nobody assesses', async () => {
  const { filingId } = await w.call('vat.prepare', { clientId: c.id, period: '2026-12' })
  await expect(w.call('elster.saveAssessment', { ...target(filingId), date: '2027-03-01', delivery: 'post', amount: 0, lines: {}, documentId: null, note: null })).rejects.toThrow('noch nicht abgegeben')
  const make = (type: FilingType) => prepareFiling(w.db, { clientId: c.id, type, period: '2026', version: '2026', title: type, payload: el('Test'), summary: [] })
  expect((await w.call('elster.get', target(make('ZM')))).assessable).toBeNull()
  expect((await w.call('elster.get', target(make('ESt')))).assessable).toBe('taxes')
})

test('rights: another client, the client itself, documents of others', async () => {
  const id = (w.db.value<number>("SELECT id FROM filings WHERE clientId = ? AND type = 'USt'", [c.id]))!
  const input = { ...target(id), date: '2027-03-01', delivery: 'post', amount: 1, lines: {}, documentId: null, note: null }
  await expect(clerk.call('elster.saveAssessment', input)).rejects.toThrow('gibt es nicht')
  expect((await send(`elster/${c.id}/${id}/assessment`, undefined, undefined, clerk)).status).toBe(404)
  await expect(owner.call('elster.saveAssessment', input)).rejects.toThrow('Kanzlei')
  const foreign = w.db.insert('documents', { clientId: other.id, sha: 'x', name: 'x', mime: 'application/pdf', size: 1, kind: 'assessment', status: 'filed', source: 'upload', keepUntil: '2040-12-31', createdAt: '2027-01-01' })
  await expect(w.call('elster.saveAssessment', { ...input, documentId: foreign })).rejects.toThrow('gibt es nicht')
  await expect(w.call('elster.acceptAssessment', { ...target(id), assessmentId: 9_999 })).rejects.toThrow('gibt es nicht')
})
