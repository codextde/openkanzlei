import { beforeAll, expect, test } from 'bun:test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { addDays, formatDate, today } from '../../src/core/dates.ts'
import { allRefused, type LegalWorld, legalWorld } from './setup.ts'

let l: LegalWorld
let claimId: number
let costClaimId: number
const day = (n: number) => addDays(today(), n)
beforeAll(async () => {
  l = await legalWorld()
  const { clerk, id } = l
  // Without input tax the VAT on our fees belongs to the costs (§ 788 ZPO, § 104 Abs. 2 S. 3 ZPO).
  await clerk.call('legal.saveMatter', { id, inputTax: 0 })
  const { parties } = await clerk.call('legal.matter', { id })
  const debtorId = parties[0].id
  const claim = await clerk.call('legal.addClaim', { matterId: id, title: 'Kaufpreis', debtorId, limitationFrom: day(-200), entries: [{ kind: 'principal', date: day(-200), text: 'Rechnung 7', amount: 365_000, interest: 'none' }] })
  claimId = claim.id
  const cost = await clerk.call('legal.addClaim', { matterId: id, title: 'Kosten', debtorId, limitationFrom: day(-60), entries: [{ kind: 'principal', date: day(-60), text: 'Festgesetzte Kosten', amount: 50_000, interest: 'none' }] })
  costClaimId = cost.id
})
const draft = (kind: string, ids = [claimId]) => l.clerk.call('legal.enforcementDraft', { matterId: l.id, claimIds: ids, kind })
/** Fields of a filled form by their tooltip and order. */
async function fieldsOf(path: string): Promise<Record<string, string | boolean>> {
  const response = await l.clerk.fetch(`legal/matters/${l.id}/${path}`)
  expect(response.status).toBe(200)
  const doc = await getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise
  const fields: Record<string, string | boolean> = {}
  for (let n = 1; n <= doc.numPages; n++) for (const a of await (await doc.getPage(n)).getAnnotations()) if (a.subtype === 'Widget') fields[a.fieldName] = a.checkBox ? a.fieldValue !== 'Off' : a.fieldValue
  return fields
}

test('no enforcement without a title', async () => {
  await expect(draft('bailiff')).rejects.toThrow('Titel')
  await l.clerk.call('legal.saveClaim', { id: claimId, titleKind: 'judgment', titleDate: day(-90), titleRef: '3 O 1/26', titleCourt: 'Landgericht Hamburg' })
  await l.clerk.call('legal.saveClaim', { id: costClaimId, titleKind: 'costOrder', titleDate: day(-60), titleRef: '3 O 1/26', titleCourt: 'Landgericht Hamburg' })
})

let bailiff: number
test('order to the bailiff: official forms with our figures, filed, costs on the claim account', async () => {
  const { clerk, id } = l
  const d = await draft('bailiff', [claimId, costClaimId])
  expect(d.debtor).toMatchObject({ kind: 'company', name: 'Holzwerk Nord GmbH', street: 'Weg', houseNumber: '1', zip: '20095' })
  const input = { ...d, office: { name: 'Gerichtsvollzieherverteilerstelle beim Amtsgericht Hamburg', street: 'Sievekingplatz 1', city: '20355 Hamburg' }, disclosure: 'after', seizure: true }
  await expect(clerk.call('legal.saveEnforcement', { matterId: id, input: { ...input, debtor: { ...input.debtor, kind: null } } })).rejects.toThrow('Anrede')
  bailiff = (await clerk.call('legal.saveEnforcement', { matterId: id, input })).id
  const [row] = await clerk.call('legal.enforcements', { matterId: id })
  // Up to 5,000 euro the full fee is 354.50: 0.3 = 106.35, 20 post, 19 % VAT.
  expect(row.costs).toBe(Math.round((106.35 + 20) * 119))
  // § 807 ZPO: the disclosure waits for the seizure to fail, and so does its fee, on 2,000 euro at most: 52.80 + 10.56 + VAT.
  const costs = (disclosure: string) => clerk.call('legal.enforcementCosts', { matterId: id, claimIds: [claimId, costClaimId], kind: 'bailiff', noInputTax: true, seizure: true, disclosure })
  expect(await costs('after')).toMatchObject({ lawyer: [{ total: 15_036 }], later: { total: 7_540 }, total: 430_036 })
  expect(await costs('direct')).toMatchObject({ lawyer: [{ total: 15_036 }, { total: 7_540 }], later: null, total: 437_576 })
  await expect(clerk.call('legal.saveEnforcement', { matterId: id, input: { ...input, seizure: false } })).rejects.toThrow('nur mit einem Pfändungsauftrag')
  expect(row.papers.map((p: { key: string }) => p.key)).toEqual(['auftrag', 'aufstellung-1', 'aufstellung-2'])
  const order = await fieldsOf(`enforcements/${bailiff}/auftrag`)
  // Name, title, two statements, seizure, disclosure after it.
  expect([order['Textfeld 192'], order['Textfeld 5035'], order['Textfeld 5039'], order['Textfeld 265'], order['Kontrollkästchen 466'], order['Kontrollkästchen 449'], order['Kontrollkästchen 453']]).toEqual(['Holzwerk Nord GmbH', 'Urteil', 'Kostenfestsetzungsbeschluss', '2', true, true, false])
  const [first, second] = [await fieldsOf(`enforcements/${bailiff}/aufstellung-1`), await fieldsOf(`enforcements/${bailiff}/aufstellung-2`)]
  expect([first['Textfeld 6'], first['Textfeld 178'], first['Textfeld 198']]).toEqual(['3.650,00', '106,35', '3.800,36'])
  // Assessed costs have their own block.
  expect([second['Textfeld 6'] || null, second['Textfeld 150'], second['Textfeld 198']]).toEqual([null, '500,00', '500,00'])

  const { documentIds } = await clerk.call('legal.fileEnforcement', { id: bailiff, filedOn: today(), bookCosts: true })
  expect(documentIds).toHaveLength(3)
  expect((await clerk.call('legal.claim', { id: claimId })).entries.filter((e: { costKind: string }) => e.costKind === 'enforcement').map((e: { amount: number }) => e.amount)).toEqual([15_036])
  await expect(clerk.call('legal.removeEnforcement', { id: bailiff })).rejects.toThrow('Akte')
  await expect(clerk.call('legal.saveEnforcement', { id: bailiff, matterId: id, input })).rejects.toThrow('Akte')
})

test('attachment of claims: application, draft of the order, statement with court fee and earlier costs', async () => {
  const { clerk, id } = l
  const d = await draft('attachment')
  await expect(clerk.call('legal.saveEnforcement', { matterId: id, input: { ...d, court: { name: 'Amtsgericht Hamburg', street: '', city: '' }, thirdParties: [] } })).rejects.toThrow('Drittschuldner')
  const bank = { type: 'bank', kind: 'company', name: 'Musterbank eG', firstName: '', street: 'Markt', houseNumber: '2', zip: '20095', city: 'Hamburg', ref: '', claim: '' }
  const saved = await clerk.call('legal.saveEnforcement', { matterId: id, input: { ...d, court: { name: 'Amtsgericht Hamburg', street: 'Sievekingplatz 1', city: '20355 Hamburg' }, thirdParties: [bank] } })
  const [row] = await clerk.call('legal.enforcements', { matterId: id })
  expect(row.papers.map((p: { key: string }) => p.key)).toEqual(['antrag', 'beschluss', 'aufstellung-1', 'kosten'])
  const order = await fieldsOf(`enforcements/${saved.id}/beschluss`)
  expect([order['Textfeld 268'], order['Textfeld 948'], order['Textfeld 1051'], order['Textfeld 5011']]).toEqual(['Hamburg', 'Musterbank eG', 'H', formatDate(day(-90))])
  const s = await fieldsOf(`enforcements/${saved.id}/aufstellung-1`)
  // Costs of the bailiff from above, 24.00 for the court.
  expect([s['Textfeld 573'], s['Textfeld 572']]).toEqual(['150,36', '24,00'])
  expect((await clerk.fetch(`legal/matters/${id}/enforcements/${saved.id}/kosten`)).headers.get('content-type')).toBe('application/pdf')
  expect((await clerk.fetch(`legal/matters/${id}/enforcements/${saved.id}/auftrag`)).status).toBe(404)
  await clerk.call('legal.removeEnforcement', { id: saved.id })
})

test('files of other clients are closed', async () => {
  const { w, clerk, id, foreign } = l
  const { parties } = await w.call('legal.matter', { id: foreign })
  const c = await w.call('legal.addClaim', { matterId: foreign, title: 'Geheim', debtorId: parties[0].id, limitationFrom: day(-10), entries: [{ kind: 'principal', date: day(-10), text: 'Geheim', amount: 100_000 }] })
  await w.call('legal.saveClaim', { id: c.id, titleKind: 'judgment', titleDate: day(-5), titleRef: 'x', titleCourt: 'Amtsgericht' })
  const d = await w.call('legal.enforcementDraft', { matterId: foreign, claimIds: [c.id], kind: 'bailiff' })
  const input = { ...d, debtor: { ...d.debtor, kind: 'mr' }, office: { name: 'Amtsgericht', street: '', city: '' } }
  const e = await w.call('legal.saveEnforcement', { matterId: foreign, input })
  expect(await allRefused(clerk, [
    ['legal.enforcements', { matterId: foreign }], ['legal.enforcementDraft', { matterId: foreign, claimIds: [c.id], kind: 'bailiff' }], ['legal.enforcementDraft', { matterId: id, claimIds: [c.id], kind: 'bailiff' }],
    ['legal.saveEnforcement', { matterId: foreign, input }], ['legal.saveEnforcement', { matterId: id, input }], ['legal.saveEnforcement', { id: e.id, matterId: id, input: { ...input, claimIds: [claimId] } }], ['legal.fileEnforcement', { id: e.id, filedOn: today(), bookCosts: false }], ['legal.removeEnforcement', { id: e.id }],
  ])).toEqual([])
  expect((await clerk.fetch(`legal/matters/${foreign}/enforcements/${e.id}/auftrag`)).status).toBe(404)
  expect((await clerk.fetch(`legal/matters/${id}/enforcements/${e.id}/auftrag`)).status).toBe(404)
})

test('Mahnbescheid: file for the court with the code of the firm, service starts six months, sheet for the next step', async () => {
  const { w, clerk, id, foreign } = l
  const { parties } = await clerk.call('legal.matter', { id })
  const { id: open } = await clerk.call('legal.addClaim', { matterId: id, title: 'Lieferung', debtorId: parties[0].id, limitationFrom: day(-40), catalogue: 43, entries: [{ kind: 'principal', date: day(-40), text: 'Rechnung 9', amount: 200_000, interest: 'business' }] })
  const eda = (matterId: number) => `legal/matters/${matterId}/eda/${open}?file=MB0007&court=0&service=1&trial=1&zip=20355&city=Hamburg&debtor=company&creditor=company`
  expect(await (await clerk.fetch(eda(id))).text()).toContain('acht Ziffern')
  await w.call('legal.saveSettings', { enabled: true, pattern: 'NNN/YY', iban: '', bank: '', moneyDays: 14, courtKey: '12350001' })
  const file = await clerk.fetch(eda(id))
  expect([file.status, (await file.arrayBuffer()).byteLength % 128]).toEqual([200, 0])
  expect((await clerk.fetch(eda(foreign))).status).toBe(404)
  await clerk.call('legal.saveClaim', { id: open, orderRef: '26-0419277-0-3', orderServed: day(-20) })
  const deadline = () => clerk.call('legal.matter', { id }).then((m: { deadlines: { title: string; status: string }[] }) => m.deadlines.find((d) => d.title.startsWith('Vollstreckungsbescheid beantragen: Lieferung')))
  expect((await deadline())?.status).toBe('open')
  expect((await clerk.fetch(`legal/matters/${id}/claims/${open}/vollstreckungsbescheid`)).headers.get('content-type')).toBe('application/pdf')
  await clerk.call('legal.saveClaim', { id: open, titleKind: 'enforcementOrder', titleDate: today() })
  expect((await deadline())?.status).toBe('void')
})
