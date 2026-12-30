import { z } from 'zod'
import { today, year as yearOf } from '../../../../core/dates.ts'
import { at, nonprofitNr, ownAccount } from '../../../../core/industry/nonprofit/accounts.ts'
import { type DonationKind, donationKindIds, type GoodsOrigin, goodsOrigins, receiptProblems } from '../../../../core/industry/nonprofit/receipts.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { getChart } from '../../ledger/chart.ts'
import { post } from '../../ledger/service.ts'
import { saveDocument } from '../../files/service.ts'
import { takeBack } from '../church/books.ts'
import { receiptPdf } from './receiptPdf.ts'
import { need, noticeOf, rate, settingsOf, validUntil } from './settings.ts'

export interface Donation {
  id: number
  date: string
  kind: DonationKind
  amount: number
  donor: string
  street: string | null
  zip: string | null
  city: string | null
  partnerId: number | null
  toAssets: number
  goods: string | null
  origin: GoodsOrigin | null
  proof: number
  basis: string | null
  note: string | null
  entryId: number | null
  receiptId: number | null
}
interface Receipt { id: number; nr: string; date: string; donor: string; amount: number; kind: string; documentId: number | null; cancelledAt: string | null; reason: string | null }
const fields = 'id, date, kind, amount, donor, street, zip, city, partnerId, toAssets, goods, origin, proof, basis, note, entryId, receiptId'
const donationsOf = (db: Db, clientId: number, ids: number[]): Donation[] => {
  const rows = db.all<Donation>(`SELECT ${fields} FROM npDonations WHERE clientId = ? AND id IN (SELECT value FROM json_each(?)) ORDER BY date, id`, [clientId, JSON.stringify(ids)])
  if (rows.length !== new Set(ids).size) throw new AppError('Eine der Zuwendungen gibt es nicht.')
  return rows
}
const kindOfRole = { gift: 'money', goods: 'goods', waiver: 'waiver', toAssets: 'money' } as const

/** Entries on donation accounts that are not in the register yet. */
export function openGifts(db: Db, c: Client, from: string, to: string) {
  return db.all<{ id: number; date: string; text: string | null; account: string; amount: number }>(
    `SELECT e.id, e.date, e.text, p.account, sum(p.credit - p.debit) AS amount FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = ? AND e.date BETWEEN ? AND ? AND e.phase = 'run' AND e.reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id) AND NOT EXISTS (SELECT 1 FROM npDonations d WHERE d.entryId = e.id)
     GROUP BY e.id, p.account HAVING amount > 0 ORDER BY e.date`, [c.id, from, to]).flatMap((r) => {
    const role = ownAccount(c.chart, r.account)?.role
    return role && role in kindOfRole ? [{ ...r, kind: kindOfRole[role as keyof typeof kindOfRole], toAssets: role === 'toAssets' }] : []
  })
}
export function donationView(db: Db, c: Client, year: number) {
  const [from, to] = [`${year}-01-01`, `${year}-12-31`]
  const s = settingsOf(db, c)
  // A receipt for a gift of this year may be from the next one.
  const all = db.all<Receipt>('SELECT id, nr, date, donor, amount, kind, documentId, cancelledAt, reason FROM npReceipts WHERE clientId = ? AND date >= ? ORDER BY id DESC', [c.id, from])
  const byId = new Map(all.map((r) => [r.id, r]))
  const receipts = all.filter((r) => r.date <= to)
  const rows = db.all<Donation>(`SELECT ${fields} FROM npDonations WHERE clientId = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC`, [c.id, from, to]).map((d) => {
    const receipt = d.receiptId ? (byId.get(d.receiptId) ?? null) : null
    return { ...d, receipt, receiptNr: receipt?.nr ?? null }
  })
  const until = validUntil(s, today())
  const donors = db.all<{ name: string; street: string | null; zip: string | null; city: string | null; partnerId: number | null }>(
    `SELECT name, street, zip, city, partnerId FROM (
       SELECT donor AS name, street, zip, city, partnerId, 1 AS rank, id FROM npDonations WHERE clientId = $c
       UNION ALL SELECT name, street, zip, city, partnerId, 2, id FROM npMembers WHERE clientId = $c AND street IS NOT NULL) GROUP BY name HAVING rank * 1e9 - id = min(rank * 1e9 - id) ORDER BY name`, { c: c.id })
  return { year, rows, receipts, donors, open: openGifts(db, c, from, to), total: sum(rows.map((r) => r.amount)), simple: rate('simpleReceipt', to), notice: { set: noticeOf(s) !== null, until, valid: until !== null && today() <= until }, feesDeductible: s.feesDeductible }
}

const nextNr = (db: Db, clientId: number, year: number): string => {
  const last = db.value<number>("SELECT max(CAST(substr(nr, 6) AS INTEGER)) FROM npReceipts WHERE clientId = ? AND nr LIKE ?", [clientId, `${year}-%`]) ?? 0
  return `${year}-${String(last + 1).padStart(3, '0')}`
}
/** Gives a receipt for one gift or a collective one for several of the same person. The PDF stays as the duplicate, § 50 Abs. 7 EStDV. */
export async function giveReceipt(db: Db, c: Client, ids: number[], date: string, userId: number | null): Promise<{ id: number; nr: string; documentId: number }> {
  const s = settingsOf(db, c)
  const gifts = donationsOf(db, c.id, ids)
  const notice = noticeOf(s)
  const problem = receiptProblems(gifts, notice, date, { until: validUntil(s, date), feesDeductible: s.feesDeductible })[0]
  if (problem) throw new AppError(problem)
  if (gifts.some((g) => g.date > date)) throw new AppError('Die Bestätigung kann nicht vor der Zuwendung ausgestellt werden.', 'date')
  if (new Set(gifts.map((g) => g.toAssets)).size > 1) throw new AppError('Zuwendungen in das Vermögen brauchen eine eigene Bestätigung.')
  const nr = nextNr(db, c.id, yearOf(date))
  const bytes = await receiptPdf({ nr, date, client: c, gifts, notice: notice!, feesDeductible: s.feesDeductible, unsigned: s.unsigned, signer: s.signer })
  return db.tx(() => {
    // Someone else may have been faster while the file was made.
    if (nextNr(db, c.id, yearOf(date)) !== nr || donationsOf(db, c.id, ids).some((g) => g.receiptId)) throw new AppError('Inzwischen wurde eine andere Bestätigung ausgestellt. Bitte noch einmal versuchen.')
    const amount = sum(gifts.map((g) => g.amount))
    const documentId = saveDocument(db, { clientId: c.id, name: `Zuwendungsbestaetigung_${nr}.pdf`, mime: 'application/pdf', bytes, kind: 'tax', status: 'filed', title: `Zuwendungsbestätigung ${nr}`, number: nr, date, partnerId: gifts[0]!.partnerId, partnerName: gifts[0]!.donor, amount, source: 'industry', userId })
    const id = db.insert('npReceipts', { clientId: c.id, nr, date, donor: gifts[0]!.donor, amount, kind: gifts.length > 1 ? 'collective' : gifts[0]!.kind, documentId, createdAt: new Date().toISOString(), createdBy: userId })
    for (const g of gifts) db.update('npDonations', g.id, { receiptId: id })
    return { id, nr, documentId }
  })
}
/** Receipts for all gifts of a year without one: one per person, goods and gifts to the assets on their own. */
export async function giveAll(db: Db, c: Client, year: number, date: string, userId: number | null) {
  const s = settingsOf(db, c)
  const groups = new Map<string, Donation[]>()
  for (const g of db.all<Donation>(`SELECT ${fields} FROM npDonations WHERE clientId = ? AND receiptId IS NULL AND date BETWEEN ? AND ? ORDER BY date, id`, [c.id, `${year}-01-01`, `${year}-12-31`])) {
    if (g.kind === 'fee' && !s.feesDeductible) continue
    const key = g.kind === 'goods' ? `goods:${g.id}` : `${g.donor}|${g.zip}|${g.street}|${g.toAssets}`
    groups.set(key, [...(groups.get(key) ?? []), g])
  }
  const given: { nr: string; donor: string }[] = []
  const skipped: { donor: string; reason: string }[] = []
  for (const gifts of groups.values()) {
    try {
      given.push({ nr: (await giveReceipt(db, c, gifts.map((g) => g.id), date, userId)).nr, donor: gifts[0]!.donor })
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      skipped.push({ donor: gifts[0]!.donor, reason: error.message })
    }
  }
  return { given, skipped }
}

const optional = (max: number) => z.string().trim().max(max).nullable()
const zDonation = {
  date: zDate, kind: z.enum(donationKindIds), amount: zCents.positive(), donor: z.string().trim().min(2).max(120), street: optional(120), zip: optional(10), city: optional(80), partnerId: zId.nullable(), toAssets: z.boolean(),
  goods: optional(1000), origin: z.enum(Object.keys(goodsOrigins) as [GoodsOrigin, ...GoodsOrigin[]]).nullable(), proof: z.boolean(), basis: optional(300), note: optional(300),
}
export const donationApi = {
  npDonations: client('rewe:read', { year: z.number().int().min(2000).max(2200) }, (c, i) => {
    need(c.db, c.clientId)
    return donationView(c.db, c.client, i.year)
  }),
  npSaveDonation: client('rewe:write', { id: zId.optional(), ...zDonation, entryId: zId.nullable(), contra: z.string().max(12).nullable() }, (c, i) => {
    need(c.db, c.clientId)
    const old = i.id ? donationsOf(c.db, c.clientId, [i.id])[0]! : null
    if (old?.receiptId) throw new AppError('Für diese Zuwendung gibt es eine Bestätigung. Ziehen Sie die Bestätigung zuerst zurück.')
    if (i.partnerId && !c.db.value('SELECT id FROM partners WHERE id = ? AND clientId = ?', [i.partnerId, c.clientId])) throw new AppError('Diese Adresse gibt es nicht.', 'partnerId')
    if (i.entryId && !old && (!c.db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [i.entryId, c.clientId]) || c.db.value('SELECT id FROM npDonations WHERE entryId = ?', [i.entryId]))) throw new AppError('Diese Buchung gibt es nicht, oder sie steht schon im Verzeichnis.')
    if (old?.entryId && (i.amount !== old.amount || i.kind !== old.kind)) throw new AppError('Die Zuwendung ist gebucht. Löschen Sie sie und erfassen Sie sie neu, wenn Betrag oder Art falsch sind.', 'amount')
    if (i.kind === 'waiver' && !i.basis) throw new AppError('Nennen Sie den Anspruch, auf den verzichtet wurde: Vertrag, Satzung oder Beschluss des Vorstands vor der Tätigkeit.', 'basis')
    const { id: _, clientId: __, contra, entryId, ...given } = i as typeof i & { clientId?: number }
    const row = { ...given, toAssets: Number(i.toAssets), proof: Number(i.proof) }
    const id = c.db.tx(() => {
      const donationId = i.id ?? c.db.insert('npDonations', { clientId: c.clientId, ...row, entryId })
      if (i.id) c.db.update('npDonations', i.id, row)
      if (contra && !old?.entryId && !entryId) {
        const place = i.toAssets ? at.toAssets : { money: at.gift, goods: at.goods, waiver: at.waiver, fee: at.dues }[i.kind]
        const [posted] = post(c.db, c.clientId, [{ date: i.date, amount: i.amount, side: 'S', account: contra, contra: getChart(c.db, c.client).std(nonprofitNr(c.client.chart, place)), text: `Spende ${i.donor}`.slice(0, 60), origin: `np:donation:${donationId}` }], { userId: c.user.id, origin: 'manual' })
        c.db.update('npDonations', donationId, { entryId: posted })
      }
      return donationId
    })
    c.audit(i.id ? 'update' : 'create', 'npDonation', id, i)
    return { id }
  }),
  npRemoveDonation: client('rewe:write', { id: zId }, (c, i) => {
    const row = donationsOf(c.db, c.clientId, [i.id])[0]!
    if (row.receiptId) throw new AppError('Für diese Zuwendung gibt es eine Bestätigung. Ziehen Sie die Bestätigung zuerst zurück.')
    c.db.tx(() => {
      c.db.run('DELETE FROM npDonations WHERE id = ?', [i.id])
      takeBack(c.db, c.clientId, `np:donation:${i.id}`, c.user.id)
    })
    c.audit('delete', 'npDonation', i.id, row)
    return true
  }),
  npGiveReceipt: client('rewe:write', { ids: z.array(zId).min(1).max(200), date: zDate }, async (c, i) => {
    need(c.db, c.clientId)
    const r = await giveReceipt(c.db, c.client, i.ids, i.date, c.user.id)
    c.audit('create', 'npReceipt', r.id, r)
    return r
  }),
  npGiveAll: client('rewe:write', { year: z.number().int().min(2000).max(2200), date: zDate }, async (c, i) => {
    need(c.db, c.clientId)
    const r = await giveAll(c.db, c.client, i.year, i.date, c.user.id)
    c.audit('create', 'npReceipts', i.year, { given: r.given.length, skipped: r.skipped.length })
    return r
  }),
  /** The number stays used, the gifts can get a new receipt. */
  npCancelReceipt: client('rewe:write', { id: zId, reason: z.string().trim().min(3).max(200) }, (c, i) => {
    const row = c.db.one<Receipt>('SELECT * FROM npReceipts WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!row || row.cancelledAt) throw new AppError('Diese Bestätigung gibt es nicht oder sie ist schon zurückgezogen.')
    c.db.tx(() => {
      c.db.update('npReceipts', i.id, { cancelledAt: new Date().toISOString(), reason: i.reason })
      c.db.run('UPDATE npDonations SET receiptId = NULL WHERE receiptId = ? AND clientId = ?', [i.id, c.clientId])
    })
    c.audit('cancel', 'npReceipt', i.id, { nr: row.nr, reason: i.reason })
    return true
  }),
}
