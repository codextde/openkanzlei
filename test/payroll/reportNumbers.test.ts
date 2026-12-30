/** Every number that can stand in a report belongs to one client, and the certificate of the firm speaks only for those an administrator has seen. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { payrollSettings, svFileSettings } from '../../src/server/modules/payroll/settings.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type Actor, person as user } from '../admin/actors.ts'
import { type World, world } from '../helpers.ts'
import { answerFile } from './answerFiles.ts'
import { fresh, listen, make, member, office, ownOf, ready, server } from './transportWorld.ts'

listen()
let w: World
type Sender = ReturnType<typeof make>
beforeEach(async () => void (w = await world()))
const settingsOf = (p: Sender) => payrollSettings(getClient(w.db, p.clientId))
const site = (number: string) => ({ number, name: 'Filiale', street: 'Weg 1', zip: '70173', city: 'Stuttgart' })
const of = (who: Actor, p: Sender) => <T = any>(proc: string, input: Record<string, unknown> = {}) => who.call<T>(`payroll.${proc}`, { clientId: p.clientId, ...input })
const save = (p: Sender, change: object) => p.call('saveSettings', { settings: { ...settingsOf(p), ...change } })
const firm = async () => {
  setSetting(w.db, 'firm', { name: 'Kanzlei Sommer', street: 'Marktplatz 3', zip: '70173', city: 'Stuttgart' })
  const [a, b] = [make(w, '12345671', '11111110'), make(w, '87654322', '11111110')]
  await a.certify()
  await ready(w, a.clientId)
  await a.release()
  await b.release()
  const petra = await user(w, { email: 'petra@b.example', kind: 'client', role: 'client', clients: [{ clientId: b.clientId, perms: { lohn: 'commit' } }] })
  return { a, b, petra }
}
const missing = async (p: Sender) => (await p.call('svTransport')).missing as string[]
const needsRelease = ['Freigabe dieses Mandanten durch einen Administrator']
const taken = (nr: string) => `Die Nummer ${nr} ist hier schon vergeben`

describe('Eine Nummer steht nur für einen Mandanten', () => {
  test('auch als Betriebsstätte, und auch die einer Betriebsstätte des anderen', async () => {
    const { a, b, petra } = await firm()
    const mine = of(petra, b)
    await expect(mine('saveSettings', { settings: { ...settingsOf(b), sites: [site('12345671')] } })).rejects.toThrow(taken('12345671'))
    await save(a, { sites: [site('11100004')] })
    await expect(mine('saveSettings', { settings: { ...settingsOf(b), sites: [site('11100004')] } })).rejects.toThrow(taken('11100004'))
    await expect(mine('saveSettings', { settings: { ...settingsOf(b), companyNumber: '11100004' } })).rejects.toThrow(taken('11100004'))
    await expect(mine('saveAudit', { settings: (await b.call('audit')).settings, companyNumber: '11100004' })).rejects.toThrow(taken('11100004'))
  })
  test('ebenso Zahlstelle, frühere Zahlstelle und Konto bei der Baukasse', async () => {
    const { a, b } = await firm()
    const { construction } = settingsOf(a)
    await save(a, { payerNumber: '10612345', construction: { ...construction, account: '1234 5678' } })
    await expect(save(b, { payerBefore: [{ number: '10612345', until: '2025-12-31' }] })).rejects.toThrow('Die Nummer 10612345 hat schon der Mandant')
    await expect(save(b, { construction: { ...construction, account: '12345678' } })).rejects.toThrow('Die Nummer 12345678 hat schon der Mandant')
    // An account may look like the Betriebsnummer of somebody else.
    await save(b, { construction: { ...construction, account: '12345671' } })
  })
  test('ebenso die Unternehmensnummer der Unfallversicherung, an beiden Stellen', async () => {
    const { a, b, petra } = await firm()
    const accident = { office: '15141364', firm: '000012345678008', institution: '' }
    const files = (firmNumber: string) => ({ settings: { accident: { ...accident, firm: firmNumber }, bank: svFileSettings(getClient(w.db, a.clientId)).bank }, sender: '11111110', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' } })
    await a.call('saveSvFileSettings', files(accident.firm))
    await expect(of(petra, b)('saveSvFileSettings', files(accident.firm))).rejects.toThrow(taken(accident.firm))
    const { bg } = settingsOf(b)
    await expect(save(b, { bg: { ...bg, others: [{ name: 'BG', office: accident.office, firm: accident.firm, pin: '12345', from: null, until: null, classes: [] }] } })).rejects.toThrow(`Die Nummer ${accident.firm} hat schon der Mandant`)
    expect(w.db.one("SELECT data FROM auditLog WHERE entity = 'svFileSettings' ORDER BY id DESC")).toMatchObject({ data: expect.stringContaining(accident.firm) })
    expect(await missing(a)).toEqual(needsRelease)
  })
  test('wer sie schon doppelt hat, bekommt keine Freigabe', async () => {
    const { a, b } = await firm()
    saveClientSetting(w.db, b.clientId, 'payroll', { ...settingsOf(b), sites: [site('12345671')] })
    expect(await missing(b)).toEqual(needsRelease)
    await expect(b.release()).rejects.toThrow(`Die Nummer 12345671 hat schon der Mandant ${a.client.number}`)
  })
})

describe('Die Freigabe', () => {
  test('gilt für alle Nummern, jede Änderung steht im Protokoll', async () => {
    const { b, petra } = await firm()
    await of(petra, b)('saveSettings', { settings: { ...settingsOf(b), sites: [site('11100004')] } })
    expect(JSON.parse(w.db.value<string>("SELECT data FROM auditLog WHERE entity = 'payrollSettings' ORDER BY id DESC")!)).toEqual({ sites: { before: [], after: ['11100004'] } })
    expect(await missing(b)).toEqual(needsRelease)
    await b.release()
    expect(await missing(b)).toEqual([])
    expect(w.db.value<string>("SELECT data FROM auditLog WHERE entity = 'svRelease' ORDER BY id DESC")).toContain('11100004')
    await save(b, { construction: { ...settingsOf(b).construction, account: '12345678' } })
    expect(await missing(b)).toEqual(needsRelease)
  })
  test('aus der Zeit davor gilt weiter, wo es keine weiteren Nummern gibt', async () => {
    const { a, b } = await firm()
    saveClientSetting(w.db, b.clientId, 'payroll', { ...settingsOf(b), sites: [site('11100004')] })
    w.db.run('UPDATE svReleases SET numbers = NULL')
    expect([await missing(a), await missing(b)]).toEqual([[], needsRelease])
  })
  test('eine Rückmeldung für A geht nie an B', async () => {
    const { a, b } = await firm()
    saveClientSetting(w.db, b.clientId, 'payroll', { ...settingsOf(b), sites: [site('12345671')] })
    server.answer('EDUA0000010', answerFile('KKSAG', [member('kk-a')]), ownOf(w))
    expect(await a.call('fetchSvAnswers')).toMatchObject({ added: 1, others: 0, unread: 0 })
    fresh(w)
    expect(await b.call('answers')).toEqual([])
  })
})

describe('Die Betriebsstätte eines Mitarbeiters', () => {
  test('ist eine des Mandanten', async () => {
    const { b, petra } = await firm()
    const change = (number: string) => of(petra, b)('changePerson', { id: b.employeeId, patch: { site: number }, validFrom: '2026-02-01', note: null })
    await expect(change('12345671')).rejects.toThrow('Diese Betriebsstätte gibt es nicht')
    await save(b, { sites: [site('11100004')] })
    await change('11100004')
  })
  test('eine fremde, die schon da ist, hält die Meldung auf', async () => {
    const { b } = await firm()
    w.db.run("UPDATE employeeChanges SET patch = json_set(patch, '$.site', '12345671') WHERE employeeId = ?", [b.employeeId])
    await b.call('notices')
    const { groups, waiting } = await b.call('svFiles', { month: '2026-02' })
    expect(groups.filter((g: { procedure: string }) => g.procedure === 'notices')).toEqual([])
    expect(JSON.stringify(waiting)).toContain('Betriebsnummer 12345671')
    await expect(b.write('notices', office)).rejects.toThrow('nichts zu schreiben')
  })
  test('Kurzarbeit wird nur unter einer eigenen Betriebsnummer angezeigt', async () => {
    const { b, petra } = await firm()
    const data = { department: null, companyNumber: '12345671', kugNumber: null, caseNumber: null, agency: null, council: false, start: '2026-02-01', end: '2026-06-30', note: null }
    const { shortTimeKinds } = await import('../../src/core/payroll/shortTime.ts')
    const kind = Object.keys(shortTimeKinds)[0]
    await expect(of(petra, b)('saveShortTime', { id: null, data: { ...data, kind } })).rejects.toThrow('keine Betriebsnummer dieses Mandanten')
    await of(petra, b)('saveShortTime', { id: null, data: { ...data, kind, companyNumber: '87654322' } })
  })
})
