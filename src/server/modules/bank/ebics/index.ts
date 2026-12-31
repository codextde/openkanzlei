import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { addDays, formatDate, today } from '../../../../core/dates.ts'
import type { Db } from '../../../db.ts'
import { Failures } from '../../../jobs.ts'
import { AppError, type Client, client, fileResponse, type RouteCtx, zDate, zId } from '../../../module.ts'
import { ink, letterPdf } from '../../../pdf.ts'
import { getClient } from '../../../access.ts'
import { seal, unseal } from '../../../secrets.ts'
import { getDocument, readDocument } from '../../files/service.ts'
import { readStatements } from '../../documents/read/extract.ts'
import { type ImportResult, storeFile, tablesFor } from '../importer.ts'
import { fileOf, getRecall } from '../recalls.ts'
import { getRun } from '../runs.ts'
import { EbicsClient, generateKeys } from './client.ts'
import { type BankKeys, certificateDigest, keyDigest, keyNumbers, publicKeyOf, spelled, type UserKeys } from './keys.ts'
import { bankAddress, EbicsError, type Service, services } from './protocol.ts'

interface EbicsRow {
  id: number
  clientId: number
  bankName: string
  url: string
  hostId: string
  partnerId: string
  userId: string
  /** new: no keys at the bank. sent: letter on its way. keys: bank keys to compare. ready: in use. */
  state: 'new' | 'sent' | 'keys' | 'ready'
  keys: string | null
  bankKeys: string | null
  daily: number
  /** Orders are only handed over; somebody releases them in the bank's app. */
  transport: number
  lastFetch: string | null
  lastError: string | null
}

const getAccess = (db: Db, clientId: number, id: number): EbicsRow => {
  const row = db.one<EbicsRow>('SELECT * FROM bankEbics WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diesen Bankzugang gibt es nicht.')
  return row
}
const userKeys = (db: Db, row: EbicsRow): UserKeys => {
  if (!row.keys) throw new AppError('Für diesen Zugang gibt es noch keine Schlüssel.')
  return JSON.parse(unseal(db, row.keys)) as UserKeys
}
const connect = (db: Db, row: EbicsRow) => new EbicsClient(row, userKeys(db, row), row.bankKeys ? (JSON.parse(row.bankKeys) as BankKeys) : null)
const ready = (row: EbicsRow) => {
  if (row.state !== 'ready') throw new AppError('Der Bankzugang ist noch nicht fertig eingerichtet.')
  return row
}
const log = (db: Db, row: EbicsRow, action: string, ok: boolean, text: string, userId: number | null) => db.insert('bankEbicsLog', { ebicsId: row.id, at: new Date().toISOString(), action, ok, text, userId })

const busy = new Set<number>()
/** One conversation with a bank at a time; its result or refusal is noted. */
async function talk(db: Db, row: EbicsRow, action: string, userId: number | null, run: () => Promise<string>): Promise<string> {
  if (busy.has(row.id)) throw new AppError('Mit dieser Bank läuft gerade eine Übertragung.')
  busy.add(row.id)
  try {
    const text = await run()
    log(db, row, action, true, text, userId)
    return text
  } catch (error) {
    log(db, row, action, false, error instanceof AppError ? error.message : 'Unerwarteter Fehler', userId)
    throw error
  } finally {
    busy.delete(row.id)
  }
}

/** The bank does not know the order type or has not opened it for us. */
const notOffered = (error: unknown) => error instanceof EbicsError && ['090003', '091005', '091006', '091112'].includes(error.code)

/** Files that cannot be stored yet stay at the bank and come again with the next call. */
function keep(db: Db, client: Client, label: string, userId: number | null) {
  return async (bytes: Uint8Array) => {
    const results: ImportResult[] = []
    for await (const f of readStatements({ files: [{ name: `${label}-${today()}.zip`, bytes }], tables: tablesFor(db, client, {}) })) results.push(storeFile(db, client, f, { source: 'ebics', userId }))
    const failed = results.flatMap((r) => (r.state === 'account' ? [`Das Konto ${r.iban ?? r.holderAccount ?? ''} ist noch nicht als Bankkonto angelegt.`] : r.state === 'error' ? [`${r.file}: ${r.error}`] : r.state === 'paper' ? [`${r.file}: Die Umsätze in der PDF-Datei sind nicht eindeutig. Bitte bei Bank von Hand einlesen.`] : []))
    if (failed.length) throw new AppError([...new Set(failed)].join(' '))
    const done = results.filter((r) => r.state === 'done')
    return { statements: done.flatMap((r) => r.statements), messages: done.flatMap((r) => r.message ?? []) }
  }
}

async function fetchStatements(db: Db, row: EbicsRow, userId: number | null, range?: { from: string; to: string }): Promise<string> {
  const owner = getClient(db, row.clientId)
  const bank = connect(db, ready(row))
  try {
    const text = await talk(db, row, 'Abruf', userId, async () => {
      const get = (service: Service) => bank.download(service, keep(db, owner, service.label, userId), range)
      const got = await get(services.C53).catch((error) => {
        if (notOffered(error)) return get(services.Z53)
        throw error
      })
      const reports: string[] = []
      const open = db.value<number>("SELECT COUNT(*) FROM bankPayments p JOIN bankRuns r ON r.id = p.runId WHERE p.clientId = ? AND r.sentAt IS NOT NULL AND p.status = 'exported' AND p.transactionId IS NULL", [row.clientId])!
      if (open) for (const service of [services.CRZ, services.CDZ]) {
        const report = await get(service).catch((error) => {
          if (notOffered(error)) return null
          throw error
        })
        reports.push(...(report?.messages ?? []))
      }
      const added = got?.statements.reduce((n, s) => n + s.added, 0) ?? 0
      return [got ? `${got.statements.length} ${got.statements.length === 1 ? 'Auszug' : 'Auszüge'} mit ${added} neuen Umsätzen.` : 'Keine neuen Auszüge.', ...new Set(reports)].join(' ')
    })
    db.run('UPDATE bankEbics SET lastFetch = ?, lastError = NULL WHERE id = ?', [new Date().toISOString(), row.id])
    return text
  } catch (error) {
    if (error instanceof AppError) db.update('bankEbics', row.id, { lastError: error.message })
    throw error
  }
}

/** Daily job. One bank out of order does not stop the others. */
export async function fetchAll(db: Db): Promise<void> {
  const failed = new Failures('Abholen der Kontoauszüge')
  for (const row of db.all<EbicsRow>("SELECT e.* FROM bankEbics e JOIN clients c ON c.id = e.clientId WHERE e.state = 'ready' AND e.daily = 1 AND c.archived = 0"))
    await fetchStatements(db, row, null).catch((error) => {
      // What the bank answered stands in the log of the connection.
      if (!(error instanceof AppError)) failed.add(row.clientId, error)
    })
  failed.report(db)
}

const id35 = (label: string) => z.string().trim().min(1, `${label} fehlt`).max(35).regex(/^[A-Za-z0-9,=]+$/, `${label}: nur Buchstaben und Ziffern`)
const address = z.string().trim().max(300)

const hashes = (row: EbicsRow) => {
  if (!row.bankKeys) return []
  const keys = JSON.parse(row.bankKeys) as BankKeys
  return (['X002', 'E002'] as const).map((name) => ({ name, key: spelled(keyDigest(keys[name].key)), certificate: keys[name].certificate ? spelled(certificateDigest(keys[name].certificate)) : null }))
}

export const ebicsApi = {
  ebics: client('bank:read', {}, (c) =>
    c.db.all<EbicsRow>('SELECT * FROM bankEbics WHERE clientId = ? ORDER BY id', [c.clientId]).map(({ keys, bankKeys, ...row }) => ({
      ...row, hasKeys: keys !== null, hashes: hashes({ keys, bankKeys, ...row }),
      log: c.db.all<{ id: number; at: string; action: string; ok: number; text: string; byName: string | null }>('SELECT l.id, l.at, l.action, l.ok, l.text, u.name AS byName FROM bankEbicsLog l LEFT JOIN users u ON u.id = l.userId WHERE l.ebicsId = ? ORDER BY l.id DESC LIMIT 20', [row.id]),
    })),
  ),
  saveEbics: client('bank:commit', { id: zId.optional(), bankName: z.string().trim().min(1, 'Name der Bank fehlt').max(80), url: address, hostId: id35('Host-ID'), partnerId: id35('Kunden-ID'), userId: id35('Teilnehmer-ID'), daily: z.boolean(), transport: z.boolean() }, (c, { id, ...input }) => {
    bankAddress(input.url)
    if (!id) {
      const made = c.db.insert('bankEbics', { ...input, clientId: c.clientId, createdAt: new Date().toISOString() })
      c.audit('create', 'bankEbics', made, input)
      return { id: made }
    }
    const row = getAccess(c.db, c.clientId, id)
    if (row.state !== 'new' && (['url', 'hostId', 'partnerId', 'userId'] as const).some((k) => row[k] !== input[k])) throw new AppError('Die Schlüssel sind schon bei der Bank. Für andere Kennungen bitte zuerst „Neu beginnen“ wählen.')
    c.db.update('bankEbics', id, input)
    c.audit('update', 'bankEbics', id, input)
    return { id }
  }),
  removeEbics: client('bank:commit', { id: zId }, (c, i) => {
    const row = getAccess(c.db, c.clientId, i.id)
    c.db.remove('bankEbics', row.id)
    c.audit('delete', 'bankEbics', row.id, { bankName: row.bankName })
    return true
  }),
  /** Throws the keys away; the bank has to reset the user as well. */
  resetEbics: client('bank:commit', { id: zId }, (c, i) => {
    const row = getAccess(c.db, c.clientId, i.id)
    c.db.run("UPDATE bankEbics SET state = 'new', keys = NULL, bankKeys = NULL, lastError = NULL WHERE id = ?", [row.id])
    log(c.db, row, 'Neu begonnen', true, 'Die bisherigen Schlüssel sind gelöscht.', c.user.id)
    c.audit('reset', 'bankEbics', row.id)
    return true
  }),
  /** Generates our keys and hands the public halves to the bank (INI, HIA). */
  sendEbicsKeys: client('bank:commit', { id: zId }, async (c, i) => {
    const row = getAccess(c.db, c.clientId, i.id)
    if (row.state !== 'new') throw new AppError('Die Schlüssel sind schon übertragen.')
    return talk(c.db, row, 'Schlüssel übertragen', c.user.id, async () => {
      // Kept before the first call: what the bank has must not get lost when the line breaks.
      if (!row.keys) c.db.update('bankEbics', row.id, { keys: (row.keys = seal(c.db, JSON.stringify(await generateKeys(c.client.name, process.env.NODE_ENV === 'test' ? 2048 : 4096)))) })
      await connect(c.db, row).sendKeys()
      c.db.update('bankEbics', row.id, { state: 'sent' })
      c.audit('sendKeys', 'bankEbics', row.id)
      return 'Die Schlüssel sind bei der Bank. Jetzt fehlt der unterschriebene Brief.'
    })
  }),
  /** HPB: works as soon as the bank has checked the letter. */
  fetchEbicsKeys: client('bank:commit', { id: zId }, async (c, i) => {
    const row = getAccess(c.db, c.clientId, i.id)
    if (row.state === 'new') throw new AppError('Bitte zuerst die eigenen Schlüssel übertragen.')
    return talk(c.db, row, 'Bankschlüssel geholt', c.user.id, async () => {
      const keys = await new EbicsClient(row, userKeys(c.db, row)).fetchBankKeys()
      c.db.update('bankEbics', row.id, { bankKeys: JSON.stringify(keys), state: 'keys' })
      return 'Die Schlüssel der Bank sind da. Bitte mit den Angaben der Bank vergleichen.'
    })
  }),
  confirmEbicsKeys: client('bank:commit', { id: zId }, (c, i) => {
    const row = getAccess(c.db, c.clientId, i.id)
    if (row.state !== 'keys') throw new AppError('Es gibt keine Bankschlüssel zu bestätigen.')
    c.db.update('bankEbics', row.id, { state: 'ready' })
    log(c.db, row, 'Bankschlüssel bestätigt', true, 'Die Hashwerte stimmen mit den Angaben der Bank überein.', c.user.id)
    c.audit('confirmKeys', 'bankEbics', row.id, hashes(row))
    return true
  }),
  /** Without days the bank sends what was not fetched yet. */
  fetchEbics: client('bank:write', { id: zId, from: zDate.optional(), to: zDate.optional() }, (c, i) => {
    if (i.from && i.from < addDays(today(), -400)) throw new AppError('Banken halten Auszüge nur einige Monate bereit. Bitte einen kürzeren Zeitraum wählen.', 'from')
    return fetchStatements(c.db, getAccess(c.db, c.clientId, i.id), c.user.id, i.from ? { from: i.from, to: i.to ?? today() } : undefined)
  }),
  sendRun: client('bank:commit', { id: zId, ebicsId: zId }, async (c, i) => {
    const row = ready(getAccess(c.db, c.clientId, i.ebicsId))
    const run = getRun(c.db, c.clientId, i.id)
    if (run.cancelledAt) throw new AppError('Diese Datei ist zurückgenommen.')
    if (run.sentAt) throw new AppError(`Diese Datei ist schon am ${formatDate(run.sentAt.slice(0, 10))} gesendet worden.`)
    const xml = new TextDecoder().decode(readDocument(c.db, getDocument(c.db, c.clientId, run.documentId!)))
    // Banks compare the name of the payee; only files with several payments may skip that.
    const service = run.scheme === 'AXZ' ? services.AXZ : run.kind === 'transfer' ? (run.count > 1 ? services.CCT : services.CTV) : run.scheme === 'B2B' ? services.CDB : services.CDD
    return talk(c.db, row, `Auftrag ${run.messageId}`, c.user.id, async () => {
      const orderId = await connect(c.db, row).upload(service, xml, !row.transport)
      c.db.update('bankRuns', run.id, { sentAt: new Date().toISOString(), orderId })
      c.audit('send', 'bankRun', run.id, { ebicsId: row.id, orderId, service: service.label })
      return `Datei übertragen${orderId ? `, Auftragsnummer ${orderId}` : ''}. ${row.transport ? 'Bitte noch in der App oder im Portal der Bank freigeben.' : 'Der Auftrag ist mit Ihrer elektronischen Unterschrift freigegeben.'}`
    })
  }),
  sendRecall: client('bank:commit', { id: zId, ebicsId: zId }, async (c, i) => {
    const row = ready(getAccess(c.db, c.clientId, i.ebicsId))
    const r = getRecall(c.db, c.clientId, i.id)
    if (r.sentAt || r.result) throw new AppError('Diese Datei ist schon gesendet oder erledigt.')
    const xml = new TextDecoder().decode(readDocument(c.db, getDocument(c.db, c.clientId, fileOf(r))))
    const service = r.kind === 'recall' ? services.C55 : services.C07
    return talk(c.db, row, `Auftrag ${r.messageId}`, c.user.id, async () => {
      const orderId = await connect(c.db, row).upload(service, xml, !row.transport)
      c.db.update('bankRecalls', r.id, { sentAt: new Date().toISOString(), orderId })
      c.audit('send', 'bankRecall', r.id, { ebicsId: row.id, orderId, service: service.label })
      return `${r.kind === 'recall' ? 'Rückruf' : 'Storno'} übertragen${orderId ? `, Auftragsnummer ${orderId}` : ''}.${row.transport ? ' Bitte noch in der App oder im Portal der Bank freigeben.' : ''}`
    })
  }),
}

const purposes = { A006: 'Elektronische Unterschrift', X002: 'Authentifikation', E002: 'Verschlüsselung' }

/** The paper that makes the keys valid: signed by the holder, checked by the bank. */
async function letter(c: RouteCtx): Promise<Response> {
  const owner = c.requireClient(Number(c.params.clientId), 'bank:commit')
  const row = getAccess(c.db, owner.id, Number(c.params.id))
  if (row.state === 'new') throw new AppError('Den Brief gibt es, sobald die Schlüssel bei der Bank sind.')
  const keys = userKeys(c.db, row)
  const names = ['A006', 'X002', 'E002'] as const
  const line = (label: string): Content => ({ margin: [0, 26, 0, 0], stack: [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.5 }] }, { text: label, fontSize: 7.5, color: ink.muted }] })
  const bytes = await letterPdf(c.db, {
    from: owner, to: { name: row.bankName }, subject: 'EBICS: Initialisierungsbrief',
    facts: [['Host-ID', row.hostId], ['Kunden-ID', row.partnerId], ['Teilnehmer-ID', row.userId], ['Version', 'EBICS 3.0 (H005)']],
    content: [
      { text: 'Guten Tag,\n\nich habe die folgenden öffentlichen Schlüssel elektronisch übertragen und bitte Sie, den Teilnehmer freizuschalten.', margin: [0, 0, 0, 6] },
      ...names.map<Content>((name) => ({
        margin: [0, 8, 0, 0], unbreakable: true,
        stack: [{ text: `${purposes[name]} (${name}), RSA ${keyNumbers(publicKeyOf(keys[name].certificate)).bits} Bit`, bold: true }, { text: 'SHA-256 des Zertifikats', fontSize: 7.5, color: ink.muted }, ...halves(spelled(certificateDigest(keys[name].certificate))).map((text) => ({ text, fontSize: 10, characterSpacing: 0.4 }))],
      })),
      { columns: [line('Ort, Datum'), line('Name, Unterschrift des Teilnehmers')], margin: [0, 10, 0, 0] },
      { text: 'Anlage: Zertifikate', bold: true, fontSize: 11, pageBreak: 'before', margin: [0, 0, 0, 4] },
      ...names.map<Content>((name) => ({ margin: [0, 6, 0, 0], unbreakable: true, stack: [{ text: name, bold: true }, { text: `-----BEGIN CERTIFICATE-----\n${keys[name].certificate.match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----`, fontSize: 6.5, lineHeight: 1.05 }] })),
    ],
  })
  return fileResponse(bytes, `Initialisierungsbrief ${row.bankName}.pdf`, 'application/pdf', true)
}
const halves = (text: string) => [text.slice(0, 47), text.slice(48)]

export const ebicsRoutes = { 'GET /bank/:clientId/ebics/:id/letter': letter }
