import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { employee, linkUser } from '../payroll/service.ts'
import { type Admission, admit } from '../system/admission.ts'
import { endSessions } from '../system/security.ts'
import { fullName } from './people.ts'

export interface EmployeeAccess {
  userId: number
  email: string
  active: boolean
  /** Has set a password. */
  ready: boolean
  /** Invited here, but has not confirmed the address yet. */
  waiting: boolean
  lastLogin: string | null
}
export function accessOf(db: Db, e: { id: number; userId: number | null }): EmployeeAccess | null {
  const waiting = e.userId ? null : db.value<number>("SELECT userId FROM waitingAccess WHERE kind = 'employee' AND refId = ?", [e.id])
  const userId = e.userId ?? waiting
  const u = userId ? db.one<{ id: number; email: string; active: number; passwordHash: string | null; lastLogin: string | null }>('SELECT id, email, active, passwordHash, lastLogin FROM users WHERE id = ?', [userId]) : null
  return u && { userId: u.id, email: u.email, active: Boolean(u.active), ready: u.passwordHash !== null, waiting: waiting !== null, lastLogin: waiting ? null : u.lastLogin }
}

/** Gives an employee an own access. `mail`: the link goes out by mail and is shown to nobody. */
export function openAccess(db: Db, client: Client, employeeId: number, email: string, by: number, mail = false): Admission & { userId: number } {
  return db.tx(() => {
    const e = employee(db, client.id, employeeId)
    const address = email.trim().toLowerCase()
    const known = db.one<{ id: number; kind: string }>('SELECT id, kind FROM users WHERE email = ?', [address])
    if (known && known.kind !== 'employee') throw new AppError('Diese E-Mail hat schon einen Zugang als Mandant oder Kanzlei. Bitte eine andere verwenden.', 'email')
    if (e.userId && e.userId !== known?.id) linkUser(db, client.id, employeeId, null)
    const userId = known?.id ?? db.insert('users', { email: address, name: fullName(e), kind: 'employee', role: 'employee', createdAt: new Date().toISOString() })
    withdraw(db, employeeId)
    const admission = admit(db, userId, [{ kind: 'employee', clientId: client.id, refId: employeeId }], { by, here: e.userId === userId, mail })
    writeAudit(db, by, client.id, 'openAccess', 'employee', employeeId, { email: address })
    return { ...admission, userId }
  })
}

const withdraw = (db: Db, employeeId: number) => db.run("DELETE FROM waitingAccess WHERE kind = 'employee' AND refId = ?", [employeeId])

/** Takes the access away; the account itself ends when no other job is left. */
export function closeAccess(db: Db, client: Client, employeeId: number, by: number): void {
  db.tx(() => {
    const { userId } = employee(db, client.id, employeeId)
    if (!withdraw(db, employeeId).changes && !userId) return
    if (userId) linkUser(db, client.id, employeeId, null)
    if (userId && !db.value('SELECT id FROM employees WHERE userId = ? LIMIT 1', [userId])) {
      db.update('users', userId, { active: 0 })
      endSessions(db, userId)
    }
    writeAudit(db, by, client.id, 'closeAccess', 'employee', employeeId)
  })
}
