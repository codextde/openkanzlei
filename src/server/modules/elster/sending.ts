import { randomUUID } from 'node:crypto'
import { formatDate, today } from '../../../core/dates.ts'
import { ericAdvice, ERIC_HINTS, isUnclear, readResult, readServerAnswer } from '../../../core/elster/answer.ts'
import { envelope, payloadTaxNumber, pluginName, sendable } from '../../../core/elster/envelope.ts'
import { readable } from '../../../core/elster/readable.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import pkg from '../../../../package.json' with { type: 'json' }
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type User } from '../../module.ts'
import { plainTable, reportPdf } from '../../pdf.ts'
import { clientSetting } from '../clients/index.ts'
import { saveDocument } from '../files/service.ts'
import { type Approval, approvalFor, requestApproval } from '../portal/service.ts'
import { type EricOutcome, elsterSettings, missing, parseVersion, runEric } from './eric/run.ts'
import { ownProblems, type Problem } from './problems.ts'
import { approvalRef, type Filing, filingSent, getFiling, isFiled, logFiling, senderOf } from './service.ts'

/** Per client: returns only go out after the client released them. */
export const elsterOptions = (db: Db, clientId: number) => clientSetting(getClient(db, clientId), 'elster', { approval: false })

const setProblems = (db: Db, id: number, problems: Problem[]) => db.run('UPDATE filings SET hints = ? WHERE id = ?', [JSON.stringify(problems), id])

function message(db: Db, filing: Filing, test: boolean): string {
  const client = getClient(db, filing.clientId)
  return envelope({
    type: filing.type, version: filing.version, payload: filing.xml, manufacturerId: elsterSettings(db).manufacturerId, sender: senderOf(db, client).name,
    taxNumber: payloadTaxNumber(filing.xml) ?? elsterTaxNumber(client.taxNumber, client.state, client.taxOffice), ticket: `${filing.id}-${randomUUID().slice(0, 8)}`, productVersion: pkg.version, test,
  })
}
/** The complete message for a look or for another program. */
export const fullMessage = (db: Db, filing: Filing): string =>
  db.value<string>('SELECT envelope FROM filings WHERE id = ?', [filing.id]) ?? (sendable(filing.type) ? message(db, filing, elsterSettings(db).test) : filing.xml)

/** What ERiC says about a message, in our words. */
function ericProblems(outcome: EricOutcome): Problem[] {
  const { errors, hints } = readResult(outcome.result ?? '')
  const field = (n: { field: string | null; text: string }) => (n.field ? `${n.field.replace(/^Kz/, 'Kz ')}: ${n.text}` : n.text)
  const list: Problem[] = [...errors.map((n) => ({ level: 'error' as const, text: field(n) })), ...hints.map((n) => ({ level: 'hint' as const, text: field(n) }))]
  if (outcome.code !== 0 && outcome.code !== ERIC_HINTS && errors.length === 0) list.unshift({ level: 'error', text: ericAdvice[outcome.code] ?? outcome.message })
  return list
}

const mustBeOpen = (filing: Filing) => {
  if (isFiled(filing.status)) throw new AppError('Diese Meldung ist schon abgegeben.')
  if (filing.status === 'sent') throw new AppError('Diese Meldung ist unterwegs. Bitte zuerst klären, ob sie angekommen ist.')
}

/** Checks a draft: our own rules, and ERiC's plausibility check when it is there. */
export async function checkFiling(db: Db, clientId: number, id: number, userId: number | null): Promise<{ problems: Problem[]; byEric: boolean }> {
  const filing = getFiling(db, clientId, id)
  mustBeOpen(filing)
  const problems = ownProblems(filing)
  const settings = elsterSettings(db)
  const byEric = sendable(filing.type) && !missing(settings).some((m) => m === 'ERiC-Bibliothek' || m === 'HerstellerID') && !problems.some((p) => p.level === 'error')
  if (byEric) problems.push(...ericProblems(await runEric(db, { action: 'check', xml: message(db, filing, settings.test), plugin: pluginName(filing.type, filing.version) })))
  db.tx(() => {
    if (getFiling(db, clientId, id).xml !== filing.xml) throw new AppError('Die Meldung hat sich inzwischen geändert. Bitte noch einmal prüfen.')
    const errors = problems.filter((p) => p.level === 'error')
    setProblems(db, id, problems)
    if (errors.length) db.run("UPDATE filings SET status = 'draft', error = ? WHERE id = ?", [errors[0]!.text, id])
    else db.run("UPDATE filings SET status = CASE WHEN status = 'approved' THEN 'approved' ELSE 'checked' END, error = NULL WHERE id = ?", [id])
    logFiling(db, id, errors.length ? 'failedCheck' : 'checked', userId, byEric ? 'mit ERiC' : 'ohne ERiC')
  })
  return { problems, byEric }
}

/** Released by the firm itself, e.g. after a call. */
export function approveFiling(db: Db, clientId: number, id: number, note: string | null, userId: number | null): void {
  const filing = getFiling(db, clientId, id)
  mustBeOpen(filing)
  db.update('filings', id, { status: 'approved' })
  db.run('UPDATE filings SET error = NULL WHERE id = ?', [id])
  logFiling(db, id, 'approved', userId, note)
}

/** The figures in the words of the form, for the client (§ 87d Abs. 3 AO) and for the file. */
export function figuresPdf(db: Db, filing: Filing): Promise<Uint8Array> {
  const client = getClient(db, filing.clientId)
  const cell = (text: string, more: Record<string, unknown> = {}) => ({ text, ...more })
  return reportPdf(db, client, {
    title: filing.title,
    subtitle: isFiled(filing.status) ? `Übermittelt am ${formatDate((filing.sentAt ?? '').slice(0, 10))}${filing.ticket ? `, Transferticket ${filing.ticket}` : ''}` : 'Entwurf zur Freigabe, noch nicht übermittelt',
    content: [
      { table: { widths: ['*', 'auto'], body: filing.summary.map(([label, value]) => [cell(label, { style: 'muted' }), cell(value, { alignment: 'right', bold: true })]) }, layout: 'noBorders', margin: [0, 0, 0, 14] },
      {
        table: {
          headerRows: 1, widths: [70, '*', 90],
          body: [[cell('Kennzahl', { style: 'th' }), cell('Bezeichnung', { style: 'th' }), cell('Wert', { style: 'th', alignment: 'right' })], ...readable(filing.type, filing.version, filing.xml).map((l) => [cell(l.code), cell(l.label), cell(l.value, { alignment: 'right', noWrap: l.value.length < 20 })])],
        },
        layout: plainTable,
      },
    ],
  })
}

/** Sends the figures to the client for release; the answer arrives through the portal. */
export async function askForApproval(db: Db, clientId: number, id: number, options: { message?: string; due?: string | null }, userId: number | null): Promise<number> {
  const filing = getFiling(db, clientId, id)
  mustBeOpen(filing)
  const bytes = await figuresPdf(db, filing)
  return db.tx(() => {
    const documentId = saveDocument(db, { clientId, name: `${filing.title}.pdf`, mime: 'application/pdf', bytes, kind: 'tax', status: 'filed', title: `${filing.title} (Entwurf)`, date: today(), source: 'elster', userId })
    const approvalId = requestApproval(db, { clientId, title: filing.title, message: options.message || filing.summary.map(([k, v]) => `${k}: ${v}`).join('\n'), documentId, ref: approvalRef(id), due: options.due, userId, area: areaOf(filing.type) })
    logFiling(db, id, 'asked', userId)
    return approvalId
  })
}

/** Area of rights a filing belongs to. */
export const areaOf = (type: Filing['type']): 'lohn' | 'abschluss' | 'steuern' => (type === 'LStA' || type === 'LStB' ? 'lohn' : type === 'EBilanz' ? 'abschluss' : 'steuern')

/** The client said yes or no in the portal. */
export function approvalAnswered(db: Db, approval: Approval): void {
  const id = Number(approval.ref.match(/^filing:(\d+)$/)?.[1])
  if (!id) return
  const status = db.value<string>('SELECT status FROM filings WHERE id = ? AND clientId = ?', [id, approval.clientId])
  if (status !== 'draft' && status !== 'checked' && status !== 'failed') return
  if (approval.status === 'approved') db.run("UPDATE filings SET status = 'approved', error = NULL WHERE id = ?", [id])
  else db.run("UPDATE filings SET status = 'draft', error = ? WHERE id = ?", [`${approval.answeredBy ?? 'Der Mandant'} hat nicht freigegeben${approval.comment ? `: ${approval.comment}` : '.'}`, id])
  logFiling(db, id, approval.status === 'approved' ? 'approved' : 'rejected', null, [approval.answeredBy, approval.comment].filter(Boolean).join(': '))
}

const accepted = (db: Db, filing: Filing, userId: number | null) => {
  const now = getFiling(db, filing.clientId, filing.id)
  for (const fn of filingSent) fn(db, now)
  logFiling(db, filing.id, now.status, userId, now.ticket)
}

export interface SendResult {
  status: 'accepted' | 'failed' | 'sent' | 'tested'
  text: string
  ticket: string | null
}

/** Sends one filing. The state is written before the call, so that nothing goes out twice, whatever happens in between. */
export async function sendFiling(db: Db, clientId: number, id: number, options: { pin?: string; test?: boolean }, user: Pick<User, 'id'>): Promise<SendResult> {
  if (!sendable(getFiling(db, clientId, id).type)) throw new AppError('Diese Datenart lässt sich nicht über ERiC senden. Bitte im Portal abgeben und hier als „Von Hand übermittelt“ vermerken.')
  const settings = elsterSettings(db)
  const gaps = missing(settings)
  if (gaps.length) throw new AppError(`Senden geht noch nicht. Es fehlt: ${gaps.join(', ')}.`)
  const test = options.test || settings.test
  const { filing, xml } = db.tx(() => {
    const filing = getFiling(db, clientId, id)
    mustBeOpen(filing)
    if (filing.status === 'draft' && !test) throw new AppError(filing.error ?? 'Bitte die Meldung zuerst prüfen.')
    if (!test && filing.status !== 'approved' && elsterOptions(db, clientId).approval) throw new AppError('Der Mandant hat diese Meldung noch nicht freigegeben.')
    const xml = message(db, filing, test)
    if (!test) db.update('filings', id, { status: 'sent', envelope: xml, sentAt: new Date().toISOString(), sentBy: user.id })
    return { filing, xml }
  })
  /** Nothing went out: back to where it was. */
  const undo = () => !test && db.run('UPDATE filings SET status = ?, envelope = NULL, sentAt = NULL, sentBy = NULL WHERE id = ?', [filing.status, id])
  let outcome: EricOutcome
  try {
    outcome = await runEric(db, { action: 'send', xml, plugin: pluginName(filing.type, filing.version), pin: options.pin, print: true })
  } catch (error) {
    undo()
    throw error
  }
  const answer = readServerAnswer(outcome.server ?? '')
  const problems = ericProblems(outcome)
  const text = problems.find((p) => p.level === 'error')?.text ?? answer.codes[0]?.text ?? outcome.message

  return db.tx((): SendResult => {
    if (test) {
      logFiling(db, id, 'tested', user.id, outcome.code === 0 ? `Testfall angenommen${answer.ticket ? `, Ticket ${answer.ticket}` : ''}` : text)
      return { status: 'tested', text: outcome.code === 0 ? 'Der Testfall ist angekommen. Er gilt nicht als abgegeben.' : text, ticket: answer.ticket }
    }
    const store = JSON.stringify({ result: outcome.result ?? '', server: outcome.server ?? '', version: parseVersion(outcome.version) })
    setProblems(db, id, problems)
    if (outcome.code === 0 && answer.codes.length === 0) {
      const documentId = outcome.pdf ? saveDocument(db, { clientId, name: `${filing.title} Übertragungsprotokoll.pdf`, mime: 'application/pdf', bytes: outcome.pdf, kind: 'tax', status: 'filed', title: `${filing.title}, Übertragungsprotokoll`, date: today(), source: 'elster', userId: user.id }) : null
      db.run("UPDATE filings SET status = 'accepted', ticket = ?, answer = ?, error = NULL, documentId = ? WHERE id = ?", [answer.ticket, store, documentId, id])
      accepted(db, filing, user.id)
      return { status: 'accepted', text: 'Angenommen', ticket: answer.ticket }
    }
    if (outcome.lost || isUnclear(outcome.code)) {
      const note = outcome.lost ? 'Die Verbindung zu ERiC ist abgerissen. Bitte in Mein ELSTER prüfen, ob die Meldung angekommen ist.' : text
      db.run('UPDATE filings SET error = ?, answer = ? WHERE id = ?', [note, store, id])
      logFiling(db, id, 'unclear', user.id, note)
      return { status: 'sent', text: note, ticket: null }
    }
    db.run("UPDATE filings SET status = 'failed', error = ?, answer = ?, envelope = NULL, sentAt = NULL, sentBy = NULL WHERE id = ?", [text, store, id])
    logFiling(db, id, 'failed', user.id, text)
    return { status: 'failed', text, ticket: null }
  })
}

/** Settles a transmission without an answer, after a look into Mein ELSTER. */
export function settleFiling(db: Db, clientId: number, id: number, arrived: boolean, ticket: string | null, userId: number | null): void {
  const filing = getFiling(db, clientId, id)
  if (filing.status !== 'sent') throw new AppError('Diese Meldung ist nicht ungeklärt.')
  if (arrived) {
    db.run("UPDATE filings SET status = 'accepted', ticket = ?, error = NULL WHERE id = ?", [ticket, id])
    accepted(db, filing, userId)
  } else {
    db.run("UPDATE filings SET status = 'failed', error = 'Nicht angekommen, bitte erneut senden.', envelope = NULL, sentAt = NULL, sentBy = NULL WHERE id = ?", [id])
    logFiling(db, id, 'failed', userId, 'Nicht angekommen')
  }
}

export interface ManualInput {
  /** Day it was handed in through the portal. */
  date: string
  ticket?: string | null
  protocol?: { name: string; mime: string; bytes: Uint8Array } | null
}
/** Handed in through Mein ELSTER or another program. */
export function fileByHand(db: Db, clientId: number, id: number, input: ManualInput, userId: number | null): void {
  db.tx(() => {
    const filing = getFiling(db, clientId, id)
    mustBeOpen(filing)
    if (input.date > today()) throw new AppError('Das Datum liegt in der Zukunft.', 'date')
    if (filing.status !== 'approved' && elsterOptions(db, clientId).approval) throw new AppError('Der Mandant hat diese Meldung noch nicht freigegeben.')
    const documentId = input.protocol ? saveDocument(db, { clientId, ...input.protocol, kind: 'tax', status: 'filed', title: `${filing.title}, Übertragungsprotokoll`, date: input.date, source: 'elster', userId }) : null
    db.run("UPDATE filings SET status = 'manual', ticket = ?, error = NULL, sentAt = ?, sentBy = ?, documentId = ? WHERE id = ?", [input.ticket || null, `${input.date}T12:00:00.000Z`, userId, documentId, id])
    accepted(db, filing, userId)
  })
}

export const approvalState = (db: Db, id: number) => approvalFor(db, approvalRef(id))
