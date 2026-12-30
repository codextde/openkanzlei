import { addDays, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient } from '../../demo.ts'
import { setSetting } from './settings.ts'
import type { ViewKind } from './views.ts'

/** A firm that has worked for years: no first steps, a few changes of master data in the log, and who opened something. */
export function demoSystem(db: Db): void {
  setSetting(db, 'firstSteps.hidden', true)
  const person = (email: string) => db.value<number>('SELECT id FROM users WHERE email = ?', [`${email}@openkanzlei.example`])
  const client = demoClient(db, 'brandt')
  const change = (daysAgo: number, email: string, action: string, data: unknown) =>
    db.insert('auditLog', { at: `${addDays(today(), -daysAgo)}T08:31:00.000Z`, userId: person(email), clientId: client.id, action, entity: 'client', entityId: String(client.id), data: JSON.stringify(data) })
  change(410, 'demo', 'create', { number: client.number, name: client.name, legalForm: client.legalForm })
  change(212, 'mehmet', 'update', { before: { street: 'Industriestraße 6' }, after: { street: client.street } })
  change(38, 'demo', 'update', { before: { bankName: 'Volksbank', iban: null, bic: null }, after: { bankName: client.bankName, iban: client.iban, bic: client.bic } })
  const seen = (daysAgo: number, time: string, email: string, kind: ViewKind, entityId: string, title: string, count = 1) => {
    const day = addDays(today(), -daysAgo)
    db.insert('viewLog', { day, at: `${day}T${time}:00.000Z`, lastAt: `${day}T${time}:40.000Z`, userId: person(email), clientId: client.id, entity: kind, entityId, title, count })
  }
  seen(9, '08:12', 'clara', 'payslip', 'payroll.slip/1', 'Lohnabrechnung', 3)
  seen(6, '10:05', 'mehmet', 'report', 'reports.bwa', 'Betriebswirtschaftliche Auswertung', 2)
  seen(5, '17:31', 'brandt', 'report', 'reports.bwa', 'Betriebswirtschaftliche Auswertung')
  seen(2, '07:48', 'demo', 'report', 'reports.trial', 'Summen und Salden')
}
