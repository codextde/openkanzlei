import { beforeAll, describe, expect, test } from 'bun:test'
import { opinionText } from '../../src/core/audit/opinion.ts'
import { legalFormKeys, peopleOf } from '../../src/core/closing/entity.ts'
import { noteBlocks, noteFlags, placeholders } from '../../src/core/closing/notes.ts'
import { reportBlocks } from '../../src/core/closing/reportText.ts'
import { type Client, type LegalForm } from '../../src/server/module.ts'
import { auditedAccounts } from '../../src/server/modules/audit/opinion.ts'
import { type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { disclosureView, publicationXhtml } from '../../src/server/modules/closing/disclosure.ts'
import { accountsDocument, noteContent } from '../../src/server/modules/closing/document.ts'
import { helperKeys, helpers, helperView } from '../../src/server/modules/closing/helpers/index.ts'
import { saveWorkInput } from '../../src/server/modules/closing/helpers/frame.ts'
import { partNames } from '../../src/server/modules/closing/reportParts.ts'
import { saveShareholder } from '../../src/server/modules/closing/shareholders.ts'
import { gapsOf } from '../../src/server/modules/closing/versions.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { flatten, hgbStatement } from '../../src/server/modules/reports/service.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { distributionTax } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

const persons: LegalForm[] = ['gbr', 'ohg', 'kg', 'gmbh_co_kg', 'partg']
const companies: LegalForm[] = ['gmbh', 'ug', 'ag']
const sized: LegalForm[] = [...companies, 'gmbh_co_kg', 'eg']
const sole: LegalForm[] = ['einzelunternehmen', 'freiberufler', 'privat']
const boards: LegalForm[] = ['ag', 'eg', 'verein', 'stiftung']

/** Words that belong to certain legal forms only; written down by hand from the acts, not taken from the program. */
const words: [RegExp, LegalForm[]][] = [
  [/\bGesellschaft\b/, [...companies, 'gmbh_co_kg', 'ohg', 'kg', 'gbr']],
  [/\bGesellschafter/, ['gmbh', 'ug', 'gmbh_co_kg', 'ohg', 'kg', 'gbr']],
  [/[Kk]apitalgesellschaft/, [...companies, 'gmbh_co_kg']],
  [/\bGenossenschaft|[Kk]leinstgenossenschaft/, ['eg']],
  [/\bStiftung/, ['stiftung']],
  [/\bVerein(s|e|en|s\w+)?\b/, ['verein']],
  [/\b(der|dem|den|des|vom|zum|im) Betriebs?\b|Betrieb gewerblicher Art|\bTräger/, ['bga']],
  [/Körperschaft(?![-\w])/, ['kommune']],
  [/\bPartner/, ['partg']],
  [/\bInhaber/, sole],
  [/Stammkapital/, ['gmbh', 'ug']],
  [/Grundkapital|\bAktie|\bAktionär|Hauptversammlung|AktG/, ['ag']],
  [/Geschäftsguthaben|Generalversammlung|Prüfungsverband|GenG\b|Haftsummen der Mitglieder/, ['eg']],
  [/Mitgliederversammlung/, ['verein']],
  [/Gezeichnetes Kapital/, companies],
  [/Kapitalanteil/, persons],
  [/Kommandit/, ['kg', 'gmbh_co_kg']],
  [/Handelsregister/, [...companies, 'gmbh_co_kg', 'ohg', 'kg', 'einzelunternehmen']],
  [/Geschäftsführung/, ['gmbh', 'ug', 'gmbh_co_kg']],
  [/\bVorstand/, boards],
  [/\bAufsichtsrat/, ['ag', 'eg', 'gmbh', 'ug', 'gmbh_co_kg']],
  [/\b[Aa]ls Inhaber/, sole],
  [/GmbHG|GmbH-Gesetz/, ['gmbh', 'ug']],
  [/Gewinnrücklage/, [...companies, 'gmbh_co_kg']],
  [/§§? 26[4-7]|§§? 32[5-7]|Größenklasse|Unternehmensregister/, sized],
]
/** What names another form although it is right: rules made for one form that apply to another. */
const quoted: [LegalForm[], RegExp][] = [
  [['gmbh_co_kg'], /Kapitalgesellschaften/g],
  // Why nothing has to be disclosed.
  [['ohg', 'kg', 'einzelunternehmen'], /\(§§ 264a, 325 HGB\)/g],
  // The tax law calls them so (§ 1 Abs. 1 KStG, § 51 AO).
  [['verein', 'stiftung'], /Ist die Körperschaft gemeinnützig/g],
]

interface Case { client: Client; fy: FiscalYear; short: string; long: string; asked: string }
const cases = new Map<LegalForm, Case>()
let w: World

/** Every text in the tree, whatever its key. */
const texts = (value: unknown): string => (typeof value === 'string' ? value : Array.isArray(value) ? value.map(texts).join('\n') : value && typeof value === 'object' ? Object.values(value).map(texts).join('\n') : '')
const opinions = (c: Client, fy: FiscalYear) => {
  const accounts = auditedAccounts(w.db, c, fy, 'statutory', { samples: true, goingConcern: true })!
  const base = { accounts, client: c.name, city: 'Ulm', start: fy.start, end: fy.end, report: true, concern: 'Risiko.', emphasis: 'Hinweis.', exhausted: true }
  return (['unqualified', 'qualified', 'adverse', 'disclaimer'] as const).map((kind) => opinionText({ ...base, kind, reason: kind === 'unqualified' ? '' : 'Grund.' }))
}

async function build(legalForm: LegalForm): Promise<Case> {
  const registered = [...sized, 'ohg', 'kg', 'partg'].includes(legalForm)
  const client = testClient(w.db, {
    legalForm, name: `Nordlicht ${legalFormKeys.indexOf(legalForm) + 1}`, chart: 'skr03', profitMethod: 'bilanz', street: 'Weg 1', zip: '89073', city: 'Ulm', taxNumber: '88/001/00001', taxOffice: '2888', industry: 'Beratung', fiscalYearStart: '2025-01-01',
    registerCourt: registered ? 'Ulm' : null, registerNumber: registered ? 'Nr. 17' : null,
  })
  const fy = fiscalYears(w.db, client.id)[0]!
  const capital = legalForm === 'eg' ? '0810' : legalForm === 'kg' || legalForm === 'gmbh_co_kg' ? '0900' : [...persons, ...sole, 'kommune'].includes(legalForm) ? '0880' : '0800'
  post(w.db, client.id, [
    { date: '2025-01-01', amount: 30_000_00, side: 'S', account: '1200', contra: capital, phase: 'open' },
    { date: '2025-05-01', amount: 50_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' },
    { date: '2025-06-01', amount: 20_000_00, side: 'S', account: '0420', contra: '1200' },
    { date: '2025-12-31', amount: 4_000_00, side: 'S', account: '4957', contra: '0977' },
    { date: '2025-12-31', amount: 1_000_00, side: 'S', account: '4980', contra: '1700' },
  ], { userId: 1 })
  const none = { number: null, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null }
  saveShareholder(w.db, client, { ...none, name: 'Linde', firstName: 'Paula', role: 'unlimited', person: 'natural', manager: true, numerator: 1, denominator: 1 })
  const key = { clientId: client.id, fiscalYearId: fy.id }
  const everything = () => [
    texts(accountsDocument(w.db, client, fy, { draft: true })), texts(opinions(client, fy)), texts(disclosureView(w.db, client, fy)), sized.includes(legalForm) ? publicationXhtml(w.db, client, fy).replace(/<style>.*<\/style>/s, '') : '',
  ].join('\n')
  // What the helpers of the closing say, with a decision about the profit where there is one.
  const helped = () => {
    const applicable = helperKeys.filter((key) => helpers[key].applies(client))
    if (applicable.includes('appropriation')) saveWorkInput(w.db, fy, 'appropriation', { toReserve: 1_000_00, distributions: [{ date: '2025-06-30', amount: 1_000_00, kind: 'previous' }] }, null)
    // Names of accounts come from the chart.
    const views = applicable.map((key) => helperView(w.db, client, fy, key)).map((v) => [v.title, v.law, v.steps, v.notes, v.missing, v.drafts.map((d) => d.text)])
    return texts([views, peopleOf(legalForm)])
  }
  const asked = async () => {
    const kinds = await Promise.all(['anhang', 'bericht', 'lage', 'erklaerung', 'bescheinigung', 'unterBilanz'].map((kind) => w.call('closing.notes', { ...key, kind })))
    const { steps } = await w.call('closing.overview', key)
    return [...kinds.map((k) => texts([k.sections.flatMap((s: any) => [s.title, s.items]), k.questions, k.missing, k.values])), texts(steps.map((s: any) => [s.title, s.hint, s.law, s.auto?.text])), helped(), ...gapsOf(w.db, client, fy, 'accounts')].join('\n')
  }
  const [short, first] = [everything(), await asked()]
  // Every question answered with yes, every part switched on, the largest class.
  const names = [...new Set([...noteBlocks, ...reportBlocks].flatMap((b) => placeholders(b.text)))].filter((n) => !n.startsWith('table.') && !['registergericht', 'registernummer', 'firma', 'funktion_unterzeichner', 'traeger'].includes(n))
  if (sized.includes(legalForm)) await w.call('closing.saveSize', { ...key, employees: null, listed: false, holding: false, chosen: 'gross' })
  await w.call('closing.saveReport', { ...key, method: 'gkv', gross: false, full: true, assurance: 'comprehensive', parts: Object.fromEntries(Object.keys(partNames).map((p) => [p, true])) })
  await w.call('closing.saveAnswers', { ...key, flags: Object.fromEntries(Object.keys(noteFlags).map((f) => [f, true])), values: Object.fromEntries(names.filter((n) => !/vorstand|unterschrift/.test(n)).map((n) => [n, 'Angabe'])) })
  return { client, fy, short, long: everything(), asked: `${first}\n${await asked()}` }
}

beforeAll(async () => {
  w = await world()
  setSetting(w.db, 'firm', { name: 'Testhaus', owner: 'Test Admin', city: 'Ulm' })
  for (const form of legalFormKeys) cases.set(form, await build(form))
}, 60_000)

const foreign = (form: LegalForm, text: string): string[] => {
  const rest = quoted.filter(([forms]) => forms.includes(form)).reduce((t, [, phrase]) => t.replace(phrase, ''), text)
  return words.filter(([, forms]) => !forms.includes(form)).flatMap(([word]) => rest.split('\n').filter((line) => word.test(line)).map((line) => `${word.exec(line)![0]}: ${line.slice(0, 160)}`))
}

/** What each form has to say about itself: in the report as proposed, and in the longest version. */
const own: Record<LegalForm, { short: string[]; long: string[] }> = {
  gmbh: { short: ['eingetragen im Handelsregister beim Amtsgericht Ulm unter Nr. 17. Das Stammkapital beträgt 30.000,00 EUR.', 'Die Gesellschaft ist eine Kleinstkapitalgesellschaft (§ 267a HGB)', 'Die Geschäftsführung ist für Buchführung, Inventar und Jahresabschluss verantwortlich.', 'die angewandten Bilanzierungsgrundsätze, die Schätzungen der Geschäftsführung'], long: ['Die Gesellschafter haben am'] },
  ug: { short: ['Das Stammkapital beträgt 30.000,00 EUR.', 'Kleinstkapitalgesellschaft'], long: ['Die Gesellschafter haben am'] },
  ag: { short: ['Das Grundkapital beträgt 30.000,00 EUR.', 'Kleinstkapitalgesellschaft', 'Der Vorstand ist für Buchführung'], long: ['nach dem Aktiengesetz aufgestellt', 'Die Hauptversammlung hat am', 'Bericht des Aufsichtsrats'] },
  eg: { short: ['eingetragen im Genossenschaftsregister', 'Die Geschäftsguthaben der Mitglieder betragen 30.000,00 EUR.', 'Kleinstgenossenschaft (§ 336 Abs. 2 Satz 3 HGB)', 'davon Geschäftsguthaben der Mitglieder', 'Zuständiger Prüfungsverband', '§ 339 Abs. 2 in Verbindung mit § 326 Abs. 2 HGB', 'Bestätigungsvermerk des Prüfungsverbands', 'des Handelsgesetzbuchs für eingetragene Genossenschaften'], long: ['Die Generalversammlung hat am', 'Dem Vorstand gehörten im Geschäftsjahr an: Paula Linde.', 'Bericht des Aufsichtsrats', '§ 58 Abs. 2 GenG'] },
  gmbh_co_kg: { short: ['eingetragen im Handelsregister', 'Die Gesellschaft hält die Grenzen des § 267a HGB ein', 'Geschäftsführung der persönlich haftenden Gesellschafterin'], long: ['§ 264a HGB', 'Persönlich haftende Gesellschafterin ist'] },
  ohg: { short: ['eingetragen im Handelsregister', 'Die Gesellschafter sind für Buchführung', 'Kapitalanteile der Gesellschafter'], long: [] },
  kg: { short: ['eingetragen im Handelsregister', 'Die persönlich haftenden Gesellschafter sind für Buchführung'], long: [] },
  gbr: { short: ['Die Gesellschafter sind für Buchführung', 'Kapitalanteile der Gesellschafter'], long: [] },
  partg: { short: ['eingetragen im Partnerschaftsregister', 'Die Partner sind für Buchführung', 'Kapitalanteile der Partner'], long: [] },
  einzelunternehmen: { short: ['im Auftrag des Unternehmens', 'Die Inhaberin oder der Inhaber ist für Buchführung', 'Kapital des Einzelunternehmers'], long: [] },
  freiberufler: { short: ['Die Inhaberin oder der Inhaber ist für Buchführung'], long: [] },
  privat: { short: ['Die Inhaberin oder der Inhaber ist für Buchführung'], long: [] },
  verein: { short: ['Das Vereinsvermögen beträgt', 'Vereinskapital', 'im Auftrag des Vereins', 'Der Vorstand ist für Buchführung'], long: ['Sitz des Vereins'] },
  stiftung: { short: ['Die Aufsicht führt: ', 'Das Stiftungskapital beträgt 30.000,00 EUR.', 'im Auftrag der Stiftung', 'Der Vorstand ist für Buchführung', 'Was die Stiftungsaufsicht bekommt, regelt das Landesrecht.'], long: ['Abweichende Regeln aus Landesrecht und Satzung gehen vor.', 'Der daraus erstellte Jahresabschluss entspricht den angewandten handelsrechtlichen Vorschriften'] },
  bga: { short: ['ist ein Betrieb gewerblicher Art mit Sitz in Ulm. Träger ist: ', 'Das Eigenkapital des Betriebs beträgt', 'Kapital des Betriebs', 'im Auftrag des Trägers', 'Wir sind vom Träger unabhängig.', 'Der Träger ist für Buchführung', 'Für den Träger'], long: ['Abweichende Regeln aus Landesrecht und Betriebssatzung gehen vor.'] },
  kommune: { short: ['im Auftrag der Körperschaft', 'Die Leitung der Verwaltung ist für Buchführung'], long: [] },
}

describe.each(legalFormKeys)('%s', (form) => {
  test('nennt sich, ihr Kapital, ihr Register und wer unterschreibt beim richtigen Namen', () => {
    const { short, long } = cases.get(form)!
    expect(own[form].short.filter((text) => !short.includes(text))).toEqual([])
    expect(own[form].long.filter((text) => !long.includes(text))).toEqual([])
  })
  test('Bericht, Bescheinigung, Bestätigungsvermerk und Offenlegung nennen nichts aus einer anderen Rechtsform', () => {
    const { short, long } = cases.get(form)!
    expect(foreign(form, short)).toEqual([])
    expect(foreign(form, long)).toEqual([])
  })
  test('Vollständigkeitserklärung, Fragen, Lücken und Schritte auch nicht', () => expect(foreign(form, cases.get(form)!.asked)).toEqual([]))
  test('kein Platzhalter der Vorlagen bleibt stehen', () => {
    const { short, long, asked } = cases.get(form)!
    expect(`${short}\n${long}\n${asked}`.match(/(?<!\{)\{[A-Za-z][^{}]*\}/g)).toBeNull()
  })
})

test('die signierte Erklärung nennt, wer das Unternehmen vertritt', async () => {
  const says: Partial<Record<LegalForm, string>> = {
    ag: 'als Vorstand', eg: 'als Vorstand', gmbh: 'als Geschäftsführung', ohg: 'als Gesellschafter', kg: 'als persönlich haftende Gesellschafter', gmbh_co_kg: 'als Geschäftsführung der persönlich haftenden Gesellschafterin', einzelunternehmen: 'als Inhaberin oder Inhaber',
  }
  for (const [form, text] of Object.entries(says)) {
    const { client, fy } = cases.get(form as LegalForm)!
    const { sections } = await w.call('closing.notes', { clientId: client.id, fiscalYearId: fy.id, kind: 'erklaerung' })
    expect([form, texts(sections.flatMap((s: any) => s.items)).includes(`erklären wir ${text} nach`)]).toEqual([form, true])
  }
})

test('Ergebnisverwendung: jede Rechtsform nach ihrem Gesetz, Ausschüttung nur, wo jemand Anteile hat', () => {
  const law = (form: LegalForm) => helperView(w.db, cases.get(form)!.client, cases.get(form)!.fy, 'appropriation')
  expect(law('gmbh').law).toBe('§ 268 Abs. 1 HGB, §§ 29, 46 Nr. 1 GmbHG')
  expect(law('ug').law).toBe('§ 268 Abs. 1 HGB, §§ 5a, 29, 46 Nr. 1 GmbHG')
  expect(law('ag').law).toBe('§ 268 Abs. 1 HGB, §§ 58, 150, 174 AktG')
  expect(law('eg').law).toBe('§ 268 Abs. 1 HGB, §§ 7, 19, 20, 48 GenG')
  const pays = (form: LegalForm) => law(form).drafts.some((d) => d.key.startsWith('pay:'))
  for (const form of ['gmbh', 'ug', 'ag', 'eg'] as const) expect([form, pays(form)]).toEqual([form, true])
  for (const form of ['verein', 'stiftung', 'bga'] as const) expect([form, pays(form)]).toEqual([form, false])
  expect(texts(law('ag').steps)).toContain('Auszahlung an die Aktionäre')
  expect(texts(law('eg').steps)).toContain('Auszahlung an die Mitglieder')
})

test('ein leeres Kapitel des Anhangs bekommt keine Nummer', () => {
  const item = { id: 'a', title: 'Angabe', included: true, missing: [], parts: [{ kind: 'text', text: 'Text.' }] }
  const section = (title: string, included: boolean) => ({ id: title, title, items: [{ ...item, included }] })
  const doc = { sections: [section('Allgemeines', true), section('Bilanz', false), section('Sonstiges', true)], values: { tables: {} } } as unknown as Parameters<typeof noteContent>[0]
  expect(texts(noteContent(doc, { numbered: true })).match(/^\d+\. .*$/gm)).toEqual(['1. Allgemeines', '2. Sonstiges'])
})

test('wer nur im Vorstand sitzt, bekommt nichts ausgeschüttet und ändert die Steuer nicht', () => {
  const c = testClient(w.db, { name: 'Nordlicht Vorstand', legalForm: 'eg', fiscalYearStart: '2025-01-01' })
  const none = { number: null, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null }
  saveShareholder(w.db, c, { ...none, name: 'Linde', firstName: 'Paula', role: 'shareholder', person: 'natural', manager: true, numerator: 0, denominator: 1 })
  // § 43a Abs. 1 Satz 1 Nr. 1 EStG 25 %, § 4 SolzG 5,5 % of it.
  expect(distributionTax(w.db, c.id, { date: '2025-06-30', amount: 1_000_00 })).toMatchObject({ tax: 263_75, net: 736_25 })
})

test('die gesetzliche Rücklage der Genossenschaft kommt aus der Satzung (§ 7 Nr. 2 GenG)', () => {
  const { client, fy } = cases.get('eg')!
  const legal = () => helperView(w.db, client, fy, 'appropriation')
  saveWorkInput(w.db, fy, 'appropriation', {}, null)
  expect(legal().notes.join()).toContain('§ 7 Nr. 2 GenG')
  expect(legal().drafts.filter((d) => d.amount)).toEqual([])
  const most = () => legal().steps.find((s) => s.label === 'Höchstens auszuschütten')!.amount!
  const before = most()
  saveWorkInput(w.db, fy, 'appropriation', { toLegal: 2_000_00 }, null)
  expect(legal().drafts.find((d) => d.key === 'legal')).toMatchObject({ credit: '0846', amount: 2_000_00 })
  expect(before - most()).toBe(2_000_00)
})

test('die Seite mit den Personen heißt nach denen, die darauf stehen; Privatpersonen brauchen sie nicht', () => {
  expect(peopleOf('privat')).toBeNull()
  const titles = Object.fromEntries(legalFormKeys.filter((form) => form !== 'privat').map((form) => [form, peopleOf(form)!.title]))
  expect(titles).toMatchObject({
    gmbh: 'Gesellschafter', ug: 'Gesellschafter', ag: 'Aktionäre und Vorstand', eg: 'Mitglieder und Vorstand', gmbh_co_kg: 'Gesellschafter', ohg: 'Gesellschafter', kg: 'Gesellschafter', gbr: 'Gesellschafter', partg: 'Partner',
    einzelunternehmen: 'Inhaber', freiberufler: 'Inhaber', verein: 'Vorstand', stiftung: 'Vorstand', bga: 'Leitung', kommune: 'Leitung',
  })
})

test('Größenklassen, Anhangpflicht und Offenlegung gelten nur für Kapitalgesellschaften, § 264a HGB und Genossenschaften', async () => {
  for (const [form, { client, fy }] of cases) {
    const { size, due } = await w.call('closing.overview', { clientId: client.id, fiscalYearId: fy.id })
    expect([form, size !== null]).toEqual([form, sized.includes(form)])
    expect([form, disclosureView(w.db, client, fy).must]).toEqual([form, sized.includes(form)])
    // The largest class here: § 264 Abs. 1 Satz 3 HGB three months, § 336 Abs. 1 Satz 1 HGB five for every cooperative; no fixed day for the others (§ 243 Abs. 3 HGB).
    expect([form, due]).toEqual([form, !sized.includes(form) ? null : form === 'eg' ? '2026-05-31' : '2026-03-31'])
  }
})

test('eine Stiftung bekommt ihre endgültige Fassung ohne Registergericht, wenn die Aufsicht eingetragen ist', async () => {
  const { client, fy } = await build('stiftung')
  const other = await build('stiftung')
  expect(client.registerCourt).toBeNull()
  const key = { clientId: other.client.id, fiscalYearId: other.fy.id }
  await w.call('closing.saveReport', { ...key, method: 'gkv', gross: false, full: false, assurance: 'none', parts: {} })
  await w.call('closing.saveAnswers', { ...key, values: { stiftungsaufsicht: null } })
  await expect(w.call('closing.createVersion', { ...key, kind: 'accounts', draft: false, note: null })).rejects.toThrow('Zuständige Stiftungsaufsicht')
  await w.call('closing.saveAnswers', { ...key, values: { stiftungsaufsicht: 'Regierungspräsidium Tübingen' } })
  expect((await w.call('closing.createVersion', { ...key, kind: 'accounts', draft: false, note: null })).id).toBeGreaterThan(0)
  expect(gapsOf(w.db, client, fy, 'accounts')).not.toContain('Registergericht')
}, 60_000)

describe('Eigenkapital der Genossenschaft (§ 337 HGB)', () => {
  const rows = (size: 'kleinst' | 'klein') => {
    const c = testClient(w.db, { name: `Nordlicht ${size}`, legalForm: 'eg', fiscalYearStart: '2025-01-01' })
    post(w.db, c.id, [
      { date: '2025-12-31', amount: 20_000_00, side: 'S', account: '1200', contra: '0810' },
      { date: '2025-12-31', amount: 1_500_00, side: 'S', account: '1200', contra: '0811' },
      { date: '2025-12-31', amount: 3_000_00, side: 'S', account: '1200', contra: '0846' },
      { date: '2025-12-31', amount: 2_000_00, side: 'S', account: '1200', contra: '0855' },
    ], { userId: 1 })
    const s = hgbStatement(w.db, c.id, fiscalYears(w.db, c.id)[0]!, { size })
    return flatten(s.passiva).map(({ node }) => [node.label, node.amount / 100])
  }
  test('Kleinst: unter dem Eigenkapital stehen Geschäftsguthaben und gesetzliche Rücklage (Abs. 4)', () => {
    expect(rows('kleinst')).toEqual([['Eigenkapital', 26_500], ['davon Geschäftsguthaben der Mitglieder', 21_500], ['davon gesetzliche Rücklage', 3_000]])
  })
  test('sonst Guthaben ausgeschiedener Mitglieder gesondert, Ergebnisrücklagen aufgegliedert (Abs. 1, 2)', () => {
    expect(rows('klein')).toEqual([['Eigenkapital', 26_500], ['Geschäftsguthaben', 21_500], ['davon der ausgeschiedenen Mitglieder', 1_500], ['Ergebnisrücklagen', 5_000], ['Gesetzliche Rücklage', 3_000], ['Andere Ergebnisrücklagen', 2_000]])
  })
})
