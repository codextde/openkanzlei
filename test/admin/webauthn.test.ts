import { describe, expect, test } from 'bun:test'
import { counterGrows, type Expected, verifyAssertion, verifyRegistration } from '../../src/core/webauthn.ts'
import { type Lie, Passkey } from './authenticator.ts'
import vectors from './passkey-vectors.json'

// Recorded by the W3C: Web Authentication Level 3, Recommendation of 25 August 2026, section 16 "Test Vectors", parts 16.2 to 16.16,
// https://www.w3.org/TR/2026/REC-webauthn-3-20260825/#sctn-test-vectors, copied on 29 December 2026 (hex turned into base64url).
const w3c = (challenge: string, change: Partial<Expected> = {}): Expected => ({ challenge: (c) => c === challenge, origin: 'https://example.org', rpId: 'example.org', userVerification: false, ...change })
const vector = (part: string) => vectors.find((v) => v.section.startsWith(`${part}. `))!
const both = (v: (typeof vectors)[number], change: Partial<Expected> = {}) => {
  const key = verifyRegistration(v.registration, w3c(v.registration.challenge, change))
  return { key, counter: verifyAssertion(v.authentication, key.publicKey, w3c(v.authentication.challenge, change)) }
}
const accepted = ['16.2', '16.3', '16.6', '16.7', '16.10', '16.11', '16.13', '16.14', '16.15', '16.16']

describe('test vectors of the W3C', () => {
  test.each(accepted)('%s is accepted, whatever attestation it carries', (part) => {
    const { key, counter } = both(vector(part))
    expect([key.id, key.counter, counter]).toEqual([vector(part).registration.credentialId, 0, 0])
  })
  test.each(['16.8', '16.9', '16.12'])('%s uses an algorithm we did not offer (ES384, ES512, Ed448)', (part) => {
    expect(() => both(vector(part))).toThrow('Algorithm')
  })
  test('crossOrigin and topOrigin: a sign-in inside a foreign page is refused (16.4, 16.5)', () => {
    for (const part of ['16.4', '16.5']) expect(() => both(vector(part))).toThrow('foreign page')
  })
  test('asked for, the person must be verified, not only present', () => {
    // Bit 0x04 of the flags is set in both halves of these two only.
    const verified = ['16.7', '16.13']
    for (const part of verified) expect(both(vector(part), { userVerification: true }).counter).toBe(0)
    for (const part of accepted.filter((p) => !verified.includes(p))) expect(() => both(vector(part), { userVerification: true })).toThrow('not verified')
  })
  test('one changed bit anywhere breaks the signature', () => {
    for (const part of ['16.2', '16.10', '16.11']) {
      const v = vector(part)
      const { publicKey } = both(v).key
      const flip = (text: string, at: number) => {
        const data = Buffer.from(text, 'base64url')
        data[at]! ^= 1
        return data.toString('base64url')
      }
      const a = v.authentication
      const check = (change: object) => () => verifyAssertion({ ...a, ...change }, publicKey, w3c(a.challenge))
      expect(check({ signature: flip(a.signature, 40) })).toThrow('Signature')
      expect(check({ authenticatorData: flip(a.authenticatorData, 36) })).toThrow('Signature')
      expect(check({ signature: '' })).toThrow('Signature')
      // The key of another vector
      expect(() => verifyAssertion(a, both(vector('16.7')).key.publicKey, w3c(a.challenge))).toThrow('Signature')
    }
  })
})

const expected = (change: Partial<Expected> = {}): Expected => ({ challenge: (c) => c === 'abc', origin: 'https://kanzlei.example', rpId: 'kanzlei.example', userVerification: true, ...change })
const creation = { challenge: 'abc', rp: { id: 'kanzlei.example' }, user: { id: 'dXNlcg' } }
const request = { challenge: 'abc', rpId: 'kanzlei.example' }

describe('a passkey in software', () => {
  test.each(['ES256', 'EdDSA', 'RS256'] as const)('%s: made and used', (algorithm) => {
    const passkey = new Passkey(algorithm, 'https://kanzlei.example')
    const made = verifyRegistration(passkey.create(creation, { counter: 6 }), expected())
    expect(made).toEqual({ id: passkey.id.toString('base64url'), publicKey: passkey.publicKey.toString('base64url'), counter: 6 })
    expect(verifyAssertion(passkey.get(request, { counter: 7 }), made.publicKey, expected())).toBe(7)
  })

  const passkey = new Passkey('ES256', 'https://kanzlei.example')
  const lies: [string, Lie, string][] = [
    ['another challenge', { challenge: 'abd' }, 'Challenge'],
    ['another ceremony', { type: 'webauthn.other' }, 'ceremony'],
    ['the page of an attacker', { origin: 'https://kanzlei.example.attacker.example' }, 'origin'],
    ['http instead of https', { origin: 'http://kanzlei.example' }, 'origin'],
    ['another port', { origin: 'https://kanzlei.example:8443' }, 'origin'],
    ['a page below our name', { origin: 'https://blog.kanzlei.example' }, 'origin'],
    ['a frame in a foreign page', { client: { crossOrigin: true } }, 'foreign page'],
    ['a top page of somebody else', { client: { topOrigin: 'https://attacker.example' } }, 'foreign page'],
    ['a key for another name', { rpId: 'attacker.example' }, 'another address'],
    ['nobody touched it', { flags: 0x44 }, 'present'],
    ['touched, but no PIN or fingerprint', { flags: 0x41 }, 'not verified'],
    ['backed up, yet not able to be', { flags: 0x55 }, 'contradict'],
    ['bytes behind the end', { tail: Buffer.from([0]) }, 'wrong length'],
  ]
  test.each(lies)('refused: %s', (_, lie, reason) => {
    expect(() => verifyRegistration(passkey.create(creation, lie), expected())).toThrow(reason)
    const flags = lie.flags && lie.flags & ~0x40
    expect(() => verifyAssertion(passkey.get(request, { ...lie, flags }), passkey.publicKey.toString('base64url'), expected())).toThrow(reason)
  })
  test('an answer to a registration is no sign-in, and the other way round', () => {
    expect(() => verifyRegistration(passkey.create(creation, { type: 'webauthn.get' }), expected())).toThrow('ceremony')
    expect(() => verifyAssertion(passkey.get(request, { type: 'webauthn.create' }), passkey.publicKey.toString('base64url'), expected())).toThrow('ceremony')
  })
  test('localhost over http works', () => {
    const local = new Passkey('ES256', 'http://localhost:4100')
    const here = expected({ origin: 'http://localhost:4100', rpId: 'localhost' })
    expect(verifyRegistration(local.create({ ...creation, rp: { id: 'localhost' } }), here).counter).toBe(0)
  })
  test('keys that are none', () => {
    const swap = (publicKey: string) => () => verifyAssertion(passkey.get(request), publicKey, expected())
    const key = passkey.publicKey
    const changed = (at: number, value: number) => {
      const copy = Buffer.from(key)
      copy[at] = value
      return copy.toString('base64url')
    }
    // Byte 2 is the number of the algorithm behind label 3; the last 32 bytes are y: the point is then not on the curve.
    expect(swap(changed(4, 0x27))).toThrow('Algorithm')
    expect(swap(changed(key.length - 1, key.at(-1)! ^ 1))).toThrow('not valid')
    expect(swap('')).toThrow('CBOR')
    expect(swap(Buffer.concat([key, Buffer.from([0])]).toString('base64url'))).toThrow('CBOR')
    expect(() => verifyRegistration(new Passkey('ES384', 'https://kanzlei.example').create(creation), expected())).toThrow('Algorithm')
  })
  test('broken and hostile data end in a refusal, not in a crash or an endless loop', () => {
    const { clientDataJSON, attestationObject } = passkey.create(creation)
    const good = Buffer.from(attestationObject, 'base64url')
    const attempt = (data: Buffer) => () => verifyRegistration({ clientDataJSON, attestationObject: data.toString('base64url') }, expected())
    for (let end = 0; end < good.length; end++) expect(attempt(good.subarray(0, end))).toThrow()
    for (const hex of ['9bffffffffffffffff', 'bb001fffffffffffff', '5b001fffffffffffff', '9f', 'bf', 'c000', 'f97e00', '81'.repeat(5000)]) expect(attempt(Buffer.from(hex, 'hex'))).toThrow('CBOR')
    for (const text of ['', 'null', '[]', '"abc"', '{"challenge":1}', '{']) expect(() => verifyRegistration({ clientDataJSON: Buffer.from(text).toString('base64url'), attestationObject }, expected())).toThrow()
  })
  test('the challenge is asked for first, so that a wrong answer uses it up', () => {
    const asked: string[] = []
    const lie = passkey.get(request, { type: 'x', origin: 'https://attacker.example' })
    expect(() => verifyAssertion(lie, passkey.publicKey.toString('base64url'), expected({ challenge: (c) => asked.push(c) > 0 }))).toThrow()
    expect(asked).toEqual(['abc'])
  })
})

test('counters: 0 stays 0 for passkeys that do not count, others must grow', () => {
  expect([[0, 0], [0, 1], [4, 5]].map(([a, b]) => counterGrows(a!, b!))).toEqual([true, true, true])
  expect([[5, 5], [5, 4], [5, 0]].map(([a, b]) => counterGrows(a!, b!))).toEqual([false, false, false])
})
