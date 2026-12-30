import { beforeEach, describe, expect, test } from 'bun:test'
import { type Client } from '../../src/server/module.ts'
import { addFiscalYear, type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { accountsDocument } from '../../src/server/modules/closing/document.ts'
import { depositDeclaration } from '../../src/server/modules/closing/disclosure.ts'
import { sizeOf } from '../../src/server/modules/closing/workbench.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let c: Client
let fy: FiscalYear
const key = () => ({ clientId: c.id, fiscalYearId: fy.id })
const call = (name: string, input: object = {}) => w.call(`closing.${name}`, { ...key(), ...input })
/** Everything the printed accounts say. */
const printed = () => JSON.stringify(accountsDocument(w.db, c, fy, { draft: false }).content)
const step = async (id: string, status = 'done') => {
  const { steps } = await call('overview')
  await call('setStep', { id: steps.find((s: any) => s.key === id).id, status })
}
const final = (kind = 'accounts') => call('createVersion', { kind, draft: false, note: null })
const settings = (more: object) => call('saveReport', { method: 'gkv', gross: false, full: false, assurance: 'without', parts: {}, ...more })

beforeEach(async () => {
  w = await world()
  setSetting(w.db, 'firm', { name: 'Testkanzlei', owner: 'Test Admin', city: 'Ulm' })
  c = testClient(w.db, { name: 'Muster GmbH', city: 'Ulm', registerCourt: 'Ulm', registerNumber: 'HRB 1', taxNumber: '88/001/00001', taxOffice: '2888', industry: 'Handel', fiscalYearStart: '2025-01-01' })
  fy = fiscalYears(w.db, c.id)[0]!
  post(w.db, c.id, [
    { date: '2025-01-01', amount: 25_000_00, side: 'S', account: '1200', contra: '0800', phase: 'open' },
    { date: '2025-05-01', amount: 50_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' },
  ], { userId: 1 })
})

describe('Vollständigkeitserklärung', () => {
  test('ohne unterschriebene Erklärung sagt der Bericht nichts über sie, mit ihr nennt er Tag und Namen', async () => {
    expect(printed()).not.toContain('schriftlich')
    expect((await call('report')).unproven.map((u: any) => u.key)).toContain('declaration')
    // A ticked step is no signature.
    await step('ja.besprechung')
    expect(printed()).not.toContain('schriftlich')
    await call('saveDeclaration', { declaration: { signedOn: '2026-03-12', signedBy: 'Paula Muster', documentId: null } })
    expect(printed()).toContain('Paula Muster hat am 12.03.2026 schriftlich erklärt, dass die Unterlagen und Auskünfte vollständig sind.')
    expect((await call('report')).unproven.map((u: any) => u.key)).not.toContain('declaration')
    await call('saveDeclaration', { declaration: null })
    expect(printed()).not.toContain('schriftlich')
  })
  test('eine Unterschrift vor dem Stichtag, in der Zukunft oder ohne Namen zählt nicht, fremde Dokumente auch nicht', async () => {
    const save = (more: object) => call('saveDeclaration', { declaration: { signedOn: '2026-03-12', signedBy: 'Paula Muster', documentId: null, ...more } })
    await expect(save({ signedOn: '2025-12-30' })).rejects.toThrow('nach dem Stichtag')
    await expect(save({ signedOn: '2999-01-01' })).rejects.toThrow('Zukunft')
    await expect(save({ signedBy: ' ' })).rejects.toThrow('unterschrieben')
    const other = testClient(w.db)
    const { documentId } = await w.call('closing.createVersion', { clientId: other.id, fiscalYearId: fiscalYears(w.db, other.id)[0]!.id, kind: 'declaration', draft: false, note: null })
    await expect(save({ documentId })).rejects.toThrow('gibt es nicht')
  })
})

describe('Erstellungsbericht: jeder Satz über den Fall hat eine Grundlage', () => {
  test('Auftrag, Inventar und Kontoauszüge erscheinen erst, wenn der Schritt erledigt ist', async () => {
    expect(printed()).not.toContain('hat uns beauftragt')
    expect(printed()).not.toContain('Kontoauszüge')
    expect(printed()).not.toContain('das Inventar')
    expect(printed()).toContain('Grundlage der Erstellung ist die von uns geführte Buchführung.')
    await step('ja.auftrag')
    await step('ja.bank')
    expect(printed()).toContain('hat uns beauftragt')
    expect(printed()).toContain('von uns geführte Buchführung, dazu die Kontoauszüge zum Stichtag.')
  })
  test('hat der Mandant selbst gebucht, steht das da; ist es nicht festgehalten, fehlt die Angabe', async () => {
    w.db.run("INSERT INTO users (id, email, name, kind, role, perms, passwordHash, createdAt) VALUES (77, 'm@test.example', 'M', 'client', 'client', '{}', '', '2026-01-01')")
    w.db.run('UPDATE entries SET createdBy = 77')
    expect(printed()).toContain('vom Unternehmen geführte Buchführung')
    w.db.run('UPDATE entries SET createdBy = NULL')
    await expect(final()).rejects.toThrow('Herkunft der Buchführung')
  })
  test('Vorbehalt der Nachprüfung nur aus eingetragenen Bescheiden (§ 164 AO)', () => {
    expect(printed()).not.toContain('Vorbehalt der Nachprüfung')
    w.db.insert('taxAssessments', { clientId: c.id, kind: 'kst', year: 2024, date: '2025-08-01', delivered: '2025-08-05', objectionEnd: '2025-09-05', reserved: 1, createdAt: '2025-08-05' })
    expect(printed()).toContain('Unter dem Vorbehalt der Nachprüfung stehen: Körperschaftsteuer 2024.')
  })
  test('ist das Jahr in Prüfung, steht nicht da, dass keine Prüfung beauftragt war', async () => {
    expect(printed()).toContain('Eine Prüfung nach §§ 316 ff. HGB war nicht Gegenstand des Auftrags.')
    await w.call('audit.startFile', { ...key(), purpose: 'voluntary' })
    expect(printed()).not.toContain('war nicht Gegenstand')
  })
})

describe('Bescheinigung: endgültig nur, was die Arbeitsschritte tragen', () => {
  test('ohne Beurteilungen genügt der geklärte Auftrag', async () => {
    await expect(final()).rejects.toThrow('Auftrag und Umfang klären')
    await call('createVersion', { kind: 'accounts', draft: true, note: null })
    await step('ja.auftrag')
    expect((await final()).documentId).toBeGreaterThan(0)
  })
  test('mit Plausibilitätsbeurteilungen braucht Vorjahresvergleich und geklärte Punkte', async () => {
    await settings({ assurance: 'plausibility' })
    await step('ja.auftrag')
    await expect(final()).rejects.toThrow('Vorjahresvergleich')
    await step('ja.guv_vergleich')
    await step('ja.rohgewinn', 'none')
    const point = await call('savePoint', { position: null, title: 'Kassenbericht fehlt', userId: null })
    await expect(final()).rejects.toThrow('1 offener Punkt')
    await call('closePoint', { id: point, answer: null, done: true })
    await final()
  })
  test('mit umfassenden Beurteilungen darf kein Schritt der Erstellung offen sein', async () => {
    await settings({ assurance: 'comprehensive' })
    await step('ja.auftrag')
    await call('saveAnswers', { values: { beurteilungshandlungen: 'Saldenbestätigungen, Teilnahme an der Inventur' } })
    await expect(final()).rejects.toThrow('Arbeitsschritte sind offen')
    w.db.run("UPDATE closingSteps SET status = 'done' WHERE key NOT IN ('ja.besprechung', 'ja.feststellung', 'ja.ebilanz', 'ja.offenlegung', 'ja.archiv')")
    await final()
  })
  test('nennt nur die Bestandteile dieses Abschlusses', async () => {
    await settings({ assurance: 'without' })
    expect(printed()).toContain('bestehend aus Bilanz und Gewinn- und Verlustrechnung, erstellt')
    await settings({ assurance: 'without', parts: { anhang: true } })
    expect(printed()).toContain('bestehend aus Bilanz, Gewinn- und Verlustrechnung und Anhang, erstellt')
    expect(printed()).not.toContain('verzichtet auf einen Anhang')
  })
})

describe('Anhang: verneinende Sätze brauchen eine Antwort für dieses Jahr', () => {
  const notes = () => settings({ assurance: 'none', parts: { anhang: true, bericht: false } })
  test('Haftung, Nachtrag und Methoden (§ 251, § 285 Nr. 33, § 284 Abs. 2 HGB)', async () => {
    await notes()
    expect(printed()).not.toContain('Haftungsverhältnisse im Sinne des § 251 HGB bestanden')
    expect((await call('report')).gaps.join()).toContain('Bestehen Bürgschaften')
    await expect(final()).rejects.toThrow('Bestehen Bürgschaften')
    await call('saveAnswers', { flags: { haftungsverhaeltnisse: false } })
    expect(printed()).toContain('Haftungsverhältnisse im Sinne des § 251 HGB bestanden am Abschlussstichtag nicht.')
  })
  test('im ersten Jahr gibt es keine Methoden des Vorjahres', async () => {
    await notes()
    await call('saveAnswers', { flags: { methodenaenderung: false } })
    expect(printed()).not.toContain('Bewertungsmethoden des Vorjahres')
  })
  test('das neue Jahr übernimmt Dauerhaftes, aber keine Beträge, Ereignisse und Verneinungen', async () => {
    await notes()
    await call('saveAnswers', { flags: { haftungsverhaeltnisse: false, nachtragsereignis: false, nutzungsdauern_angeben: true }, values: { bezuege_gf: '96.000,00', nd_maschinen: '8', geschaeftsverlauf: 'gut' } })
    addFiscalYear(w.db, c.id, '2026-01-01')
    const next = fiscalYears(w.db, c.id)[0]!
    const { questions, values } = await w.call('closing.notes', { clientId: c.id, fiscalYearId: next.id, kind: 'anhang' })
    const answer = (name: string) => questions.find((q: any) => q.key === name)?.value
    expect([answer('haftungsverhaeltnisse'), answer('nutzungsdauern_angeben')]).toEqual([null, true])
    expect(values.find((v: any) => v.name === 'bezuege_gf')?.own ?? null).toBeNull()
  })
})

test('Lagebericht: die Zahlungsfähigkeit bestätigt niemand ungefragt (§ 289 HGB)', async () => {
  const { sections, missing } = await call('notes', { kind: 'lage' })
  expect(JSON.stringify(sections)).not.toContain('jederzeit leisten')
  expect(missing.map((m: any) => m.name)).toContain('zahlungsfaehigkeit')
})

test('Hinterlegung: die Erklärung nennt das Vorjahr nur, wenn es eines gibt (§ 326 Abs. 2, § 267a HGB)', () => {
  const view = sizeOf(w.db, c, fy)!
  expect(depositDeclaration(c, fy, view)).not.toContain('davor')
  expect(depositDeclaration(c, fy, view)).toContain('ersten Abschlussstichtag')
})
