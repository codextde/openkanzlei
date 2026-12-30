import { beforeAll, expect, test } from 'bun:test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { addDays, today } from '../../src/core/dates.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient } from '../helpers.ts'
import { type LegalWorld, legalWorld } from './setup.ts'

let l: LegalWorld
beforeAll(async () => {
  l = await legalWorld()
})
const day = (n: number) => addDays(today(), n)
async function textOf(path: string): Promise<string> {
  const response = await l.w.fetch(path, { headers: { cookie: l.w.cookie } })
  expect(response.status).toBe(200)
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise
  const pages = await Promise.all(Array.from({ length: doc.numPages }, async (_, n) => (await (await doc.getPage(n + 1)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ')))
  return pages.join(' ').replace(/\s+/g, ' ')
}
/** Claim of 11,900 euros with 2,785.47 left. */
async function matter(client: Parameters<typeof testClient>[1], change: object = {}, served: string | null = null) {
  const c = testClient(l.w.db, { name: `Mandant ${crypto.randomUUID().slice(0, 6)} GmbH`, street: 'Weg 1', zip: '74523', city: 'Hall', ...client })
  const { id } = await l.w.call('legal.addMatter', { clientId: c.id, title: 'Werklohn', area: 'civil', parties: [{ role: 'opponent', name: 'Karl Säumig', street: 'Gasse 2', zip: '74523', city: 'Hall' }], conflictNote: 'geprüft', ...change })
  const { parties } = await l.w.call('legal.matter', { id })
  const claim = await l.w.call('legal.addClaim', { matterId: id, title: 'Schlussrechnung', debtorId: parties[0].id, catalogue: 44, limitationFrom: day(-100), entries: [{ kind: 'principal', date: day(-100), text: 'Rechnung 7', amount: 1_190_000 }, { kind: 'payment', date: day(-50), text: 'Zahlung', amount: 911_453 }] })
  if (served) await l.w.call('legal.saveClaim', { id: claim.id, orderServed: served, orderRef: '26-1' })
  return { id, claim: claim.id as number }
}
const sheet = (m: { id: number; claim: number }, kind = 'mahnantrag') => textOf(`legal/matters/${m.id}/claims/${m.claim}/${kind}`)

test('§ 15 UStG: normal VAT means input tax, also without a VAT ID; the debtor then pays the net costs of the rest', async () => {
  const text = await sheet(await matter({ vatMethod: 'soll', vatId: null }))
  expect(text).toContain('Vorsteuerabzug ja')
  expect(text).not.toContain('Umsatzsteuer 19 %')
  // 62.75 of the court and 255.50 of the lawyer, from 2,785.47 and not from 11,900.
  expect(text).toContain('Zusammen 318,25')
  expect(text).toContain('2.785,47')
  expect(text).toContain('Amtsgericht am Sitz des Schuldners')
})
test('§ 19 UStG: no input tax in spite of a VAT ID; the VAT is part of the damage', async () => {
  const text = await sheet(await matter({ vatMethod: 'none', vatId: 'DE123456789' }))
  expect(text).toContain('Vorsteuerabzug nein')
  // 304.05 + 62.75
  expect(text).toContain('Zusammen 366,80')
})
test('a private matter of a business owner has no input tax; the firm can set it for each matter', async () => {
  const owner = { legalForm: 'einzelunternehmen' as const, vatMethod: 'soll' as const }
  const family = await matter(owner, { area: 'family' })
  expect(await l.w.call('legal.matter', { id: family.id })).toMatchObject({ deducts: false, deductsByDefault: false, costVat: 19 })
  await l.w.call('legal.saveMatter', { id: family.id, inputTax: 1 })
  expect(await l.w.call('legal.matter', { id: family.id })).toMatchObject({ deducts: true, deductsByDefault: false, costVat: 0 })
  expect(await sheet(family)).toContain('Vorsteuerabzug ja')
})
test('exempt turnover means no input tax (§ 4 Nr. 14, § 15 Abs. 2 UStG): from the books, otherwise from the line of business with a word of warning', async () => {
  const dentist = { legalForm: 'freiberufler' as const, vatMethod: 'ist' as const, industry: 'Zahnarztpraxis' }
  const usual = async (client: Parameters<typeof testClient>[1], turnover: [string, number][] = []) => {
    const m = await matter({ fiscalYearStart: `${today().slice(0, 4)}-01-01`, ...client })
    const { clientId } = await l.w.call('legal.matter', { id: m.id })
    if (turnover.length) post(l.w.db, clientId, turnover.map(([contra, amount]) => ({ date: `${today().slice(0, 4)}-01-05`, amount, side: 'S' as const, account: '1200', contra, taxKey: null, text: 'Umsatz' })), { userId: null, origin: 'manual' })
    return { m, view: await l.w.call('legal.matter', { id: m.id }) }
  }
  const empty = await usual(dentist)
  expect(empty.view).toMatchObject({ deducts: false, costVat: 19, inputTaxDoubt: expect.stringContaining('§ 4 Nr. 14') })
  const text = await sheet(empty.m)
  expect(text).toContain('Vorsteuerabzug nein')
  expect(text).toContain('Vorsteuerabzug bitte prüfen')
  // 8100: steuerfreie Umsätze § 4 Nr. 8 ff. UStG, 8400: Erlöse 19 %
  expect((await usual(dentist, [['8100', 100_000]])).view).toMatchObject({ deducts: false, inputTaxDoubt: null })
  expect((await usual({ ...dentist, vatMethod: 'soll' }, [['8400', 119_000]])).view).toMatchObject({ deducts: true, inputTaxDoubt: null })
  const mixed = await usual(dentist, [['8100', 60_000], ['8400', 47_600]])
  expect(mixed.view).toMatchObject({ deducts: false, inputTaxDoubt: expect.stringContaining('40 %') })
  // What the firm decided for the matter ends the question.
  await l.w.call('legal.saveMatter', { id: mixed.m.id, inputTax: 0 })
  expect(await sheet(mixed.m)).not.toContain('bitte prüfen')
  expect((await usual({ legalForm: 'verein', vatMethod: 'ist' })).view.inputTaxDoubt).toContain('ideellen Bereich')
  expect((await usual({ legalForm: 'kommune', vatMethod: 'soll' })).view).toMatchObject({ deducts: false, inputTaxDoubt: expect.stringContaining('§ 2b') })
})
test('the order to the bailiff takes the same status', async () => {
  const drafts = await Promise.all([matter({ vatMethod: 'ist', vatId: null }), matter({ vatMethod: 'none', vatId: 'DE123456789' })].map(async (p) => {
    const m = await p
    await l.w.call('legal.saveClaim', { id: m.claim, titleKind: 'enforcementOrder', titleDate: day(-5), titleRef: '26-1', titleCourt: 'Amtsgericht Stuttgart' })
    return (await l.w.call('legal.enforcementDraft', { matterId: m.id, claimIds: [m.claim], kind: 'bailiff' })).creditor.noInputTax
  }))
  expect(drafts).toEqual([false, true])
})
test('Vollstreckungsbescheid: Nr. 3308 on the rest, no second flat rate, a word on costs that are not booked', async () => {
  const text = await sheet(await matter({}, {}, day(-60)), 'vollstreckungsbescheid')
  // 0.5 × 235.50; the application had 707.00 and used up the 20 euros.
  expect(text).toContain('Zusammen 117,75')
  expect(text).toContain('Kosten des Mahnbescheids stehen noch nicht')
})
test('letters to the insurer: without VAT for a client who deducts it', async () => {
  const m = await matter({}, { insurer: 'Muster Rechtsschutz' })
  await l.w.call('legal.saveFee', { matterId: m.id, title: 'Klage', calculation: { kind: 'rvg', input: { value: 278_547, positions: [{ no: 3305 }, { no: 7002 }], vatPercent: 19 } } })
  const letter = async () => (await l.w.call('legal.letterDraft', { matterId: m.id, kind: 'advance' })).body
  expect(await letter()).toContain('255,50')
  await l.w.call('legal.saveMatter', { id: m.id, inputTax: 0 })
  expect(await letter()).toContain('304,05')
})
test('§ 19 UStG for the firm itself: nobody pays back VAT that was never charged', async () => {
  const m = await matter({ vatMethod: 'none' })
  setSetting(l.w.db, 'practice.fees', { vatRate: 0 })
  expect(await sheet(m)).toContain('Zusammen 318,25')
  setSetting(l.w.db, 'practice.fees', {})
})
