import { existsSync, readdirSync, statfsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import pkg from '../../../../package.json'
import type { Db } from '../../db.ts'
import { admin, AppError, type Module } from '../../module.ts'
import { runJob } from '../../jobs.ts'
import { readBytes } from '../files/service.ts'
import { verifyChain } from '../ledger/service.ts'
import { localTime } from './backup.ts'
import { getSetting, setSetting } from './settings.ts'

const sizeOf = (path: string) => (existsSync(path) ? statSync(path).size : 0)
const started = new Date().toISOString()

async function allJobs(): Promise<{ key: string; every: number; run: (db: Db) => void | Promise<void> }[]> {
  const { modules } = (await import('../index.ts')) as { modules: Record<string, Module> }
  return Object.entries(modules).flatMap(([name, m]) => (m.jobs ?? []).map((job) => ({ ...job, key: `job.${name}.${job.name}` })))
}

export interface Check {
  name: string
  ok: boolean
  detail: string
}
export interface CheckReport {
  at: string
  ok: boolean
  checks: Check[]
}

/** Reads the whole database and every document once. */
async function checkEverything(db: Db): Promise<CheckReport> {
  await null
  const integrity = db.all<{ integrity_check: string }>('PRAGMA integrity_check').map((r) => r.integrity_check)
  const foreign = db.all('PRAGMA foreign_key_check').length
  const checks: Check[] = [
    { name: 'Datenbank', ok: integrity[0] === 'ok', detail: integrity[0] === 'ok' ? 'Alle Seiten und Verzeichnisse stimmen.' : integrity.slice(0, 3).join(' ') },
    { name: 'Verknüpfungen', ok: foreign === 0, detail: foreign === 0 ? 'Keine verwaisten Datensätze.' : `${foreign} Datensätze zeigen ins Leere.` },
  ]
  let entries = 0
  const broken: string[] = []
  for (const fy of db.all<{ id: number; clientId: number; name: string; number: number }>('SELECT f.id, f.clientId, f.name, c.number FROM fiscalYears f JOIN clients c ON c.id = f.clientId')) {
    const chain = verifyChain(db, fy.clientId, fy.id)
    entries += chain.checked
    if (chain.brokenAt) broken.push(`Mandant ${fy.number}, ${fy.name}, ab Nummer ${chain.brokenAt}`)
    await new Promise((r) => setTimeout(r, 0))
  }
  checks.push({ name: 'Festgeschriebene Buchungen', ok: broken.length === 0, detail: broken.length ? broken.slice(0, 5).join('; ') : `${entries.toLocaleString('de-DE')} Buchungen, keine verändert.` })
  const shas = db.all<{ sha: string; name: string }>("SELECT sha, MIN(IIF(limited, 'Beschränktes Dokument ' || id, name)) AS name FROM documents WHERE deletedAt IS NULL GROUP BY sha")
  const damaged: string[] = []
  for (const [i, d] of shas.entries()) {
    try {
      readBytes(db, d.sha)
    } catch {
      damaged.push(d.name)
    }
    if (i % 50 === 49) await new Promise((r) => setTimeout(r, 0))
  }
  checks.push({ name: 'Belege', ok: damaged.length === 0, detail: damaged.length ? `${damaged.length} fehlen oder sind beschädigt, zum Beispiel ${damaged.slice(0, 3).join(', ')}.` : `${shas.length.toLocaleString('de-DE')} Dateien, alle Prüfsummen stimmen.` })
  const report = { at: new Date().toISOString(), ok: checks.every((c) => c.ok), checks }
  setSetting(db, 'system.check', report)
  return report
}

/** Once a week, at night. */
export async function weeklyCheck(db: Db): Promise<void> {
  const hour = Number(localTime(new Date().toISOString()).slice(11, 13))
  const last = getSetting<CheckReport | null>(db, 'system.check', null)
  if (hour < 1 || hour > 4 || (last && Date.now() - Date.parse(last.at) < 7 * 86_400_000)) return
  const report = await checkEverything(db)
  if (!report.ok) throw new Error(report.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join(' '))
}

export interface JobStatus {
  key: string
  every: number
  at: string | null
  ms: number | null
  error: string | null
  /** Failed runs of the last 30 days. */
  failed: number
}

export const statusApi = {
  systemStatus: admin({}, async (c) => {
    const { db } = c
    const jobs = await allJobs()
    const disk = statfsSync(existsSync(db.dir) ? db.dir : '/')
    const month = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const file = join(db.dir, 'openkanzlei.sqlite')
    return {
      version: pkg.version, bun: Bun.version, started, folder: db.dir,
      database: sizeOf(file) + sizeOf(`${file}-wal`) || (db.value<number>('PRAGMA page_count') ?? 0) * (db.value<number>('PRAGMA page_size') ?? 0),
      documents: db.one<{ count: number; size: number }>('SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS size FROM (SELECT DISTINCT sha, size FROM documents WHERE deletedAt IS NULL)')!,
      disk: { free: disk.bavail * disk.bsize, total: disk.blocks * disk.bsize },
      leftovers: existsSync(db.dir) ? readdirSync(db.dir).filter((f) => /^(snapshot|restore)-/.test(f)).length : 0,
      counts: db.one<{ clients: number; entries: number; users: number }>('SELECT (SELECT COUNT(*) FROM clients) AS clients, (SELECT COUNT(*) FROM entries) AS entries, (SELECT COUNT(*) FROM users WHERE active = 1) AS users')!,
      check: getSetting<CheckReport | null>(db, 'system.check', null),
      jobs: jobs.map(({ key, every }): JobStatus => {
        const last = db.one<{ at: string; ms: number; error: string | null }>('SELECT at, ms, error FROM jobRuns WHERE key = ? ORDER BY id DESC LIMIT 1', [key])
        return { key, every, at: last?.at ?? null, ms: last?.ms ?? null, error: last?.error ?? null, failed: db.value<number>('SELECT COUNT(*) FROM jobRuns WHERE key = ? AND error IS NOT NULL AND at > ?', [key, month]) ?? 0 }
      }),
    }
  }),
  checkSystem: admin({}, async (c): Promise<CheckReport> => checkEverything(c.db)),
  jobErrors: admin({}, (c) => c.db.all<{ id: number; key: string; at: string; error: string }>('SELECT id, key, at, error FROM jobRuns WHERE error IS NOT NULL ORDER BY id DESC LIMIT 50')),
  runJob: admin({ key: z.string().max(100) }, async (c, i): Promise<{ error: string | null }> => {
    const job = (await allJobs()).find((j) => j.key === i.key)
    if (!job) throw new AppError('Diese Aufgabe gibt es nicht.', undefined, 404)
    const error = await runJob(c.db, job)
    c.db.tx(() => c.audit('run', 'job', i.key, { error }))
    return { error }
  }),
}
