import { beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import { recallKind, recallXml, reversalUntil, reversalXml, sentGroups } from '../../src/core/bank/recall.ts'
import { directDebits } from '../../src/core/bank/sepa.ts'
import { addBankDays, bankDay } from '../../src/core/bank/target.ts'
import { addDays, today } from '../../src/core/dates.ts'
import type { Client } from '../../src/server/module.ts'
import { ledgerBalance } from '../../src/server/modules/bank/accounts.ts'
import { camtStatement, type DemoLine } from '../../src/server/modules/bank/demoStatement.ts'
import { type DocumentRow, readDocument } from '../../src/server/modules/files/service.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { openItems } from '../../src/server/modules/opos/service.ts'
import { createSession } from '../../src/server/modules/system/auth.ts'
import { currentClient, type World, world } from '../helpers.ts'

const own = 'DE02120300000000202051'
const theirs = 'DE02100100100006820101'
const other = 'DE02500105170137075030'
const parser = new XMLParser({ parseTagValue: false, ignoreAttributes: false, isArray: (n) => ['TxInf'].includes(n) })
const collected = directDebits({
  messageId: 'OK7-1', createdAt: '2026-11-13T10:00:00+01:00', owner: { name: 'Beispiel Handel GmbH', iban: own, bic: 'BYLADEM1001' }, creditorId: 'DE98ZZZ09999999999',
  groups: [
    { id: 'OK7-1-1', date: '2026-11-16', collective: true, scheme: 'CORE', sequence: 'RCUR', payments: [
      { name: 'Erika Mustermann', iban: theirs, bic: 'PBNKDEFFXXX', amount: 11_272, text: 'R 1', endToEndId: 'P1-R1', mandate: { ref: 'M-1', date: '2026-01-15' } },
      { name: 'Übungsgut & Söhne KG', iban: other, amount: 5_000, text: 'R 2', endToEndId: 'P2-R2', mandate: { ref: 'M-2', date: '2026-02-01' } },
    ] },
    { id: 'OK7-1-2', date: '2026-11-30', collective: true, scheme: 'CORE', sequence: 'OOFF', payments: [{ name: 'Jan', iban: theirs, amount: 1, text: '', endToEndId: 'P3', mandate: { ref: 'M-3', date: '2026-02-01' } }] },
  ],
})
const [first, second] = sentGroups(collected)
const common = { messageId: 'OK7-R1', createdAt: '2026-11-14T10:00:00+01:00' }

describe('Rückruf nach Anlage 3 DFÜ-Abkommen, Kapitel 11', () => {
  test('Was in der ersten Datei stand, kommt genau so wieder', () => {
    expect(first).toMatchObject({ messageId: 'OK7-1', groupId: 'OK7-1-1', count: '2', sum: '162.72', date: '2026-11-16', scheme: 'CORE', sequence: 'RCUR', creditor: { id: 'DE98ZZZ09999999999', iban: own, bic: 'BYLADEM1001' } })
    expect(first!.debits[1]).toEqual({ endToEndId: 'P2-R2', amount: '50.00', mandate: { ref: 'M-2', date: '2026-02-01' }, name: 'Übungsgut & Söhne KG', iban: other, bic: null })
  })
  test('camt.055: einzelne Lastschrift mit Mandat, Zahler und Fälligkeit; Anzahl und Summe des ganzen Sammlers', () => {
    const doc = parser.parse(recallXml({ ...common, reason: 'DUPL', group: first!, debits: [first!.debits[0]!] })).Document.CstmrPmtCxlReq
    expect(doc.Assgnmt).toMatchObject({ Id: 'OK7-R1', Assgnr: { Pty: { Nm: 'Beispiel Handel GmbH' } }, Assgne: { Agt: { FinInstnId: { BICFI: 'BYLADEM1001' } } } })
    const { Case, TxInf, ...rest } = doc.Undrlyg.OrgnlPmtInfAndCxl
    expect(Case.Cretr.Pty).toEqual({ Nm: 'Beispiel Handel GmbH', Id: { OrgId: { Othr: { Id: own } } } })
    expect(rest).toEqual({ OrgnlPmtInfId: 'OK7-1-1', OrgnlGrpInf: { OrgnlMsgId: 'OK7-1', OrgnlMsgNmId: 'pain.008.001.08' }, NbOfTxs: '2', CtrlSum: '162.72', PmtInfCxl: 'false' })
    expect(TxInf).toEqual([{ OrgnlEndToEndId: 'P1-R1', OrgnlInstdAmt: { '#text': '112.72', '@_Ccy': 'EUR' }, OrgnlReqdColltnDt: '2026-11-16', CxlRsnInf: { Rsn: { Cd: 'DUPL' } }, OrgnlTxRef: { MndtRltdInf: { MndtId: 'M-1' }, Dbtr: { Nm: 'Erika Mustermann' }, DbtrAcct: { Id: { IBAN: theirs } } } }])
  })
  test('camt.055: der ganze Sammler ohne einzelne Zeilen', () => {
    const group = parser.parse(recallXml({ ...common, reason: 'CUST', group: second!, debits: second!.debits })).Document.CstmrPmtCxlReq.Undrlyg.OrgnlPmtInfAndCxl
    expect(group).toMatchObject({ PmtInfCxl: 'true', CxlRsnInf: { Rsn: { Cd: 'CUST' } } })
    expect(group.TxInf).toBeUndefined()
  })
  test('pain.007: jede Lastschrift mit dem vollen Betrag, Grund und Bezug auf die erste', () => {
    const doc = parser.parse(reversalXml({ ...common, reason: 'AM05', group: first!, debits: first!.debits })).Document.CstmrPmtRvsl
    expect(doc.GrpHdr).toMatchObject({ MsgId: 'OK7-R1', NbOfTxs: '2', CtrlSum: '162.72' })
    expect(doc.OrgnlGrpInf).toEqual({ OrgnlMsgId: 'OK7-1', OrgnlMsgNmId: 'pain.008.001.08' })
    const [a, b] = doc.OrgnlPmtInfAndRvsl.TxInf
    expect(a).toMatchObject({ OrgnlEndToEndId: 'P1-R1', OrgnlInstdAmt: { '#text': '112.72' }, RvsdInstdAmt: { '#text': '112.72' }, RvslRsnInf: { Rsn: { Cd: 'AM05' } } })
    expect(a.OrgnlTxRef).toMatchObject({ ReqdColltnDt: '2026-11-16', PmtTpInf: { LclInstrm: { Cd: 'CORE' }, SeqTp: 'RCUR' }, MndtRltdInf: { MndtId: 'M-1', DtOfSgntr: '2026-01-15' }, Dbtr: { Pty: { Nm: 'Erika Mustermann' } }, DbtrAgt: { FinInstnId: { BICFI: 'PBNKDEFFXXX' } } })
    expect(b.OrgnlTxRef.DbtrAgt.FinInstnId.Othr.Id).toBe('NOTPROVIDED')
  })
  // EPC016-06, 4.3.4: from the settlement date and within five bank days after the due date.
  test('Bis zur Fälligkeit Rückruf, danach fünf Banktage Storno', () => {
    expect([recallKind('2026-12-23', '2026-12-22'), recallKind('2026-12-23', '2026-12-23')]).toEqual(['recall', 'reversal'])
    expect(reversalUntil('2026-12-23')).toBe('2026-12-31')
  })
  /** RECALL_XSD names a folder with the schemas from ebics.de, which may not be passed on. */
  const schemas = process.env.RECALL_XSD
  test.skipIf(!schemas || !existsSync(schemas) || !Bun.which('xmllint')).each([['camt.055.001.05', recallXml, 1], ['camt.055.001.05', recallXml, 2], ['pain.007.001.09_GBIC_5', reversalXml, 2]] as const)('Gegen das Schema %s', (schema, build, count) => {
    const path = join(mkdtempSync(join(tmpdir(), 'recall-')), 'file.xml')
    writeFileSync(path, build({ ...common, reason: build === recallXml ? 'DUPL' : 'MS02', group: first!, debits: first!.debits.slice(0, count) }))
    expect(Bun.spawnSync(['xmllint', '--noout', '--schema', join(schemas!, `${schema}.xsd`), path]).stderr.toString()).toContain('validates')
  })
})

describe('Lastschriften zurückholen', () => {
  let w: World
  let client: Client
  let accountId: number
  let ids: number[]
  let runId: number
  const due = addBankDays(today(), 3)
  const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
  const upload = async (body: string) => {
    const form = new FormData()
    form.append('file', new File([body], 'a.xml'))
    return (await (await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })).json()) as any
  }
  const statement = (number: number, date: string, opening: number, lines: DemoLine[]) => camtStatement({ iban: own, owner: 'Test GmbH', number, from: date, to: date, opening, lines })
  const run = () => call('run', { id: runId })
  const open = () => openItems(w.db, client.id, { asOf: addDays(today(), 60) }).map((i) => [i.doc1, i.open])
  const xmlOf = (documentId: number) => new TextDecoder().decode(readDocument(w.db, w.db.one<DocumentRow>('SELECT * FROM documents WHERE id = ?', [documentId])!))

  beforeEach(async () => {
    w = await world()
    client = currentClient(w.db, { name: 'Test GmbH', creditorId: 'DE98ZZZ09999999999' })
    accountId = (await call('saveAccount', { kind: 'giro', name: 'Girokonto', account: '1200', iban: own, bic: 'BYLADEM1001' })).id
    const entries = [['10001', 'Erika Mustermann', theirs, 'R-101', 11_900], ['10002', 'Jan Novak', other, 'R-102', 23_800]].map(([account, name, iban, doc1, amount], i) => {
      savePartner(w.db, client, { kind: 'customer', name: name as string, account: account as string, iban: iban as string, mandateRef: `M-${i}`, mandateDate: addDays(today(), -30) })
      return post(w.db, client.id, [{ date: addDays(today(), -20), amount: amount as number, side: 'S', account: account as string, contra: '8400', doc1: doc1 as string, text: 'x' }])[0]!
    })
    ids = (await call('payItems', { kind: 'customer', date: due, perPartner: true, items: [{ entryId: entries[0], amount: 11_900, discount: 0 }, { entryId: entries[1], amount: 23_800, discount: 0 }] })).ids
    await call('approve', { ids })
    runId = (await call('exportPayments', { ids, bankAccountId: accountId })).runs[0].id
  })
  /** As if the file had gone out days ago. */
  const collectedOn = (date: string) => {
    w.db.run('UPDATE bankPayments SET date = ?', [date])
    w.db.run('UPDATE bankRuns SET date = ?', [date])
  }

  test('Rückruf vor der Fälligkeit: Datei mit Grund, kein zweiter, erst die Antwort der Bank öffnet die Zahlung wieder', async () => {
    await expect(call('recall', { ids: [ids[0]], kind: 'recall', reason: 'AM05' })).rejects.toThrow('Grund')
    await expect(call('recall', { ids: [ids[0]], kind: 'reversal', reason: 'AM05' })).rejects.toThrow('noch nicht fällig')
    const { ids: [id] } = await call('recall', { ids: [ids[0]], kind: 'recall', reason: 'DUPL' })
    let { payments, recalls } = await run()
    expect(recalls).toMatchObject([{ id, kind: 'recall', reason: 'DUPL', count: 1, amount: 11_900, state: 'open' }])
    expect(payments.map((p: any) => [p.id, p.status, p.recalled])).toEqual([[ids[0], 'exported', 'recall'], [ids[1], 'exported', null]])
    expect(xmlOf(recalls[0].documentId)).toContain('camt.055.001.05')
    await expect(call('recall', { ids, kind: 'recall', reason: 'DUPL' })).rejects.toThrow('schon zurückgerufen')
    await call('recallDone', { id, done: true })
    ;({ payments, recalls } = await run())
    expect(recalls[0].state).toBe('done')
    expect(payments.map((p: any) => p.id)).toEqual([ids[1]])
    expect((await call('payments')).rows).toMatchObject([{ id: ids[0], status: 'open', note: 'Zurückgerufen: Doppelt eingereicht' }])
  })

  test('Lehnt die Bank ab, bleibt der Einzug und lässt sich noch einmal zurückrufen', async () => {
    const { ids: [id] } = await call('recall', { ids, kind: 'recall', reason: 'CUST' })
    expect(xmlOf((await run()).recalls[0].documentId)).toContain('<PmtInfCxl>true</PmtInfCxl>')
    await call('recallDone', { id, done: false })
    await expect(call('recallDone', { id, done: true })).rejects.toThrow('schon erledigt')
    expect((await run()).payments.map((p: any) => [p.status, p.recalled])).toEqual([['exported', null], ['exported', null]])
    await call('recall', { ids: [ids[1]], kind: 'recall', reason: 'TECH' })
    expect((await run()).recalls.map((r: any) => r.state)).toEqual(['open', 'refused'])
  })

  test('Storno nach dem Einzug: der Umsatz bekommt einen Vorschlag, die Rechnung ist wieder offen', async () => {
    const day = bankDay(addDays(today(), -4))
    collectedOn(day)
    const xml = xmlOf((await run()).run.documentId)
    const e2e = [...xml.matchAll(/<EndToEndId>([^<]+)/g)].map((m) => m[1]!)
    await upload(statement(1, day, 0, [{ date: day, amount: 35_700, text: 'Lastschriften', batchId: xml.match(/<PmtInfId>([^<]+)/)![1]! }]))
    const [credit] = (await call('transactions', { accountId, from: day, to: day })).rows
    await call('book', { items: [{ id: credit.id, lines: credit.proposal.lines, paymentIds: credit.proposal.paymentIds }] })
    expect(open()).toEqual([])
    await expect(call('recall', { ids: [ids[0]], kind: 'recall', reason: 'DUPL' })).rejects.toThrow('schon fällig')

    const { ids: [id] } = await call('recall', { ids: [ids[0]], kind: 'reversal', reason: 'AM05' })
    expect(xmlOf((await run()).recalls[0].documentId)).toContain('pain.007.001.09')
    const back = bankDay(today())
    await upload(statement(2, back, 35_700, [{ date: back, amount: -11_900, name: 'Erika Mustermann', text: 'Storno', endToEndId: e2e[0]! }]))
    const [debit] = (await call('transactions', { accountId, from: back, to: back, state: 'open' })).rows
    expect(debit.proposal).toMatchObject({ kind: 'return', confidence: 0.99, lines: [{ amount: -11_900, contra: '10001', doc1: 'R-101' }] })
    await call('book', { items: [{ id: debit.id, lines: debit.proposal.lines }] })
    expect(open()).toEqual([['R-101', 11_900]])
    expect(ledgerBalance(w.db, client.id, '1200', addDays(today(), 60))).toBe(23_800)
    let { payments, recalls } = await run()
    expect(recalls).toMatchObject([{ id, state: 'done' }])
    expect(payments.map((p: any) => [p.status, p.recalled])).toEqual([['paid', 'reversal'], ['paid', null]])
    await call('undo', { ids: [debit.id] })
    ;({ recalls } = await run())
    expect(recalls[0].state).toBe('open')
  })

  test('Nach fünf Banktagen nimmt keine Bank mehr ein Storno; Überweisungen gehören nicht hierher', async () => {
    collectedOn(addDays(today(), -30))
    await expect(call('recall', { ids, kind: 'reversal', reason: 'MS02' })).rejects.toThrow('fünf Banktage')
    w.db.run("UPDATE bankPayments SET kind = 'transfer', date = ? WHERE id = ?", [due, ids[0]!])
    await expect(call('recall', { ids: [ids[0]], kind: 'recall', reason: 'CUST' })).rejects.toThrow('Lastschriften')
  })

  test.each([['reopen', () => ({ ids })], ['cancelRun', () => ({ id: runId })]] as const)('Solange ein Rückruf offen ist, geht dieselbe Lastschrift nicht ein zweites Mal hinaus: %s', async (how, input) => {
    const { ids: [id] } = await call('recall', { ids: [ids[0]], kind: 'recall', reason: 'CUST' })
    await expect(call(how, input())).rejects.toThrow('noch nicht geantwortet')
    expect((await run()).payments.map((p: any) => p.status)).toEqual(['exported', 'exported'])
    await call('recallDone', { id, done: false })
    await call(how, input())
    expect((await call('payments')).rows).toHaveLength(2)
  })

  test('Vier Augen: ein Storno gibt eine zweite Person frei, erst dann gibt es eine Datei', async () => {
    await call('saveSettings', { fourEyes: true, booking: 'statement', collective: true })
    collectedOn(bankDay(addDays(today(), -4)))
    const person = (name: string, level: string) => w.db.insert('users', { name, email: `${name}@test.example`, kind: 'staff', role: 'staff', allClients: 1, perms: JSON.stringify({ bank: level }), createdAt: '2026-01-01', passwordHash: 'x' })
    const [anna, bert, carl] = [person('anna', 'commit'), person('bert', 'commit'), person('carl', 'read')]
    const cookie = (userId: number) => `ok_session=${createSession(w.db, userId)}`
    const as = async (userId: number, name: string, input: Record<string, unknown>) => {
      const response = await w.fetch(`bank.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookie(userId) }, body: JSON.stringify({ clientId: client.id, ...input }) })
      const body = (await response.json()) as any
      if (!response.ok) throw new Error(body.error)
      return body
    }
    const { ids: [id] } = await as(anna, 'recall', { ids: [ids[0]], kind: 'reversal', reason: 'MS02' })
    const waiting = await as(anna, 'run', { id: runId })
    expect(waiting).toMatchObject({ recalls: [{ id, state: 'waiting', mine: true, documentId: null }] })
    expect(waiting.payments.find((p: any) => p.id === ids[0]).recalled).toBe('waiting')
    const file = (userId: number) => w.fetch(`bank/${client.id}/recalls/${id}/file`, { headers: { cookie: cookie(userId) } })
    expect((await file(anna)).status).toBe(400)
    // Not among the documents either, where everybody may load it.
    expect(w.db.value("SELECT COUNT(*) FROM documents WHERE title LIKE 'Storno%'")).toBe(0)
    await expect(as(anna, 'approveRecall', { id })).rejects.toThrow('zweite Person')
    await expect(as(carl, 'approveRecall', { id })).rejects.toThrow()
    await expect(as(bert, 'recallDone', { id, done: true })).rejects.toThrow('noch nicht freigegeben')
    await as(bert, 'approveRecall', { id })
    await expect(as(bert, 'approveRecall', { id })).rejects.toThrow('schon freigegeben')
    expect((await as(anna, 'run', { id: runId })).recalls).toMatchObject([{ state: 'open' }])
    expect(await (await file(anna)).text()).toContain('pain.007.001.09')

    // Whoever made it may drop it; the debit is free again.
    const { ids: [second] } = await as(anna, 'recall', { ids: [ids[1]], kind: 'reversal', reason: 'MS02' })
    await as(anna, 'recallDone', { id: second, done: false })
    expect((await as(anna, 'run', { id: runId })).payments.map((p: any) => p.recalled)).toEqual(['reversal', null])
  })
  test('Wartet das Storno länger als fünf Banktage auf die Freigabe, geht es nicht mehr hinaus', async () => {
    await call('saveSettings', { fourEyes: true, booking: 'statement', collective: true })
    collectedOn(bankDay(addDays(today(), -4)))
    const { ids: [id] } = await call('recall', { ids: [ids[0]], kind: 'reversal', reason: 'MS02' })
    w.db.run('UPDATE bankRecalls SET createdBy = NULL')
    collectedOn(addDays(today(), -30))
    await expect(call('approveRecall', { id })).rejects.toThrow('fünf Banktage')
  })
})
