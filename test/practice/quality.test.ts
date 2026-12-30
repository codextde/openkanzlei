import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMonths, today } from '../../src/core/dates.ts'
import { blanksOf, checksFor, drawSample, standardChapters, standardRisks } from '../../src/core/practice/quality.ts'
import { standardProcedures } from '../../src/core/practice/procedures.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
const year = Number(today().slice(0, 4))

describe('our texts', () => {
  test('chapters, checks and procedures fit together', () => {
    const keys = standardChapters.map((c) => c.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(checksFor(true).filter((k) => !keys.includes(k.chapter))).toEqual([])
    expect(keys.filter((k) => !checksFor(true).some((c) => c.chapter === k))).toEqual([])
    expect(standardChapters.flatMap((c) => c.procedures).filter((p) => !standardProcedures.some((s) => s.key === p))).toEqual([])
    expect(checksFor(false).some((k) => k.chapter.startsWith('p-'))).toBe(false)
  })
  test('blanks are found', () => expect(blanksOf('Zuständig ist: [Name oder Stelle].')).toEqual(['[Name oder Stelle]']))
})
test('a small sample shows every person before anybody twice', () => {
  const orders = [1, 2, 3, 4, 5].map((id) => ({ id, userId: 1, kind: 'returns' })).concat([{ id: 6, userId: 2, kind: 'returns' }, { id: 7, userId: 1, kind: 'accounts' }])
  let n = 0
  const drawn = drawSample(orders, 3, () => ((n += 7) % 10) / 10)
  expect(new Set(drawn.map((o) => `${o.userId}${o.kind}`)).size).toBe(3)
  expect(drawSample(orders, 50).map((o) => o.id).sort()).toEqual([1, 2, 3, 4, 5, 6, 7])
})

let w: World
let me: number
let mia: Actor
beforeAll(async () => {
  w = await world()
  me = w.db.value<number>('SELECT id FROM users LIMIT 1')!
  mia = await person(w, { kind: 'staff', role: 'staff', allClients: true, name: 'Mia Klein', email: 'mia@test.example', perms: { kanzlei: 'write' } })
})

describe('manual', () => {
  const chapters = async (who: Pick<Actor, 'call'> = w) => (await who.call('practice.manual')).chapters as { key: string; part: string; current: { id: number; version: number } | null; draft: { id: number } | null; mine: boolean; unread: string[]; older: unknown[] }[]
  test('the management starts and approves, everybody confirms the reading', async () => {
    await expect(mia.call('practice.startManual', { audit: false })).rejects.toThrow('Kanzleileitung')
    expect((await w.call('practice.startManual', { audit: false })).added).toBe(standardChapters.filter((c) => c.group === 'office').length)
    const drafts = await chapters()
    expect((await chapters(mia)).every((c) => c.draft === null)).toBe(true)
    await w.call('practice.approveChapters', { ids: drafts.map((c) => c.draft!.id) })
    const [first] = await chapters(mia)
    expect(first).toMatchObject({ mine: true, unread: ['Mia Klein'], current: { version: 1 } })
    await mia.call('practice.confirmChapter', { ids: [first!.current!.id] })
    expect((await chapters())[0]).toMatchObject({ mine: false, unread: [] })
    expect((await w.fetch('practice/manual')).headers.get('content-type')).toBe('application/pdf')
  })
  test('a new version replaces the old one only when it is approved, and has to be read again', async () => {
    const [first] = await chapters()
    const text = { part: 'office', title: 'Ziele und Verantwortung', law: '', text: 'Neue Fassung mit neuen Regeln.', procedures: [] }
    const { id } = await w.call('practice.saveChapter', { id: first!.current!.id, ...text })
    expect(() => w.db.update('qmChapters', first!.current!.id, { text: 'heimlich' })).toThrow('freigegeben')
    await expect(w.call('practice.saveChapter', { id: first!.current!.id, ...text })).rejects.toThrow('schon einen Entwurf')
    expect((await chapters())[0]!.current!.version).toBe(1)
    await w.call('practice.approveChapters', { ids: [id] })
    expect((await chapters())[0]).toMatchObject({ current: { version: 2 }, unread: ['Mia Klein'] })
    expect((await chapters())[0]!.older).toHaveLength(1)
    await expect(mia.call('practice.confirmChapter', { ids: [first!.current!.id] })).rejects.toThrow('gilt nicht mehr')
  })
  test('the part on audits has blanks that must be filled in', async () => {
    await w.call('practice.startManual', { audit: true })
    const draft = (await chapters()).find((c) => c.key === 'p-fuehrung')!.draft!
    await expect(w.call('practice.approveChapters', { ids: [draft.id] })).rejects.toThrow('[Name]')
  })
})

test('risks for the quality of audits: examples first, then looked at every year', async () => {
  const { rows } = await w.call('practice.qualityRisks')
  expect(rows).toHaveLength(standardRisks.length)
  expect(rows.every((r: { chapter: string; next: string | null }) => r.next === null && standardChapters.some((c) => c.key === r.chapter && c.group === 'audit'))).toBe(true)
  const { chapter, objective, risk, response, note } = rows[0]
  const input = { id: rows[0].id, chapter, objective, risk, response, note, likelihood: 3, impact: 3 }
  await expect(mia.call('practice.saveQualityRisk', input)).rejects.toThrow('Kanzleileitung')
  await w.call('practice.saveQualityRisk', input)
  expect((await w.call('practice.qualityRisks')).rows[0]).toMatchObject({ level: 'high', next: addMonths(today(), 12) })
  await w.call('practice.retireQualityRisk', { id: rows[1].id })
  await w.call('practice.startManual', { audit: true })
  expect((await w.call('practice.qualityRisks')).rows).toHaveLength(standardRisks.length - 1)
})

describe('inspection', () => {
  const inspection = (id: number) => w.call('practice.inspection', { id })
  let id: number
  test('the sample leaves out what the inspector worked on', async () => {
    const client = testClient(w.db)
    const order = (title: string, userId: number, status = 'done') => w.db.insert('engagements', { clientId: client.id, year: year - 1, kind: 'returns', title, userId, status, createdAt: today() })
    const [own, helped, free] = [order('Eigener', mia.id), order('Mitgeholfen', me), order('Fremd', me)]
    order('Läuft noch', me, 'working')
    w.db.insert('workTimes', { userId: mia.id, date: today(), minutes: 5, clientId: client.id, engagementId: helped, activity: 'X', createdAt: today() })
    expect(own).toBeGreaterThan(0)
    id = (await w.call('practice.startInspection', { year, audit: true, inspectorId: mia.id, size: 10 })).id
    expect((await inspection(id)).orders.map((o: { id: number }) => o.id)).toEqual([free])
    await expect(w.call('practice.startInspection', { year, audit: false, inspectorId: me, size: 5 })).rejects.toThrow('läuft schon')
  })
  test('only the inspector and the management get at it', async () => {
    const ali = await person(w, { kind: 'staff', role: 'staff', allClients: true, name: 'Ali', email: 'ali@test.example', perms: { kanzlei: 'write' } })
    await expect(ali.call('practice.inspection', { id })).rejects.toThrow('durchführt')
    expect((await ali.fetch(`practice/inspections/${id}`)).status).toBe(403)
    expect((await mia.call('practice.inspection', { id })).checks).toHaveLength(checksFor(true).length)
  })
  test('finished only when every check is answered, with a measure for each finding', async () => {
    const { checks } = await inspection(id)
    const end = { id, summary: 'Die Kanzlei arbeitet nach dem Handbuch, bis auf eine Lücke.', violations: '', consequences: '', finish: true }
    await expect(mia.call('practice.saveInspection', end)).rejects.toThrow(`${checks.length} Prüfpunkte`)
    for (const k of checks) await mia.call('practice.saveCheck', { id: k.id, result: k === checks[0] ? 'finding' : 'ok', note: '' })
    await expect(mia.call('practice.saveInspection', end)).rejects.toThrow('fehlen Feststellung und Maßnahme')
    const due = addMonths(today(), 1)
    const finding = await mia.call('practice.saveFinding', { inspectionId: id, checkId: checks[0].id, level: 'flaw', title: 'Zwei Kapitel sind veraltet', cause: '', measure: 'Beide Kapitel überarbeiten', due, userId: me })
    await expect(mia.call('practice.saveCheck', { id: checks[0].id, result: 'ok', note: '' })).rejects.toThrow('zuerst diese löschen')
    await expect(mia.call('practice.saveInspection', end)).rejects.toThrow('§ 55b Abs. 3 WPO')
    await mia.call('practice.saveInspection', { ...end, violations: 'Keine.' })
    await expect(mia.call('practice.saveCheck', { id: checks[1].id, result: 'na', note: '' })).rejects.toThrow('abgeschlossen')
    expect(() => w.db.remove('qmInspections', id)).toThrow('erhalten')
    expect(w.db.one<object>('SELECT title, due FROM deadlines WHERE ref = ?', [`quality:inspection:${id}`])).toEqual({ title: `Nachschau ${year + 1}`, due: addMonths(today(), 12) })
    expect((await mia.fetch(`practice/inspections/${id}`)).headers.get('content-type')).toBe('application/pdf')

    // The measure is a task; whether it worked is judged after it is done.
    const task = () => w.db.value<number>('SELECT taskId FROM qmFindings WHERE id = ?', [finding.id])!
    await expect(w.call('practice.judgeFinding', { id: finding.id, effective: true, note: 'Beide sind neu' })).rejects.toThrow('noch nicht erledigt')
    w.db.update('firmTasks', task(), { status: 'done' })
    await expect(w.call('practice.judgeFinding', { id: finding.id, effective: false, note: 'Eines fehlt noch' })).rejects.toThrow('stattdessen')
    const before = task()
    await w.call('practice.judgeFinding', { id: finding.id, effective: false, note: 'Eines fehlt noch', measure: 'Kapitel gemeinsam schreiben' })
    expect(task()).not.toBe(before)
    expect((await w.call('practice.inspections')).measures).toMatchObject([{ id: finding.id, taskStatus: 'open' }])
    w.db.update('firmTasks', task(), { status: 'done' })
    await w.call('practice.judgeFinding', { id: finding.id, effective: true, note: 'Beide sind neu' })
    expect((await w.call('practice.inspections')).measures).toEqual([])
  })
})
