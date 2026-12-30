import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { checkSignatures, readTse, type SignatureState } from '../../src/core/cash/tse/archive.ts'
import { chainOf, readCertificates } from '../../src/core/cash/tse/certificate.ts'
import { gaps, rateSlot, readProcessData } from '../../src/core/cash/tse/check.ts'
import { curves, type Hash, invert, multiply, number, octets, onCurve, PublicKey } from '../../src/core/cash/tse/ecdsa.ts'
import { readLog } from '../../src/core/cash/tse/log.ts'
import { checkSignature } from '../../src/core/cash/tse/signature.ts'
import { tarFiles } from '../../src/core/cash/tse/tar.ts'
import { type LogEvent, p256Signer, serialOf, type Signer, tlv, writeLog, writeTar, writeTse } from '../../src/core/cash/tse/write.ts'
import vectors from './vectors.json'

const hex = (text: string) => Buffer.from(text.replace(/\s/g, ''), 'hex')
const curve = (name: string) => curves.find((c) => c.name === name)!

/** ECDSA as in BSI TR-03111 section 4.2.1.1, to make archives on any curve. */
function signer(name: string, secret: bigint): Signer {
  const c = curve(name)
  const algorithm = c.size === 32 ? 3 : c.size === 48 ? 4 : 5
  const point = multiply(c, secret)!
  const hash = (data: Uint8Array) => createHash(['sha256', 'sha384', 'sha512'][algorithm - 3]!).update(data).digest()
  return { curve: c, algorithm, publicKey: Buffer.concat([Uint8Array.of(4), octets(point.x, c.size), octets(point.y, c.size)]), sign(data) {
    const k = (number(hash(Buffer.concat([data, Uint8Array.of(1)]))) % (c.n - 1n)) + 1n
    const r = multiply(c, k)!.x % c.n
    return Buffer.concat([octets(r, c.size), octets((invert(k, c.n) * ((number(hash(data)) + r * secret) % c.n)) % c.n, c.size)])
  } }
}

describe('elliptic curves', () => {
  test('the generator lies on each curve and has the order n', () => {
    for (const c of curves) expect([c.name, onCurve(c, c.g), multiply(c, c.n), multiply(c, c.n - 1n)!.x === c.g.x]).toEqual([c.name, true, null, true])
  })
  test('Brainpool points of RFC 7027 appendix A', () => {
    const p256 = curve('brainpoolP256r1')
    const a = BigInt('0x81DB1EE100150FF2EA338D708271BE38300CB54241D79950F77B063039804F1D')
    const b = BigInt('0x55E40BC41E37E3E2AD25C3C6654511FFA8474A91A0032087593852D3E7D76BD3')
    expect(multiply(p256, a)).toEqual({ x: BigInt('0x44106E913F92BC02A1705D9953A8414DB95E1AAA49E81D9E85F929A8E3100BE5'), y: BigInt('0x8AB4846F11CACCB73CE49CBDD120F5A900A69FD32C272223F789EF10EB089BDC') })
    expect(multiply(p256, a, multiply(p256, b)!)).toEqual({ x: BigInt('0x89AFC39D41D3B327814B80940B042590F96556EC91E6AE7939BCE31F3A18BF2B'), y: BigInt('0x49C27868F4ECA2179BFD7D59B1E3BF34C1DBDE61AE12931648F43E59632504DE') })
    expect(multiply(curve('brainpoolP384r1'), BigInt('0x1E20F5E048A5886F1F157C74E91BDE2B98C8B52D58E5003D57053FC4B0BD65D6F15EB5D1EE1610DF870795143627D042'))).toEqual({
      x: BigInt('0x68B665DD91C195800650CDD363C625F4E742E8134667B767B1B476793588F885AB698C852D4A6E77A252D6380FCAF068'), y: BigInt('0x55BC91A39C9EC01DEE36017B7D673A931236D2F1F5C83942D049E3FA20607493E0D038FF2FD30C2AB67D15C85F7FAA59'),
    })
  })
  test.each(vectors.wycheproof.groups)('ECDSA vectors of Project Wycheproof: $curve', (group) => {
    for (const t of group.tests) expect([t.tc, PublicKey.from(curve(group.curve), hex(t.key))!.verify('ecdsa', group.hash as Hash, hex(t.msg), hex(t.sig))]).toEqual([t.tc, t.valid])
  })
  test('EC Schnorr as BSI TR-03111 section 4.2.3 describes it: r is the hash over the point and the message, s = k + r · d', () => {
    const c = curve('brainpoolP256r1')
    const [d, k, message] = [123456789n ** 5n, 987654321n ** 5n, Buffer.from('Beleg^1.00')]
    const [p, q] = [multiply(c, d)!, multiply(c, k)!]
    const r = createHash('sha256').update(octets(q.x, 32)).update(octets(q.y, 32)).update(message).digest()
    const signature = Buffer.concat([r, octets((k + number(r) * d) % c.n, 32)])
    const key = PublicKey.from(c, Buffer.concat([Uint8Array.of(4), octets(p.x, 32), octets(p.y, 32)]))!
    expect([key.verify('ecsdsa', 'sha256', message, signature), key.verify('ecsdsa', 'sha256', Buffer.from('Beleg^1.01'), signature)]).toEqual([true, false])
  })
})

describe('log messages', () => {
  // DSFinV-K 2.4 annex I section 2 prints a receipt with its signature and key: brainpoolP384r1, ecdsa-plain-SHA384.
  const key = Buffer.from('BBXNYQErM4d9sk9Iy+0T6A4sdTocijml5X78Gq/At2uXTcs/3bZNNpyuHd+dpmY59yLh0xZcr9osHhkDAxsQumgjmtb3d9GIVnTaPCslEki84P1iHPiHKHfcszeQajPk3A==', 'base64')
  const signature = Buffer.from('K8zsZ6NjsBzo/Yd3Hba84aH3oT+c4Og5VcfJ7s6Dxz7UmAwtcKmzW16OkS/lm8pDE/37JHoRlYofUTLNF+9bY5Jv7C2P4nuEaHwlVarbiJs3bYlgQmIXQDZnf+8FhfBm', 'base64')
  const message = (data = 'Beleg^4.05_3.00_0.00_0.00_0.00^7.05:Bar') => {
    const text = (tag: number, value: string) => tlv(tag, Buffer.from(value))
    const body = Buffer.concat([hex('020102 0609 04007F000703070101'), text(0x80, 'FinishTransaction'), text(0x81, 'AMA-2642'), text(0x82, data), text(0x83, 'Kassenbeleg-V1'), hex('85010D'), tlv(4, createHash('sha256').update(key).digest()), hex('300C060A04007F00070101040104'), hex('020300AC63'), hex('02045DD7C6AD')])
    return tlv(0x30, body, tlv(4, signature))
  }
  test('the official sample of a signed receipt is read and its signature holds', () => {
    const log = readLog(message())
    expect(log).toMatchObject({ kind: 'transaction', operation: 'FinishTransaction', clientId: 'AMA-2642', processType: 'Kassenbeleg-V1', transaction: 13, counter: 44131, time: '2019-11-22T11:29:49', serial: createHash('sha256').update(key).digest('hex') })
    const publicKey = PublicKey.from(curve('brainpoolP384r1'), key)!
    expect(checkSignature(publicKey, log.algorithm, log.signed, log.signature)).toBe(true)
    const changed = readLog(message('Beleg^4.05_2.00_0.00_0.00_0.00^6.05:Bar'))
    expect(checkSignature(publicKey, changed.algorithm, changed.signed, changed.signature)).toBe(false)
  })
  test('process data in several steps (TR-03151-1 section 3.7.2.3), times as UTCTime and GeneralizedTime (section 2.5.5)', () => {
    const log = (time: Uint8Array) => readLog(tlv(0x30, hex('020103 0609 04007F000703070101'), tlv(0x80, Buffer.from('finishTransaction')), tlv(0x81, Buffer.from('03')), hex('A280 0402 4142 0401 43 0000'), hex('8300 850202C9'), tlv(4, new Uint8Array(32)), hex('300C060A04007F00070101040103'), hex('02020624'), time, hex('040100')))
    expect(log(tlv(0x17, Buffer.from('181109153045Z')))).toMatchObject({ transaction: 713, counter: 1572, time: '2018-11-09T15:30:45', processData: Buffer.from('ABC') })
    expect(log(tlv(0x18, Buffer.from('20181109084236Z'))).time).toBe('2018-11-09T08:42:36')
  })
  test('process data of receipts, examples of DSFinV-K 2.4 annex I', () => {
    expect(readProcessData('Beleg^75.33_7.99_0.00_0.00_0.00^10.00:Bar_5.00:Bar:CHF_5.00:Bar:USD_64.30:Unbar')).toEqual({ type: 'Beleg', gross: [75_33, 7_99, 0, 0, 0], cash: 10_00, other: 64_30 })
    expect(readProcessData('Beleg^60.00_60.00_0.00_0.00_-120.00^')).toEqual({ type: 'Beleg', gross: [60_00, 60_00, 0, 0, -120_00], cash: 0, other: 0 })
    expect(readProcessData('2;"Eisbecher ""Himbeere""";3.99')).toBeNull()
  })
  test('tax keys and their place, DSFinV-K annex 2 of 5 December 2024', () => expect([1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 21, 22, 23, 33, 43, 1001].map(rateSlot)).toEqual([0, 1, 2, 3, 4, 4, 4, 4, 0, 1, 2, 0, 1, 2, 2, 2, 4]))
})

describe('certificates', () => {
  const [root, sub, tse] = [vectors.openssl.root, vectors.openssl.sub, vectors.openssl.tse].map((pem) => readCertificates(Buffer.from(pem))[0]!)
  test('reads certificates written by OpenSSL on Brainpool curves', () => {
    expect(tse).toMatchObject({ subject: 'Test TSE', issuer: 'Test Sub CA', from: '2025-01-01T00:00:00', to: '2033-01-01T00:00:00', authority: false, fingerprint: '7ea0b6e536ddfe4e0ac9c4e9f8b4ac852cabd49f933379f52c1d985cc7f380a2', serial: '502572481a6ea2e7eeae26559c4c7ca75f31aeb8a78e35dbbf567707bb2aebe0' })
    expect([root!.authority, sub!.authority, root!.key!.curve.name]).toEqual([true, true, 'brainpoolP512r1'])
  })
  test('follows the chain as far as it goes', () => {
    expect(chainOf(tse!, [tse!, sub!, root!])).toMatchObject({ complete: true, problems: [], certificates: [{ subject: 'Test TSE' }, { subject: 'Test Sub CA' }, { subject: 'Test Root CA' }] })
    expect(chainOf(tse!, [tse!, sub!])).toMatchObject({ complete: false, problems: [] })
  })
  test('finds a certificate that somebody else signed', () => {
    const other = readTse(archive({ events: day(), signer: p256Signer(7n), root: p256Signer(9n) }))
    expect(other.chain).toMatchObject({ complete: true, problems: [] })
    // Same name of the issuer, another key.
    const files = [...tarFiles(archive({ events: day(), signer: p256Signer(7n), root: p256Signer(9n) }))]
    const foreign = [...tarFiles(archive({ events: day(), signer: p256Signer(7n), root: p256Signer(10n) }))]
    files[1] = foreign[1]!
    expect(readTse(writeTar(files)).chain!.problems.join()).toContain('ist nicht von')
  })
})

/** Transactions 1 to 3 of a morning between two system logs. */
function day(): LogEvent[] {
  const sale = (n: number, minute: string, counter: number): LogEvent[] => [
    { time: `2026-12-01T09:${minute}:00`, counter, operation: 'startTransaction', transaction: n, clientId: 'K1' },
    { time: `2026-12-01T09:${minute}:30`, counter: counter + 1, operation: 'finishTransaction', transaction: n, clientId: 'K1', processType: 'Kassenbeleg-V1', processData: `Beleg^${n}.00_0.00_0.00_0.00_0.00^${n}.00:Bar` },
  ]
  return [{ time: '2026-12-01T08:00:00', counter: 1, operation: 'initialize' }, ...sale(1, '10', 2), ...sale(2, '20', 4), ...sale(3, '30', 6), { time: '2026-12-01T10:00:00', counter: 8, operation: 'audit' }]
}
const archive = (a: { events: LogEvent[]; signer?: Signer; root?: Signer }) => writeTse(a.events, { signer: a.signer ?? p256Signer(7n), root: a.root ?? p256Signer(9n), from: '2026-01-01T00:00:00', to: '2034-01-01T00:00:00', maker: 'Test, "GmbH"', model: 'T1', description: 'Test' })
const fresh = (): SignatureState => ({ checked: 0, total: 0, good: 0, wrong: [], unknown: 0 })
const checked = (tar: Uint8Array, state = fresh()) => {
  for (const _ of checkSignatures(tar, state));
  return state
}

describe('archives', () => {
  test.each(['P-256', 'P-384', 'brainpoolP256r1', 'brainpoolP384r1', 'brainpoolP512r1'])('a complete archive on %s has no findings', (name) => {
    const own = signer(name, 1234567n ** 7n)
    const tar = archive({ events: day(), signer: own })
    const tse = readTse(tar)
    expect(tse).toMatchObject({ curve: name, serial: Buffer.from(serialOf(own)).toString('hex'), unreadable: [], foreign: 0, outside: 0, problems: [], description: 'Test', chain: { complete: true, problems: [] } })
    expect(tse.log).toMatchObject({ messages: 8, system: 1, audit: 1, from: '2026-12-01T08:00:00', to: '2026-12-01T10:00:00', counters: [1, 8], missingCounters: [], duplicateCounters: [], transactions: [1, 3], missingTransactions: [], open: [], headless: [], backwards: [] })
    expect(tse.transactions[1]).toEqual({ number: 2, clientId: 'K1', start: '2026-12-01T09:20:00', end: '2026-12-01T09:20:30', startCounter: 4, endCounter: 5, processType: 'Kassenbeleg-V1', processData: 'Beleg^2.00_0.00_0.00_0.00_0.00^2.00:Bar' })
    expect(checked(tar)).toEqual({ checked: 8, total: 8, good: 8, wrong: [], unknown: 0 })
  })
  test('an amount changed afterwards breaks exactly this signature', () => {
    const files = [...tarFiles(archive({ events: day() }))]
    const changed = files.find((f) => f.name.includes('No-2_Finish'))!
    changed.bytes = Buffer.from(Buffer.from(changed.bytes).toString('latin1').replaceAll('2.00', '1.00'), 'latin1')
    expect(checked(writeTar(files))).toMatchObject({ good: 7, wrong: [5], unknown: 0 })
  })
  test('works in steps', () => {
    const tar = archive({ events: day() })
    const state = fresh()
    const steps = checkSignatures(tar, state)
    for (let i = 0; i < 4; i++) steps.next()
    expect(state).toMatchObject({ checked: 4, good: 4, total: 8 })
    expect(checked(tar, state)).toMatchObject({ checked: 8, good: 8 })
  })
  test('deleted messages leave gaps in the counter and in the transactions (TR-03153-1 section 4.1 no. 1 and 5)', () => {
    const { log } = readTse(archive({ events: day().filter((e) => e.transaction !== 2) }))
    expect(log).toMatchObject({ missingCounters: [[4, 5]], missingTransactions: [[2, 2]] })
  })
  test('numbers used twice, transactions never finished or without a start', () => {
    const events = day().filter((e) => !(e.transaction === 1 && e.operation === 'finishTransaction') && !(e.transaction === 3 && e.operation === 'startTransaction'))
    expect(readTse(archive({ events: [...events, { ...events.at(-2)!, time: '2026-12-01T09:31:00' }] })).log).toMatchObject({ open: [1], headless: [3], duplicateCounters: [7], duplicateTransactions: [3], missingCounters: [[3, 3], [6, 6]] })
  })
  test('times that run backwards', () => {
    const events = day().map((e) => (e.counter === 6 ? { ...e, time: '2026-12-01T09:15:00' } : e))
    expect(readTse(archive({ events })).log.backwards).toEqual([{ counter: 6, before: '2026-12-01T09:20:30', after: '2026-12-01T09:15:00', seconds: 330, updated: false }])
  })
  test('the serial number must be the hash of the key (TR-03153-1 section 9.3.2)', () => {
    const own = p256Signer(7n)
    const files = [...tarFiles(archive({ events: day() }))]
    const wrong = new Uint8Array(32).fill(9)
    files[3] = { name: files[3]!.name, bytes: writeLog(day()[0]!, own, wrong) }
    expect(readTse(writeTar(files))).toMatchObject({ foreign: 1, problems: [] })
    const all = [...files.slice(0, 3), ...day().map((e, i) => ({ name: `Unixt_${i}.log`, bytes: writeLog(e, own, wrong) }))]
    expect(readTse(writeTar(all)).problems.join()).toContain('der Schlüssel im Zertifikat ergibt')
    expect(checked(writeTar(all))).toMatchObject({ good: 0, unknown: 8 })
  })
  test('messages outside the validity of the certificate and files that are no messages', () => {
    const files = [...tarFiles(archive({ events: [...day(), { time: '2035-01-01T00:00:00', counter: 9, operation: 'audit' }] })), { name: 'Unixt_1_Sig-10_Log-Aud.log', bytes: Buffer.from('kaputt') }]
    expect(readTse(writeTar(files))).toMatchObject({ outside: 1, unreadable: ['Unixt_1_Sig-10_Log-Aud.log'] })
  })
  test('refuses what is no export of a TSE', () => expect(() => readTse(writeTar([{ name: 'a.txt', bytes: Buffer.from('x') }]))).toThrow('keine Log-Nachrichten'))
  test('gaps', () => expect(gaps([5, 1, 2, 9, 9])).toEqual({ span: [1, 9], missing: [[3, 4], [6, 8]], twice: [9] }))
})
