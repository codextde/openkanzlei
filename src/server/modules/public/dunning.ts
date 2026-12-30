import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { under } from '../../../core/public/accounts.ts'
import { reminderFee } from '../../../core/public/dunning.ts'
import { penaltySum } from '../../../core/public/interest.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { graceEnd, nextWorkday } from '../../../core/tax/deadlines.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import { saveDocument } from '../files/service.ts'
import { body, type Books, effectiveDay, named, placeOfClient, requireOfficer, requirePartner, stored } from './base.ts'
import { createItem, items, type OpenItem } from './items.ts'

/** Taxes and charges by statute carry late payment penalties, claims under private law do not. */
const bearsPenalty = (b: Books, i: Pick<OpenItem, 'kind' | 'direction' | 'account'>): boolean => i.direction === 'in' && i.kind === 'main' && under(b.profile.penalised, i.account) && i.account !== b.profile.accounts.surcharge

/** Penalty that has arisen up to a day and is not set yet (§ 240 AO). */
export function newPenalty(b: Books, item: OpenItem, day: string): number {
  if (!bearsPenalty(b, item)) return 0
  const payments = b.db.all<{ date: string; amount: number }>("SELECT date, amount FROM publicSettlements WHERE itemId = ? AND reversed = 0 AND kind IN ('payment','offset','clearing')", [item.id])
  const set = b.db.value<number>("SELECT SUM(amount) FROM publicItems WHERE parentId = ? AND kind = 'surcharge' AND cancelled = 0", [item.id]) ?? 0
  return Math.max(0, penaltySum(item.amount, item.due, payments, day, placeOfClient(b.client)) - set)
}

/** Sets the penalties of a reference up to a day. */
export function setPenalties(b: Books, reference: string, date: string): void {
  for (const item of items(b, { reference, direction: 'in' }).filter((x) => x.open > 0 && !x.hold)) {
    const penalty = newPenalty(b, item, date)
    if (penalty) createItem(b, { direction: 'in', kind: 'surcharge', reference, partnerId: item.partnerId, text: `Säumniszuschlag ${item.text}`.slice(0, 200), amount: penalty, date, due: date, account: b.profile.accounts.surcharge, product: item.product, parentId: item.id })
  }
}

export interface Reminder {
  reference: string
  partnerId: number
  name: string
  items: { id: number; text: string; due: string; open: number }[]
  amount: number
  fee: number
  surcharge: number
}
/** Claims that are late and have not been reminded: one letter per reference. */
export function dueReminders(b: Books, day: string): Reminder[] {
  const groups = new Map<string, OpenItem[]>()
  for (const i of items(b, { direction: 'in', day })) {
    if (i.open <= 0 || i.hold || i.reminded || i.kind === 'surcharge' || i.kind === 'cost' || graceEnd(nextWorkday(i.due, placeOfClient(b.client)), placeOfClient(b.client)) >= day) continue
    const key = `${i.reference}|${i.partnerId}`
    groups.set(key, [...(groups.get(key) ?? []), i])
  }
  return [...groups.values()].map((list) => {
    const amount = list.reduce((n, i) => n + i.open, 0)
    const surcharge = list.reduce((n, i) => n + newPenalty(b, i, day), 0)
    const { reference, partnerId, name } = list[0]!
    return { reference, partnerId, name, items: list.map((i) => ({ id: i.id, text: i.text, due: i.due, open: i.open })), amount, surcharge, fee: reminderFee(amount, b.profile.dunning, list.some((i) => bearsPenalty(b, i)), b.config.reminderFee) }
  }).filter((r) => r.amount >= b.profile.dunning.small).sort((x, y) => x.name.localeCompare(y.name, 'de'))
}

export async function remind(b: Books, references: string[], date: string): Promise<number[]> {
  const deadline = nextWorkday(addDays(effectiveDay(b, date), b.profile.dunning.deadlineDays), placeOfClient(b.client))
  const { surcharge: account } = b.profile.accounts
  const made = b.db.tx(() => {
    const due = dueReminders(b, date).filter((r) => references.includes(r.reference))
    if (!due.length) throw new AppError('Hier ist nichts zu mahnen.')
    return due.map((r) => {
      const list = items(b, { ids: r.items.map((i) => i.id) })
      const first = list[0]!
      const extra = { direction: 'in' as const, reference: r.reference, partnerId: r.partnerId, date, due: deadline, account, product: first.product }
      for (const i of list) {
        const penalty = newPenalty(b, i, date)
        if (penalty) createItem(b, { ...extra, kind: 'surcharge', text: `Säumniszuschlag ${i.text}`.slice(0, 200), amount: penalty, parentId: i.id })
      }
      if (r.fee) createItem(b, { ...extra, kind: 'cost', text: `Mahngebühr vom ${formatDate(date)}`, amount: r.fee, parentId: first.id })
      b.db.run('UPDATE publicItems SET reminded = 1 WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(r.items.map((i) => i.id))])
      return b.db.insert('publicReminders', { clientId: b.clientId, date, reference: r.reference, partnerId: r.partnerId, items: JSON.stringify(r.items), amount: r.amount, fee: r.fee, surcharge: r.surcharge, deadline })
    })
  })
  for (const id of made) await fileReminder(b, id)
  return made
}

/** The municipality as sender of a letter. */
export const sender = (b: Books) => ({ name: b.client.name, street: b.client.street, zip: b.client.zip, city: b.client.city, email: b.client.email, phone: b.client.phone, lines: [b.client.bankName ?? '', b.client.iban ? `IBAN ${b.client.iban}` : ''] })

async function fileReminder(b: Books, id: number): Promise<void> {
  const r = b.db.one<{ date: string; reference: string; partnerId: number; items: string; amount: number; fee: number; surcharge: number; deadline: string }>('SELECT * FROM publicReminders WHERE id = ?', [id])!
  const list = stored(z.array(z.object({ id: zId, text: z.string(), due: zDate, open: zCents })), r.items, [])
  const total = r.amount + r.fee + r.surcharge
  const content: Content = [
    { text: 'Guten Tag,', margin: [0, 0, 0, 8] },
    { text: ['diese Beträge sind noch offen. Bitte zahlen Sie sie bis zum ', { text: formatDate(r.deadline), bold: true }, '.'], margin: [0, 0, 0, 8] },
    { table: { headerRows: 1, widths: ['*', 'auto', 'auto'], body: [[{ text: 'Forderung', style: 'th' }, { text: 'Fällig am', style: 'th' }, { text: 'Offen', style: 'th', alignment: 'right' }],
      ...list.map((i) => [i.text, formatDate(i.due), moneyCell(i.open)]),
      ...(r.surcharge ? [[{ text: 'Säumniszuschläge (§ 240 der Abgabenordnung)' }, '', moneyCell(r.surcharge)]] : []), ...(r.fee ? [['Mahngebühr', '', moneyCell(r.fee)]] : []),
      [{ text: 'Zu zahlen', bold: true }, '', moneyCell(total, { bold: true })]] }, layout: plainTable, margin: [0, 0, 0, 10] },
    { text: `Bitte überweisen Sie ${formatEuro(total)}${b.client.iban ? ` auf das Konto ${b.client.iban}` : ''} und geben Sie das Kassenzeichen ${formatReference(r.reference)} an.`, margin: [0, 0, 0, 8] },
    { text: `Geht das Geld nicht rechtzeitig ein, muss ${b.config.enforcement || `${named(b.config.office || b.client.name, 'die')} als Vollstreckungsbehörde`} die Vollstreckung einleiten. Dadurch entstehen weitere Kosten.${r.surcharge ? ' Für jeden weiteren angefangenen Monat kommt ein Säumniszuschlag dazu.' : ''}`, margin: [0, 0, 0, 8] },
    { text: 'Haben Sie inzwischen gezahlt? Dann ist dieses Schreiben erledigt. Können Sie nicht auf einmal zahlen, melden Sie sich bitte vor Ablauf der Frist bei uns.', margin: [0, 0, 0, 14] },
    { text: `Rechtsgrundlage der Mahnung: ${b.profile.dunning.law}`, fontSize: 7.5, color: '#62646b' },
  ]
  const bytes = await letterPdf(b.db, { from: sender(b), to: requirePartner(b, r.partnerId), date: r.date, subject: 'Mahnung', facts: [['Kassenzeichen', formatReference(r.reference)]], content })
  const documentId = saveDocument(b.db, { clientId: b.clientId, name: `Mahnung ${r.reference} ${r.date}.pdf`, mime: 'application/pdf', bytes, kind: 'letter', status: 'filed', title: `Mahnung ${formatReference(r.reference)}`, number: r.reference, date: r.date, partnerId: r.partnerId, amount: total, source: 'public', userId: b.userId })
  b.db.update('publicReminders', id, { documentId })
}

export const dunningApi = {
  dueReminders: body('bank:read', { date: zDate }, (c, i) => dueReminders(c, i.date)),
  remind: body('bank:write', { references: z.array(z.string()).min(1).max(2000), date: zDate }, async (c, i) => {
    requireOfficer(c, 'cash')
    if (i.date > today()) throw new AppError('Eine Mahnung bekommt kein Datum in der Zukunft.', 'date')
    const ids = await remind(c, i.references, i.date)
    c.audit('remind', 'publicReminder', null, { ...i, ids })
    return { ids }
  }),
  reminders: body('bank:read', {}, (c) =>
    c.db.all<{ id: number; date: string; reference: string; name: string; amount: number; fee: number; surcharge: number; deadline: string; documentId: number | null }>('SELECT r.id, r.date, r.reference, p.name, r.amount, r.fee, r.surcharge, r.deadline, r.documentId FROM publicReminders r JOIN partners p ON p.id = r.partnerId WHERE r.clientId = ? ORDER BY r.id DESC LIMIT 1000', [c.clientId])),
}
