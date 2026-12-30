import { beforeAll, describe, expect, test } from 'bun:test'
import { type AssociationResult, associationReport } from '../../src/core/audit/association.ts'
import { opinionText } from '../../src/core/audit/opinion.ts'
import { positionOf, positions } from '../../src/core/audit/programme.ts'
import { type CooperativeFacts, cooperativeScope, foundationLaw, foundationRule, programmeOf, specialPositions } from '../../src/core/audit/special.ts'
import { entityOf } from '../../src/core/closing/entity.ts'
import type { Client, LegalForm } from '../../src/server/module.ts'
import { addFiscalYear, type FiscalYear, fiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

const eur = (n: number) => n * 100
const small: CooperativeFacts = { total: eur(300_000), revenue: eur(500_000), size: 'kleinst', further: false, loans: false, last: 'full' }

describe('Prüfung der Genossenschaft: Regeln', () => {
  test('jedes Jahr über 2 Mio. Bilanzsumme, mit Jahresabschluss über 1,5 Mio. und 3 Mio. Umsatz (§ 53 GenG)', () => {
    const scope = (total: number, revenue: number) => cooperativeScope({ ...small, size: 'klein', total: eur(total), revenue: eur(revenue) })
    expect(scope(2_000_000, 0)).toMatchObject({ yearly: false, accounts: false })
    expect(scope(2_000_000.01, 0)).toMatchObject({ yearly: true, accounts: false })
    expect(scope(1_500_000, 9_000_000).accounts).toBe(false)
    expect(scope(1_500_001, 3_000_000).accounts).toBe(false)
    expect(scope(1_500_001, 3_000_001)).toMatchObject({ yearly: false, accounts: true })
  })
  test('vereinfacht nur jede zweite Prüfung einer Kleinstgenossenschaft ohne Nachschüsse und Mitgliederdarlehen (§ 53a GenG)', () => {
    expect(cooperativeScope(small).simple).toBe(true)
    for (const change of [{ size: 'klein' }, { further: true }, { loans: true }, { last: 'none' }, { last: 'simple' }, { total: eur(2_100_000) }] as Partial<CooperativeFacts>[]) expect(cooperativeScope({ ...small, ...change }).simple).toBe(false)
  })
  test('Bestätigungsvermerk nur bei großen (§ 58 Abs. 2 GenG)', () => {
    expect((['kleinst', 'klein', 'mittel', 'gross'] as const).map((size) => cooperativeScope({ ...small, size }).opinion)).toEqual([false, false, false, true])
  })
  test('das Programm folgt dem Umfang', () => {
    const none = { cooperative: null, foundation: null, privateAssets: false }
    const keys = (scope: Partial<ReturnType<typeof cooperativeScope>> & { withAccounts: boolean }) => programmeOf(positions, { ...none, cooperative: { yearly: false, accounts: false, simple: false, opinion: false, ...scope } }, '2026-12-31').map((p) => p.key)
    expect(keys({ simple: true, withAccounts: false })).toEqual(['coopPapers', 'coopDoubts'])
    expect(keys({ withAccounts: false })).not.toContain('sales')
    expect(keys({ withAccounts: false })).toEqual(expect.arrayContaining(['coopPurpose', 'coopManagement', 'coopFacilities', 'coopAssets', 'coopReport']))
    expect(keys({ withAccounts: true })).toEqual(expect.arrayContaining(['sales', 'stock', 'coopManagement']))
    expect(programmeOf(positions, none, '2026-12-31')).toEqual(positions)
    for (const p of specialPositions) expect(positionOf(p.key)?.title).toBe(p.title)
  })

  const result: AssociationResult = { association: 'Prüfungsverband Süd e. V., Ulm', from: '2025-01-01', until: '2026-12-31', purpose: 'met', how: 'Sie kauft Saatgut gemeinsam ein und gibt es zum Einkaufspreis weiter.', management: 'good', managementText: '', facilities: 'good', facilitiesText: '', assets: 'good', assetsText: '', accounts: 'good', accountsText: '', doubts: false, doubtsText: '', place: 'Ulm' }
  const report = (change: Partial<AssociationResult>, scope: Partial<ReturnType<typeof cooperativeScope>> & { withAccounts?: boolean } = {}) => associationReport({ result: { ...result, ...change }, scope: { yearly: false, accounts: false, simple: false, opinion: false, withAccounts: false, ...scope }, client: 'Saatgut eG', city: 'Ulm', end: '2026-12-31', management: false, noBoard: false })
  const text = (r: ReturnType<typeof report>) => r.sections.flatMap((s) => [s.title, ...s.text]).join('\n')
  test('der Bericht nimmt immer Stellung zum Förderzweck (§ 58 Abs. 1 GenG)', () => {
    expect(text(report({}))).toContain('zulässigen Förderzweck verfolgt')
    expect(text(report({}))).toContain('gibt es zum Einkaufspreis weiter')
    expect(report({ how: '' }).missing).toEqual([expect.stringContaining('Förderzweck')])
    expect(text(report({}, { simple: true }))).toContain('zulässigen Förderzweck verfolgt')
    expect(text(report({ purpose: 'not', how: 'Sie verpachtet nur ihr Land.' }))).toContain('keinen zulässigen Förderzweck')
  })
  test('zum Jahresabschluss äußert sich der Bericht nur, wenn er geprüft wurde', () => {
    expect(text(report({}))).not.toContain('Jahresabschluss')
    expect(text(report({}, { accounts: true, withAccounts: true }))).toContain('Jahresabschluss zum 31.12.2026')
  })
  test('die vereinfachte Prüfung behauptet keine vollständige; Anhaltspunkte brauchen einen Text (§ 53a Abs. 1 GenG)', () => {
    const simple = report({}, { simple: true })
    expect(simple.title).toContain('vereinfachte Prüfung')
    expect(text(simple)).toContain('Durchsicht')
    expect(text(simple)).not.toContain('Die Geschäftsführung war ordnungsgemäß')
    expect(report({ doubts: true }, { simple: true }).missing).toHaveLength(1)
    expect(text(report({ doubts: true, doubtsText: 'Zwei Jahre ohne Generalversammlung.' }, { simple: true }))).toContain('Zwei Jahre ohne Generalversammlung.')
  })
  test('Beanstandungen brauchen einen Text und stehen auch im zusammengefassten Ergebnis (§ 59 Abs. 1 GenG)', () => {
    expect(report({ management: 'remarks' }).missing).toEqual([expect.stringContaining('Geschäftsführung')])
    expect(report({ management: 'remarks', managementText: 'Die Generalversammlung fand erst im September statt.' }).summary.join(' ')).toContain('erst im September')
  })
})

describe('Prüfung der Stiftung: Regeln', () => {
  test('16 Länder; Fristen nach dem Gesetzestext', () => {
    const months = Object.fromEntries(['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH'].map((s) => [s, foundationRule(s)!.months]))
    expect(months).toEqual({ BW: 6, BY: 9, BE: 6, BB: 6, HB: null, HH: 6, HE: 9, MV: 9, NI: 9, NW: null, RP: 9, SL: 6, SN: 6, ST: 12, SH: 8, TH: 9 })
    expect(foundationLaw(foundationRule('BW'))).toBe('§ 9 Abs. 4 StiftG BW')
    expect(foundationLaw(foundationRule('MV'))).toBeNull()
  })
  const steps = (state: string, end = '2026-12-31') => programmeOf(positions, { cooperative: null, foundation: { rule: foundationRule(state) }, privateAssets: false }, end).filter((p) => p.key.startsWith('stift')).flatMap((p) => p.steps).join('\n')
  test('der Tag der Vorlage steht im Programm', () => {
    expect(steps('BW')).toContain('bis 30.06.2027 vorlegen')
    expect(steps('BE')).toContain('bis 30.06.2027 vorlegen, mit Prüfungsbericht bis 31.10.2027')
    expect(steps('SH', '2026-06-30')).toContain('bis 28.02.2027 vorlegen')
    expect(steps('NW')).toContain('verlangt')
    expect(steps('SL')).toContain('aktuellen Text')
    expect(steps('XX')).toContain('Im Stiftungsgesetz des Landes nachsehen')
  })
  const base = { kind: 'unqualified' as const, client: 'Muster-Stiftung', city: 'Ulm', start: '2026-01-01', end: '2026-12-31', report: false, reason: '', concern: '', emphasis: '', exhausted: false }
  const accounts = { entity: entityOf({ legalForm: 'stiftung' as LegalForm }), notes: 'none' as const, management: false, managementDue: false, samples: false, goingConcern: false, optional: false, foundation: { law: '§ 9 Abs. 4 StiftG BW' } }
  test('das Urteil äußert sich zu Grundstockvermögen und Verwendung der Mittel, wo das Landesrecht es verlangt', () => {
    expect(opinionText({ ...base, accounts, foundation: null }).missing).toEqual([expect.stringContaining('§ 9 Abs. 4 StiftG BW')])
    const good = opinionText({ ...base, accounts, foundation: { capital: 'kept', use: 'met', reason: '' } })
    expect(good.missing).toEqual([])
    const words = good.sections.flatMap((s) => s.text).join(' ')
    expect(words).toContain('ist das Grundstockvermögen ungeschmälert erhalten') 
    expect(words).toContain('§ 9 Abs. 4 StiftG BW')
    expect(opinionText({ ...base, accounts, foundation: { capital: 'lost', use: 'met', reason: '' } }).missing).toHaveLength(1)
    expect(opinionText({ ...base, accounts: { ...accounts, foundation: { law: null } }, foundation: null }).missing).toEqual([])
    // Outside the order the text says nothing about it.
    const without = opinionText({ ...base, accounts, foundation: false })
    expect(without.missing).toEqual([])
    expect(without.sections.map((x) => x.title)).not.toContain('Grundstockvermögen und Verwendung der Mittel')
  })
})

describe('Besondere Prüfungen: Programm', () => {
  let w: World
  const client = (legalForm: LegalForm, name: string, state = 'BW'): [Client, FiscalYear] => {
    const c = testClient(w.db, { legalForm, name, state, city: 'Ulm', registerCourt: 'Ulm', registerNumber: 'GnR 17' })
    return [c, fiscalYears(w.db, c.id)[0]!]
  }
  const file = (c: Client, fy: FiscalYear) => w.call('audit.file', { clientId: c.id, fiscalYearId: fy.id })
  const keys = (f: { positions: { key: string }[] }) => f.positions.map((p) => p.key)
  beforeAll(async () => { w = await world() })

  test('kleine Genossenschaft: ohne Jahresabschluss, mit Bericht nach § 58 GenG statt Bestätigungsvermerk', async () => {
    const [c, fy] = client('eg', 'Saatgut eG')
    post(w.db, c.id, [{ date: '2026-05-01', amount: 50_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' }], { userId: 1 })
    const id = await w.call<number>('audit.startFile', { clientId: c.id, fiscalYearId: fy.id, purpose: 'statutory' })
    const first = await file(c, fy)
    expect(keys(first)).toEqual(expect.arrayContaining(['coopPurpose', 'coopManagement', 'coopReport']))
    expect(keys(first)).not.toContain('sales')
    expect(first.accounts).toBeNull()
    expect(first.cooperative).toMatchObject({ facts: { last: 'none' }, scope: { yearly: false, accounts: false, simple: false } })
    expect(first.open.some((o: string) => o.includes('Prüfungsurteil'))).toBe(false)
    expect(first.open.some((o: string) => o.includes('§ 58 GenG'))).toBe(true)
    expect(first.checklist.map((x: { key: string }) => x.key)).not.toContain('agree')

    // The audit before was a full one: this one may be simple. Nothing done so far, so the steps change.
    await w.call('audit.savePlan', { clientId: c.id, id, plan: { cooperative: { further: false, loans: false, last: 'full', withAccounts: false } } })
    expect(keys(await file(c, fy))).toEqual(['coopPapers', 'coopDoubts'])
    await w.call('audit.savePlan', { clientId: c.id, id, plan: { cooperative: { further: true, loans: false, last: 'full', withAccounts: true } } })
    expect(keys(await file(c, fy))).toEqual(expect.arrayContaining(['sales', 'cash', 'coopManagement']))
    expect((await file(c, fy)).accounts.optional).toBe(true)

    await w.call('audit.savePlan', { clientId: c.id, id, plan: { association: { association: 'Prüfungsverband Süd e. V., Ulm', from: '2026-01-01', until: '2026-12-31', purpose: 'met', how: 'Gemeinsamer Einkauf von Saatgut.', management: 'good', managementText: '', facilities: 'good', facilitiesText: '', assets: 'good', assetsText: '', accounts: 'good', accountsText: '', doubts: false, doubtsText: '', place: 'Ulm' } } })
    const after = await file(c, fy)
    expect(after.open.some((o: string) => o.includes('§ 58 GenG'))).toBe(false)
    const pdf = await w.fetch(`audit/${c.id}/association/${id}`)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
  })

  test('was schon bearbeitet ist, bleibt beim Wechsel des Umfangs stehen; zweimal ändern verdoppelt nichts', async () => {
    const [c, fy] = client('eg', 'Wohnen eG')
    const id = await w.call<number>('audit.startFile', { clientId: c.id, fiscalYearId: fy.id, purpose: 'statutory' })
    const step = (await file(c, fy)).positions.find((p: { key: string }) => p.key === 'coopAssets').steps[0]
    await w.call('audit.saveStep', { clientId: c.id, id: step.id, state: 'done', note: 'Drei Jahre verglichen' })
    const simple = { further: false, loans: false, last: 'full', withAccounts: false }
    for (let i = 0; i < 2; i++) await w.call('audit.savePlan', { clientId: c.id, id, plan: { cooperative: simple } })
    const view = await file(c, fy)
    expect(keys(view).sort()).toEqual(['coopAssets', 'coopDoubts', 'coopPapers'])
    expect(view.positions.find((p: { key: string }) => p.key === 'coopAssets').steps).toHaveLength(1)
    expect(view.positions.find((p: { key: string }) => p.key === 'coopPapers').steps).toHaveLength(7)
  })

  test('zieht die Stiftung in ein anderes Land, gilt dessen Frist', async () => {
    const [c, fy] = client('stiftung', 'Wander-Stiftung', 'BW')
    const id = await w.call<number>('audit.startFile', { clientId: c.id, fiscalYearId: fy.id, purpose: 'voluntary' })
    w.db.update('clients', c.id, { state: 'SH' })
    expect((await file(c, fy)).stale).toBe(true)
    await w.call('audit.savePlan', { clientId: c.id, id, plan: { purpose: 'voluntary' } })
    const view = await file(c, fy)
    expect(view.stale).toBe(false)
    const steps = view.positions.find((p: { key: string }) => p.key === 'stiftReport').steps.map((s: { text: string }) => s.text).join(' ')
    expect(steps).toContain('31.08.2027')
    expect(steps).not.toContain('30.06.2027')
  })

  test('Stiftung: Bereiche nach Landesrecht bei einer Prüfung, nicht bei der Plausibilitätsbeurteilung', async () => {
    const [c, fy] = client('stiftung', 'Muster-Stiftung', 'BY')
    const id = await w.call<number>('audit.startFile', { clientId: c.id, fiscalYearId: fy.id, purpose: 'plausibility' })
    expect(keys(await file(c, fy))).not.toContain('stiftCapital')
    await w.call('audit.savePlan', { clientId: c.id, id, plan: { purpose: 'voluntary' } })
    const view = await file(c, fy)
    expect(keys(view)).toEqual(expect.arrayContaining(['stiftCapital', 'stiftUse', 'stiftReport']))
    expect(view.foundation).toMatchObject({ act: 'BayStG', months: 9 })
    await w.call('audit.saveOpinion', { clientId: c.id, id, opinion: { kind: 'unqualified', report: false, reason: '', concern: '', emphasis: '', place: 'Ulm', foundation: { capital: 'kept', use: 'met', reason: '' } } })
    expect((await file(c, fy)).opinion.text.sections.map((s: { title: string }) => s.title)).toContain('Grundstockvermögen und Verwendung der Mittel')
  })
  test('abgeschlossen liegt der Bericht nach § 58 GenG bei den Dokumenten; die nächste Prüfung kennt die letzte', async () => {
    const [c, fy] = client('eg', 'Energie eG')
    const id = await w.call<number>('audit.startFile', { clientId: c.id, fiscalYearId: fy.id, purpose: 'statutory' })
    const result = { association: 'Prüfungsverband Süd e. V., Ulm', from: '2026-01-01', until: '2026-12-31', purpose: 'met', how: 'Strom vom eigenen Dach.', management: 'good', managementText: '', facilities: 'good', facilitiesText: '', assets: 'good', assetsText: '', accounts: 'good', accountsText: '', doubts: false, doubtsText: '', place: 'Ulm' }
    await w.call('audit.savePlan', { clientId: c.id, id, plan: { association: result, conclusion: 'Keine Beanstandung.' } })
    await expect(w.call('audit.savePlan', { clientId: c.id, id, plan: { association: { ...result, until: '2025-12-31' } } })).rejects.toThrow('Zeitraum')
    const view = await file(c, fy)
    for (const s of view.positions.flatMap((p: { steps: { id: number }[] }) => p.steps)) await w.call('audit.saveStep', { clientId: c.id, id: s.id, state: 'done' })
    await w.call('audit.signAll', { clientId: c.id, fileId: id, role: 'preparer' })
    for (const x of view.checklist) await w.call('audit.tick', { clientId: c.id, id, key: x.key, done: true })
    expect((await file(c, fy)).open).toEqual([])
    await w.call('audit.finishFile', { clientId: c.id, id })
    const names = w.db.all<{ title: string }>("SELECT title FROM documents WHERE clientId = ? AND source = 'audit'", [c.id]).map((d) => d.title)
    expect(names).toEqual(expect.arrayContaining([expect.stringContaining('Bericht nach § 58 GenG')]))
    expect(names.some((n) => n.includes('Prüfungsurteil'))).toBe(false)

    const next = fiscalYear(w.db, c.id, addFiscalYear(w.db, c.id, '2027-01-01'))
    await w.call('audit.startFile', { clientId: c.id, fiscalYearId: next.id, purpose: 'statutory' })
    const after = await file(c, next)
    expect(after.cooperative).toMatchObject({ facts: { last: 'full' }, scope: { simple: true }, result: { association: result.association, from: '2026-01-01' } })
    expect(keys(after)).toEqual(['coopPapers', 'coopDoubts'])
    expect(after.checklist.map((x: { key: string }) => x.key)).toEqual(['independent', 'review'])
  })

  test('wächst die Genossenschaft während der Prüfung über die Grenze, meldet die Akte das Programm als veraltet', async () => {
    const [c, fy] = client('eg', 'Molkerei eG')
    const id = await w.call<number>('audit.startFile', { clientId: c.id, fiscalYearId: fy.id, purpose: 'statutory' })
    expect((await file(c, fy)).stale).toBe(false)
    post(w.db, c.id, [{ date: '2026-05-01', amount: 4_000_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' }], { userId: 1 })
    const view = await file(c, fy)
    expect(view.cooperative.scope).toMatchObject({ yearly: true, accounts: true })
    expect(view.open.some((o: string) => o.includes('Programm passt nicht mehr'))).toBe(true)
    const { facts } = view.cooperative
    await w.call('audit.savePlan', { clientId: c.id, id, plan: { cooperative: facts } })
    expect((await file(c, fy)).stale).toBe(false)
    expect(keys(await file(c, fy))).toContain('sales')
  })
})
