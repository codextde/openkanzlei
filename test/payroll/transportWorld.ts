import { afterAll, beforeAll, beforeEach } from 'bun:test'
import { svLine } from '../../src/core/payroll/svRecords.ts'
import { readCertificates } from '../../src/core/payroll/transport/certificates.ts'
import type { Identity } from '../../src/core/payroll/transport/cms.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { refreshNotices } from '../../src/server/modules/payroll/notices.ts'
import type { World } from '../helpers.ts'
import { frame, name } from './answerFiles.ts'
import { MockServer } from './communicationServer.ts'
import { person } from './locked.ts'
import { newKey, trustCenter, type TrustCenter } from './trustCenter.ts'

/** Trust centre, receivers and communication server for the tests of sending and fetching, all on this machine. */
export const office = '64672791'
export let center: TrustCenter
export let offices: Uint8Array
export let server: MockServer
export let address = ''
let stop = () => {}
export let keys: Identity
export let pension: Identity
let everyone: Identity[]
/** Starts them for the tests of one file. */
export function listen() {
  beforeAll(async () => {
    const [c, key] = await Promise.all([trustCenter(), newKey()])
    center = c
    keys = center.identity(office, key)
    pension = center.identity('66667777', key)
    everyone = [keys, pension, center.identity('76665732', key), center.identity('74876566', key)]
    offices = center.list(...everyone.map((o) => o.certificate))
    const http = Bun.serve({ port: 0, fetch: (req) => server.handle(req) })
    address = `http://localhost:${http.port}/extra`
    stop = () => void http.stop(true)
  }, 60_000)
  afterAll(() => stop())
  beforeEach(() => void (server = new MockServer(everyone)))
}

export const noticeOf = (w: World, clientId: number) => w.db.one<{ state: string; ticket: string | null }>('SELECT state, ticket FROM payNotices WHERE clientId = ?', [clientId])
export const send = async (w: World, path: string, bytes: Uint8Array, file = 'datei', cookie = w.cookie) => {
  const body = new FormData()
  body.set('file', new File([Buffer.from(bytes)], file))
  const response = await w.fetch(`payroll/${path}`, { method: 'POST', body, headers: { cookie } })
  const result = (await response.json()) as any
  if (!response.ok) throw new Error(result.error)
  return result
}
export const contact = { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }
/** A client with one open registration; sends by itself, or through the firm. */
export const make = (w: World, companyNumber: string, sender = '') => {
  const p = person(w.db, { record: { firstName: 'Karla', lastName: 'Heide', svNumber: '15070685C108', birthDate: '1985-06-07', sex: 'w', activityKey: '714022112', street: 'Hauptstr. 12 a', zip: '70173', city: 'Stuttgart', hazardClass: '100', start: '2026-02-01' }, settings: { companyNumber, since: '2026-01' } })
  w.db.update('clients', p.client.id, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender, contact, reason: 1, questions: null, electronic: false, resultMail: '' })
  refreshNotices(w.db, p.client)
  const clientId = p.client.id
  const call = <T = any>(proc: string, input: Record<string, unknown> = {}) => w.call<T>(`payroll.${proc}`, { clientId, ...input })
  const write = (procedure = 'notices', receiver = office, month = '2026-02') => call<number>('writeSvFile', { month, procedure, receiver })
  /** What the server said last about a file of this client. */
  const last = async () => (await call('svTransport')).sendings[0] as { id: number; state: string; trackingId: string | null; name: string; text: string | null; createdAt: string }
  const certify = async (more?: { from?: string; to?: string }) => {
    const id = await call<number>('createSvRequest', { firm: 'Größe & Co. KG', person: 'Eva Muster' })
    const request = new Uint8Array(await (await w.fetch(`payroll/${clientId}/sv-request/${id}`)).arrayBuffer())
    await send(w, `${clientId}/import/sv-certificate`, center.answer(request, more), 'x.p7c')
    return id
  }
  const release = (on = true) => call('releaseSvClient', { on })
  return { ...p, clientId, call, write, certify, release, last }
}
/** A client that can send by itself. */
export const start = async (w: World, companyNumber = '12345671') => {
  const p = make(w, companyNumber)
  await p.certify()
  await ready(w, p.clientId)
  return p
}
/** The servers want a pause between two questions; the tests do not. */
export const fresh = (w: World) => w.db.run("DELETE FROM settings WHERE key = 'payroll.svAsked'")
export const approval = () => ({ product: '7654321', modification: '12345678', test: false, gkv: address, dsrv: address })
export const ready = async (w: World, clientId: number) => {
  await w.call('payroll.saveSvTransport', approval())
  await send(w, `${clientId}/import/sv-offices`, offices, 'annahme-rsa4096.agv')
}
/** The own certificate, to encrypt for it. */
export const ownOf = (w: World) => readCertificates(Buffer.from(`-----BEGIN CERTIFICATE-----\n${(JSON.parse(w.db.value<string>('SELECT certificate FROM svKeys WHERE certificate IS NOT NULL ORDER BY id DESC LIMIT 1')!) as string[])[0]}\n-----END CERTIFICATE-----`))[0]!
export const member = (id: string, company = '12345671') => svLine({ name: 'DSKK', values: { ...frame('DEUEV'), vsnr: '15070685C108', bbnrag: company, gd: 4, 'ds-id': id, DBNA: [name('Heide', 'Karla')], DBMB: [{ kennzst: 'N', mgst: 'J', zrbm: '2024-01-01' }] } })
