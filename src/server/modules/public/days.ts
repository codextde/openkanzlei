import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { formatCents, formatEuro } from '../../../core/money.ts'
import { json } from '../../db.ts'
import { AppError, zCents, zDate } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import { saveDocument } from '../files/service.ts'
import { accountName, begins, body, type Books, liquid, nameOf, requireOfficer } from './base.ts'

export interface DayAccount {
  account: string
  name: string
  opening: number
  in: number
  out: number
  closing: number
  /** Balance the bank or the count of the cash box says. */
  actual: number | null
}
export const lastClosed = (b: Books): string | null => b.db.value<string>('SELECT MAX(date) FROM publicDays WHERE clientId = ?', [b.clientId])

/** Books of the cash office up to a day, since the last closing. */
export function dayPreview(b: Books, date: string): { from: string; accounts: DayAccount[] } {
  const last = lastClosed(b)
  const first = b.db.value<string>(`SELECT MIN(date) FROM postings WHERE clientId = ? AND ${begins('account', b.profile.liquid)}`, [b.clientId]) ?? date
  const from = last ? addDays(last, 1) : first
  // Opening balances repeat the end of the year before; only the first one brings money.
  const rows = b.db.all<{ account: string; opening: number; in: number; out: number }>(
    `SELECT account, SUM(CASE WHEN phase = 'open' OR date < $from THEN debit - credit ELSE 0 END) AS opening, SUM(CASE WHEN phase <> 'open' AND date >= $from THEN debit ELSE 0 END) AS "in", SUM(CASE WHEN phase <> 'open' AND date >= $from THEN credit ELSE 0 END) AS out
     FROM postings WHERE clientId = $clientId AND ${begins('account', b.profile.liquid)} AND date <= $date AND (phase <> 'open' OR fiscalYearId = (SELECT id FROM fiscalYears WHERE clientId = $clientId ORDER BY start LIMIT 1)) GROUP BY account`,
    { clientId: b.clientId, from, date },
  )
  const byAccount = new Map(rows.map((r) => [r.account, r]))
  const accounts = liquid(b).filter((a) => byAccount.has(a.nr)).map((a) => {
    const r = byAccount.get(a.nr)!
    const actual = b.db.value<number>('SELECT amount FROM publicBankBalances WHERE clientId = ? AND account = ? AND date BETWEEN ? AND ? ORDER BY date DESC LIMIT 1', [b.clientId, a.nr, from, date])
    return { account: a.nr, name: a.name, opening: r.opening, in: r.in, out: r.out, closing: r.opening + r.in - r.out, actual }
  })
  return { from, accounts }
}

/** Closes the day: books against bank and cash box. After this no payment goes on it or before it. */
export async function closeDay(b: Books, i: { date: string; actual: Record<string, number>; note: string | null }): Promise<number> {
  if (i.date > today()) throw new AppError('Ein Tag lässt sich erst schließen, wenn er da ist.', 'date')
  const last = lastClosed(b)
  if (last && i.date <= last) throw new AppError(`Die Kasse ist schon bis zum ${formatDate(last)} abgeschlossen.`, 'date')
  const { from, accounts } = dayPreview(b, i.date)
  if (!accounts.length) throw new AppError('Es gibt noch keine Zahlungen.')
  const done = accounts.map((a) => ({ ...a, actual: i.actual[a.account] ?? null }))
  const missing = done.find((a) => a.actual === null)
  if (missing) throw new AppError(`Bitte tragen Sie den tatsächlichen Bestand von ${missing.name} ein.`)
  const difference = done.reduce((n, a) => n + Math.abs(a.actual! - a.closing), 0)
  if (difference && !i.note) throw new AppError(`Buch- und Bankbestand unterscheiden sich um ${formatEuro(difference)}. Bitte erklären Sie die Abweichung.`, 'note')
  const pdf = await dayPdf(b, i.date, from, done, i.note)
  return b.db.tx(() => {
    if (JSON.stringify(dayPreview(b, i.date).accounts.map((a) => a.closing)) !== JSON.stringify(accounts.map((a) => a.closing))) throw new AppError('Inzwischen kam eine Zahlung dazu. Bitte prüfen Sie den Bestand noch einmal.')
    const documentId = saveDocument(b.db, { clientId: b.clientId, name: `Tagesabschluss ${i.date}.pdf`, mime: 'application/pdf', bytes: pdf, kind: 'report', status: 'filed', title: `Tagesabschluss ${formatDate(i.date)}`, date: i.date, source: 'public', userId: b.userId })
    return b.db.insert('publicDays', { clientId: b.clientId, date: i.date, from, accounts: JSON.stringify(done), difference, note: i.note, documentId, closedBy: b.userId, closedAt: new Date().toISOString() })
  })
}

function dayPdf(b: Books, date: string, from: string, accounts: DayAccount[], note: string | null): Promise<Uint8Array> {
  const sum = (f: (a: DayAccount) => number) => accounts.reduce((n, a) => n + f(a), 0)
  const flows = b.db.all<{ account: string; amount: number }>(`SELECT p.account, SUM(p.debit - p.credit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND e.origin LIKE 'finance:%' AND ${begins('p.account', [...b.profile.classes.receipt, ...b.profile.classes.payment])} AND p.date BETWEEN ? AND ? GROUP BY p.account HAVING amount <> 0 ORDER BY p.account`, [b.clientId, from, date])
  const content: Content = [
    { table: { headerRows: 1, widths: ['*', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto'], body: [
      ['Konto', 'Bestand vorher', 'Einzahlungen', 'Auszahlungen', 'Buchbestand', 'Istbestand', 'Unterschied'].map((text, k) => ({ text, style: 'th', alignment: k ? 'right' as const : 'left' as const })),
      ...accounts.map((a) => [{ text: `${a.account} ${a.name}` }, moneyCell(a.opening), moneyCell(a.in), moneyCell(a.out), moneyCell(a.closing), moneyCell(a.actual), moneyCell(a.actual! - a.closing)]),
      [{ text: 'Summe', bold: true }, ...[sum((a) => a.opening), sum((a) => a.in), sum((a) => a.out), sum((a) => a.closing), sum((a) => a.actual!), sum((a) => a.actual! - a.closing)].map((n) => moneyCell(n, { bold: true }))],
    ] }, layout: plainTable },
    ...(note ? [{ text: 'Erklärung', style: 'h2' }, { text: note }] : []),
    { text: 'Finanzrechnung', style: 'h2' },
    flows.length ? { table: { widths: ['auto', '*', 'auto'], body: flows.map((f) => [f.account, accountName(b, f.account), { text: `${formatCents(Math.abs(f.amount))} ${f.amount > 0 ? 'Einzahlung' : 'Auszahlung'}`, alignment: 'right' as const }]) }, layout: plainTable } : { text: 'Keine Zahlungen.' },
    { margin: [0, 40, 0, 0], text: `Abgeschlossen von ${nameOf(b.db, b.userId)}, ${b.profile.texts.dailyLaw}` },
  ]
  return reportPdf(b.db, b.client, { title: `Tagesabschluss ${formatDate(date)}`, subtitle: from === date ? 'Gemeindekasse' : `Gemeindekasse, Zahlungen vom ${formatDate(from)} an`, content })
}

export const daysApi = {
  day: body('bank:read', { date: zDate }, (c, i) => ({ ...dayPreview(c, i.date), lastClosed: lastClosed(c) })),
  days: body('bank:read', {}, (c) =>
    readRows('Tagesabschluss', c.db.all<{ id: number; date: string; from: string; accounts: string; difference: number; note: string | null; documentId: number; closedBy: number; closedAt: string }>('SELECT * FROM publicDays WHERE clientId = ? ORDER BY date DESC LIMIT 400', [c.clientId]), (d) => {
      const accounts = json<DayAccount[]>(d.accounts, [])
      return { ...d, accounts, closing: accounts.reduce((n, a) => n + a.closing, 0), closedName: nameOf(c.db, d.closedBy) }
    })),
  closeDay: body('bank:write', { date: zDate, actual: z.record(z.string(), zCents), note: z.string().trim().max(1000).nullable().default(null) }, async (c, i) => {
    requireOfficer(c, 'cash')
    const id = await closeDay(c, i)
    c.audit('close', 'publicDay', id, i)
    return { id }
  }),
  /** Only the last day, and with a reason that stays in the log. */
  reopenDay: body('bank:commit', { date: zDate, reason: z.string().trim().min(5, 'Der Grund fehlt').max(500) }, (c, i) => {
    requireOfficer(c, 'cash')
    if (lastClosed(c) !== i.date) throw new AppError('Öffnen lässt sich nur der letzte abgeschlossene Tag.')
    c.db.run('DELETE FROM publicDays WHERE clientId = ? AND date = ?', [c.clientId, i.date])
    c.audit('reopen', 'publicDay', null, i)
    return true
  }),
}
