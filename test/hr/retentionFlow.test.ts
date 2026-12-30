import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, test } from 'bun:test'
import { addDays, addMonths, formatDate, today, year } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { addEmployeeDocument } from '../../src/server/modules/payroll/service.ts'
import { eraseOldApplicants } from '../../src/server/modules/hr/applicants.ts'
import { testClient, type World, world } from '../helpers.ts'
import { signIn, staffMember } from './helpers.ts'

let w: World
let client: Client
let gone: number
let here: number
const y = year(today())
beforeAll(async () => {
  w = await world()
  client = testClient(w.db)
  gone = staffMember(w, client, { start: `${y - 9}-04-01`, end: `${y - 4}-06-30` })
  here = staffMember(w, client)
})
const paper = (employeeId: number, folder: string, date: string, title: string) => addEmployeeDocument(w.db, client.id, { employeeId, folder, file: { name: `${title}.pdf`, title, mime: 'application/pdf', bytes: new TextEncoder().encode(`%PDF-1.4 ${title}`), date } })
const list = () => w.call('hr.retention', { clientId: client.id })
const titles = (rows: { title: string }[]) => rows.map((p) => p.title).sort()

describe('retention of personnel papers', () => {
  let ids: Record<string, number>
  test('what is due follows folder, day of leaving and audit', async () => {
    ids = { contract: paper(gone, 'Vertrag', `${y - 9}-04-01`, 'Arbeitsvertrag'), reference: paper(gone, 'Zeugnisse und Schulungen', `${y - 4}-06-30`, 'Zeugnis'), warning: paper(here, 'Abmahnungen', `${y - 5}-03-02`, 'Abmahnung'), fresh: paper(here, 'Abmahnungen', `${y - 1}-03-02`, 'Neue Abmahnung'), own: paper(here, 'Vertrag', `${y - 1}-01-01`, 'Laufender Vertrag') }
    let r = await list()
    // The contract is a payroll paper; without an audit it has to stay (§ 28f SGB IV).
    expect(titles(r.now)).toEqual(['Abmahnung', 'Zeugnis'])
    expect(r.later.find((p: { title: string }) => p.title === 'Arbeitsvertrag')).toMatchObject({ until: null, open: 'audit' })
    const rules = Object.fromEntries(r.rules.map((x: { folder: string; from: string; years: number }) => [x.folder, { from: x.from, years: x.years }]))
    await w.call('hr.saveRetention', { clientId: client.id, rules, audit: { on: `${y - 2}-10-08`, until: `${y - 3}-12-31` } })
    r = await list()
    expect(titles(r.now)).toEqual(['Abmahnung', 'Arbeitsvertrag', 'Zeugnis'])
    await expect(w.call('hr.saveRetention', { clientId: client.id, rules: { ...rules, Arbeitszeit: { from: 'date', years: 1 } }, audit: null })).rejects.toThrow('mindestens 2 Jahre')
  })
  test('nothing goes early, and nobody confirms the own proposal', async () => {
    await expect(w.call('hr.proposeErasure', { clientId: client.id, ids: [ids.fresh] })).rejects.toThrow('Aufbewahrungsfrist läuft noch')
    await expect(w.call('hr.erase', { clientId: client.id, ids: [ids.warning] })).rejects.toThrow('noch nicht zum Löschen vorgeschlagen')
    await w.call('hr.proposeErasure', { clientId: client.id, ids: [ids.warning, ids.contract] })
    await expect(w.call('hr.erase', { clientId: client.id, ids: [ids.warning] })).rejects.toThrow('zweite Person')
    expect((await w.call('hr.today', { clientId: client.id })).requests.erasures).toBe(2)
  })
  test('a hold keeps a paper that is needed', async () => {
    await w.call('hr.holdPapers', { clientId: client.id, ids: [ids.reference], until: addDays(today(), 90), reason: 'Rechtsstreit' })
    await expect(w.call('hr.proposeErasure', { clientId: client.id, ids: [ids.reference] })).rejects.toThrow('Rechtsstreit')
  })
  test('the second person erases file, row and title; the proof stays', async () => {
    const boss = signIn(w, 'client', { client, perms: { lohn: 'commit' } })
    const sha = w.db.value<string>('SELECT sha FROM documents WHERE id = ?', [ids.warning])!
    const path = join(w.db.dir, 'files', sha.slice(0, 2), sha)
    expect(existsSync(path)).toBe(true)
    const writer = signIn(w, 'client', { client, perms: { lohn: 'write' } })
    await expect(writer.call('hr.erase', { clientId: client.id, ids: [ids.warning] })).rejects.toThrow()
    await boss.call('hr.erase', { clientId: client.id, ids: [ids.warning, ids.contract] })
    expect(existsSync(path)).toBe(false)
    expect(w.db.value('SELECT id FROM documents WHERE id = ?', [ids.warning])).toBeNull()
    const { log, now } = await list()
    expect(titles(now)).toEqual(['Zeugnis'])
    expect(log.map((d: { folder: string }) => d.folder).sort()).toEqual(['Abmahnungen', 'Vertrag'])
    expect(JSON.stringify(log)).not.toContain('Arbeitsvertrag')
    expect(JSON.stringify(await w.call('hr.accessLog', { clientId: client.id, employeeId: here }))).not.toContain('"Abmahnung"')
    expect(() => w.db.run('DELETE FROM hrDeletions')).toThrow('festgeschrieben')
    expect(() => w.db.run("UPDATE hrFileAccess SET userName = 'x'")).toThrow('festgeschrieben')
    expect((await w.fetch(`hr/deletions/${client.id}`)).status).toBe(200)
  })
  test('a hold on the document or the client stops every deletion', async () => {
    const id = paper(here, 'Abmahnungen', `${y - 5}-05-05`, 'Zweite Abmahnung')
    const boss = signIn(w, 'client', { client, perms: { lohn: 'commit' } })
    await w.call('hr.proposeErasure', { clientId: client.id, ids: [id] })
    w.db.update('documents', id, { hold: 'Klage Az. 4 Ca 12/26' })
    await expect(boss.call('hr.erase', { clientId: client.id, ids: [id] })).rejects.toThrow('Löschsperre: Klage Az. 4 Ca 12/26')
    expect((await list()).now.find((p: { id: number }) => p.id === id)).toMatchObject({ state: 'locked', lock: 'Klage Az. 4 Ca 12/26' })
    w.db.update('documents', id, { hold: null })
    saveClientSetting(w.db, client.id, 'privacy', { hold: 'Betriebsprüfung läuft' })
    await expect(boss.call('hr.erase', { clientId: client.id, ids: [id] })).rejects.toThrow('Betriebsprüfung läuft')
    const { id: old } = await w.call('hr.saveApplicant', { clientId: client.id, job: 'Tischler', name: 'Alt Null', received: addMonths(today(), -9) })
    w.db.update('hrApplicants', old, { stage: 'rejected', decided: addMonths(today(), -8) })
    expect(eraseOldApplicants(w.db)).toBe(0)
    await expect(w.call('hr.eraseApplicant', { clientId: client.id, id: old })).rejects.toThrow('Betriebsprüfung läuft')
    saveClientSetting(w.db, client.id, 'privacy', { hold: '' })
    expect(eraseOldApplicants(w.db)).toBe(1)
    expect(await boss.call('hr.erase', { clientId: client.id, ids: [id, id] })).toBe(1)
    expect((await list()).log.filter((d: { folder: string }) => d.folder === 'Abmahnungen')).toHaveLength(2)
  })
  test('a paper limited to named people does not exist for others', async () => {
    const id = paper(here, 'Abmahnungen', `${y - 5}-06-06`, 'Vertraulich')
    const reader = signIn(w, 'client', { client, perms: { lohn: 'write' } })
    w.db.update('documents', id, { limited: 1 })
    w.db.insert('documentAccess', { documentId: id, kind: 'user', refId: w.db.value<number>("SELECT id FROM users WHERE role = 'admin' LIMIT 1")! })
    expect(JSON.stringify(await list())).toContain('Vertraulich')
    expect(JSON.stringify(await reader.call('hr.retention', { clientId: client.id }))).not.toContain('Vertraulich')
    expect(JSON.stringify(await reader.call('hr.personnelFile', { clientId: client.id, employeeId: here }))).not.toContain('Vertraulich')
    for (const [name, input] of [['proposeErasure', { ids: [id] }], ['removeFile', { employeeId: here, id }], ['changeFile', { employeeId: here, id, folder: 'Sonstiges', title: 'x', visible: true, expires: null }]] as const) await expect(reader.call(`hr.${name}`, { clientId: client.id, ...input })).rejects.toThrow('gibt es nicht')
  })
  test('another client is refused', async () => {
    const other = testClient(w.db)
    await expect(w.call('hr.proposeErasure', { clientId: other.id, ids: [ids.reference] })).rejects.toThrow('gibt es nicht')
  })
})

describe('applicants', () => {
  const base = { job: 'Tischlerin', name: 'Mira Sand', email: 'mira@post.example', received: addDays(today(), -30) }
  const add = (more: object = {}) => w.call('hr.saveApplicant', { clientId: client.id, ...base, ...more }).then((r: { id: number }) => r.id)
  const get = (id: number) => w.call('hr.applicant', { clientId: client.id, id })
  test('stages, notes and a refusal without a reason', async () => {
    const id = await add()
    await w.call('hr.moveApplicant', { clientId: client.id, id, stage: 'interview' })
    await w.call('hr.noteApplicant', { clientId: client.id, id, text: 'Meisterbrief, drei Jahre Erfahrung mit CNC' })
    const a = await get(id)
    expect(a).toMatchObject({ stage: 'interview', until: null })
    const letter = a.letters.find((l: { kind: string }) => l.kind === 'afterInterview')
    await w.call('hr.sendApplicantLetter', { clientId: client.id, id, kind: 'afterInterview', mail: false, subject: letter.subject, text: letter.text })
    expect(await get(id)).toMatchObject({ stage: 'rejected', decided: today(), until: addMonths(today(), 6) })
    const { pdf } = await w.call('hr.applicantLetterPdf', { clientId: client.id, id, subject: letter.subject, text: letter.text })
    expect(Buffer.from(pdf, 'base64').subarray(0, 5).toString()).toBe('%PDF-')
    await expect(w.call('hr.saveApplicantSettings', { clientId: client.id, months: 4 })).rejects.toThrow('fünf Monate')
    await expect(w.call('hr.applicant', { clientId: testClient(w.db).id, id })).rejects.toThrow('gibt es nicht')
  })
  test('the period starts with the refusal letter (§ 15 Abs. 4 AGG), and the letter names the day it ends', async () => {
    const id = await add({ name: 'Nora Spät' })
    await w.call('hr.moveApplicant', { clientId: client.id, id, stage: 'rejected' })
    w.db.update('hrApplicants', id, { decided: addMonths(today(), -1) })
    const letter = (await get(id)).letters.find((l: { kind: string }) => l.kind === 'rejection')
    await w.call('hr.sendApplicantLetter', { clientId: client.id, id, kind: 'rejection', mail: false, subject: letter.subject, text: letter.text })
    const a = await get(id)
    expect(a).toMatchObject({ stage: 'rejected', decided: today(), until: addMonths(today(), 6) })
    expect(letter.text).toContain(`bis zum ${formatDate(a.until)}`)
  })
  test('the daily job erases after six months, consent keeps', async () => {
    const [old, kept, open] = [await add({ name: 'Alt Eins' }), await add({ name: 'Alt Zwei' }), await add({ name: 'Offen' })]
    for (const id of [old, kept]) w.db.update('hrApplicants', id, { stage: 'rejected', decided: addMonths(today(), -7) })
    await w.call('hr.consentApplicant', { clientId: client.id, id: kept, until: addMonths(today(), 6) })
    expect(eraseOldApplicants(w.db)).toBe(1)
    expect((await w.call('hr.applicants', { clientId: client.id })).list.map((a: { id: number }) => a.id)).toEqual(expect.arrayContaining([kept, open]))
    await expect(get(old)).rejects.toThrow('gibt es nicht')
    expect((await list()).log[0]).toMatchObject({ kind: 'applicant', approvedName: 'automatisch' })
  })
  test('hired: papers move into the personnel file', async () => {
    const id = await add({ name: 'Jara Beck' })
    const body = new FormData()
    body.append('file', new File([new TextEncoder().encode('%PDF-1.4 Lebenslauf')], 'lebenslauf.pdf'))
    expect((await w.fetch(`hr/applicant/${client.id}/${id}`, { method: 'POST', body })).status).toBe(200)
    const file = (await get(id)).files[0]
    expect(await (await w.fetch(`hr/applicant/${client.id}/${id}/${file.id}`)).text()).toContain('Lebenslauf')
    expect(w.db.value<string>('SELECT body FROM hrApplicantFiles WHERE id = ?', [file.id])).not.toContain('Lebenslauf')
    const joiner = await w.call('hr.inviteJoiner', { clientId: client.id, name: 'Jara Beck', email: null, applicantId: id, offer: { start: addDays(today(), 30), jobTitle: 'Tischlerin', salary: 300000 } })
    expect((await get(id)).stage).toBe('hired')
    await w.call('hr.revokeJoiner', { clientId: client.id, id: joiner.id })
    expect((await get(id)).stage).toBe('offer')
  })
})
