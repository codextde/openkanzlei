import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import type { PartnerTerms } from '../../../core/closing/capital.ts'

export const shareholderRoles = { owner: 'Inhaber', unlimited: 'Persönlich haftender Gesellschafter', limited: 'Kommanditist', shareholder: 'Gesellschafter' } as const
export type ShareholderRole = keyof typeof shareholderRoles

export interface Shareholder {
  id: number
  clientId: number
  /** Number in the annex FB of the Feststellung; it stays with the person. */
  number: number | null
  name: string
  firstName: string | null
  role: ShareholderRole
  person: 'natural' | 'corporation' | 'partnership'
  manager: boolean
  numerator: number
  denominator: number
  nominal: number | null
  advance: number
  interest: number
  /** Account that takes the profit share and the private accounts at the turn of the year. */
  capitalAccount: string | null
  privateAccounts: string[]
  loanAccount: string | null
  taxNumber: string | null
  taxId: string | null
  street: string | null
  zip: string | null
  city: string | null
  since: string | null
  until: string | null
}
type Row = Omit<Shareholder, 'manager' | 'privateAccounts'> & { manager: number; privateAccounts: string }

export const fullName = (s: Pick<Shareholder, 'name' | 'firstName'>) => [s.firstName, s.name].filter(Boolean).join(' ')

/** Owners of the client; with a year only those who belonged to it on its last day. */
export function shareholders(db: Db, clientId: number, on?: string): Shareholder[] {
  return readRows('Gesellschafter', db.all<Row>('SELECT * FROM shareholders WHERE clientId = $clientId AND ($on IS NULL OR ((since IS NULL OR since <= $on) AND (until IS NULL OR until >= $on))) ORDER BY role = \'limited\', id', { clientId, on }), (r) => ({ ...r, manager: Boolean(r.manager), privateAccounts: json<string[]>(r.privateAccounts, []) }))
}

/** Without a number the next free one. */
export type ShareholderInput = Omit<Shareholder, 'id' | 'clientId' | 'number'> & { number?: number | null }

export function saveShareholder(db: Db, client: Client, input: ShareholderInput, id?: number): number {
  if (input.denominator <= 0 || input.numerator < 0 || input.numerator > input.denominator) throw new AppError('Der Anteil muss zwischen 0 und 1 liegen.', 'numerator')
  const { number, ...rest } = input
  if (number && db.value('SELECT 1 FROM shareholders WHERE clientId = ? AND number = ? AND id <> ?', [client.id, number, id ?? 0])) throw new AppError('Diese Nummer hat schon jemand anders.', 'number')
  const row = { ...rest, privateAccounts: JSON.stringify(input.privateAccounts), ...(number ? { number } : {}) }
  if (!id) return db.insert('shareholders', { ...row, clientId: client.id, number: number || (db.value<number>('SELECT MAX(number) FROM shareholders WHERE clientId = ?', [client.id]) ?? 0) + 1 })
  if (!db.value('SELECT id FROM shareholders WHERE id = ? AND clientId = ?', [id, client.id])) throw new AppError('Diese Person gibt es nicht.')
  db.update('shareholders', id, row)
  return id
}

export const terms = (s: Shareholder, opening = 0): PartnerTerms => ({ name: fullName(s), numerator: s.numerator, denominator: s.denominator, advance: s.advance, interest: s.interest, opening })
