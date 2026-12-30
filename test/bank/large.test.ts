import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { testClient, type World, world } from '../helpers.ts'

/** Statements as large as they come and as somebody makes them who wants the program to stand still. */
setDefaultTimeout(60_000)
const iban = 'DE02120300000000202051'
const names = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, useGrouping: false })
const day = (i: number, count: number) => `2026-${String(1 + Math.floor((i * 12) / count)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`
interface Shape {
  number?: number
  /** First line; the same numbers are the same bookings. */
  from?: number
  refs?: boolean
  text?: string
}
function camt(count: number, { number = 1, from = 0, refs = true, text = 'Rechnung' }: Shape = {}): string {
  const lines = Array.from({ length: count }, (_, n) => {
    const i = from + n
    return `<Ntry><Amt Ccy="EUR">${names.format(10 + (i % 90_000) / 100)}</Amt><CdtDbtInd>${i % 3 ? 'CRDT' : 'DBIT'}</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>${day(n, count)}</Dt></BookgDt><ValDt><Dt>${day(n, count)}</Dt></ValDt>${refs ? `<AcctSvcrRef>REF${i}</AcctSvcrRef>` : ''}<BkTxCd><Prtry><Cd>NTRF+166+00931</Cd><Issr>DK</Issr></Prtry></BkTxCd><NtryDtls><TxDtls><Refs><EndToEndId>E2E-${i}</EndToEndId></Refs><RltdPties><Dbtr><Nm>Kunde ${i % 3000} GmbH und Co. KG</Nm></Dbtr><DbtrAcct><Id><IBAN>DE59999999990000001001</IBAN></Id></DbtrAcct><Cdtr><Nm>Muster GmbH</Nm></Cdtr><CdtrAcct><Id><IBAN>${iban}</IBAN></Id></CdtrAcct></RltdPties><RltdAgts><DbtrAgt><FinInstnId><BIC>GENODEF1VRR</BIC></FinInstnId></DbtrAgt></RltdAgts><RmtInf><Ustrd>${text} RE-2026-${100_000 + i}, Kundennummer ${i % 3000}, wir danken für den Auftrag und die gute Zusammenarbeit im vergangenen Jahr</Ustrd></RmtInf></TxDtls></NtryDtls><AddtlNtryInf>SEPA-Gutschrift</AddtlNtryInf></Ntry>`
  })
  return `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><ElctrncSeqNb>${number}</ElctrncSeqNb><Acct><Id><IBAN>${iban}</IBAN></Id><Ccy>EUR</Ccy></Acct>${lines.join('')}</Stmt></BkToCstmrStmt></Document>`
}
const mt940 = (count: number, number = 1) => `:20:X\n:25:${iban}\n:28C:${number}/1\n:60F:C260101EUR0,\n${':61:2601010101C1,00NTRFNONREF\n'.repeat(count)}:62F:C260101EUR${count},\n-`

let w: World
let clientId: number
beforeEach(async () => {
  w = await world()
  clientId = testClient(w.db).id
  await w.call('bank.saveAccount', { clientId, kind: 'giro', name: 'Giro', account: '1200', iban })
})
const stored = () => w.db.value('SELECT COUNT(*) FROM bankTransactions')
const form = (files: Record<string, string | Uint8Array>, fields: Record<string, string> = {}) => {
  const body = new FormData()
  for (const [name, bytes] of Object.entries(files)) body.append('file', new File([bytes as BlobPart], name))
  for (const [key, value] of Object.entries(fields)) body.append(key, value)
  return { method: 'POST', body }
}
/** The clock of the server must go on while it works. */
async function send(files: Record<string, string | Uint8Array>, fields: Record<string, string> = {}, path = 'import'): Promise<any> {
  let [last, pause] = [performance.now(), 0]
  const beat = setInterval(() => ([pause, last] = [Math.max(pause, performance.now() - last), performance.now()]), 10)
  const answer = await w.fetch(`bank/${clientId}/${path}`, form(files, fields))
  await Bun.sleep(20)
  clearInterval(beat)
  expect(answer.status).toBe(200)
  expect(pause).toBeLessThan(1000)
  return answer.json()
}

describe('the server answers others while it reads', () => {
  test('a year of a large client in one file, with and without references; read twice it adds nothing', async () => {
    for (const refs of [true, false]) {
      const [count, before] = [20_000, stored()!]
      const shape = { refs, text: refs ? 'Rechnung' : 'Beleg', number: refs ? 1 : 3 }
      const year = camt(count, shape)
      expect(year.length).toBeGreaterThan(15 * 1024 * 1024)
      expect(await send({ 'jahr.xml': year })).toMatchObject([{ state: 'done', statements: [{ added: count, duplicates: 0 }] }])
      expect(await send({ 'jahr.xml': year })).toMatchObject([{ state: 'error', error: expect.stringContaining('schon eingelesen') }])
      // The bank writes the file anew, then as a statement with another number.
      expect(await send({ 'neu.xml': `${year}\n` })).toMatchObject([{ state: 'done', statements: [{ added: 0, duplicates: count }] }])
      expect(await send({ 'anders.xml': camt(count, { ...shape, number: shape.number + 1 }) })).toMatchObject([{ state: 'done', statements: [{ added: 0, duplicates: count }] }])
      expect(stored()).toBe(before + count)
    }
  })
  test('MT940 with nothing but equal lines, and more of them than a year has', async () => {
    expect(await send({ 'a.sta': mt940(50_000) })).toMatchObject([{ state: 'done', statements: [{ added: 50_000 }] }])
    expect(await send({ 'b.sta': mt940(50_003, 2) })).toMatchObject([{ state: 'done', statements: [{ added: 3, duplicates: 50_000 }] }])
    expect(await send({ 'c.sta': mt940(600_000, 3) })).toMatchObject([{ state: 'error', error: expect.stringContaining('100.000 Umsätze') }])
    expect(await send({ 'd.xml': camt(1).replace(/<Stmt>.*<\/Stmt>/, (s) => s.repeat(20_001)) })).toMatchObject([{ state: 'error', error: expect.stringContaining('20.000 Auszüge') }])
    expect(stored()).toBe(50_003)
  })
  test('a table with fifty thousand rows: columns are asked for once, the second time adds nothing', async () => {
    const table = `Buchungstag;Verwendungszweck;Betrag\n${Array.from({ length: 50_000 }, (_, i) => `02.01.2026;Zahlung ${i};1,00\n`).join('')}`
    const [question] = await send({ 'k.csv': table })
    expect(question).toMatchObject({ state: 'mapping', header: ['Buchungstag', 'Verwendungszweck', 'Betrag'], rows: expect.any(Array) })
    expect(question.rows).toHaveLength(6)
    const { id } = w.db.one<{ id: number }>('SELECT id FROM bankAccounts')!
    expect(await send({ 'k.csv': table }, { accountId: String(id), mapping: JSON.stringify({ date: 'Buchungstag', amount: 'Betrag', text: ['Verwendungszweck'] }) })).toMatchObject([{ state: 'done', statements: [{ added: 50_000 }] }])
    expect(await send({ 'k2.csv': `${table}\n` }, { accountId: String(id) })).toMatchObject([{ state: 'done', statements: [{ added: 0, duplicates: 50_000 }] }])
  })
  test('a report about refused payments that names a hundred thousand', async () => {
    const report = `<Document><CstmrPmtStsRpt><OrgnlGrpInfAndSts><OrgnlMsgId>M</OrgnlMsgId></OrgnlGrpInfAndSts><OrgnlPmtInfAndSts>${'<TxInfAndSts><OrgnlEndToEndId>P1</OrgnlEndToEndId><TxSts>RJCT</TxSts></TxInfAndSts>'.repeat(100_000)}</OrgnlPmtInfAndSts></CstmrPmtStsRpt></Document>`
    expect(await send({ 'pain002.xml': report })).toMatchObject([{ state: 'done', message: 'Die Bank meldet keine abgelehnte Zahlung.' }])
  })
  test('an archive of ten years: overview, import, and the same again', async () => {
    const files = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`${i}.xml`, strToU8(camt(100, { number: i + 1, from: i * 100 }))]))
    const archive = zipSync({ ...files, 'papier.pdf': strToU8('%PDF-'), 'alt.zip': zipSync({ 'kaputt.xml': strToU8('<Document><BkToCstmrStmt>'), 'k.csv': strToU8('Buchungstag;Text;Betrag\n02.01.2026;x;1,00') }) })
    expect(await send({ 'archiv.zip': archive }, {}, 'archive')).toMatchObject({ accounts: [{ iban, statements: 400, lines: 40_000 }], documents: 1, problems: expect.arrayContaining([{ file: 'k.csv', error: expect.stringContaining('einzeln') }]) })
    expect(stored()).toBe(0)
    const plan = { plan: JSON.stringify({ from: '2026-07-01', create: [] }) }
    expect(await send({ 'archiv.zip': archive }, plan, 'archive')).toMatchObject({ accounts: [{ statements: 400, lines: 40_000 }], documents: 1 })
    expect(await send({ 'archiv.zip': archive }, plan, 'archive')).toMatchObject({ accounts: [], documents: 0 })
    expect(stored()).toBe(40_000)
  })
})

test('the same statement sent twice at once, and by somebody from the archive, is booked once', async () => {
  const text = camt(500)
  const [a, b, c] = await Promise.all([send({ 'a.xml': text }), send({ 'b.xml': text }), send({ 'c.zip': zipSync({ 'c.xml': strToU8(text) }) }, { plan: JSON.stringify({ from: '2026-01-01', create: [] }) }, 'archive')])
  expect([a[0], b[0]].filter((r) => r.state === 'done').length + c.accounts.length).toBe(1)
  expect(stored()).toBe(500)
  expect(w.db.value('SELECT COUNT(*) FROM bankStatements')).toBe(1)
})
test('two archives at once keep their files apart, and a statement of the day does not wait for them', async () => {
  const archive = (count: number) => zipSync(Object.fromEntries(Array.from({ length: count }, (_, i) => [`${i}.xml`, strToU8(camt(20, { number: i + 1, from: i * 20 }))])))
  const order: string[] = []
  const [a, b] = await Promise.all([
    ...[450, 230].map((count) => send({ 'archiv.zip': archive(count) }, {}, 'archive').finally(() => order.push('archive'))),
    send({ 'heute.xml': camt(2) }).finally(() => order.push('day')),
  ])
  expect([a.accounts[0].statements, b.accounts[0].statements]).toEqual([450, 230])
  expect(order.at(-1)).toBe('archive')
})
test('a broken archive says so and costs only what is behind the break', async () => {
  const zip = zipSync({ 'a.xml': strToU8(camt(2)), 'riesig.xml': new Uint8Array(21 * 1024 * 1024) })
  expect(await send({ 'x.zip': zip, 'y.xml': camt(2, { from: 10, number: 2 }) })).toMatchObject([
    { file: 'a.xml', state: 'done', statements: [{ added: 2 }] },
    { file: 'x.zip', state: 'error', error: expect.stringContaining('größer als 20 MB') },
    { file: 'y.xml', state: 'done', statements: [{ added: 2 }] },
  ])
  expect(await send({ 'x.zip': zip }, {}, 'archive')).toMatchObject({ accounts: [{ lines: 2 }], problems: [{ file: 'x.zip', error: expect.stringContaining('größer als 20 MB') }] })
})
