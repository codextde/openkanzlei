import { z } from 'zod'
import { getClient } from '../../access.ts'
import { admin, AppError, areas, type Client, client, type RouteCtx } from '../../module.ts'
import { seal, unseal } from '../../secrets.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { backupFile, type BackupRow, backupSettings, type BackupSettings, checkFolder, createBackup, instructions, testBackup, type RestoreReport } from './backup.ts'
import { deleteClient, deletions, retention } from './deletion.ts'
import { exportPlan } from './export.ts'
import { requireAdmin } from './firm.ts'
import { confirmPerson } from './security.ts'
import { setSetting } from './settings.ts'
import { type Db, json } from '../../db.ts'
import { jsonAt } from '../../rows.ts'

/** Backups, export and deletion of client data. */
export const dataApi = {
  backups: admin({}, (c) => {
    const s = backupSettings(c.db)
    return {
      settings: s && { enabled: s.enabled, dir: s.dir, hour: s.hour, daily: s.daily, monthly: s.monthly },
      list: c.db.all<BackupRow>('SELECT * FROM backups WHERE removedAt IS NULL ORDER BY id DESC LIMIT 60').map(({ testResult, mac, ...row }) => ({ ...row, complete: mac !== null, test: json<RestoreReport | null>(testResult, null) })),
      instructions: instructions(),
      environmentKey: Boolean(process.env.OPENKANZLEI_KEY),
    }
  }),
  /** An empty password keeps the stored one. Archives written before keep theirs. */
  saveBackup: admin(
    { enabled: z.boolean(), dir: z.string().trim().min(1).max(500), password: z.string().min(12, 'mindestens 12 Zeichen').max(200).optional(), hour: z.number().int().min(0).max(23), daily: z.number().int().min(1).max(365), monthly: z.number().int().min(0).max(120) },
    (c, i) => {
      const folder = checkFolder(c.db, i.dir)
      const password = i.password ? seal(c.db, i.password) : backupSettings(c.db)?.password
      if (!password) throw new AppError('Das Passwort der Sicherung fehlt.', 'password')
      setSetting(c.db, 'backup', { enabled: i.enabled, dir: i.dir, hour: i.hour, daily: i.daily, monthly: i.monthly, password } satisfies BackupSettings)
      c.audit('update', 'backup', null, { ...i, password: undefined })
      return folder
    },
  ),
  /** The password in clear, to write it down; asks who is there first. */
  showBackupPassword: admin({ password: z.string() }, async (c, i) => {
    await confirmPerson(c, { password: i.password })
    const s = backupSettings(c.db)
    if (!s) throw new AppError('Es ist noch keine Sicherung eingerichtet.')
    c.db.tx(() => c.audit('show', 'backupPassword', null))
    return { password: unseal(c.db, s.password) }
  }),
  backupNow: admin({}, async (c) => ({ id: await createBackup(c.db, c.user.id) })),
  testBackup: admin({ id: z.number() }, async (c, i): Promise<RestoreReport> => testBackup(c.db, i.id)),

  retentions: admin({}, (c) =>
    c.db
      .all<Client & { size: number; documents: number }>('SELECT c.*, COALESCE(d.size, 0) AS size, COALESCE(d.n, 0) AS documents FROM clients c LEFT JOIN (SELECT clientId, SUM(size) AS size, COUNT(*) AS n FROM documents WHERE deletedAt IS NULL GROUP BY clientId) d ON d.clientId = c.id ORDER BY number')
      .map((row) => ({ id: row.id, number: row.number, name: row.name, archived: Boolean(row.archived), end: row.until, size: row.size, documents: row.documents, ...retention(c.db, row), hold: clientSetting(row, 'privacy', { hold: '' }).hold })),
  ),
  setHold: admin({ clientId: z.number(), hold: z.string().trim().max(300) }, (c, i) => {
    getClient(c.db, i.clientId)
    saveClientSetting(c.db, i.clientId, 'privacy', { hold: i.hold })
    c.audit('hold', 'client', i.clientId, { hold: i.hold })
    return true
  }),
  /** Asks for the client's number and the password, because this cannot be undone. */
  deleteClient: admin({ clientId: z.number(), number: z.number(), password: z.string() }, async (c, i) => {
    const target = getClient(c.db, i.clientId)
    if (target.number !== i.number) throw new AppError('Die Mandantennummer stimmt nicht.', 'number')
    await confirmPerson(c, { password: i.password })
    return { proof: await deleteClient(c.db, target, c.user.id) }
  }),
  deletions: admin({}, (c) => deletions(c.db)),

  /** What the export of a client holds, and in how many parts it comes. */
  exportInfo: client('stammdaten:read', {}, async (c) => {
    const plan = await exportPlan(c, c.client)
    return { parts: plan.documents.length, tables: plan.tables.length, documents: plan.documents.flat().length, size: [...plan.documents.flat(), ...plan.extras.flat()].reduce((n, d) => n + d.size, 0), missing: plan.missing.map((a) => areas[a]), checks: checksOf(c.db, c.clientId, c.user.id) }
  }),
}

/** The numbers of the last exports this person has made. Shown here, because a changed file could bring a number of its own. */
const checksOf = (db: Db, clientId: number, userId: number): { at: string; check: string }[] =>
  db.all(`SELECT at, ${jsonAt('data', '$.check')} AS "check" FROM auditLog WHERE clientId = ? AND userId = ? AND action = 'seal' AND entity = 'clientArchive' ORDER BY id DESC LIMIT 3`, [clientId, userId])

/** GET /system/backups/:id: the encrypted archive. */
export function backupDownload(c: RouteCtx): Response {
  requireAdmin(c)
  const { row, path } = backupFile(c.db, Number(c.params.id))
  c.audit('download', 'backup', row.id, { file: row.file })
  return new Response(Bun.file(path), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${row.file}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } })
}
