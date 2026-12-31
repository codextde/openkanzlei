import { z } from 'zod'
import { isBic, isIban } from '../../../core/checks.ts'
import { today } from '../../../core/dates.ts'
import { writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, zDate } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { changeEmployee, type EmployeeRecord } from '../payroll/service.ts'
import { tellEmployee, tellEmployer } from './absences.ts'
import { person, type Person } from './people.ts'

const text = (max: number) => z.string().trim().max(max)
/** What an employee may ask to change; tax features come from the ELStAM. */
export const zOwnChange = z.object({
  lastName: text(60).min(1), street: text(120), zip: text(12), city: text(80), phone: text(40), email: z.union([z.literal(''), z.email()]), iban: text(40), bic: text(11), accountHolder: text(120),
  children: z.array(z.object({ name: text(60), birthDate: zDate })).max(15),
}).partial()
export type OwnChange = z.output<typeof zOwnChange>
export const changeLabels: Record<keyof OwnChange, string> = { lastName: 'Nachname', street: 'Straße', zip: 'PLZ', city: 'Ort', phone: 'Telefon', email: 'E-Mail', iban: 'IBAN', bic: 'BIC', accountHolder: 'Kontoinhaber', children: 'Kinder' }

export interface ChangeRequest {
  id: number
  employeeId: number
  patch: OwnChange
  validFrom: string
  note: string | null
  status: 'open' | 'accepted' | 'rejected'
  createdAt: string
  reason: string | null
}
export const listChanges = (db: Db, clientId: number, q: { employeeId?: number; open?: boolean } = {}): ChangeRequest[] =>
  readRows('Änderungswunsch', db.all<Omit<ChangeRequest, 'patch'> & { patch: string }>("SELECT id, employeeId, patch, validFrom, note, status, createdAt, reason FROM hrChanges WHERE clientId = $clientId AND ($employeeId IS NULL OR employeeId = $employeeId) AND ($open = 0 OR status = 'open') ORDER BY id DESC LIMIT 200", { clientId, employeeId: q.employeeId, open: q.open ?? false }), (r) => ({ ...r, patch: json<OwnChange>(r.patch, {}) }))

export function askChange(db: Db, p: Person, patch: OwnChange, validFrom: string, note: string | null, userId: number): number {
  const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => JSON.stringify(v || null) !== JSON.stringify(p.e[k as keyof EmployeeRecord] ?? null))) as OwnChange
  if (Object.keys(changed).length === 0) throw new AppError('Es hat sich nichts geändert.')
  if (changed.iban && !isIban(changed.iban)) throw new AppError('Die IBAN stimmt nicht. Bitte vergleichen Sie die Ziffern.', 'iban')
  if (changed.bic && !isBic(changed.bic)) throw new AppError('Die BIC stimmt nicht.', 'bic')
  if (changed.iban) changed.iban = changed.iban.replace(/\s/g, '').toUpperCase()
  const id = db.insert('hrChanges', { clientId: p.client.id, employeeId: p.e.id, patch: JSON.stringify(changed), validFrom, note, createdAt: new Date().toISOString(), createdBy: userId })
  tellEmployer(db, p.client.id, `${p.name} hat geänderte Daten geschickt: ${Object.keys(changed).map((k) => changeLabels[k as keyof OwnChange]).join(', ')}`, '/personal', userId)
  return id
}

export function decideChange(db: Db, client: Client, id: number, accept: boolean, reason: string | null, userId: number): void {
  db.tx(() => {
    const r = listChanges(db, client.id).find((x) => x.id === id)
    if (!r || r.status !== 'open') throw new AppError('Darüber ist schon entschieden.')
    if (!accept && !reason?.trim()) throw new AppError('Bitte einen Grund nennen, der Mitarbeiter liest ihn.', 'reason')
    if (accept) {
      const patch = Object.fromEntries(Object.entries(r.patch).map(([k, v]) => [k, v === '' ? null : v])) as Partial<EmployeeRecord>
      changeEmployee(db, client.id, r.employeeId, r.patch.children?.length ? { ...patch, parent: true } : patch, { validFrom: r.validFrom || today(), note: 'Vom Mitarbeiter gemeldet', userId })
    }
    db.update('hrChanges', id, { status: accept ? 'accepted' : 'rejected', decidedAt: new Date().toISOString(), decidedBy: userId, reason })
    writeAudit(db, userId, client.id, accept ? 'accept' : 'reject', 'employeeChange', id, { fields: Object.keys(r.patch), reason })
    tellEmployee(db, person(db, client, r.employeeId), accept ? 'Ihre geänderten Daten sind übernommen' : 'Ihre geänderten Daten wurden nicht übernommen', '/daten', reason ?? undefined)
  })
}
