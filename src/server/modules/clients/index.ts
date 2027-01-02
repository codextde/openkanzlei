import { z } from 'zod'
import { addDays, addMonths, isDate, today, year } from '../../../core/dates.ts'
import { allowed, getClient, levelsAt, visibleClients, writeAudit } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { AppError, areas, type Client, client, corporations, defineModule, firm, legalForms, self, zDate, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { putAtSite } from '../system/sites.ts'
import { emit } from '../system/webhooks.ts'
import { concernedByVat } from '../vat/concerned.ts'
import { forgetIntakes, intakeApi, intakeRoutes, intakeSchema } from './intakes.ts'
import { groupApi } from './groups.ts'
import { cleanNumbers, requireFirm, setupApi } from './setup.ts'

const text = z.string().trim().max(500).nullable().optional()
const zClient = {
  number: z.number().int().positive(),
  name: z.string().trim().min(2),
  legalForm: z.enum(Object.keys(legalForms) as [keyof typeof legalForms]),
  chart: z.enum(['skr03', 'skr04']),
  accountLength: z.number().int().min(4).max(8).default(4),
  profitMethod: z.enum(['bilanz', 'euer']),
  vatMethod: z.enum(['soll', 'ist', 'none']),
  vatPeriod: z.enum(['month', 'quarter', 'year', 'none']),
  vatExtension: z.boolean().default(false),
  /** First day of the first fiscal year kept here. */
  fiscalYearStart: zDate,
  /** Last day of it, when it is a short one; twelve months otherwise. */
  fiscalYearEnd: zDate.optional(),
  state: z.string().length(2),
  taxNumber: text, taxId: text, vatId: text, taxOffice: text, street: text, zip: text, city: text,
  country: z.string().length(2).default('DE'),
  email: text, phone: text, contact: text, industry: text, registerCourt: text, registerNumber: text,
  tradeTaxRate: z.number().int().min(200).max(1200).nullable().optional(),
  bankName: text, iban: text, bic: text, creditorId: text,
  since: zDate.nullable().optional(), until: zDate.nullable().optional(),
  notes: z.string().max(10_000).nullable().optional(),
}

export interface FiscalYear {
  id: number
  clientId: number
  name: string
  start: string
  end: string
  status: 'open' | 'closed'
}

export function createClient(db: Db, input: z.input<z.ZodObject<typeof zClient>>): number {
  const { fiscalYearEnd, ...i } = z.object(zClient).parse(input)
  if (db.value('SELECT id FROM clients WHERE number = ?', [i.number])) throw new AppError(`Die Mandantennummer ${i.number} ist schon vergeben.`, 'number')
  const id = db.insert('clients', { ...i, vatExtension: i.vatExtension })
  addFiscalYear(db, id, i.fiscalYearStart, fiscalYearEnd)
  return id
}

export function addFiscalYear(db: Db, clientId: number, start: string, end = addDays(addMonths(start, 12), -1)): number {
  if (!isDate(start) || !isDate(end) || end <= start) throw new AppError('Das Wirtschaftsjahr stimmt nicht.')
  if (addDays(addMonths(start, 12), -1) < end) throw new AppError('Ein Wirtschaftsjahr hat höchstens zwölf Monate.')
  if (db.value('SELECT id FROM fiscalYears WHERE clientId = ? AND start <= ? AND "end" >= ?', [clientId, end, start])) throw new AppError('In diesem Zeitraum gibt es schon ein Wirtschaftsjahr.')
  const name = year(start) === year(end) ? String(year(start)) : `${year(start)}/${String(year(end)).slice(2)}`
  return db.insert('fiscalYears', { clientId, name, start, end, status: 'open' })
}

/**
 * On the last day of a client's financial year the next one is there: nobody opens three hundred years on New Year's Day.
 * After a short year in between, or when somebody deleted the year, a person decides.
 */
export function openYears(db: Db, day = today()): number {
  const due = db.all<{ clientId: number }>(`
    SELECT f.clientId FROM fiscalYears f JOIN clients c ON c.id = f.clientId WHERE c.archived = 0
    GROUP BY f.clientId HAVING MAX(f."end") BETWEEN ? AND ? AND (c.until IS NULL OR c.until > MAX(f."end"))`, [addDays(day, -92), day])
  const failed = new Failures('Neues Wirtschaftsjahr')
  let opened = 0
  for (const { clientId } of due) {
    try {
      db.tx(() => {
        const [last, before] = fiscalYears(db, clientId)
        if (!last) return
        const start = addDays(last.end, 1)
        const usual = !before || addMonths(last.start, 12) === start || last.end.slice(5) === before.end.slice(5)
        if (!usual || settingsOf(getClient(db, clientId)).yearRemoved === start) return
        writeAudit(db, null, clientId, 'create', 'fiscalYear', addFiscalYear(db, clientId, start))
        opened++
      })
    } catch (error) {
      failed.add(clientId, error)
    }
  }
  failed.report(db)
  return opened
}

export const fiscalYears = (db: Db, clientId: number) => db.all<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? ORDER BY start DESC', [clientId])

export function fiscalYear(db: Db, clientId: number, id: number): FiscalYear {
  const row = db.one<FiscalYear>('SELECT * FROM fiscalYears WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Dieses Wirtschaftsjahr gibt es nicht.')
  return row
}

export function fiscalYearAt(db: Db, clientId: number, date: string): FiscalYear | null {
  return db.one<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? AND start <= ? AND "end" >= ?', [clientId, date, date])
}

/** Per-client options of a module, stored under its own key in clients.settings. */
export const clientSetting = <T>(c: Client, key: string, fallback: T): T => ({ ...fallback, ...(settingsOf(c)[key] as T) })
export const settingsOf = (c: Pick<Client, 'name' | 'number' | 'settings'>): Record<string, unknown> => readRow(`Einstellungen von ${c.name} (${c.number})`, { settings: c.settings }, (r) => json<Record<string, unknown>>(r.settings, {}))
export function saveClientSetting(db: Db, clientId: number, key: string, value: unknown): void {
  db.run('UPDATE clients SET settings = json_set(settings, $path, json($value)) WHERE id = $id', { path: `$."${key.replace(/"/g, '')}"`, value: JSON.stringify(value), id: clientId })
}

export default defineModule({
  migrations: [
    `CREATE TABLE clients (
       id INTEGER PRIMARY KEY, number INTEGER NOT NULL UNIQUE, name TEXT NOT NULL, legalForm TEXT NOT NULL,
       chart TEXT NOT NULL CHECK (chart IN ('skr03','skr04')), accountLength INTEGER NOT NULL DEFAULT 4,
       profitMethod TEXT NOT NULL, vatMethod TEXT NOT NULL, vatPeriod TEXT NOT NULL, vatExtension INTEGER NOT NULL DEFAULT 0,
       fiscalYearStart TEXT NOT NULL, state TEXT NOT NULL, taxNumber TEXT, taxId TEXT, vatId TEXT, taxOffice TEXT,
       street TEXT, zip TEXT, city TEXT, country TEXT NOT NULL DEFAULT 'DE', email TEXT, phone TEXT, contact TEXT, industry TEXT,
       registerCourt TEXT, registerNumber TEXT, tradeTaxRate INTEGER, bankName TEXT, iban TEXT, bic TEXT, creditorId TEXT,
       since TEXT, until TEXT, notes TEXT, settings TEXT NOT NULL DEFAULT '{}', archived INTEGER NOT NULL DEFAULT 0);
     CREATE TABLE clientAccess (userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), perms TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (userId, clientId));
     CREATE TABLE fiscalYears (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')));
     CREATE UNIQUE INDEX fiscalYearsByStart ON fiscalYears(clientId, start);`,
    `ALTER TABLE clientAccess ADD COLUMN approve INTEGER NOT NULL DEFAULT 1;
     ALTER TABLE clientAccess ADD COLUMN manage INTEGER NOT NULL DEFAULT 0;`,
    `ALTER TABLE clients ADD COLUMN siteId INTEGER REFERENCES sites(id);
     CREATE TABLE clientGroups (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, siteId INTEGER REFERENCES sites(id), createdAt TEXT NOT NULL);
     CREATE TABLE clientGroupMembers (groupId INTEGER NOT NULL REFERENCES clientGroups(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE, PRIMARY KEY (groupId, clientId));
     CREATE INDEX clientGroupMembersByClient ON clientGroupMembers(clientId);
     CREATE TABLE clientGroupAccess (groupId INTEGER NOT NULL REFERENCES clientGroups(id) ON DELETE CASCADE, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, perms TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (groupId, userId));`,
    intakeSchema,
    // Groups for the people of a client. The rights of each member stand in clientAccess all the same; the group writes them there. Open invitations keep the number of a group, so none is given out twice.
    `CREATE TABLE peopleGroups (
       id INTEGER PRIMARY KEY AUTOINCREMENT, clientId INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE, name TEXT NOT NULL, perms TEXT NOT NULL, approve INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER);
     CREATE UNIQUE INDEX peopleGroupsByName ON peopleGroups(clientId, name);
     ALTER TABLE clientAccess ADD COLUMN groupId INTEGER REFERENCES peopleGroups(id) ON DELETE SET NULL;`,
    // The last day of a link ended in UTC, one or two hours into the next one.
    "UPDATE intakes SET expiresAt = substr(expiresAt, 1, 10) || 'T21:59:59.000Z' WHERE expiresAt LIKE '%T23:59:59.000Z'",
  ],
  api: {
    ...groupApi,
    /** Every client the person may see, with the areas open to them. */
    list: self({ archived: z.boolean().default(false) }, (c, i) => {
      const ids = new Set((Object.keys(areas) as (keyof typeof areas)[]).flatMap((a) => visibleClients(c.db, c.user, `${a}:read`)))
      const vat = concernedByVat(c.db)
      return c.db
        .all<Client>('SELECT * FROM clients WHERE archived = ? ORDER BY number', [i.archived])
        .filter((row) => ids.has(row.id))
        .map((row) => ({ id: row.id, number: row.number, name: row.name, legalForm: row.legalForm, chart: row.chart, city: row.city, profitMethod: row.profitMethod, vatPeriod: row.vatPeriod, vat: vat.has(row.id), archived: Boolean(row.archived) }))
    }),
    get: self({ clientId: zId }, (c, i) => {
      const row = c.db.one<Client>('SELECT * FROM clients WHERE id = ?', [i.clientId])
      const access = levelsAt(c.db, c.user, i.clientId)
      if (!row || Object.values(access).every((l) => l === 'none')) throw new AppError('Diesen Mandanten gibt es nicht.', undefined, 404)
      // Settings belong to their modules, which show them only with the right for their area.
      const { settings: _, notes, ...client } = row
      const portal = (settingsOf(row).portal ?? {}) as { approvers?: number; seats?: number }
      return { ...client, notes: c.user.kind === 'staff' ? notes : null, approvers: portal.approvers ?? 1, seats: portal.seats ?? 10, vatExtension: Boolean(row.vatExtension), archived: Boolean(row.archived), corporation: corporations.includes(row.legalForm), vat: concernedByVat(c.db, row.id).has(row.id), fiscalYears: fiscalYears(c.db, row.id), access }
    }),
    nextNumber: firm('stammdaten:write', {}, (c) => (c.db.value<number>('SELECT MAX(number) FROM clients') ?? 10000) + 1),
    ...setupApi,
    ...intakeApi,
    create: firm('stammdaten:write', { ...zClient, siteId: zId.nullable().default(null) }, (c, { siteId, ...input }) => {
      const i = cleanNumbers(input)
      const id = createClient(c.db, i)
      const site = c.user.siteId ?? siteId
      if (site !== null) putAtSite(c.db, id, site)
      emit(c.db, 'client.created', id, { number: i.number, name: i.name })
      if (!allowed(c.db, c.user, 'stammdaten:write', id)) c.db.insert('clientAccess', { userId: c.user.id, clientId: id, perms: JSON.stringify(c.user.perms) })
      c.audit('create', 'client', id, i)
      return { id }
    }),
    update: client('stammdaten:write', z.object(zClient).omit({ chart: true, accountLength: true, fiscalYearStart: true, fiscalYearEnd: true, country: true, vatExtension: true }).extend({ country: z.string().length(2), vatExtension: z.boolean() }).partial().shape, (c, input) => {
      requireFirm(c.user)
      const cleaned = cleanNumbers(input)
      const changes = Object.fromEntries(Object.entries(cleaned).filter(([k, v]) => v !== undefined && v !== c.client[k as keyof Client])) as typeof cleaned
      if (Object.keys(changes).length === 0) return true
      const before = Object.fromEntries(Object.keys(changes).map((k) => [k, c.client[k as keyof Client]]))
      const { number } = changes
      if (number && c.db.value('SELECT id FROM clients WHERE number = ? AND id <> ?', [number, c.clientId])) throw new AppError(`Die Mandantennummer ${number} ist schon vergeben.`, 'number')
      c.db.update('clients', c.clientId, changes)
      c.audit('update', 'client', c.clientId, { before, after: changes })
      return true
    }),
    archive: firm('stammdaten:write', { clientId: zId, archived: z.boolean() }, (c, i) => {
      if (!c.can('stammdaten:write', i.clientId)) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
      c.db.update('clients', i.clientId, { archived: i.archived })
      c.audit(i.archived ? 'archive' : 'restore', 'client', i.clientId)
      return true
    }),
    addYear: client('rewe:write', { start: zDate.optional(), end: zDate.optional() }, (c, i) => {
      const last = fiscalYears(c.db, c.clientId)[0]
      const start = i.start ?? (last ? addDays(last.end, 1) : `${year(today())}-01-01`)
      const id = addFiscalYear(c.db, c.clientId, start, i.end)
      c.audit('create', 'fiscalYear', id)
      return { id }
    }),
  },
  routes: intakeRoutes,
  // Loaded when it runs: the demo firm itself is made with this module.
  demo: async (db) => (await import('./demo.ts')).demoClients(db),
  jobs: [
    { name: 'forgetIntakes', every: 1440, run: (db) => db.tx(() => forgetIntakes(db)) },
    { name: 'openYears', every: 720, run: (db) => void openYears(db) },
  ],
})
