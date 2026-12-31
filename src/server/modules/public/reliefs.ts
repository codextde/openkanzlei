import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatDate, year } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { deferralInterest } from '../../../core/public/interest.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { letterPdf, moneyCell, plainTable } from '../../pdf.ts'
import { saveDocument } from '../files/service.ts'
import { body, type Books, nameOf, requireOfficer, requirePartner, stored } from './base.ts'
import { sender } from './dunning.ts'
import { createItem, isOthers, items, type OpenItem, requireItems, settle } from './items.ts'
import { remedyText } from './noticePdf.ts'

const reliefNames = { deferral: 'Stundung', suspension: 'Befristete Niederschlagung', writeoff: 'Unbefristete Niederschlagung', waiver: 'Erlass' } as const
type Kind = keyof typeof reliefNames
interface Relief {
  id: number
  kind: Kind
  reference: string
  partnerId: number
  items: string
  amount: number
  plan: string
  interest: number
  date: string
  reason: string
  status: 'requested' | 'approved' | 'refused'
  requestedBy: number
  decidedBy: number | null
  decidedAt: string | null
  documentId: number | null
}
export const zPlan = z.array(z.object({ date: zDate, amount: zCents.positive() })).max(60)
type Plan = z.output<typeof zPlan>
const idsOf = (r: Relief): number[] => stored(z.array(zId), r.items, [])
const planOf = (r: Relief): Plan => stored(zPlan, r.plan, [])
const zRelief = { kind: z.enum(Object.keys(reliefNames) as [Kind]), itemIds: z.array(zId).min(1).max(200), date: zDate, plan: zPlan.default([]), withInterest: z.boolean().default(true), reason: z.string().trim().min(10, 'Bitte begründen Sie den Antrag.').max(2000) }

const later = (a: string, b: string) => (a > b ? a : b)
/** Spreads the instalments over the claims, the oldest first: which part of which claim is due when. */
function parts(list: OpenItem[], plan: Plan): { item: OpenItem; date: string; amount: number }[] {
  const result: { item: OpenItem; date: string; amount: number }[] = []
  const queue = list.map((item) => ({ item, left: item.open }))
  for (const p of plan) {
    let left = p.amount
    while (left > 0) {
      const head = queue.find((q) => q.left > 0)!
      const amount = Math.min(left, head.left)
      result.push({ item: head.item, date: p.date, amount })
      head.left -= amount
      left -= amount
    }
  }
  return result
}

export function requestRelief(b: Books, i: z.output<z.ZodObject<typeof zRelief>>): number {
  const list = requireItems(b, i.itemIds).sort((x, y) => x.due.localeCompare(y.due) || x.id - y.id)
  if (list.some((x) => x.direction !== 'in' || x.open <= 0)) throw new AppError('Das geht nur mit offenen Forderungen.')
  if (new Set(list.map((x) => x.reference)).size > 1) throw new AppError('Bitte stellen Sie je Kassenzeichen einen Antrag.')
  if (list.some(isOthers)) throw new AppError('Über Forderungen einer anderen Behörde entscheidet sie selbst. Raten vereinbaren Sie unter Vollstreckung.')
  const amount = list.reduce((n, x) => n + x.open, 0)
  const plan = [...i.plan].sort((x, y) => x.date.localeCompare(y.date))
  let interest = 0
  if (i.kind === 'deferral') {
    if (plan.reduce((n, p) => n + p.amount, 0) !== amount) throw new AppError(`Die Raten müssen zusammen ${formatEuro(amount)} ergeben.`, 'plan')
    if (plan[0]!.date <= i.date) throw new AppError('Die erste Rate liegt nicht nach dem Tag der Stundung.', 'plan')
    if (i.withInterest) {
      const taxes = list.filter((x) => x.kind === 'main')
      const { deferral, name } = b.profile
      if (!deferral && taxes.some((x) => !isRealTax(b, x.account))) throw new AppError(`Für ${name} kennt das Programm den Zinssatz bei örtlichen Abgaben nicht. Bitte stunden Sie sie ohne Zinsen.`, 'withInterest')
      interest = deferralInterest(parts(taxes, clip(plan, taxes.reduce((n, x) => n + x.open, 0))).map((p) => ({ from: later(p.item.due, i.date), to: p.date, amount: p.amount, aboveBase: isRealTax(b, p.item.account) ? null : deferral!.aboveBase })))
    }
  } else if (i.kind === 'suspension' && plan.length > 1) throw new AppError('Bitte geben Sie einen Tag an, an dem Sie die Forderung wieder prüfen.')
  return b.db.insert('publicReliefs', { clientId: b.clientId, kind: i.kind, reference: list[0]!.reference, partnerId: list[0]!.partnerId, items: JSON.stringify(list.map((x) => x.id)), amount, plan: JSON.stringify(plan), interest, date: i.date, reason: i.reason, requestedBy: b.userId })
}
const interestText = ({ profile: { deferral } }: Books) =>
  deferral?.aboveBase == null
    ? 'Die Zinsen betragen 0,5 Prozent für jeden vollen Monat (§§ 234, 238 der Abgabenordnung). '
    : `Die Zinsen betragen für Grund- und Gewerbesteuer 0,5 Prozent für jeden vollen Monat (§§ 234, 238 der Abgabenordnung), für die übrigen Abgaben ${deferral.aboveBase} Prozentpunkte über dem Basiszinssatz im Jahr (${deferral.law}). `
/** Property and trade tax: the AO applies to them directly. */
const isRealTax = (b: Books, account: string) => Object.entries(b.profile.levies).some(([levy, nr]) => nr === account && /^(grundsteuer|gewerbesteuer)/.test(levy))
/** Only the tax bears interest, not the extra charges. */
function clip(plan: Plan, amount: number): Plan {
  const result: Plan = []
  for (const p of plan) {
    const part = Math.min(p.amount, amount)
    if (part > 0) result.push({ date: p.date, amount: part })
    amount -= part
  }
  return result
}

export async function decideRelief(b: Books, id: number, approved: boolean): Promise<void> {
  const r = b.db.one<Relief>('SELECT * FROM publicReliefs WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!r) throw new AppError('Diesen Antrag gibt es nicht.')
  if (r.status !== 'requested') throw new AppError('Über diesen Antrag ist schon entschieden.')
  requireOfficer(b, 'order', r.amount)
  if (r.requestedBy === b.userId) throw new AppError('Entscheiden muss eine zweite Person.', undefined, 403)
  const decided = { decidedBy: b.userId, decidedAt: new Date().toISOString() }
  if (!approved) return void b.db.update('publicReliefs', id, { status: 'refused', ...decided })
  const list = requireItems(b, idsOf(r))
  if (list.reduce((n, i) => n + i.open, 0) !== r.amount) throw new AppError('Inzwischen hat sich der offene Betrag geändert. Bitte lehnen Sie den Antrag ab und stellen Sie ihn neu.')
  const plan = planOf(r)
  if (r.kind === 'deferral' && plan.reduce((n, p) => n + p.amount, 0) !== r.amount) throw new AppError('Die Raten passen nicht zum offenen Betrag. Bitte lehnen Sie den Antrag ab und stellen Sie ihn neu.')
  b.db.tx(() => {
    if (r.kind === 'deferral') defer(b, r, list, plan)
    else if (r.kind === 'suspension') for (const i of list) b.db.update('publicItems', i.id, { hold: 'suspension', holdUntil: plan[0]?.date ?? null })
    else for (const i of list) settle(b, i, { date: later(r.date, i.date), amount: i.open, kind: r.kind })
    b.db.update('publicReliefs', id, { status: 'approved', ...decided })
  })
  // A suspension is a matter inside the office, § 261 AO: the debtor gets no notice.
  if (r.kind === 'deferral' || r.kind === 'waiver') await fileRelief(b, { ...r, ...decided, status: 'approved' }, list, plan)
}
/** Moves the due days. A claim that is paid in parts becomes several, together as much as before. */
function defer(b: Books, r: Relief, list: OpenItem[], plan: Plan): void {
  const split = parts(list, plan)
  for (const item of list) {
    const mine = split.filter((p) => p.item.id === item.id)
    b.db.update('publicItems', item.id, { amount: item.paid + mine[0]!.amount, due: mine[0]!.date, reminded: 0 })
    const { name: _, paid: __, open: ___, id: ____, ...copy } = item
    for (const p of mine.slice(1)) b.db.insert('publicItems', { ...(copy as Record<string, string | number | null>), clientId: b.clientId, amount: p.amount, due: p.date, reminded: 0 })
  }
  if (r.interest) createItem(b, { direction: 'in', kind: 'interest', reference: r.reference, partnerId: r.partnerId, text: `Stundungszinsen vom ${formatDate(r.date)}`, amount: r.interest, date: r.date, due: plan.at(-1)!.date, account: b.profile.accounts.surcharge, product: list[0]!.product, year: year(r.date) })
}

async function fileRelief(b: Books, r: Relief, list: OpenItem[], plan: Plan): Promise<void> {
  const deferral = r.kind === 'deferral'
  const content: Content = [
    { text: 'Guten Tag,', margin: [0, 0, 0, 8] },
    { text: deferral ? 'auf Ihren Antrag stunden wir diese Beträge:' : 'auf Ihren Antrag erlassen wir diese Beträge:', margin: [0, 0, 0, 8] },
    { table: { headerRows: 1, widths: ['*', 'auto', 'auto'], body: [[{ text: 'Forderung', style: 'th' }, { text: 'Fällig am', style: 'th' }, { text: 'Betrag', style: 'th', alignment: 'right' }], ...list.map((i) => [i.text, formatDate(i.due), moneyCell(i.open)]), [{ text: 'Summe', bold: true }, '', moneyCell(r.amount, { bold: true })]] }, layout: plainTable, margin: [0, 0, 0, 10] },
    ...(deferral ? [
      { text: 'Neue Termine', style: 'h2' },
      { table: { widths: ['auto', 'auto'], body: [...plan.map((p) => [formatDate(p.date), moneyCell(p.amount)]), ...(r.interest ? [[`Stundungszinsen am ${formatDate(plan.at(-1)!.date)}`, moneyCell(r.interest)]] : [])] }, layout: plainTable, margin: [0, 0, 0, 8] as [number, number, number, number] },
      { text: `${r.interest ? interestText(b) : ''}Zahlen Sie eine Rate nicht pünktlich, wird der ganze Rest sofort fällig.`, margin: [0, 0, 0, 8] as [number, number, number, number] },
      { text: `Bitte geben Sie bei jeder Zahlung das Kassenzeichen ${formatReference(r.reference)} an${b.client.iban ? ` und überweisen Sie auf das Konto ${b.client.iban}` : ''}.`, margin: [0, 0, 0, 8] as [number, number, number, number] },
    ] : []),
    { text: b.profile.remedy.title, style: 'h2' }, { text: remedyText(b).split('\n\n')[0]! },
  ]
  const title = deferral ? 'Stundungsbescheid' : 'Bescheid über einen Erlass'
  const bytes = await letterPdf(b.db, { from: sender(b), to: requirePartner(b, r.partnerId), date: r.date, subject: title, facts: [['Kassenzeichen', formatReference(r.reference)]], content })
  const documentId = saveDocument(b.db, { clientId: b.clientId, name: `${title} ${r.reference} ${r.date}.pdf`, mime: 'application/pdf', bytes, kind: 'assessment', status: 'filed', title: `${title} ${formatReference(r.reference)}`, number: r.reference, date: r.date, partnerId: r.partnerId, amount: r.amount, source: 'public', userId: b.userId })
  b.db.update('publicReliefs', r.id, { documentId })
}

export const reliefsApi = {
  reliefs: body('bank:read', {}, (c) =>
    c.db.all<Relief & { name: string }>('SELECT r.*, p.name FROM publicReliefs r JOIN partners p ON p.id = r.partnerId WHERE r.clientId = ? ORDER BY r.id DESC LIMIT 500', [c.clientId]).map((r) => ({ ...r, items: idsOf(r), plan: planOf(r), kindName: reliefNames[r.kind], requestedName: nameOf(c.db, r.requestedBy), decidedName: nameOf(c.db, r.decidedBy) }))),
  requestRelief: body('bank:write', zRelief, (c, i) => {
    const id = requestRelief(c, i)
    c.audit('request', 'publicRelief', id, i)
    return { id }
  }),
  decideRelief: body('rewe:write', { id: zId, approved: z.boolean() }, async (c, i) => {
    await decideRelief(c, i.id, i.approved)
    c.audit(i.approved ? 'approve' : 'refuse', 'publicRelief', i.id)
    return true
  }),
  /** Ends a suspension: the claim is dunned again. */
  resume: body('bank:write', { itemId: zId }, (c, i) => {
    requireOfficer(c, 'cash')
    if (!c.db.run("UPDATE publicItems SET hold = NULL, holdUntil = NULL WHERE id = ? AND clientId = ? AND hold = 'suspension'", [i.itemId, c.clientId]).changes) throw new AppError('Diese Forderung ist nicht niedergeschlagen.')
    c.audit('resume', 'publicItem', i.itemId)
    return true
  }),
  suspended: body('bank:read', {}, (c) => items(c, { direction: 'in' }).filter((i) => i.hold === 'suspension')),
}
