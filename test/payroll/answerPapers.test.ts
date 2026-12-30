/** Papers that come with answers: whom they are for, and that they do not pile up in the database. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { AnswerFile } from '../../src/core/payroll/svAnswers.ts'
import { importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { person as user } from '../admin/actors.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeEach(async () => void (w = await world()))
const make = () => {
  const p = person(w.db, { settings: { companyNumber: '12345671', since: '2026-01' } })
  const clientId = p.client.id
  const call = <T = any>(proc: string, input: object = {}) => w.call<T>(`payroll.${proc}`, { clientId, ...input })
  const upload = async (text: string) => {
    const body = new FormData()
    body.set('file', new File([text], 'x'))
    const r = await w.fetch(`payroll/${clientId}/import/answers`, { method: 'POST', body })
    const result = (await r.json()) as { added: number; known: number; error?: string }
    if (!r.ok) throw new Error(result.error)
    return result
  }
  const row = () => w.db.one<{ data: string; papers: string | null }>('SELECT data, papers FROM payAnswers WHERE clientId = ? ORDER BY id DESC', [clientId])!
  return { ...p, clientId, call, upload, row }
}
const pdf = (size = 0) => Buffer.concat([Buffer.from('%PDF-1.4 fein'), Buffer.alloc(size, 'a')]).toString('base64')
const clearance = (id: string, ...papers: string[]) => `<?xml version="1.0" encoding="ISO-8859-1"?><SVTOAG><Kopf><Verfahrensmerkmal>AUB</Verfahrensmerkmal><Absendernummer>64672791</Absendernummer><Empfaengernummer>12345671</Empfaengernummer><Datum_Erstellung>2026-05-11T09:30:27</Datum_Erstellung></Kopf><UB_KK><Datensatz_ID>${id}</Datensatz_ID><Betriebsnummer_Verursacher>12345671</Betriebsnummer_Verursacher>${papers.map((p) => `<Bescheinigung>${p}</Bescheinigung>`).join('')}</UB_KK></SVTOAG>`
const audit: AnswerFile = {
  mark: 'EBP', sender: '66667777', receiver: '', accepted: [], other: 0, breaches: [],
  answers: [{ key: 'audit:paper:x', reference: null, company: null, mark: null, sender: '66667777', created: null, person: { number: null, svNumber: null, firstName: null, lastName: null, birthDate: null }, data: { kind: 'audit', books: false, result: 'paper', file: null, code: null, text: '', errors: [], changes: [], paper: pdf() } }],
}

describe('Das Ergebnis der Betriebsprüfung', () => {
  test('sieht, wer Löhne sehen darf, nicht wer Steuern sehen darf', async () => {
    const p = make()
    importAnswers(w.db, p.client, audit, 1, { certain: true })
    const [a] = await p.call('answers')
    await p.call('decideAnswer', { id: a.id, option: 'paper' })
    const id = w.db.value<number>('SELECT id FROM documents WHERE clientId = ?', [p.clientId])
    const may = async (email: string, perms: object) => (await (await user(w, { email, kind: 'staff', role: 'staff', allClients: true, perms: { belege: 'read', ...perms } as never })).fetch(`files/${p.clientId}/${id}`)).status
    expect([await may('steuer@x.example', { steuern: 'read' }), await may('lohn@x.example', { lohn: 'read' })]).toEqual([404, 200])
  })
})

describe('Dokumente in Rückmeldungen', () => {
  test('liegen neben der Rückmeldung, die Liste kennt nur ihre Zahl', async () => {
    const p = make()
    await p.upload(clearance('a', pdf(), pdf(10), btoa('kein PDF')))
    expect(p.row().data).not.toContain('JVBERi0')
    expect(JSON.parse(p.row().papers!)).toHaveLength(2)
    const [a] = await p.call('answers')
    expect(a.facts).toContainEqual(['Dokumente', '2'])
    await p.call('decideAnswer', { id: a.id, option: 'paper' })
    expect(w.db.all<{ size: number }>('SELECT size FROM documents WHERE clientId = ? ORDER BY id', [p.clientId]).map((d) => d.size)).toEqual([13, 23])
    expect(p.row().papers).toBeNull()
    expect((await p.call('answers'))[0].hint).toBe('Das Dokument liegt bei den Unterlagen des Mandanten.')
  })
  test('„Erledigt“ löscht sie, und dieselbe Datei bringt sie nicht wieder', async () => {
    const p = make()
    await p.upload(clearance('a', pdf()))
    const [a] = await p.call('answers')
    await p.call('decideAnswer', { id: a.id, option: null })
    expect(p.row().papers).toBeNull()
    expect((await p.call('answers'))[0].hint).toBe('Das Dokument wurde nicht abgelegt.')
    expect(await p.upload(clearance('a', pdf()))).toMatchObject({ added: 0, known: 1 })
    expect(p.row().papers).toBeNull()
  })
  test('ein Mandant kann damit nicht die Datenbank füllen', async () => {
    const p = make()
    for (const id of ['a', 'b', 'c']) await p.upload(clearance(id, pdf(12_000_000)))
    await expect(p.upload(clearance('d', pdf(12_000_000)))).rejects.toThrow('Bitte zuerst die offenen Rückmeldungen')
    const [a] = await p.call('answers')
    await p.call('decideAnswer', { id: a.id, option: null })
    await p.upload(clearance('d', pdf(12_000_000)))
  })
  test('aus der Zeit davor ziehen sie um', async () => {
    const { payrollSchema } = await import('../../src/server/modules/payroll/schema.ts')
    const p = make()
    const old = (key: string, state: string, data: object) => w.db.insert('payAnswers', { clientId: p.clientId, key, kind: (data as { kind: string }).kind, state, createdAt: '2026-12-01', data: JSON.stringify({ created: '2026-12-01', sender: '1', person: audit.answers[0]!.person, ...data }) })
    old('1', 'open', { kind: 'clearance', result: 'paper', reason: null, withdrawn: false, papers: [pdf()] })
    old('2', 'noted', { kind: 'clearance', result: 'paper', reason: null, withdrawn: false, papers: [pdf()] })
    old('3', 'open', audit.answers[0]!.data)
    w.db.insert('payAnswers', { clientId: p.clientId, key: '4', kind: 'clearance', createdAt: '2026-12-01', data: '{kaputt' })
    w.db.raw.run(payrollSchema.find((s) => s.includes('ADD COLUMN papers'))!.replace(/ALTER TABLE payAnswers ADD COLUMN papers TEXT;/, ''))
    const rows = w.db.all<{ data: string; papers: string | null }>('SELECT data, papers FROM payAnswers WHERE clientId = ? ORDER BY key', [p.clientId])
    expect(rows.map((r) => r.papers)).toEqual([JSON.stringify([pdf()]), null, JSON.stringify([pdf()]), null])
    expect(rows.some((r) => r.data.includes('JVBERi0'))).toBe(false)
    const views = await p.call('answers')
    expect(views.map((v: { options: unknown[] }) => v.options.length).sort()).toEqual([0, 0, 1, 1])
  })
  test('als Text gespeicherte Listen (0.3.0 unter Linux) werden wieder lesbar', async () => {
    const { payrollSchema } = await import('../../src/server/modules/payroll/schema.ts')
    const p = make()
    await p.upload(clearance('a', pdf()))
    w.db.run("UPDATE payAnswers SET data = json_set(data, '$.papers', '[\"\"]') WHERE clientId = ?", [p.clientId])
    expect((await p.call('answers'))[0].options).toEqual([])
    w.db.raw.run(payrollSchema.find((s) => s.includes("json_type(data, '$.papers') = 'text'"))!)
    expect((await p.call('answers'))[0].options).toHaveLength(1)
  })
})
