import { isBic, isIban, isVatId } from '../../../core/checks.ts'
import { checkDigitFits, elsterTaxNumber, stateFormats, type TaxOffice, taxOffice, taxOffices } from '../../../core/elster/taxnumber.ts'
import { colleague, levelsAt, loadUser } from '../../access.ts'
import { json } from '../../db.ts'
import { AppError, type Client, client, firm, type Permissions, self, type User } from '../../module.ts'
import { forgetChart } from '../ledger/chart.ts'
import { shareChart } from '../ledger/ownCharts.ts'
import { settingsOf } from './index.ts'
import { z } from 'zod'

export interface TaxNumberCheck {
  ok: boolean
  problem: string | null
  office: Pick<TaxOffice, 'nr' | 'name'> | null
}

/** Form, tax office and check digit of a German tax number, as the state writes it. */
export function checkTaxNumber(text: string, state: string, officeNr?: string | null): TaxNumberCheck {
  const format = stateFormats.find((s) => s.land === state)
  if (!format) return { ok: false, problem: 'Dieses Bundesland gibt es nicht.', office: null }
  const number = elsterTaxNumber(text, state, officeNr)
  if (!number) return { ok: false, problem: `In ${format.name} hat die Steuernummer ${format.digits} Ziffern, zum Beispiel ${format.example.state}.`, office: null }
  const found = taxOffice(number.slice(0, 4))
  const office = found ? { nr: found.nr, name: found.name } : null
  if (!found || found.land !== state) return { ok: false, problem: `Das Finanzamt in dieser Nummer gibt es in ${format.name} nicht.`, office: null }
  if (!checkDigitFits(number)) return { ok: false, problem: 'Die Prüfziffer passt nicht. Bitte vergleichen Sie die Nummer mit dem letzten Bescheid.', office }
  return { ok: true, problem: null, office }
}

/** IBAN, BIC and VAT number are stored without spaces; wrong ones are refused. */
export function cleanNumbers<T extends { iban?: string | null; bic?: string | null; vatId?: string | null }>(input: T): T {
  const checks = [['iban', isIban, 'Diese IBAN stimmt nicht.'], ['bic', isBic, 'Diese BIC stimmt nicht.'], ['vatId', isVatId, 'Diese USt-IdNr. stimmt nicht.']] as const
  const result = { ...input }
  for (const [key, valid, message] of checks) {
    const value = input[key]?.replace(/[\s.\-/]/g, '').toUpperCase()
    if (!value) continue
    if (!valid(value)) throw new AppError(message, key)
    result[key] = value
  }
  return result
}

export function requireFirm(user: User): void {
  if (user.kind !== 'staff') throw new AppError('Das kann nur Ihre Kanzlei.', undefined, 403)
}

/** Settings that say how the books are kept. All others name people, accounts or addresses of the other client, or belong to an area with its own right. */
const habits = ['opos', 'assets', 'closing', 'costing', 'ukv', 'audit']

export const setupApi = {
  taxOffices: self({}, () => ({ offices: taxOffices.map(({ nr, name, land }) => ({ nr, name, state: land })), states: stateFormats.map((s) => ({ value: s.land, label: s.name, example: s.example.state })) })),
  checkTaxNumber: firm('stammdaten:read', { taxNumber: z.string().max(30), state: z.string().length(2), taxOffice: z.string().max(4).nullable().optional() }, (_, i) => checkTaxNumber(i.taxNumber, i.state, i.taxOffice)),

  /** Own accounts, cost centres and options of another client. Nothing that is there already is overwritten. */
  copySetup: client('stammdaten:write', { fromId: z.number().int(), accounts: z.boolean().default(true), costCenters: z.boolean().default(true), options: z.boolean().default(true) }, (c, i) => {
    requireFirm(c.user)
    if (!c.can('rewe:read', i.fromId) || !c.can('stammdaten:read', i.fromId)) throw new AppError('Für den anderen Mandanten fehlt das Recht.', undefined, 403)
    const from = c.db.one<Client>('SELECT * FROM clients WHERE id = ?', [i.fromId])
    if (!from || from.id === c.clientId) throw new AppError('Bitte einen anderen Mandanten wählen.', 'fromId')
    const sameChart = from.chart === c.client.chart && from.accountLength === c.client.accountLength
    if (!c.can('rewe:write')) throw new AppError('Dafür fehlt das Recht am Rechnungswesen.', undefined, 403)
    if (i.accounts && !sameChart) throw new AppError('Konten lassen sich nur bei gleichem Kontenrahmen und gleicher Kontenlänge übernehmen.', 'accounts')
    if (i.accounts) shareChart(c.db, from, c.client)
    const accounts = i.accounts ? c.db.run('INSERT OR IGNORE INTO accountOverrides (clientId, nr, name, basedOn, props, hidden) SELECT ?, nr, name, basedOn, props, hidden FROM accountOverrides WHERE clientId = ?', [c.clientId, from.id]).changes : 0
    const costCenters = i.costCenters ? c.db.run('INSERT OR IGNORE INTO costCenters (clientId, dimension, nr, name, active) SELECT ?, dimension, nr, name, active FROM costCenters WHERE clientId = ? AND active = 1', [c.clientId, from.id]).changes : 0
    if (i.options && sameChart) {
      const options = Object.fromEntries(Object.entries(settingsOf(from)).filter(([key]) => habits.includes(key)))
      c.db.run('UPDATE clients SET settings = json_patch(json(?), settings) WHERE id = ?', [JSON.stringify(options), c.clientId])
    }
    forgetChart(c.db, c.clientId)
    c.audit('copySetup', 'client', c.clientId, { from: from.number, accounts, costCenters, options: i.options })
    return { accounts, costCenters }
  }),

  /** Chart, account length and first year can change until something is booked. */
  setBasis: client('stammdaten:write', { chart: z.enum(['skr03', 'skr04']), accountLength: z.number().int().min(4).max(8) }, (c, i) => {
    requireFirm(c.user)
    if (c.db.value('SELECT 1 FROM entries WHERE clientId = ? LIMIT 1', [c.clientId])) throw new AppError('Es gibt schon Buchungen. Kontenrahmen und Kontenlänge lassen sich nicht mehr ändern.')
    if (c.db.value('SELECT 1 FROM accountOverrides WHERE clientId = ? LIMIT 1', [c.clientId])) throw new AppError('Es gibt schon eigene Konten. Bitte erst diese löschen.')
    c.db.update('clients', c.clientId, i)
    forgetChart(c.db, c.clientId)
    c.audit('update', 'client', c.clientId, { before: { chart: c.client.chart, accountLength: c.client.accountLength }, after: i })
    return true
  }),

  /** Closes a year for bookings, or opens it again. */
  removeYear: client('rewe:commit', { id: z.number().int() }, (c, i) => {
    requireFirm(c.user)
    const years = c.db.all<{ id: number; name: string; start: string }>('SELECT id, name, start FROM fiscalYears WHERE clientId = ? ORDER BY start', [c.clientId])
    const row = years.find((y) => y.id === i.id)
    if (!row) throw new AppError('Dieses Wirtschaftsjahr gibt es nicht.', undefined, 404)
    if (years.length === 1) throw new AppError('Das einzige Wirtschaftsjahr muss bleiben.')
    if (row.id !== years[0]!.id && row.id !== years.at(-1)!.id) throw new AppError('Löschen geht nur beim ersten oder letzten Jahr, sonst entsteht eine Lücke.')
    if (c.db.value('SELECT 1 FROM entries WHERE fiscalYearId = ? LIMIT 1', [i.id])) throw new AppError(`In ${row.name} ist schon gebucht.`)
    try {
      c.db.run('DELETE FROM batches WHERE fiscalYearId = ?', [i.id])
      c.db.remove('fiscalYears', i.id)
    } catch {
      throw new AppError(`Zu ${row.name} gibt es schon Unterlagen, zum Beispiel einen Abschluss oder eine Planung.`)
    }
    if (row.id === years.at(-1)!.id) c.db.run("UPDATE clients SET settings = json_set(settings, '$.yearRemoved', ?) WHERE id = ?", [row.start, c.clientId])
    c.audit('delete', 'fiscalYear', i.id, { name: row.name })
    return true
  }),

  /** Everybody who can open this client, with the rights that count in the end. */
  access: client('stammdaten:read', {}, (c) => {
    requireFirm(c.user)
    return c.db
      .all<Pick<User, 'id' | 'name' | 'email' | 'kind' | 'role'> & { own: string | null; approve: number | null; manage: number | null; lastLogin: string | null; groupName: string | null }>(
        `SELECT u.id, u.name, u.email, u.kind, u.role, a.perms AS own, a.approve, a.manage, u.lastLogin, g.name AS groupName FROM users u LEFT JOIN clientAccess a ON a.userId = u.id AND a.clientId = ? LEFT JOIN peopleGroups g ON g.id = a.groupId
         WHERE u.active = 1 AND u.kind <> 'employee' AND (a.userId IS NOT NULL OR u.kind = 'staff') AND ${colleague(c.user, 'u')} ORDER BY u.kind = 'staff', u.name`, [c.clientId])
      .map((u) => ({ ...u, own: u.own ? json<Permissions>(u.own, {}) : null, approve: Boolean(u.approve ?? 1), manage: Boolean(u.manage), levels: levelsAt(c.db, loadUser(c.db, u.id)!, c.clientId) }))
      .filter((u) => Object.values(u.levels).some((l) => l !== 'none'))
  }),

  history: client('stammdaten:read', { before: z.number().optional() }, (c, i) => {
    requireFirm(c.user)
    return c.db.all<{ id: number; at: string; user: string | null; action: string; entity: string; data: string | null }>(
      `SELECT a.id, a.at, u.name AS user, a.action, a.entity, a.data FROM auditLog a LEFT JOIN users u ON u.id = a.userId
       WHERE a.entity IN ('client','fiscalYear') AND a.action <> 'carryForward' AND (a.clientId = $clientId OR (a.entity = 'client' AND a.entityId = $entityId)) AND ($before IS NULL OR a.id < $before) ORDER BY a.id DESC LIMIT 100`,
      { clientId: c.clientId, entityId: String(c.clientId), before: i.before },
    )
  }),
}
