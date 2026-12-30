import { z } from 'zod'
import { today } from '../../../../core/dates.ts'
import { isIban } from '../../../../core/checks.ts'
import { ageOn, type Interval, intervalIds } from '../../../../core/industry/nonprofit/dues.ts'
import { type MemberRow, readMembers } from '../../../../core/industry/nonprofit/memberFile.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { savePartner } from '../../ledger/service.ts'
import { openItems } from '../../opos/service.ts'
import { need } from './settings.ts'

export interface Member {
  id: number
  nr: number
  name: string
  born: string | null
  street: string | null
  zip: string | null
  city: string | null
  email: string | null
  phone: string | null
  joined: string
  left: string | null
  feeId: number | null
  payerId: number | null
  partnerId: number | null
  groupName: string | null
  note: string | null
}
export interface FeeRow { id: number; name: string; amount: number; interval: Interval; prorated: number; account: string | null; active: number }
export const feesOf = (db: Db, clientId: number) => db.all<FeeRow>('SELECT id, name, amount, interval, prorated, account, active FROM npFees WHERE clientId = ? ORDER BY name', [clientId])
export interface PayingMember extends Member { account: string | null; iban: string | null; mandateRef: string | null; mandateDate: string | null }
export const membersOf = (db: Db, clientId: number) =>
  db.all<PayingMember>(
    `SELECT m.id, m.nr, m.name, m.born, m.street, m.zip, m.city, m.email, m.phone, m.joined, m.left, m.feeId, m.payerId, m.partnerId, m.groupName, m.note, p.account, p.iban, p.mandateRef, p.mandateDate
     FROM npMembers m LEFT JOIN partners p ON p.id = m.partnerId WHERE m.clientId = ? ORDER BY m.name`, [clientId])

type MemberInput = Omit<Member, 'id' | 'nr' | 'partnerId'> & { nr: number | null; iban: string | null; mandateRef: string | null; mandateDate: string | null }
/** Saves a member; whoever pays is also a customer, so open items, dunning and direct debits work. */
export function saveMember(db: Db, c: Client, i: MemberInput, id?: number): number {
  const { iban, mandateRef, mandateDate, ...own } = i
  const old = id ? db.one<Member>('SELECT * FROM npMembers WHERE id = ? AND clientId = ?', [id, c.id]) : null
  if (id && !old) throw new AppError('Dieses Mitglied gibt es nicht.')
  const nr = i.nr ?? old?.nr ?? (db.value<number>('SELECT max(nr) FROM npMembers WHERE clientId = ?', [c.id]) ?? 0) + 1
  if (db.value('SELECT id FROM npMembers WHERE clientId = ? AND nr = ? AND id IS NOT ?', [c.id, nr, id ?? null])) throw new AppError(`Die Mitgliedsnummer ${nr} ist schon vergeben.`, 'nr')
  if (iban && !isIban(iban)) throw new AppError(`Die IBAN von ${i.name} stimmt nicht.`, 'iban')
  if (i.left && i.left < i.joined) throw new AppError('Der Austritt liegt vor dem Eintritt.', 'left')
  if (i.feeId && !db.value('SELECT id FROM npFees WHERE id = ? AND clientId = ?', [i.feeId, c.id])) throw new AppError('Diesen Beitrag gibt es nicht.', 'feeId')
  if (i.payerId) {
    const payer = db.one<Member>('SELECT * FROM npMembers WHERE id = ? AND clientId = ?', [i.payerId, c.id])
    if (!payer || payer.id === id || payer.payerId) throw new AppError('Bitte ein Mitglied wählen, das selbst zahlt.', 'payerId')
  }
  const partnerId = i.payerId ? (old?.partnerId ?? null) : savePartner(db, c, { kind: 'customer', name: i.name, street: i.street, zip: i.zip, city: i.city, email: i.email, phone: i.phone, iban, mandateRef: iban ? (mandateRef ?? `M${nr}`) : null, mandateDate: iban ? mandateDate : null }, old?.partnerId ?? undefined)
  const row = { ...own, nr, partnerId }
  if (id) db.update('npMembers', id, row)
  return id ?? db.insert('npMembers', { clientId: c.id, ...row })
}

export function memberView(db: Db, c: Client, day: string) {
  const open = new Map<string, number>()
  for (const item of openItems(db, c.id, { kind: 'customer' })) open.set(item.account, (open.get(item.account) ?? 0) + item.open)
  const all = membersOf(db, c.id)
  const names = new Map(all.map((m) => [m.id, m.name]))
  const rows = all.map((m) => ({ ...m, payer: m.payerId ? (names.get(m.payerId) ?? null) : null, open: m.account ? (open.get(m.account) ?? 0) : 0, active: m.joined <= day && (m.left === null || m.left >= day), age: m.born ? ageOn(m.born, day) : null }))
  const active = rows.filter((m) => m.active)
  const ages = [['Bis 6', 0, 6], ['7 bis 14', 7, 14], ['15 bis 18', 15, 18], ['19 bis 26', 19, 26], ['27 bis 40', 27, 40], ['41 bis 60', 41, 60], ['Über 60', 61, 200]] as const
  return {
    day, rows, fees: feesOf(db, c.id), count: active.length, joined: rows.filter((m) => m.joined.slice(0, 4) === day.slice(0, 4) && m.joined <= day).length, left: rows.filter((m) => m.left?.slice(0, 4) === day.slice(0, 4)).length,
    /** For the yearly report to the sports association. */
    ages: ages.map(([label, from, to]) => ({ label, count: active.filter((m) => m.age !== null && m.age >= from && m.age <= to).length })), unknownAge: active.filter((m) => m.age === null).length,
  }
}
/** Imports a list; members with a known number are updated. */
export function importMembers(db: Db, c: Client, rows: MemberRow[]): { added: number; updated: number; fees: string[] } {
  const fees = new Map(feesOf(db, c.id).map((f) => [f.name.toLowerCase(), f.id]))
  const unknown = new Set<string>()
  let [added, updated] = [0, 0]
  db.tx(() => {
    for (const { line, fee, group, ...r } of rows) {
      const old = r.nr ? db.one<Member>('SELECT * FROM npMembers WHERE clientId = ? AND nr = ?', [c.id, r.nr]) : null
      const feeId = fee ? (fees.get(fee.toLowerCase()) ?? null) : null
      if (fee && !feeId) unknown.add(fee)
      try {
        saveMember(db, c, { ...r, feeId: feeId ?? old?.feeId ?? null, payerId: old?.payerId ?? null, groupName: group, note: old?.note ?? null }, old?.id)
      } catch (error) {
        throw error instanceof AppError ? new AppError(`Zeile ${line}: ${error.message}`) : error
      }
      if (old) updated++
      else added++
    }
  })
  return { added, updated, fees: [...unknown] }
}

const optional = (max: number) => z.string().trim().max(max).nullable()
export const memberApi = {
  npMembers: client('rewe:read', {}, (c) => {
    need(c.db, c.clientId)
    return memberView(c.db, c.client, today())
  }),
  npSaveMember: client('rewe:write', {
    id: zId.optional(), nr: z.number().int().positive().nullable(), name: z.string().trim().min(2).max(120), born: zDate.nullable(), street: optional(120), zip: optional(10), city: optional(80), email: optional(120), phone: optional(40),
    joined: zDate, left: zDate.nullable(), feeId: zId.nullable(), payerId: zId.nullable(), groupName: optional(60), note: optional(300), iban: optional(40), mandateRef: optional(35), mandateDate: zDate.nullable(),
  }, (c, i) => {
    need(c.db, c.clientId)
    const { id, clientId: _, ...input } = i as typeof i & { clientId?: number }
    const saved = c.db.tx(() => saveMember(c.db, c.client, { ...input, iban: input.iban?.replace(/\s/g, '').toUpperCase() || null }, id))
    c.audit(id ? 'update' : 'create', 'npMember', saved, { nr: i.nr, name: i.name })
    return { id: saved }
  }),
  npRemoveMember: client('rewe:write', { id: zId }, (c, i) => {
    if (c.db.value('SELECT id FROM npDues WHERE memberId = ? AND clientId = ? LIMIT 1', [i.id, c.clientId])) throw new AppError('Für dieses Mitglied wurden Beiträge erhoben. Tragen Sie den Austritt ein, statt es zu löschen.')
    c.audit('delete', 'npMember', i.id)
    return c.db.run('DELETE FROM npMembers WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
  npReadMembers: client('rewe:write', { text: z.string().max(5_000_000) }, (_c, i) => {
    const file = readMembers(i.text)
    return { ...file, errors: file.errors.slice(0, 20) }
  }),
  npImportMembers: client('rewe:write', { text: z.string().max(5_000_000) }, (c, i) => {
    need(c.db, c.clientId)
    const file = readMembers(i.text)
    if (!file.rows.length) throw new AppError(file.errors[0] ?? 'Die Datei enthält keine Mitglieder.')
    const result = importMembers(c.db, c.client, file.rows)
    c.audit('import', 'npMembers', c.clientId, result)
    return result
  }),
  npSaveFee: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(2).max(60), amount: zCents.nonnegative(), interval: z.enum(intervalIds), prorated: z.boolean(), account: z.string().max(12).nullable(), active: z.boolean() }, (c, i) => {
    need(c.db, c.clientId)
    const row = { name: i.name, amount: i.amount, interval: i.interval, prorated: Number(i.prorated), account: i.account, active: Number(i.active) }
    if (i.id && !c.db.value('SELECT id FROM npFees WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diesen Beitrag gibt es nicht.')
    if (i.id) c.db.update('npFees', i.id, row)
    const id = i.id ?? c.db.insert('npFees', { clientId: c.clientId, ...row })
    c.audit('save', 'npFee', id, i)
    return { id }
  }),
  npRemoveFee: client('rewe:write', { id: zId }, (c, i) => {
    if (c.db.value('SELECT id FROM npMembers WHERE feeId = ? AND clientId = ? LIMIT 1', [i.id, c.clientId]) || c.db.value('SELECT id FROM npDues WHERE feeId = ? AND clientId = ? LIMIT 1', [i.id, c.clientId])) throw new AppError('Der Beitrag wird verwendet. Schalten Sie ihn aus, statt ihn zu löschen.')
    c.audit('delete', 'npFee', i.id)
    return c.db.run('DELETE FROM npFees WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes > 0
  }),
}
