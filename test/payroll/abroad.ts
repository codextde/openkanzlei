import { expect } from 'bun:test'
import { XMLParser } from 'fast-xml-parser'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import type { RequestKindName } from '../../src/core/payroll/requestKinds.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import type { World } from '../helpers.ts'
import { person } from './locked.ts'

/** A firm with one employee who works abroad: applies, writes the file, hands it in. */
export const abroadCase = (w: World, record: Partial<RecordInput> = {}) => {
  const p = person(w.db, { record: { firstName: 'Karla', lastName: 'Heide', svNumber: '15070685C108', birthDate: '1985-06-07', birthPlace: 'Halle', birthCountry: 'DE', sex: 'w', activityKey: '714022112', street: 'Hauptstr. 12 a', zip: '70173', city: 'Stuttgart', ...record }, settings: { companyNumber: '12345671', since: '2026-01', ...(record.site ? { sites: [{ number: record.site, name: 'Filiale', street: '', zip: '', city: '' }] } : {}) } })
  w.db.update('clients', p.client.id, { name: 'Muster GmbH', street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const clientId = p.client.id
  const ask = (kind: RequestKindName, start: string, end: string, data: object): Promise<number> => w.call('payroll.saveRequest', { clientId, employeeId: p.employeeId, kind, start, end, data })
  const files = () => w.call('payroll.svFiles', { clientId, month: '2027-01' })
  const ours = async () => (await files()).groups.filter((g: { procedure: string }) => ['a1', 'sva'].includes(g.procedure))
  /** The file of the only group goes out, over another way than ours. */
  const handIn = async () => {
    const [g] = await ours()
    const id = await w.call('payroll.writeSvFile', { clientId, month: '2027-01', procedure: g.procedure, receiver: g.receiver, id: g.id })
    await w.call('payroll.sentSvElsewhere', { clientId, id })
    return id as number
  }
  const requests = async () => (await w.call('payroll.requests', { clientId })).rows
  /** The record of the only application that is ready, read from its file. */
  const written = async () => {
    const { waiting } = await files()
    expect(waiting.filter((x: { what: string }) => /A1|SVA/.test(x.what))).toEqual([])
    const list = await ours()
    expect(list.map((g: { findings: unknown[] }) => g.findings)).toEqual([[]])
    const id = await w.call('payroll.writeSvFile', { clientId, month: '2027-01', procedure: list[0].procedure, receiver: list[0].receiver, id: list[0].id })
    const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!
    expect(checkXmlFile(list[0].procedure, text)).toEqual([])
    const [[name, record]] = Object.entries(new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: false }).parse(text).AGTOSV.Sendungs_Body) as [[string, any]]
    return { name, record, receiver: list[0].receiver as string }
  }
  return { ...p, clientId, ask, files, written, ours, handIn, requests }
}
