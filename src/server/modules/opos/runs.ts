import { formatDate } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { mailReady, sendMail } from '../../mail.ts'
import { AppError, type Client } from '../../module.ts'
import { getDocument, readDocument, saveDocument } from '../files/service.ts'
import type { Partner } from '../ledger/service.ts'
import { fill, type LetterRow, preview, run, saveRun } from './dunning.ts'
import { settingsOf } from './engine.ts'
import { dunningPdf } from './letters.ts'
import { mergePdfs } from './mergepdf.ts'

const partnerAt = (db: Db, clientId: number, account: string) => db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [clientId, account])!

export async function letterPreview(db: Db, client: Client, account: string, date: string, without: number[]): Promise<Uint8Array> {
  const letter = preview(db, client, date, without).letters.find((l) => l.account === account)
  if (!letter) throw new AppError('Für dieses Konto ist keine Mahnung fällig.')
  return dunningPdf(db, client, partnerAt(db, client.id, account), letter, settingsOf(client).levels[letter.level - 1]!, date)
}

/** Writes the letters, files them and raises the levels. */
export async function createRun(db: Db, client: Client, i: { date: string; accounts: string[]; without: number[] }, userId: number | null): Promise<number> {
  const letters = preview(db, client, i.date, i.without).letters.filter((l) => i.accounts.includes(l.account))
  if (letters.length === 0) throw new AppError('Es ist keine Mahnung ausgewählt.')
  const levels = settingsOf(client).levels
  const files = await Promise.all(letters.map((l) => dunningPdf(db, client, partnerAt(db, client.id, l.account), l, levels[l.level - 1]!, i.date)))
  return db.tx(() => {
    const raised = letters.flatMap((l) => l.lines).filter((l) => l.level > l.levelBefore)
    if (raised.some((l) => db.value<number>('SELECT dunningLevel FROM opItems WHERE id = ?', [l.itemId]) !== l.levelBefore)) throw new AppError('Diese Mahnungen wurden gerade schon erstellt.')
    return saveRun(db, client, i.date, letters.map((letter, n) => {
      const title = levels[letter.level - 1]!.title
      return {
        letter,
        documentId: saveDocument(db, { clientId: client.id, name: `${title} ${letter.account} ${i.date}.pdf`, mime: 'application/pdf', bytes: files[n]!, kind: 'letter', status: 'filed', folder: 'Mahnungen', title: `${title} ${letter.name}`, date: i.date, partnerId: letter.partnerId, partnerName: letter.name, amount: letter.total, source: 'opos', userId }),
      }
    }), userId)
  })
}

export function runPdf(db: Db, clientId: number, id: number): Uint8Array {
  const documents = run(db, clientId, id).list.filter((l) => l.documentId !== null)
  return mergePdfs(documents.map((l) => readDocument(db, getDocument(db, clientId, l.documentId!))))
}

/** Sends letters of a run by mail; returns what did not go out. */
export async function sendRun(db: Db, client: Client, id: number, letterIds: number[]): Promise<{ sent: number; failed: { name: string; error: string }[] }> {
  if (!mailReady(db)) throw new AppError('Es ist noch kein Postausgang eingerichtet (Verwaltung, E-Mail).')
  const current = run(db, client.id, id)
  if (current.cancelledAt) throw new AppError('Dieser Mahnlauf ist zurückgenommen.')
  const levels = settingsOf(client).levels
  const failed: { name: string; error: string }[] = []
  let sent = 0
  for (const letter of current.list.filter((l) => letterIds.includes(l.id) && l.sentAt === null)) {
    const to = partnerAt(db, client.id, letter.account).email
    if (!to || letter.documentId === null) {
      failed.push({ name: letter.name, error: 'Es ist keine E-Mail-Adresse hinterlegt.' })
      continue
    }
    try {
      const doc = getDocument(db, client.id, letter.documentId)
      const level = levels[letter.level - 1]!
      await sendMail(db, { to, subject: `${level.title} ${client.name}`, text: `${mailText(level.text, letter)}\n\nDie Aufstellung liegt als PDF bei.\n\nMit freundlichen Grüßen\n${client.name}`, fromName: client.name, replyTo: client.email ?? undefined, attachments: [{ name: doc.name, mime: doc.mime, bytes: readDocument(db, doc) }] })
      db.update('opDunningLetters', letter.id, { sentAt: new Date().toISOString(), sentTo: to })
      sent++
    } catch (error) {
      failed.push({ name: letter.name, error: error instanceof Error ? error.message : 'Unbekannter Fehler' })
    }
  }
  return { sent, failed }
}
const mailText = (text: string, l: LetterRow) => fill(text, { payUntil: l.payUntil, total: l.open + l.interest + l.fee + l.flatFee })

export const runFileName = (date: string) => `Mahnungen ${formatDate(date)}.pdf`
