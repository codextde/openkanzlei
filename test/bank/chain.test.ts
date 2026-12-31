import { beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { checkChain } from '../../src/server/modules/bank/importer.ts'
import { bankSchema } from '../../src/server/modules/bank/schema.ts'
import { testClient, type World, world } from '../helpers.ts'

/** Which lines of two statements are the same booking, and which only look alike. */
setDefaultTimeout(60_000)
const iban = 'DE02120300000000202051'
type Line = { date: string; amount: number; text: string; ref?: string }
interface Sheet {
  number?: number
  opening: number
  lines: Line[]
  as?: 'camt' | 'mt940' | 'report'
}
const sum = (lines: Line[]) => lines.reduce((n, l) => n + l.amount, 0)
const plain = (cents: number) => (Math.abs(cents) / 100).toFixed(2)
function write({ number, opening, lines, as = 'camt' }: Sheet): string {
  const [from, to] = [lines[0]!.date, lines.at(-1)!.date]
  if (as === 'mt940') {
    const [day, money, sign] = [(d: string) => d.slice(2).replaceAll('-', ''), (n: number) => plain(n).replace('.', ','), (n: number) => (n < 0 ? 'D' : 'C')]
    const closing = opening + sum(lines)
    return `:20:X\n:25:${iban}\n:28C:${number ?? 0}/1\n:60F:${sign(opening)}${day(from)}EUR${money(opening)}\n${lines.map((l) => `:61:${day(l.date)}${day(l.date).slice(2)}${sign(l.amount)}${money(l.amount)}N05NONREF${l.ref ? `//${l.ref}` : ''}\n:86:105?00${l.text}?20${l.text}\n`).join('')}:62F:${sign(closing)}${day(to)}EUR${money(closing)}\n-\n`
  }
  const side = (n: number) => `<CdtDbtInd>${n < 0 ? 'DBIT' : 'CRDT'}</CdtDbtInd>`
  const balance = (code: string, cents: number, day: string) => `<Bal><Tp><CdOrPrtry><Cd>${code}</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${plain(cents)}</Amt>${side(cents)}<Dt><Dt>${day}</Dt></Dt></Bal>`
  const entries = lines.map((l) => `<Ntry><Amt Ccy="EUR">${plain(l.amount)}</Amt>${side(l.amount)}<Sts>BOOK</Sts><BookgDt><Dt>${l.date}</Dt></BookgDt>${l.ref ? `<AcctSvcrRef>${l.ref}</AcctSvcrRef>` : ''}<NtryDtls><TxDtls><RmtInf><Ustrd>${l.text}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`).join('')
  const [outer, inner] = as === 'report' ? ['BkToCstmrAcctRpt', 'Rpt'] : ['BkToCstmrStmt', 'Stmt']
  return `<?xml version="1.0"?><Document xmlns="x"><${outer}><${inner}>${number ? `<ElctrncSeqNb>${number}</ElctrncSeqNb>` : ''}<Acct><Id><IBAN>${iban}</IBAN></Id><Ccy>EUR</Ccy></Acct>${balance('OPBD', opening, from)}${as === 'camt' ? balance('CLBD', opening + sum(lines), to) : ''}${entries}</${inner}></${outer}></Document>`
}

let w: World
beforeAll(async () => void (w = await world()))
async function account() {
  const clientId = testClient(w.db).id
  const { id } = await w.call<{ id: number }>('bank.saveAccount', { clientId, kind: 'giro', name: 'Giro', account: '1200', iban })
  let files = 0
  return {
    id,
    clientId,
    async read(...sheets: Sheet[]) {
      const body = new FormData()
      const text = sheets.map(write).join('')
      // The space gives every file another checksum.
      body.append('file', new File([text + ' '.repeat(files)], `${files++}.${text.startsWith('<') ? 'xml' : 'sta'}`))
      const [result] = (await (await w.fetch(`bank/${clientId}/import`, { method: 'POST', body })).json()) as any
      return result.statements as { id: number; added: number; duplicates: number; problems: string[] }[]
    },
    stored: () => w.db.all<{ date: string; amount: number }>('SELECT date, amount FROM bankTransactions WHERE bankAccountId = ? ORDER BY date, amount', [id]),
    short: () => checkChain(w.db, id).filter((s) => s.short),
  }
}
const date = '2026-05-04'
const park: Line = { date, amount: -500, text: 'Parkhaus Mitte' }
const other: Line = { date, amount: -700, text: 'Bäckerei' }
const back: Line = { date, amount: 500, text: 'Erstattung' }
const [five, six, seven] = [{ number: 5, opening: 10_000, lines: [park] }, { number: 6, opening: 9_500, lines: [park] }, { number: 7, opening: 9_000, lines: [park] }]

const cases: [name: string, files: Sheet[], count: number][] = [
  ['two equal lines in one statement', [{ opening: 10_000, lines: [park, park] }], 2],
  ['the same line in the next statement of the day', [five, six], 2],
  ['the same without numbers', [{ ...five, number: undefined }, { ...six, number: undefined }], 2],
  ['and in the one after that, which borders on the first only through the second', [five, { ...six, lines: [other] }, { ...seven, opening: 8_800 }], 3],
  ['the later statement comes first', [six, five], 2],
  ['the last comes first', [seven, six, five], 3],
  ['a statement again, longer and with another number', [five, { opening: 10_000, number: 9, lines: [park, park, other] }], 3],
  ['with a reference, then one without', [{ ...five, lines: [{ ...park, ref: 'A' }] }, { ...six, lines: [{ ...park, ref: 'B' }, park] }], 3],
  ['references first and without them later', [{ number: 5, opening: 10_000, lines: [{ ...park, ref: 'A' }, { ...park, ref: 'B' }] }, { opening: 10_000, lines: [park, park] }], 2],
  ['two statements, then the whole day in one file', [five, six, { opening: 10_000, lines: [park, park] }], 2],
  ['the whole day, then its statements', [{ opening: 10_000, lines: [park, park] }, five, six], 2],
  ['a report of the day, then the statement', [{ as: 'report', opening: 10_000, lines: [park, other] }, { opening: 10_000, lines: [park, other, park] }], 3],
  ['a report of the day, then its two statements', [{ as: 'report', opening: 10_000, lines: [park] }, five, six], 2],
  ['reports that grow, the statements, and a report again', [{ as: 'report', opening: 10_000, lines: [park] }, { as: 'report', opening: 10_000, lines: [park, park] }, five, six, { as: 'report', opening: 10_000, lines: [park, park, other] }], 3],
  ['a day that adds up to nothing, again without its number', [{ number: 5, opening: 10_000, lines: [park, back] }, { opening: 10_000, lines: [park, back] }], 2],
  ['and the next statement with the very same lines', [{ number: 5, opening: 10_000, lines: [park, back] }, { number: 6, opening: 10_000, lines: [park, back] }], 4],
]
for (const as of ['camt', 'mt940'] as const)
  test.each(cases)(`${as}: %s`, async (_, files, count) => {
    const a = await account()
    for (const file of files) for (const s of await a.read({ as, ...file })) expect(s.problems.join()).not.toContain('Dem Konto')
    expect(a.stored()).toHaveLength(count)
    // Every file once more, and once in the other format: nothing changes.
    for (const file of files) await a.read({ as, ...file })
    for (const file of files) if (file.as !== 'report') await a.read({ ...file, as: as === 'camt' ? 'mt940' : 'camt' })
    expect(a.stored()).toHaveLength(count)
  })
test('two statements of a day in one MT940 file', async () => {
  const a = await account()
  expect(await a.read({ as: 'mt940', ...five }, { as: 'mt940', ...six })).toMatchObject([{ added: 1, problems: [] }, { added: 1, problems: [] }])
})

test('a statement that came before its forerunner: the account says that a line is missing, and reading it again brings it', async () => {
  const a = await account()
  await a.read(five)
  const [late] = await a.read(seven)
  expect(late).toMatchObject({ added: 0, problems: [expect.stringContaining('Auszug 6 fehlt')] })
  const [filled] = await a.read(six)
  expect(filled!.problems).toEqual(['Auszug 7: Anfangsbestand und gespeicherte Umsätze ergeben 90,00, der Auszug nennt 85,00. Dem Konto fehlt ein Umsatz. Bitte diesen Auszug löschen und noch einmal einlesen.'])
  expect(a.short().map((s) => s.id)).toEqual([late!.id])
  await w.call('bank.removeStatement', { clientId: a.clientId, id: late!.id })
  expect(await a.read(seven)).toMatchObject([{ added: 1, problems: [] }])
  expect(a.stored()).toHaveLength(3)
  expect(a.short()).toEqual([])
})
test('statements from the time before: a line that got lost shows, shared ones do not', async () => {
  const [lost, shared] = [await account(), await account()]
  await lost.read(five)
  const [second] = await lost.read(six)
  await shared.read({ as: 'report', opening: 10_000, lines: [park, other] })
  await shared.read({ number: 5, opening: 10_000, lines: [park, other, back] })
  await shared.read({ opening: 10_000, lines: [park, other, back, { ...park, date: '2026-05-05' }] })
  // As the version before left it.
  w.db.run('DELETE FROM bankTransactions WHERE statementId = ?', [second!.id])
  w.db.raw.run('DROP TABLE bankRepeats; DROP INDEX bankTransactionsByStatement')
  w.db.raw.run(bankSchema.find((sql) => sql.includes('CREATE TABLE bankRepeats'))!)
  expect(lost.short().map((s) => s.id)).toEqual([second!.id])
  expect(shared.short()).toEqual([])
})

/** Three days of an account, cut into statements, with copies, longer periods and reports in between. Whatever comes in: no line twice, and none lost without a word. */
test('five hundred accounts against the truth', async () => {
  let seed = 11
  const roll = (n: number) => Math.floor((seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff) / 65_536) % n
  let [complete, told] = [0, 0]
  for (let k = 0; k < 500; k++) {
    const a = await account()
    const [sheets, days, refs]: [Sheet[], Line[][], number] = [[], [], roll(3)]
    let [opening, number] = [10_000, 5]
    for (const day of ['2026-05-04', '2026-05-05', '2026-05-06']) {
      const all: Line[] = []
      for (let p = 0; p <= roll(3); p++) {
        const lines = Array.from({ length: 1 + roll(3) }, (): Line => ({ ...(roll(3) ? park : { ...other, amount: (roll(2) ? 1 : -1) * (100 + roll(30_000)) }), date: day, ...((refs === 1 || (refs === 2 && roll(2))) && { ref: `R${seed}` }) }))
        sheets.push({ number: number++, opening, lines, as: roll(2) ? 'camt' : 'mt940' })
        opening += sum(lines)
        all.push(...lines)
      }
      days.push(all)
    }
    const files = [...sheets]
    for (let x = roll(4); x > 0; x--) {
      const [first, last] = [roll(3), roll(3)].sort() as [number, number]
      const before = 10_000 + sum(days.slice(0, first).flat())
      const extra: Sheet = [() => ({ ...sheets[roll(sheets.length)]!, number: undefined }), () => ({ opening: before, lines: days.slice(first, last + 1).flat() }), () => ({ as: 'report' as const, opening: before, lines: days[first]!.slice(0, 1 + roll(days[first]!.length)) })][roll(3)]!()
      files.splice(roll(files.length + 1), 0, extra)
    }
    for (const file of files) await a.read(file)
    const count = (lines: { date: string; amount: number }[]) => [...Map.groupBy(lines, (l) => `${l.date} ${l.amount}`)].map(([key, list]) => `${key} ${list.length}`).sort()
    if (Bun.deepEquals(count(a.stored()), count(days.flat()))) complete++
    else if (a.stored().length < days.flat().length && a.short().length) told++
    else expect({ k, files, stored: a.stored() }).toBeNull()
  }
  expect(complete + told).toBe(500)
  expect(told).toBeLessThan(10)
})
