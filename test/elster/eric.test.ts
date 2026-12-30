import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { post } from '../../src/server/modules/ledger/service.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { libraryName } from '../../src/server/modules/elster/eric/library.ts'
import { getFiling } from '../../src/server/modules/elster/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, world } from '../helpers.ts'

const dir = mkdtempSync(join(tmpdir(), 'ok-fake-eric-'))
const cc = Bun.which('cc')
if (cc) {
  const built = Bun.spawnSync([cc, '-shared', '-fPIC', '-Wall', '-Werror', '-o', join(dir, libraryName), join(import.meta.dir, 'fake-eric.c')], { stderr: 'pipe' })
  if (built.exitCode !== 0) throw new Error(built.stderr.toString())
}
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Stands in for the native library, which nobody may hand on. Proves order, flags and structs, not the real answers. */
describe.skipIf(!cc)('ERiC through a fake library', async () => {
  const w = await world()
  const { db, call } = w
  setSetting(db, 'firm', { name: 'Testkanzlei', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall' })
  const c = testClient(db, { taxNumber: '2884081508157', taxOffice: '2884' })
  let month = 0
  /** A checked return for a fresh month. */
  const draft = async () => {
    const period = `2026-${String(++month).padStart(2, '0')}`
    post(db, c.id, [{ date: `${period}-10`, amount: 119_00, side: 'S', account: '10001', contra: '8400' }])
    const { filingId } = await call('vat.prepare', { clientId: c.id, period })
    return filingId as number
  }
  const target = (id: number) => ({ clientId: c.id, id })
  const behave = (what: string) => writeFileSync(join(dir, 'behaviour'), what)
  const log = join(db.dir, 'eric', 'calls.txt')
  const calls = () => {
    const text = readFileSync(log, 'utf8').trim().split('\n')
    rmSync(log)
    return text
  }
  beforeEach(() => behave(''))

  test('without a library the page says what is missing and sending is refused', async () => {
    const id = await draft()
    expect((await call('elster.setup')).missing).toEqual(['ERiC-Bibliothek', 'HerstellerID', 'Zertifikat', 'Bestätigung der Datenschutzhinweise'])
    expect((await call('elster.check', target(id))).byEric).toBe(false)
    await expect(call('elster.send', target(id))).rejects.toThrow('Senden geht noch nicht')
  })

  test('set-up: library, manufacturer, certificate with the right PIN', async () => {
    await call('elster.saveSetup', { path: dir, manufacturerId: '74931' })
    expect(await call('elster.testLibrary')).toBe('44.1.6.0')
    expect(calls()).toEqual(['init', 'set transfer.connect_timeout=30', 'set transfer.response_timeout=90', 'end buffers=0'])
    const certificate = (pin: string, body = 'PFX geheim') => {
      const form = new FormData()
      form.append('file', new File([body], 'kanzlei.pfx'))
      form.append('pin', pin)
      return w.fetch('elster/certificate', { method: 'POST', body: form })
    }
    const wrong = await certificate('000000')
    expect([wrong.status, ((await wrong.json()) as { error: string }).error]).toEqual([400, 'Die PIN des Zertifikats stimmt nicht.'])
    expect((await call('elster.setup')).certificate).toBeNull()
    expect((await certificate('123456')).status).toBe(200)
    await call('elster.acceptPrivacy')
    const setup = await call('elster.setup')
    expect(setup).toMatchObject({ ready: true, missing: [], certificate: { name: 'kanzlei.pfx', pinStored: false, info: 'gültig bis 31.12.2028 23:59:59' } })
    // Neither the file nor the PIN lies in the open.
    expect(db.value<string>("SELECT value FROM settings WHERE key = 'elster'")).not.toContain('UEZYI')
    calls()
  })

  test('check: schema first, then rules with hints and without certificate', async () => {
    const id = await draft()
    behave('hint')
    const result = await call('elster.check', target(id))
    expect(result).toEqual({ byEric: true, problems: [{ level: 'hint', text: 'Kz 66: Ungewöhnlich hohe Vorsteuer.' }] })
    expect(getFiling(db, c.id, id).status).toBe('checked')
    expect(calls()).toEqual(['init', 'set transfer.connect_timeout=30', 'set transfer.response_timeout=90', 'schema UStVA_2026', 'process UStVA_2026 flags=130 print=0 crypto=0 test=0', 'end buffers=0'])
    behave('rule')
    expect((await call('elster.check', target(id))).problems).toEqual([{ level: 'error', text: 'Kz 83: Die Summe stimmt nicht.' }])
    expect(getFiling(db, c.id, id)).toMatchObject({ status: 'draft', error: 'Kz 83: Die Summe stimmt nicht.' })
    calls()
  })

  test('send: ticket, protocol and booking, and never a second time', async () => {
    const id = await draft()
    await expect(call('elster.send', { ...target(id), pin: '123456' })).rejects.toThrow('zuerst prüfen')
    await call('elster.check', target(id))
    calls()
    await expect(call('elster.send', target(id))).rejects.toThrow('PIN')
    expect(await call('elster.send', { ...target(id), pin: '123456' })).toEqual({ status: 'accepted', text: 'Angenommen', ticket: 'et0712345678901234567' })
    expect(calls()).toEqual(['init', 'set transfer.connect_timeout=30', 'set transfer.response_timeout=90', 'certificate', 'process UStVA_2026 flags=38 print=4 crypto=3 test=0', 'certificate closed', 'end buffers=0'])
    const filing = getFiling(db, c.id, id)
    expect(filing).toMatchObject({ status: 'accepted', ticket: 'et0712345678901234567' })
    const protocol = await w.fetch(`elster/${c.id}/${id}/protocol`)
    expect([protocol.status, await protocol.text()]).toEqual([200, '%PDF-1.4 Protokoll'])
    expect(db.one('SELECT status, payable FROM vatReturns WHERE filingId = ?', [id])).toEqual({ status: 'filed', payable: 1900 })
    // The manufacturer's number went out in the message that is kept as proof.
    expect(await (await w.fetch(`elster/${c.id}/${id}/xml`)).text()).toContain('74931')
    await expect(call('elster.send', { ...target(id), pin: '123456' })).rejects.toThrow('schon abgegeben')
  })

  test('wrong PIN: nothing filed, sending again is possible', async () => {
    const id = await draft()
    await call('elster.check', target(id))
    expect(await call('elster.send', { ...target(id), pin: '999999' })).toMatchObject({ status: 'failed', text: 'Die PIN des Zertifikats stimmt nicht.' })
    expect(getFiling(db, c.id, id)).toMatchObject({ status: 'failed', sentAt: null })
    await call('elster.check', target(id))
    expect((await call('elster.send', { ...target(id), pin: '123456' })).status).toBe('accepted')
  })

  test('no answer from the server stays unclear until somebody settles it', async () => {
    const id = await draft()
    await call('elster.check', target(id))
    behave('timeout')
    expect((await call('elster.send', { ...target(id), pin: '123456' })).status).toBe('sent')
    await expect(call('elster.send', { ...target(id), pin: '123456' })).rejects.toThrow('unterwegs')
    await expect(call('vat.prepare', { clientId: c.id, period: `2026-${String(month).padStart(2, '0')}` })).rejects.toThrow('ungeklärt')
    await call('elster.settle', { ...target(id), arrived: false })
    behave('offline')
    expect(await call('elster.send', { ...target(id), pin: '123456' }).catch((e) => e.message)).toMatchObject({ status: 'failed' })
    behave('timeout')
    await call('elster.check', target(id))
    await call('elster.send', { ...target(id), pin: '123456' })
    await call('elster.settle', { ...target(id), arrived: true, ticket: 'et99' })
    expect(getFiling(db, c.id, id)).toMatchObject({ status: 'accepted', ticket: 'et99' })
  })

  test('a crash in native code leaves the server alive and the filing unclear', async () => {
    const id = await draft()
    await call('elster.check', target(id))
    behave('crash')
    const result = await call('elster.send', { ...target(id), pin: '123456' })
    expect(result.status).toBe('sent')
    expect(result.text).toContain('abgerissen')
    expect((await call('elster.setup')).ready).toBe(true)
    await call('elster.settle', { ...target(id), arrived: false })
  })

  test('test mark: goes out with it and does not count as filed', async () => {
    const id = await draft()
    await call('elster.check', target(id))
    calls()
    expect((await call('elster.send', { ...target(id), pin: '123456', test: true })).status).toBe('tested')
    expect(calls()).toContain('process UStVA_2026 flags=38 print=4 crypto=3 test=1')
    expect(getFiling(db, c.id, id).status).toBe('checked')
    expect(await call('elster.testSend', { pin: '123456' })).toMatchObject({ ok: true })
    expect(calls().some((l) => l.startsWith('process UStVA_') && l.endsWith('test=1'))).toBe(true)
  })

  test('with release by the client nothing goes out before it is there', async () => {
    saveClientSetting(db, c.id, 'elster', { approval: true })
    const id = await draft()
    await call('elster.check', target(id))
    await expect(call('elster.send', { ...target(id), pin: '123456' })).rejects.toThrow('noch nicht freigegeben')
    await call('elster.approve', { ...target(id), note: 'Telefonat mit Herrn Test' })
    expect((await call('elster.send', { ...target(id), pin: '123456' })).status).toBe('accepted')
    saveClientSetting(db, c.id, 'elster', { approval: false })
  })

  test('an ERiC before version 44 is refused, its functions have another shape', async () => {
    const id = await draft()
    await call('elster.check', target(id))
    calls()
    behave('old')
    expect((await call('elster.send', { ...target(id), pin: '123456' })).text).toContain('43.4.2.0 ist zu alt')
    expect(calls().some((l) => l.startsWith('process'))).toBe(false)
    await expect(call('elster.testLibrary')).rejects.toThrow('zu alt')
  })
})
