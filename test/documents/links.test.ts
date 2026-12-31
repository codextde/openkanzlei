import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { type NewDocument, saveDocument } from '../../src/server/modules/files/service.ts'
import { legalSettings } from '../legal/setup.ts'
import { town } from '../public/town.ts'
import { testClient, type World, world } from '../helpers.ts'
import { person } from './person.ts'

setDefaultTimeout(60_000)
/** Whatever takes the number of a document (to read it, to hang it on something, to pass it on) must refuse those a person may not open. */
type Person = ReturnType<typeof person>
let w: World
let c: Client
let clerk: Person
let owner: Person
let plain = 0
/** Limited to one person, marked confidential, and a payslip: three ways to be closed to the clerk. */
let closed: Record<string, number> = {}
const account = `Kontoauszug zum Steuerkonto  Stand vom 31.03.2027
Umsatzsteuer
Jan 2027  10.02.2027  1.234,00  Voranmeldung`
const slip = `Lohnsteuerbescheinigung
Identifikationsnummer: 65929970489
Veranlagungszeitraum: 2026
Arbeitnehmer
Vorname Geheim
Name Person
Arbeitgeber
Name des Arbeitgebers Vertraulich GmbH
Bruttoarbeitslohn 99.000,00
Einbehaltene Lohnsteuer 21.000,00`
const add = (more: Partial<NewDocument> = {}, client = c) => saveDocument(w.db, { clientId: client.id, name: 'geheim.pdf', title: 'Geheime Sache', mime: 'application/pdf', bytes: new TextEncoder().encode(`%PDF-1.4 ${crypto.randomUUID()}`), kind: 'assessment', status: 'filed', text: account, ...more })
const rights = { stammdaten: 'write', belege: 'write', rewe: 'commit', bank: 'write', steuern: 'write', abschluss: 'write', auftrag: 'write', beratung: 'write' } as const
const year = () => w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!

beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
  clerk = person(w, 'staff', [[c.id, rights]])
  owner = person(w, 'client', [[c.id, rights]])
  const insider = person(w, 'staff', [[c.id, rights]])
  plain = add({ name: 'offen.pdf', title: 'Offen' })
  closed = { limited: add(), confidential: add({ data: { confidential: true } }), payslip: add({ kind: 'payroll', text: slip }) }
  await insider.call('documents.setLimit', { clientId: c.id, ids: [closed.limited], people: [insider.id], groups: [] })
})

/** Runs the call with every closed document (all refused) and with the open one (goes through, or fails for another reason). */
async function refuses(p: Person, name: string, input: (documentId: number) => object, others = Object.keys(closed), clientId = c.id) {
  for (const kind of others) await expect(p.call(name, { clientId, ...input(closed[kind]!) }), `${name} ${kind}`).rejects.toThrow('Diesen Beleg gibt es nicht')
  expect(await p.call(name, { clientId, ...input(plain) }).then(() => 'fine', (e: Error) => e.message), name).toBe('fine')
}

test('the readers of the tax module', async () => {
  await refuses(clerk, 'taxes.readStatement', (documentId) => ({ documentId }))
  await refuses(clerk, 'taxes.readAssessment', (documentId) => ({ documentId }))
  const { id } = await w.call('taxes.open', { clientId: c.id, kind: 'kst', year: 2026 })
  await refuses(clerk, 'taxes.attach', (documentId) => ({ id, path: 'betrieb/1/x', documentId, on: true }))
  const own = testClient(w.db, { legalForm: 'privat', profitMethod: 'euer', vatMethod: 'none', vatPeriod: 'none' })
  w.db.insert('clientAccess', { userId: clerk.id, clientId: own.id, perms: JSON.stringify(rights) })
  const { id: est } = await w.call('taxes.open', { clientId: own.id, kind: 'est', year: 2026 })
  const paper = add({ kind: 'payroll', text: slip }, own)
  for (const name of ['readCertificates', 'takeCertificates']) await expect(clerk.call(`taxes.${name}`, { clientId: own.id, id: est, documentIds: [paper] })).rejects.toThrow('Diesen Beleg gibt es nicht')
  // The people of the client read neither, not even their own papers: the firm enters what the office wrote.
  for (const name of ['readStatement', 'readAssessment']) await expect(owner.call(`taxes.${name}`, { clientId: c.id, documentId: plain })).rejects.toThrow('nur Ihre Kanzlei')
  await expect(clerk.call('taxes.saveAssessment', { clientId: c.id, kind: 'kst', year: 2025, date: '2026-05-04', lines: [], documentId: closed.limited })).rejects.toThrow('Diesen Beleg gibt es nicht')
})

test('a link that was there before may stay, but its name does not come out', async () => {
  const { id } = await clerk.call('taxes.saveAssessment', { clientId: c.id, kind: 'kst', year: 2024, date: '2026-05-04', lines: [], documentId: plain })
  w.db.update('taxAssessments', id, { documentId: closed.limited })
  await clerk.call('taxes.saveAssessment', { clientId: c.id, id, kind: 'kst', year: 2024, date: '2026-05-05', lines: [], documentId: closed.limited })
  const view = await clerk.call('taxes.assessment', { clientId: c.id, id })
  expect(view.document.name).toBe('Beschränktes Dokument')
  expect(JSON.stringify(view)).not.toContain('eheim')
})

test('bank, cash and ledger', async () => {
  const bank = w.db.insert('bankAccounts', { clientId: c.id, name: 'Konto', iban: 'DE89370400440532013000', account: '1200', createdAt: '2026-01-01' })
  const line = w.db.insert('bankTransactions', { clientId: c.id, bankAccountId: bank, date: '2026-04-01', valueDate: '2026-04-01', amount: -119_00, text: 'Miete', name: 'Vermieter', hash: 'x' })
  for (const [i, id] of [plain, ...Object.values(closed)].entries()) w.db.update('documents', id, { kind: i === 3 ? 'payroll' : 'letter', amount: 119_00 })
  expect((await clerk.call('bank.documentsFor', { clientId: c.id, id: line })).map((d: { id: number }) => d.id)).toEqual([plain])
  await refuses(clerk, 'bank.attach', (documentId) => ({ id: line, documentId }))
  for (const documentId of Object.values(closed)) await expect(clerk.call('bank.book', { clientId: c.id, items: [{ id: line, lines: [{ amount: -119_00, contra: '4210', documentId }] }] })).rejects.toThrow('Diesen Beleg gibt es nicht')
  const bookId = await w.call('cash.saveBook', { clientId: c.id, book: { name: 'Kasse', account: '1000', start: '2026-01-01', opening: 0, kind: 'drawer', transfer: 'day', cardAccount: null, costCenter: null, active: true } })
  await refuses(clerk, 'cash.saveEntry', (documentId) => ({ bookId, entry: { date: '2026-04-01', amount: 10_00, text: 'Verkauf', splits: [{ account: '8400', taxKey: null, amount: 10_00 }], documentId } }))
  const entry = (documentId: number | null) => ({ date: '2026-04-02', amount: 50_00, side: 'S', account: '4930', contra: '1200', text: 'Papier', documentId })
  await refuses(clerk, 'ledger.post', (documentId) => ({ entries: [entry(documentId)] }))
  const [id] = (await clerk.call('ledger.post', { clientId: c.id, entries: [entry(null)] })).ids
  await refuses(clerk, 'ledger.update', (documentId) => ({ id, entry: entry(documentId) }))
})

test('assets, annual accounts and the audit', async () => {
  const plans = { hgb: { method: { kind: 'linear', months: 60 } } }
  await refuses(clerk, 'assets.save', (documentId) => ({ asset: { name: 'Presse', account: '0420', type: 'movable', acquired: '2026-03-01', cost: 1_000_00, plans, documentId } }))
  await refuses(clerk, 'assets.save', (pictureId) => ({ asset: { name: 'Bohrer', account: '0420', type: 'movable', acquired: '2026-03-01', cost: 1_000_00, plans, pictureId } }))
  await refuses(clerk, 'assets.saveLease', (documentId) => ({ lease: { name: 'Drucker', lessor: 'Leasing AG', start: '2026-01-01', months: 36, payment: 100_00, account: '4210', documentId } }))
  await refuses(clerk, 'assets.saveLoan', (documentId) => ({ loan: { name: 'Darlehen', lender: 'Bank', contractNo: null, purpose: null, documentId, account: '0650', interestAccount: '2120', terms: { kind: 'bullet', amount: 10_000_00, payout: '2026-01-01', rate: 3, first: '2026-02-01', end: '2027-01-01' }, collateral: null, notes: null } }))
  const key = { fiscalYearId: year() }
  await refuses(clerk, 'closing.savePaper', (documentId) => ({ ...key, position: 'aktiva.B', title: 'Bank', text: null, documentId }))
  await refuses(clerk, 'closing.saveDisclosure', (proofId) => ({ ...key, way: 'publish', approvedOn: null, sentOn: null, orderNumber: null, publishedOn: null, proofId, note: null }))
  await expect(clerk.call('closing.saveDeclaration', { clientId: c.id, ...key, declaration: { signedOn: '2027-02-01', signedBy: 'Erika Muster', documentId: closed.limited } })).rejects.toThrow('Diesen Beleg gibt es nicht')
  await w.call('audit.startFile', { clientId: c.id, ...key, purpose: 'voluntary' })
  const fileId = w.db.value<number>('SELECT id FROM auditFiles')
  const position = (await clerk.call('audit.file', { clientId: c.id, ...key })).positions[0].key as string
  await refuses(clerk, 'audit.addPaper', (documentId) => ({ fileId, position, documentId }))
})

test('what goes to the client', async () => {
  expect((await clerk.call('portal.shareable', { clientId: c.id })).map((d: { id: number }) => d.id)).toEqual([plain])
  await refuses(clerk, 'portal.askApproval', (documentId) => ({ title: 'Bitte freigeben', documentId, area: 'steuern', due: null }))
  await refuses(clerk, 'portal.shareDocument', (documentId) => ({ documentId }))
})

test('files of the law firm and letters of a town', async () => {
  await w.call('system.saveSettings', { firm: { name: 'Testkanzlei' } }).catch(() => undefined)
  await w.call('legal.saveSettings', legalSettings)
  // Whoever works on matters has the right for the firm; confidential papers are open to them.
  const lawyer = person(w, 'staff', [[c.id, { ...rights, kanzlei: 'write' }]])
  w.db.update('users', lawyer.id, { perms: JSON.stringify({ kanzlei: 'write' }) })
  const { id: matterId } = await lawyer.call('legal.addMatter', { clientId: c.id, title: 'Kaufpreis', area: 'civil' })
  expect((await lawyer.call('legal.clientPapers', { matterId })).map((d: { id: number }) => d.id)).not.toContain(closed.limited)
  for (const id of [closed.limited, closed.payslip]) await expect(lawyer.call('legal.linkDocuments', { matterId, ids: [id] })).rejects.toThrow('gehört nicht')
  w.db.insert('legalDocuments', { matterId, documentId: closed.limited, addedAt: today() })
  expect(JSON.stringify(await lawyer.call('legal.matter', { id: matterId }))).not.toContain('Geheime Sache')

  const { clientId, cashA, clerk: writer } = await town(w)
  const order = { direction: 'out', date: '2026-04-01', due: '2026-04-15', person: { name: 'Anna Beispiel' }, amount: 100_00, text: 'Papier', product: '111', account: '5431' }
  const hidden = saveDocument(w.db, { clientId, name: 'geheim.pdf', title: 'Geheime Sache', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4 stadt'), kind: 'letter', data: { confidential: true } })
  await expect(writer.call('public.saveOrder', { clientId, ...order, documentId: hidden })).rejects.toThrow('Diesen Beleg gibt es nicht')
  await expect(cashA.call('public.sendService', { clientId, subjectId: hidden, receiver: { name: 'Anna Beispiel', street: 'Am Bach 3', zip: '59999', city: 'Musterau' }, way: 'registered', date: today() })).rejects.toThrow('Diesen Beleg gibt es nicht')
})

test('names of limited papers stay with the people who may open them, wherever the paper hangs', async () => {
  const at = new Date().toISOString()
  const own = testClient(w.db, { legalForm: 'privat', profitMethod: 'euer', vatMethod: 'none', vatPeriod: 'none' })
  const everything = { ...rights, kanzlei: 'write' } as const
  const [reader, insider] = [person(w, 'staff', [[c.id, everything], [own.id, everything]]), person(w, 'staff', [[c.id, everything], [own.id, everything]])]
  for (const p of [reader, insider]) w.db.update('users', p.id, { perms: JSON.stringify({ kanzlei: 'write' }) })
  const limited = async (more: Partial<NewDocument>, client = c) => {
    const id = add({ kind: 'letter', ...more }, client)
    await insider.call('documents.setLimit', { clientId: client.id, ids: [id], people: [insider.id], groups: [] })
    return id
  }
  type Caller = Pick<Person, 'call'>
  const names = async (name: string, input: object, [others, member]: Caller[] = [reader, insider]) => {
    const [without, whole] = [JSON.stringify(await others!.call(name, input)), JSON.stringify(await member!.call(name, input))]
    expect([/geheim/i.test(without), without.includes('Beschränktes Dokument')], name).toEqual([false, true])
    expect([/geheim/i.test(whole), whole.includes('Beschränktes Dokument')], name).toEqual([true, false])
  }
  // The papers of a return, those the client sent, and the receipts for it.
  const { id: taxReturn } = await w.call('taxes.open', { clientId: own.id, kind: 'est', year: 2026 })
  const [paper, sent, receipt] = [await limited({ kind: 'tax' }, own), await limited({ kind: 'tax' }, own), await limited({ kind: 'tax' }, own)]
  w.db.insert('taxItems', { returnId: taxReturn, key: 'own:x', title: 'Sonstiges' })
  w.db.insert('taxFieldDocuments', { returnId: taxReturn, path: 'paper:own:x', documentId: paper })
  const asked = w.db.insert('portalRequests', { clientId: own.id, area: 'steuern', kind: 'document', title: 'Sonstiges', ref: `tax:${taxReturn}:own:x`, status: 'answered', createdAt: at })
  w.db.insert('portalRequestFiles', { requestId: asked, documentId: sent })
  await names('taxes.return', { clientId: own.id, id: taxReturn })
  const receiptId = w.db.insert('taxReceipts', { returnId: taxReturn, key: 'own:x', documentId: receipt, createdAt: at })
  await names('taxes.collect', { clientId: own.id, year: 2026 })
  const open = (p: Person) => w.fetch(`taxes/${own.id}/collect/${taxReturn}/files/${receiptId}`, { headers: { cookie: p.cookie } })
  expect([(await open(reader)).status, (await open(insider)).status]).toEqual([404, 200])
  await names('portal.requests', { clientId: own.id })
  // The post book, an approval, a message, the answer to a question about a posting.
  const letter = await limited({})
  const post = w.db.insert('postItems', { direction: 'in', date: today(), clientId: c.id, kind: 'letter', channel: 'post', partner: 'Amt', subject: 'Brief', documentId: letter, createdAt: at })
  await names('practice.post', { direction: 'in', clientId: c.id })
  await names('practice.postItem', { id: post })
  const approval = w.db.insert('approvals', { clientId: c.id, ref: 'letter:1', title: 'Bitte freigeben', documentId: letter, area: 'steuern', requestedAt: at })
  await names('portal.approvals', { clientId: c.id })
  await names('portal.approval', { clientId: c.id, id: approval })
  const thread = w.db.insert('portalThreads', { clientId: c.id, subject: 'Frage', createdAt: at, lastAt: at })
  w.db.insert('portalAttachments', { messageId: w.db.insert('portalMessages', { threadId: thread, clientId: c.id, side: 'firm', text: 'Anbei', at }), documentId: letter })
  await names('portal.thread', { clientId: c.id, id: thread })
  const entryId = w.db.value<number>('SELECT id FROM entries WHERE clientId = ? ORDER BY id LIMIT 1', [c.id])!
  const question = w.db.insert('portalRequests', { clientId: c.id, area: 'belege', kind: 'question', title: 'Wofür?', ref: `posting:${entryId}:1`, status: 'answered', createdAt: at })
  w.db.insert('portalRequestFiles', { requestId: question, documentId: letter })
  await names('booking.entryNotes', { clientId: c.id, entryId })
  // Letters a town has to serve.
  const { clientId, cashA, cashB } = await town(w)
  const seizure = saveDocument(w.db, { clientId, name: 'geheim.pdf', title: 'Geheime Sache', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4 pfaendung'), kind: 'letter', source: 'public', userId: cashA.id, partnerId: w.db.insert('partners', { clientId, kind: 'customer', account: '10001', name: 'Anna Beispiel', createdAt: at }) })
  const letters = async (p: Caller) => ((await p.call('public.servable', { clientId })) as { id: number }[]).map((d) => d.id)
  expect(await letters(cashB)).toContain(seizure)
  w.db.update('documents', seizure, { limited: 1 })
  w.db.insert('documentAccess', { documentId: seizure, kind: 'user', refId: cashA.id })
  expect([(await letters(cashA)).includes(seizure), (await letters(cashB)).includes(seizure)]).toEqual([true, false])
  w.db.insert('publicServices', { clientId, subjectId: seizure, receiver: '{"name":"Anna Beispiel"}', way: 'registered', sentOn: today(), createdBy: cashA.id })
  await names('public.services', { clientId }, [cashB, cashA])
})

describe('the code itself', () => {
  const root = join(import.meta.dir, '../../src/server/modules')
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'))
  const source = (f: string) => readFileSync(join(root, f), 'utf8')
  test('a document number from outside goes through readDoc or requireLink, never straight to getDocument', () => {
    expect(files.filter((f) => f !== 'files/index.ts' && /getDocument\(c\.db, [\w.]+, i\./.test(source(f)))).toEqual([])
  })
  test('every module that takes the number of a document asks whether it may be opened', () => {
    const takes = /\b(documentId|documentIds|pictureId|proofId|subjectId): (zId|z\.array\(zId\)|z\.number\(\))/
    const checks = /requireLink\(|readDoc\(|requireReadable\(|sightSql\(/
    /** Asked elsewhere. A new name in this list needs an answer to: who checks it? */
    const elsewhere: Record<string, RegExp> = {
      // Only files the same person has just handed in.
      'hr/selfApi.ts': /requireOwnUpload\(/, 'portal/messages.ts': /ownUploads\(/, 'portal/requests.ts': /ownUploads\(/,
      // Only papers of trips, of the employee, or of the same connection.
      'hr/tripApi.ts': /source IN \('hr', 'self'\) AND kind = 'receipt'/, 'hr/trainings.ts': /employeeDocument\(/, 'exchange/connect/endpoints.ts': /broughtBy\(c, 'document', documentId\)/,
      // The shape only; the procedure that takes it stands beside it.
      'cash/entries.ts': /./, 'assets/types.ts': /./, 'invoicing/projects.ts': /./, 'margin/goods.ts': /./, 'margin/trips.ts': /./,
      // Hands it to documentText(), which looks.
      'assistant/index.ts': /./, 'assistant/letters.ts': /documentText\(/, 'assistant/matters.ts': /papersOf\(c, /,
    }
    expect(files.filter((f) => takes.test(source(f)) && !(elsewhere[f] ?? checks).test(source(f)))).toEqual([])
  })
  test('every query that takes a name, a title or the text out of documents asks who may read it', () => {
    /** The columns of the SELECT a table belongs to: back over closed brackets to its own SELECT. */
    const columns = (code: string, at: number) => {
      for (let i = at, depth = 0; i > 0 && depth >= 0; i--) {
        if (code[i] === ')') depth++
        else if (code[i] === '(') depth--
        else if (depth === 0 && code.startsWith('SELECT ', i)) return code.slice(i + 7, at)
      }
      return ''
    }
    const names = (code: string) => [...code.matchAll(/\b(?:FROM|JOIN) documents\b(?: (?!WHERE|ON|LEFT|JOIN|ORDER|GROUP|LIMIT)(\w+))?/g)].some(({ 1: alias, index }) => new RegExp(alias ? `\\b${alias}\\.(name|title|partnerName|text)\\b` : '(?<![.\\w])(name|title|partnerName|text)\\b').test(columns(code, index)))
    expect(names('`SELECT x.id, d.name AS file, (SELECT 1 FROM users) FROM x LEFT JOIN documents d ON 1`')).toBe(true)
    expect(names("'SELECT p.name, (SELECT COUNT(*) FROM documents d WHERE d.partnerId = p.id) FROM partners p'")).toBe(false)
    const checks = /namesFor\(|openNames\(|sightSql\(|sightAllSql\(|openTo\(/
    /** Asked in another way or in another file. A new name in this list needs an answer to: who checks it? */
    const elsewhere: Record<string, [file: string, check: RegExp]> = {
      'audit/papers.ts': ['audit/index.ts', /named\(/], 'closing/workbench.ts': ['closing/api/workbench.ts', /named\(/], 'closing/disclosure.ts': ['closing/api/report.ts', /namesFor\(/],
      // Limited papers are not among them at all.
      'exchange/exportDocuments.ts': ['exchange/exportDocuments.ts', /filter\(\(d\) => !d\.limited\)/], 'exchange/taxAudit.ts': ['exchange/auditTables.ts', /AND limited = \$\{limited/],
      'industry/retail/settlements.ts': ['industry/retail/settlements.ts', /limited = 0/], 'system/status.ts': ['system/status.ts', /IIF\(limited,/], 'hr/retention.ts': ['hr/retention.ts', /closed\.has\(/],
      // Only what the same connection brought, or whoever hands in the same file again.
      'exchange/connect/endpoints.ts': ['exchange/connect/endpoints.ts', /broughtBy\(c, 'document'/], 'documents/store.ts': ['documents/store.ts', /sha = \? AND deletedAt IS NULL/],
      // Never leaves the server: the archive is taken apart again.
      'cash/devices.ts': ['cash/devices.ts', /readUpload\(\[/],
    }
    const open = files.filter((f) => !/demo/i.test(f) && names(source(f)) && !checks.test(source(f)))
    expect(open.filter((f) => !elsewhere[f]?.[1].test(source(elsewhere[f][0])))).toEqual([])
    expect(Object.keys(elsewhere).filter((f) => !open.includes(f))).toEqual([])
  })
})
