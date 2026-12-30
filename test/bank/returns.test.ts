import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import type { Client } from '../../src/server/module.ts'
import { parseCamt } from '../../src/core/bank/camt.ts'
import { parseMt940 } from '../../src/core/bank/mt940.ts'
import { nextStep, reasonCode, reasonText } from '../../src/core/bank/returns.ts'
import { addBankDays } from '../../src/core/bank/target.ts'
import { addDays, today } from '../../src/core/dates.ts'
import { camtStatement, type DemoLine } from '../../src/server/modules/bank/demoStatement.ts'
import { addPayments } from '../../src/server/modules/bank/service.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { openItems } from '../../src/server/modules/opos/service.ts'
import { currentClient, type World, world } from '../helpers.ts'

const own = 'DE89370400440532013000'
const theirs = 'DE02120300000000202051'

test('Gründe: ISO-Code aus CAMT und Schlüssel aus MT940 führen zum selben Text', () => {
  const sample = (name: string) => readFileSync(`${import.meta.dir}/../../src/data/formats/samples/${name}`, 'utf8')
  const back = [parseCamt(sample('camt.053.001.08.xml')), parseMt940(sample('mt940.sta'))].map(([s]) => s!.lines.find((l) => l.returned)!)
  expect(back.map((l) => reasonCode(l.reason))).toEqual(['AM04', 'AM04'])
  expect(back[1]!.reason).toBe('906')
  expect(parseMt940(sample('mt940.sta'))[0]!.lines[2]!.reason).toBeNull()
  expect([reasonText('AM04'), nextStep('AM04')]).toEqual(['Konto nicht gedeckt', 'again'])
  expect([reasonText('ZZ99'), nextStep('ZZ99'), reasonText(null)]).toEqual(['Code ZZ99', 'ask', 'Ohne Angabe von Gründen'])
})

describe('Rückgaben', () => {
  let w: World
  let client: Client
  let accountId: number
  let partnerId: number
  let invoice: number
  const call = <T = any>(name: string, input: Record<string, unknown> = {}) => w.call<T>(`bank.${name}`, { clientId: client.id, ...input })
  const upload = async (body: string) => {
    const form = new FormData()
    form.append('file', new File([body], 'a.xml'))
    return (await (await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })).json()) as any
  }
  const statement = (number: number, opening: number, lines: DemoLine[]) => upload(camtStatement({ iban: own, owner: 'Test GmbH', number, from: lines[0]!.date, to: lines.at(-1)!.date, opening, lines }))
  const day = addDays(today(), -5)

  beforeEach(async () => {
    w = await world()
    client = currentClient(w.db, { name: 'Test GmbH' })
    w.db.run("UPDATE clients SET creditorId = 'DE98ZZZ09999999999' WHERE id = ?", [client.id])
    accountId = (await call('saveAccount', { kind: 'giro', name: 'Girokonto', account: '1200', iban: own })).id
    partnerId = savePartner(w.db, client, { kind: 'customer', name: 'Kunde Ost', account: '10005', iban: theirs })
    await call('saveMandate', { partnerId, iban: theirs, ref: 'M-1', date: addDays(today(), -60), scheme: 'CORE', once: false })
    ;[invoice] = post(w.db, client.id, [{ date: addDays(today(), -20), amount: 53_500, side: 'S', account: '10005', contra: '8400', doc1: 'RE-7' }]) as [number]
  })
  /** Collected, booked, and returned three days later with a charge of 3,00 EUR. */
  const collectAndReturn = async (reason: string) => {
    await call('payItems', { kind: 'customer', date: today(), perPartner: true, items: [{ entryId: invoice, amount: 53_500, discount: 0 }] })
    const id = w.db.value<number>('SELECT id FROM bankPayments')!
    await call('approve', { ids: [id] })
    await call('exportPayments', { ids: [id], bankAccountId: accountId })
    const endToEndId = w.db.value<string>('SELECT endToEndId FROM bankPayments')!
    await statement(1, 0, [{ date: day, amount: 53_500, name: 'Kunde Ost', iban: theirs, endToEndId, text: 'RE-7' }])
    const list = async () => (await call('transactions', { accountId, from: day, to: today() })).rows
    let [row] = await list()
    await call('book', { items: [{ id: row.id, lines: row.proposal.lines, paymentIds: row.proposal.paymentIds }] })
    await statement(2, 53_500, [{ date: addDays(day, 3), amount: -53_800, name: 'Kunde Ost', iban: theirs, endToEndId, text: 'RE-7', returned: reason, fee: 300 }])
    ;[row] = await list()
    return { id, row }
  }

  test('Rücklastschrift: Grund, Entgelt, Zahlung und Rechnung hängen zusammen, neuer Einzug mit einem Klick', async () => {
    const { id, row } = await collectAndReturn('AM04')
    const { rows: [back] } = await call('returns')
    expect(back).toMatchObject({ kind: 'return', reason: 'AM04', reasonText: 'Konto nicht gedeckt', step: 'again', name: 'Kunde Ost', amount: -53_800, fee: 300, paymentId: id, open: true, booked: false, invoices: ['RE-7'], mandateProblem: null })
    expect(openItems(w.db, client.id)).toEqual([])
    await expect(call('returnAgain', { id: back.id })).rejects.toThrow('zuerst buchen')
    await call('book', { items: [{ id: row.id, lines: row.proposal.lines }] })
    expect(openItems(w.db, client.id)).toMatchObject([{ entryId: invoice, open: 53_500 }])
    const again = await call('returnAgain', { id: back.id })
    expect(w.db.one('SELECT kind, partnerId, amount, date, status, text FROM bankPayments WHERE id = ?', [again.paymentId])).toEqual({ kind: 'debit', partnerId, amount: 53_500, date: addBankDays(today(), 1), status: 'open', text: 'RE-7' })
    expect((await call('returns')).rows[0]).toMatchObject({ open: false, againId: again.paymentId })
    await expect(call('returnAgain', { id: back.id })).rejects.toThrow('schon')
  })

  test('Kein neuer Einzug, solange das Mandat fehlt; erledigen geht von Hand', async () => {
    const { row } = await collectAndReturn('MD01')
    await call('book', { items: [{ id: row.id, lines: row.proposal.lines }] })
    await call('removeMandate', { partnerId })
    const { rows: [back] } = await call('returns')
    expect(back).toMatchObject({ step: 'mandate', mandateProblem: 'Es gibt kein SEPA-Mandat.' })
    await expect(call('returnAgain', { id: back.id })).rejects.toThrow('SEPA-Mandat')
    await call('returnDone', { id: back.id, done: true, note: 'Kunde überweist' })
    expect((await call('returns')).rows[0]).toMatchObject({ open: false, note: 'Kunde überweist' })
    await call('returnDone', { id: back.id, done: false })
    expect((await call('returns')).rows[0].open).toBe(true)
  })

  test('Von der Bank abgelehnte Zahlung steht auch hier; Löhne nur für Personen mit Lohnrecht', async () => {
    const wage = { kind: 'transfer', purpose: 'salary', name: 'Erika Beispiel', iban: theirs, amount: 200_000, text: 'Lohn', date: today() } as const
    const ids = [(await call('savePayment', { ...wage, purpose: 'other', name: 'Lieferant', amount: 100 })).id, ...addPayments(w.db, client.id, [wage])]
    for (const id of ids) {
      await call('approve', { ids: [id] })
      const { runs: [run] } = await call('exportPayments', { ids: [id], bankAccountId: accountId })
      await upload(`<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.002.001.10"><CstmrPmtStsRpt><OrgnlGrpInfAndSts><OrgnlMsgId>${run.messageId}</OrgnlMsgId><OrgnlMsgNmId>pain.001</OrgnlMsgNmId></OrgnlGrpInfAndSts><OrgnlPmtInfAndSts><OrgnlPmtInfId>${run.messageId}-1</OrgnlPmtInfId><TxInfAndSts><OrgnlEndToEndId>P${id}</OrgnlEndToEndId><TxSts>RJCT</TxSts><StsRsnInf><Rsn><Cd>AC04</Cd></Rsn></StsRsnInf></TxInfAndSts></OrgnlPmtInfAndSts></CstmrPmtStsRpt></Document>`)
    }
    expect((await call('returns')).rows).toMatchObject([{ kind: 'reject', reason: 'AC04', step: 'account', name: 'Erika Beispiel' }, { kind: 'reject', name: 'Lieferant', amount: -100, open: true }])
    w.db.run("UPDATE users SET kind = 'staff', role = 'staff', perms = ?", [JSON.stringify({ stammdaten: 'read', bank: 'read' })])
    w.db.run('UPDATE users SET allClients = 1')
    const seen = await call('returns')
    expect(seen.rows.map((r: any) => r.name)).toEqual(['Lieferant'])
    expect(seen.hidden).toBe(1)
  })

  test('Rückgabe eines anderen Mandanten wird abgelehnt', async () => {
    await collectAndReturn('AM04')
    const { rows: [back] } = await call('returns')
    client = currentClient(w.db, { name: 'Andere GmbH' })
    await expect(call('returnAgain', { id: back.id })).rejects.toThrow('gibt es nicht')
    await expect(call('returnDone', { id: back.id, done: true })).rejects.toThrow('gibt es nicht')
    expect((await call('returns')).rows).toEqual([])
  })
})
