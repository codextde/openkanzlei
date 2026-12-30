import { z } from 'zod'
import { accountsFor, type BookKind, templatesFor } from '../../../../core/closing/partnerBook.ts'
import { AppError, zCents, zDate, zId } from '../../../module.ts'
import { hasPartnerBooks, partnerBooks, removePartnerAsset, removePartnerEntry, savePartnerAsset, savePartnerEntry } from '../partnerBooks.ts'
import { partnerCapital } from '../partnerSections.ts'
import { inYear, openYear } from './kit.ts'

const zKind = z.enum(['special', 'supplement'])
const zKm = z.number().min(0).max(500_000)
const zCar = z.object({
  drive: z.enum(['normal', 'electric', 'hybrid']), listPrice: zCents.nonnegative(), commuteKm: z.number().min(0).max(500), commuteDays: z.number().int().min(0).max(31).nullable(),
  logbook: z.object({ total: zKm, private: zKm, commute: zKm }).nullable(),
})
const zNr = z.string().regex(/^\d{4}$/, 'Konto fehlt')

export const partnersApi = {
  partnerBooks: inYear('abschluss:read', {}, ({ db, client, fy }) => {
    if (!hasPartnerBooks(client)) throw new AppError('Sonder- und Ergänzungsbilanzen gibt es nur bei Personengesellschaften.')
    const books = partnerBooks(db, client, fy)
    const cash = client.profitMethod === 'euer'
    const byKind = <T>(of: (kind: BookKind, cash: boolean) => T) => ({ special: of('special', cash), supplement: of('supplement', cash) })
    return {
      books: books.map(({ shareholder, ...b }) => ({ id: shareholder.id, ...b })), accounts: byKind(accountsFor), templates: byKind(templatesFor),
      capital: client.profitMethod === 'bilanz' ? partnerCapital(db, client, fy, books) : [],
    }
  }),
  savePartnerEntry: openYear('abschluss:write', { id: zId.optional(), item: z.object({ shareholderId: zId, kind: zKind, date: zDate, debit: zNr, credit: zNr, amount: zCents.positive('Bitte einen Betrag eintragen.'), opening: z.boolean(), text: z.string().trim().min(2, 'Text fehlt').max(120), carId: zId.nullable().optional() }) }, ({ db, client, fy, user, audit }, i) => {
    const id = savePartnerEntry(db, client, fy, i.item, user.id, i.id)
    audit(i.id ? 'update' : 'create', 'partnerEntry', id, i.item)
    return id
  }),
  removePartnerEntry: openYear('abschluss:write', { id: zId }, ({ db, client, fy, audit }, i) => {
    removePartnerEntry(db, client, fy, i.id)
    audit('delete', 'partnerEntry', i.id)
    return true
  }),
  savePartnerAsset: openYear('abschluss:write', {
    id: zId.optional(),
    item: z.object({ shareholderId: zId, kind: zKind, account: zNr, name: z.string().trim().min(2, 'Bezeichnung fehlt').max(120), acquired: zDate, cost: zCents, months: z.number().int().positive().max(1200).nullable(), rate: z.number().int().positive().max(10_000).nullable(), takenValue: zCents.nullable(), leftOn: zDate.nullable(), car: zCar.nullable().optional() }),
  }, ({ db, client, fy, audit }, i) => {
    const id = savePartnerAsset(db, client, fy, { ...i.item, takenOn: null }, i.id)
    audit(i.id ? 'update' : 'create', 'partnerAsset', id, i.item)
    return id
  }),
  removePartnerAsset: openYear('abschluss:write', { id: zId }, ({ db, client, audit }, i) => {
    removePartnerAsset(db, client, i.id)
    audit('delete', 'partnerAsset', i.id)
    return true
  }),
}
