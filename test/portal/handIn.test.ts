import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { zipSync } from 'fflate'
import type { Client } from '../../src/server/module.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { createEmployee } from '../../src/server/modules/payroll/service.ts'
import { renderPdf } from '../../src/server/pdf.ts'
import { modules } from '../../src/server/modules/index.ts'
import { askClient } from '../../src/server/modules/portal/service.ts'
import { readWaiting } from '../../src/server/modules/documents/reader.ts'
import { takeIn } from '../../src/server/modules/documents/store.ts'
import { type Actor, person } from '../admin/actors.ts'
import { paper, send } from '../documents/paper.ts'
import { testClient, type World, world } from '../helpers.ts'

setDefaultTimeout(60_000)
let w: World
let c: Client
let anna: Actor

beforeAll(async () => {
  w = await world()
  c = testClient(w.db, { name: 'Alpha GmbH', legalForm: 'einzelunternehmen' })
  anna = await person(w, { email: 'anna@alpha.example', clients: [{ clientId: c.id, perms: { stammdaten: 'read', belege: 'write', bank: 'write', steuern: 'read', lohn: 'write', auftrag: 'write', abschluss: 'read' }, manage: true }] })
})

let count = 0
/** A receipt over 119,00 € with 19 % VAT from a shop nobody has seen before. */
const receipt = (o: { gross?: [string, string, string]; date?: string } = {}) => {
  const [net, tax, gross] = o.gross ?? ['100,00 €', '19,00 €', '119,00 €']
  return paper({ from: `Werkzeughaus ${++count} GmbH`, to: 'Alpha GmbH', number: `RE-${count}`, date: o.date ?? '03.06.2026', items: [['Bohrer', net]], sums: [['Nettobetrag', net], ['zzgl. 19 % USt', tax], ['Gesamtbetrag', gross]] })
}
const photo = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ++count, 1, 2, 3])
/** Paid from the bank with input tax, no invoice there. */
const payment = (text = 'Lastschrift Werkzeughaus') => post(w.db, c.id, [{ date: '2026-06-05', amount: 11900, side: 'S', account: '4985', contra: '1200', taxKey: '9', text }], { userId: null, origin: 'bank' })[0]!
const upload = async (files: [string, Uint8Array][], fields: Record<string, string> = {}): Promise<{ ids: number[]; files: { id: number; name: string }[]; error?: string }> => {
  const form = new FormData()
  for (const [name, bytes] of files) form.append('file', new File([bytes as BlobPart], name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return (await anna.fetch(`portal/${c.id}/upload`, { method: 'POST', body: form })).json() as never
}
const doc = (id: number) => w.call('documents.get', { clientId: c.id, id })
const inbox = async (): Promise<number[]> => (await w.call('documents.list', { clientId: c.id, tab: 'inbox' })).rows.map((d: { id: number }) => d.id)
const missing = async (entryId: number) => (await w.call('documents.missing', { clientId: c.id, from: '2026-01-01', to: '2026-12-31' })).find((r: { id: number }) => r.id === entryId)
const requests = async () => (await w.call('portal.requests', { clientId: c.id })).rows as { id: number; ref: string | null; status: string; title: string }[]
const requestFor = async (entryId: number) => (await requests()).find((r) => r.ref === `entry:${entryId}`)!

describe('a missing receipt', () => {
  test('is read, tied to its posting, and the request closes itself', async () => {
    const entryId = payment()
    await w.call('documents.requestDocument', { clientId: c.id, entryId })
    expect(await missing(entryId)).toMatchObject({ asked: 'open' })
    const { ids } = await upload([['foto.pdf', await receipt()]])
    // Also when the client never presses the button, the file waits where the firm works.
    expect(await inbox()).toContain(ids[0]!)
    await anna.call('portal.answer', { clientId: c.id, id: (await requestFor(entryId)).id, documentIds: ids })
    await readWaiting(w.db)
    expect(await doc(ids[0]!)).toMatchObject({ kind: 'invoice_in', status: 'booked', number: `RE-${count}`, amount: 11900, entries: [{ id: entryId }], sentWith: { entry: { id: entryId } } })
    expect((await requestFor(entryId)).status).toBe('done')
    expect(await missing(entryId)).toBeUndefined()
  })

  test('is tied when the reading was faster than the client, and beside a locked posting', async () => {
    const entryId = payment()
    w.db.run('UPDATE entries SET journalNo = 9001 WHERE id = ?', [entryId])
    await w.call('documents.requestDocument', { clientId: c.id, entryId })
    const { ids } = await upload([['foto.pdf', await receipt()]])
    await readWaiting(w.db)
    await anna.call('portal.answer', { clientId: c.id, id: (await requestFor(entryId)).id, documentIds: ids })
    expect(await doc(ids[0]!)).toMatchObject({ status: 'booked', entries: [{ id: entryId }] })
    expect((await requestFor(entryId)).status).toBe('done')
  })

  test('a fuel receipt that prints the address of the client on one line is tied by itself', async () => {
    w.db.update('clients', c.id, { street: 'Hauptstraße 1', zip: '70173', city: 'Stuttgart' })
    const entryId = payment('Kartenzahlung Tankstelle Nord')
    await w.call('documents.requestDocument', { clientId: c.id, entryId })
    const lines = ['Tankstelle Nord', 'Am Ring 5', '74523 Schwäbisch Hall', 'Alpha GmbH, Hauptstraße 1, 70173 Stuttgart', 'Zapfsäule 4', 'Rechnungsnummer: T-4711', 'Datum: 03.06.2026 17:42', 'Super E10 62,10 l', 'Nettobetrag 100,00 EUR', 'MwSt 19 % 19,00 EUR', 'Gesamtbetrag 119,00 EUR', 'Kartenzahlung girocard']
    const { ids } = await upload([['tanken.pdf', await renderPdf({ content: lines })]])
    await anna.call('portal.answer', { clientId: c.id, id: (await requestFor(entryId)).id, documentIds: ids })
    await readWaiting(w.db)
    expect(await doc(ids[0]!)).toMatchObject({ kind: 'invoice_in', status: 'booked', partnerName: 'Tankstelle Nord', entries: [{ id: entryId }] })
    expect((await requestFor(entryId)).status).toBe('done')
  })

  test('with another amount waits for a person, never green, and is tied with one click', async () => {
    const entryId = payment()
    await w.call('documents.requestDocument', { clientId: c.id, entryId })
    const { ids } = await upload([['foto.pdf', await receipt({ gross: ['200,00 €', '38,00 €', '238,00 €'] })]])
    const request = (await requestFor(entryId)).id
    await anna.call('portal.answer', { clientId: c.id, id: request, documentIds: ids })
    await readWaiting(w.db)
    expect(await inbox()).toContain(ids[0]!)
    expect((await requestFor(entryId)).status).toBe('answered')
    expect(await missing(entryId)).toMatchObject({ asked: 'answered', answerId: ids[0] })
    const { proposal } = await w.call('documents.propose', { clientId: c.id, id: ids[0] })
    expect(proposal.light).not.toBe('green')
    expect(proposal.hints.join(' ')).toContain('Angefordert für die Buchung vom 05.06.2026 über 119,00')
    await w.call('documents.link', { clientId: c.id, id: ids[0], entryId })
    expect((await requestFor(entryId)).status).toBe('done')
    expect(await missing(entryId)).toBeUndefined()
  })

  test('photos nobody can read are tied when the firm accepts the answer, all pages of it', async () => {
    const entryId = payment()
    await w.call('documents.requestDocument', { clientId: c.id, entryId })
    const { ids } = await upload([['seite1.jpg', photo()], ['seite2.jpg', photo()]])
    const request = (await requestFor(entryId)).id
    await anna.call('portal.answer', { clientId: c.id, id: request, documentIds: ids })
    await readWaiting(w.db)
    expect((await inbox()).filter((id) => ids.includes(id))).toHaveLength(2)
    expect(await w.call('portal.setRequest', { clientId: c.id, id: request, status: 'done' })).toEqual({ tied: 2, filed: 0, waiting: 0 })
    for (const id of ids) expect(await doc(id)).toMatchObject({ status: 'booked', entries: [{ id: entryId }] })
    expect(await missing(entryId)).toBeUndefined()
  })

  test('the wrong month with the same amount is not tied by itself', async () => {
    const entryId = payment()
    await w.call('documents.requestDocument', { clientId: c.id, entryId })
    const { ids } = await upload([['foto.pdf', await receipt({ date: '03.02.2026' })]])
    await anna.call('portal.answer', { clientId: c.id, id: (await requestFor(entryId)).id, documentIds: ids })
    await readWaiting(w.db)
    expect(await inbox()).toContain(ids[0]!)
  })

  test('is no longer asked for when the posting is gone', async () => {
    const entryId = payment()
    await w.call('documents.requestDocument', { clientId: c.id, entryId })
    await w.call('ledger.remove', { clientId: c.id, id: entryId })
    expect(await requestFor(entryId)).toBeUndefined()
  })
})

describe('other answers', () => {
  const ask = async (title: string, more: object = {}) => (await w.call('portal.ask', { clientId: c.id, kind: 'document', titles: [title], ...more })).ids[0] as number
  const state = async (id: number) => (await requests()).find((r) => r.id === id)!.status

  test('an invoice sent for a request is booked from the inbox, which closes the request', async () => {
    const request = await ask('Rechnung Werkzeughaus')
    const { ids } = await upload([['rechnung.pdf', await receipt()]])
    await anna.call('portal.answer', { clientId: c.id, id: request, documentIds: ids })
    await readWaiting(w.db)
    const { proposal: p } = await w.call('documents.propose', { clientId: c.id, id: ids[0] })
    await w.call('documents.book', { clientId: c.id, id: ids[0], booking: { date: p.date, number: p.number, settle: '', lines: [{ account: '4985', taxKey: '9', amount: p.gross }] } })
    expect(await state(request)).toBe('done')
  })

  test('a paper that is no voucher closes the request when it is filed, and is filed when the request is accepted', async () => {
    const [one, two] = [await ask('Inventurliste'), await ask('Mietvertrag')]
    const list = (await upload([['inventur.xlsx', new Uint8Array([0x50, 0x4b, 3, 4, ++count])]])).ids
    await anna.call('portal.answer', { clientId: c.id, id: one, documentIds: list })
    expect(await inbox()).toContain(list[0]!)
    await w.call('documents.file', { clientId: c.id, ids: list })
    expect(await state(one)).toBe('done')
    const lease = (await upload([['vertrag.xlsx', new Uint8Array([0x50, 0x4b, 3, 4, ++count])]])).ids
    await anna.call('portal.answer', { clientId: c.id, id: two, documentIds: lease })
    expect(await w.call('portal.setRequest', { clientId: c.id, id: two, status: 'done' })).toEqual({ tied: 0, filed: 1, waiting: 0 })
    expect(await doc(lease[0]!)).toMatchObject({ status: 'filed' })
  })

  test('a file chosen by mistake can be taken back until it is sent', async () => {
    const { ids } = await upload([['falsch.jpg', photo()]])
    await anna.call('portal.dropUpload', { clientId: c.id, id: ids[0] })
    expect(await inbox()).not.toContain(ids[0]!)
    const sent = (await upload([['richtig.jpg', photo()]])).ids
    await anna.call('portal.startThread', { clientId: c.id, subject: 'Foto', area: 'belege', documentIds: sent, text: '' })
    await anna.call('portal.dropUpload', { clientId: c.id, id: sent[0] })
    expect(await inbox()).toContain(sent[0]!)
  })
})

/** Every way a file of the client comes in. Each says where the firm finds it. */
type Place = { ids: number[]; seen: (id: number) => Promise<boolean> }
const inInbox = async (id: number) => (await inbox()).includes(id)
const message = async (documentIds: number[], area: string) => (await anna.call('portal.startThread', { clientId: c.id, subject: 'Anbei', area, text: 'Bitte ansehen', documentIds })).id as number
const askFor = async (ref: string | null, kind: 'document' | 'question', area = 'belege') => askClient(w.db, { clientId: c.id, kind, title: `Bitte senden ${++count}`, area: area as 'belege', ref })
const answered = async (request: number, file: [string, Uint8Array]) => {
  const { ids } = await upload([file])
  await anna.call('portal.answer', { clientId: c.id, id: request, answer: 'Hier', documentIds: ids })
  return ids
}
const sheet = (): [string, Uint8Array] => ['liste.xlsx', new Uint8Array([0x50, 0x4b, 3, 4, ++count])]
const mail = (from: string, attachment: [string, Uint8Array] | null, text = 'Hallo') =>
  new TextEncoder().encode([`From: <${from}>`, `Subject: Post ${++count}`, 'Date: Tue, 01 Dec 2026 08:15:00 +0100', 'Content-Type: multipart/mixed; boundary="abc"', '', '--abc', 'Content-Type: text/plain', '', text,
    ...(attachment ? ['--abc', `Content-Disposition: attachment; filename="${attachment[0]}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(attachment[1]).toString('base64')] : []), '--abc--', ''].join('\r\n'))
const byMail = (bytes: Uint8Array) => takeIn(w.db, c.id, { name: 'Mail.eml', bytes, source: 'mail', target: 'inbox' }).map((t) => t.id)

const ways: Record<string, () => Promise<Place>> = {
  'POST /documents/:clientId/upload': async () => ({ seen: inInbox, ids: (await send(w, c.id, [{ name: 'a.jpg', bytes: photo() }, { name: sheet()[0], bytes: sheet()[1] }, { name: 'paket.zip', bytes: zipSync({ 'a.pdf': await receipt(), 'b.csv': new TextEncoder().encode(`x;${++count}`) }) }], {}, anna.cookie)).body.taken.map((t) => t.id) }),
  'POST /portal/:clientId/upload': async () => ({ seen: inInbox, ids: (await upload([['nie-abgeschickt.jpg', photo()], sheet()])).ids }),
  'folder in the exchange': async () => ({ seen: inInbox, ids: (await upload([sheet()], { folder: 'Verträge' })).ids }),
  'message, belege': async () => { const { ids } = await upload([sheet()]); await message(ids, 'belege'); return { ids, seen: inInbox } },
  'message, lohn': async () => { const { ids } = await upload([['krank.jpg', photo()]]); await message(ids, 'lohn'); return { ids, seen: inInbox } },
  'reply in a chat': async () => { const { ids } = await upload([['foto.jpg', photo()]]); await anna.call('portal.reply', { clientId: c.id, id: await message([], 'stammdaten'), text: 'Noch eins', documentIds: ids }); return { ids, seen: inInbox } },
  'answer: missing receipt': async () => { const id = payment(); await w.call('documents.requestDocument', { clientId: c.id, entryId: id }); return { ids: await answered((await requestFor(id)).id, ['x.jpg', photo()]), seen: inInbox } },
  'answer: question about a posting': async () => ({ ids: await answered(await askFor(`posting:${payment()}:1`, 'question'), ['x.jpg', photo()]), seen: inInbox }),
  'answer: document request': async () => ({ ids: await answered(await askFor(null, 'document'), sheet()), seen: inInbox }),
  'answer: open point of the annual accounts': async () => ({ ids: await answered(await askFor('closing:point:1', 'document', 'abschluss'), sheet()), seen: inInbox }),
  'answer: paper for a tax return': async () => {
    const id = await taxReturn()
    await w.call('taxes.addPaper', { clientId: c.id, id, title: 'Spenden' })
    const paperOf = async () => (await w.call('taxes.return', { clientId: c.id, id })).papers.find((p: { title: string }) => p.title === 'Spenden')
    await w.call('taxes.requestPapers', { clientId: c.id, id, keys: [(await paperOf()).key], due: null })
    const ids = await answered((await requests()).find((r) => r.title === 'Spenden' && r.status === 'open')!.id, ['x.jpg', photo()])
    return { ids, seen: async (doc) => (await paperOf()).documents.some((d: { id: number }) => d.id === doc) }
  },
  'checklist of the post book': async () => {
    const list = w.db.insert('documentRequests', { clientId: c.id, title: 'Jahresabschluss', due: '2027-01-15', sentAt: '2026-12-01', createdAt: '2026-12-01' })
    const { ids } = await upload([sheet()])
    await anna.call('portal.deliverItem', { clientId: c.id, id: w.db.insert('requestItems', { requestId: list, position: 0, title: 'Kontoauszug' }), documentIds: ids })
    return { ids, seen: inInbox }
  },
  'POST /invoicing/:clientId/receipt': async () => ({ ids: [(await form('invoicing', 'receipt', ['x.pdf', await receipt()])).id], seen: inInbox }),
  'POST /payroll/:clientId/document/:employeeId': async () => {
    const employeeId = createEmployee(w.db, c.id, { firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', start: '2024-01-01', salary: 4_000_00, taxClass: 1, insurer: '67450665', sex: 'x' })
    const { id } = await form('payroll', `document/${employeeId}`, ['Bescheinigung.jpg', photo()])
    const told = w.db.value("SELECT 1 FROM notices WHERE clientId = ? AND title LIKE 'Neue Unterlage zu %'", [c.id]) === 1
    return { ids: [id], seen: async (doc) => told && w.db.value('SELECT 1 FROM employeeDocuments WHERE documentId = ?', [doc]) === 1 }
  },
  'POST /taxes/:clientId/collect/:id': async () => {
    const id = await taxReturn()
    await w.call('taxes.allowCollecting', { clientId: c.id, on: true })
    const key = (await anna.call('taxes.collect', { clientId: c.id, year: 2025 })).current.topics[0].lines[0].key
    const { ids } = await form('taxes', `collect/${id}`, ['spende.jpg', photo()], { key })
    const documents = ids.map((x: number) => w.db.value<number>('SELECT documentId FROM taxReceipts WHERE id = ?', [x]))
    return { ids: documents, seen: async (doc) => JSON.stringify((await w.call('taxes.return', { clientId: c.id, id })).papers).includes(`"documentId":${doc},`) }
  },
  'POST /cash/:clientId/entries/:id/receipt': async () => {
    const bookId = await w.call('cash.saveBook', { clientId: c.id, book: { name: 'Kasse', account: '1000', start: '2026-01-01', opening: 10000, kind: 'drawer', transfer: 'day', cardAccount: null, costCenter: null, active: true } })
    const line = await w.call('cash.saveEntry', { clientId: c.id, bookId, entry: { date: '2026-06-01', amount: -500, text: 'Porto', splits: [{ account: '4910', taxKey: null, amount: -500 }] } })
    const { documentId } = await form('cash', `entries/${line}/receipt`, ['x.jpg', photo()])
    return { ids: [documentId], seen: async (id) => w.db.value('SELECT 1 FROM cashEntries WHERE documentId = ?', [id]) === 1 }
  },
  'mail with an attachment': async () => ({ ids: byMail(mail('info@lieferant.example', ['Rechnung.pdf', await receipt()])), seen: inInbox }),
  'mail with a photo we cannot open': async () => ({ ids: byMail(mail('info@lieferant.example', ['IMG_1.heic', new Uint8Array(40_000).fill(++count)])), seen: inInbox }),
  'mail without an attachment': async () => ({ ids: byMail(mail('anna@alpha.example', null)), seen: inInbox }),
}
const form = async (module: string, path: string, [name, bytes]: [string, Uint8Array], fields: Record<string, string> = {}) => {
  const body = new FormData()
  for (const [k, v] of Object.entries(fields)) body.append(k, v)
  body.append('file', new File([bytes as BlobPart], name, { type: name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg' }))
  const response = await anna.fetch(`${module}/${c.id}/${path}`, { method: 'POST', body })
  const result = (await response.json()) as any
  if (!response.ok) throw new Error(result.error)
  return result
}
const taxReturn = async (): Promise<number> => (await w.call('taxes.open', { clientId: c.id, kind: 'est', year: 2025 })).id

/** Routes that take a file but are not a way a client hands papers to the firm: what is there instead. */
const elsewhere: Record<string, string> = {
  'POST /documents/:clientId/:id/version': 'firm only',
  'POST /payroll/:clientId/import/movements': 'fills the pay data of the month', 'POST /payroll/:clientId/import/people': 'fills the staff list', 'POST /payroll/:clientId/import/answers': 'fills the staff list', 'POST /payroll/:clientId/import/sv-certificate': 'certificate of the sender', 'POST /payroll/:clientId/import/sv-offices': 'firm only', 'POST /payroll/:clientId/import/sv-revoked': 'firm only',
  'POST /payroll/:clientId/import/clearance-proof': 'signed power of attorney beside the application',
  'POST /hr/file/:clientId/:employeeId': 'personnel file', 'POST /hr/receipt/:clientId': 'belongs to the trip being written', 'POST /hr/applicant/:clientId/:id': 'file of the applicant', 'POST /hr/me/upload/:job': 'trip or sick note of an employee',
  'POST /bank/:clientId/import': 'becomes the lines of the bank list', 'POST /bank/:clientId/archive': 'archive of the bank', 'POST /public/:clientId/bank': 'becomes the lines of the municipal cash office',
  'POST /cash/:clientId/:bookId/import': 'closings in the cash book', 'POST /cash/:clientId/import': 'archive of the till', 'POST /industry/retail/:clientId/import': 'becomes the settlements',
  'POST /invoicing/:clientId/preview': 'stores nothing', 'POST /invoicing/:clientId/logo': 'look of the invoices', 'POST /invoicing/:clientId/import/:kind': 'becomes articles or customers',
  'POST /taxes/:clientId/assessment-file': 'assessment that is being entered', 'POST /taxes/:clientId/:id/upload': 'papers of the return', 'POST /elster/:clientId/:id/assessment': 'assessment of the filing', 'POST /elster/:clientId/:id/manual': 'proof of the filing', 'POST /elster/certificate': 'firm only',
  'POST /withholding/:clientId/certificates/:id/file': 'certificate of the contractor', 'POST /assets/:clientId/:id/files': 'papers of the asset', 'POST /opos/:clientId/confirmations/:id/answer': 'balance confirmation',
  'POST /closing/:clientId/:yearId/file': 'papers of the annual accounts', 'POST /closing/:clientId/taxonomy/:version': 'firm only', 'POST /audit/:clientId/papers/:id': 'audit file', 'POST /audit/:clientId/request/:id/answer': 'audit file',
  'POST /cash/:clientId/archive/:id/lists': 'revocation list beside the export', 'POST /cash/:clientId/archive/:id/root': 'root certificate of the firm', 'POST /reliefs/:clientId/platform-sellers': 'firm only', 'POST /propertyTax/municipal': 'firm only',
  'POST /public/:clientId/proof/:id': 'proof beside the service', 'POST /public/:clientId/frame': 'becomes the chart of accounts',
  'POST /exchange/:clientId/import': 'becomes postings, checked before', 'POST /assistant/:clientId/ask': 'stores nothing', 'POST /assistant/:clientId/letter.pdf': 'stores nothing',
  'POST /practice/post': 'firm only', 'POST /practice/papers/:kind/:id': 'firm only', 'POST /legal/matters/:id/documents': 'firm only', 'POST /legal/messages': 'firm only', 'POST /legal/comments/read': 'firm only', 'POST /legal/books': 'firm only', 'POST /legal/laws/state': 'firm only', 'POST /legal/rulings': 'firm only', 'POST /legal/papers': 'firm only', 'POST /legal/laws/:id/version': 'firm only', 'POST /legal/matters/:id/dictations': 'firm only', 'POST /system/import/:id/:file': 'firm only', 'POST /ledger/charts/import': 'firm only',
}

describe('nothing a client sends ends up where nobody looks', () => {
  test('every way in leads to a place where the firm works', async () => {
    const lost: string[] = []
    for (const [name, go] of Object.entries(ways)) {
      const { ids, seen } = await go().catch((e: Error) => { throw new Error(`${name}: ${e.message}`) })
      if (ids.length === 0) lost.push(`${name}: nothing stored`)
      await readWaiting(w.db)
      for (const id of ids) if (!(await seen(id))) lost.push(`${name}: ${JSON.stringify(w.db.one('SELECT id, name, kind, status, readState FROM documents WHERE id = ?', [id]))}`)
    }
    expect(lost).toEqual([])
  })

  test('a new route that takes files has to say where they go', () => {
    const routes = Object.values(modules).flatMap((m) => Object.keys(m.routes ?? {})).filter((r) => r.startsWith('POST '))
    expect(routes.filter((r) => !(r in ways) && !(r in elsewhere))).toEqual([])
  })
})
