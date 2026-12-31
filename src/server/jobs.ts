import type { Db } from './db.ts'
import { AppError, type Job, type Module } from './module.ts'
import { notify } from './modules/portal/service.ts'
import { getSetting, setSetting } from './modules/system/settings.ts'

const running = new Set<string>()

/** For a job that goes through the clients: one that fails must not keep the others waiting. `report` at the end names those that failed. */
export class Failures {
  #why = new Map<number, string>()
  /** `work`: what is not done for them, "Die Fristen der Umsatzsteuer". */
  constructor(readonly work: string) {}

  add(clientId: number, error: unknown): void {
    console.error(this.work, clientId, error)
    this.#why.set(clientId, error instanceof AppError ? error.message : 'Der Fehler steht im Protokoll des Servers.')
  }

  /** Tells the administration, at most once a week the same, and lets the job count as failed. */
  report(db: Db): void {
    if (!this.#why.size) return
    const text = [...this.#why].map(([id, why]) => {
      const c = db.one<{ name: string; number: number }>('SELECT name, number FROM clients WHERE id = ?', [id])
      return `${c ? `${c.name} (${c.number})` : `Mandant ${id}`}: ${why}`
    }).join('\n')
    const title = `${this.work}: ${this.#why.size === 1 ? 'Ein Mandant fehlt' : `${this.#why.size} Mandanten fehlen`}`
    const lastWeek = new Date(Date.now() - 7 * 86_400_000).toISOString()
    for (const { id } of db.all<{ id: number }>("SELECT id FROM users WHERE kind = 'staff' AND role = 'admin' AND active = 1")) {
      if (!db.value('SELECT 1 FROM notices WHERE userId = ? AND title = ? AND text = ? AND createdAt > ?', [id, title, text, lastWeek])) notify(db, { userId: id, title, text, href: '/verwaltung/status' })
    }
    throw new AppError(`${title}. ${text}`)
  }
}

/** Runs one job and notes how it went, for the system status. Returns the error text. */
export async function runJob(db: Db, job: Pick<Job, 'run'> & { key: string }): Promise<string | null> {
  if (running.has(job.key)) return 'Diese Aufgabe läuft gerade.'
  running.add(job.key)
  setSetting(db, job.key, Date.now())
  const start = Date.now()
  let error: string | null = null
  try {
    await job.run(db)
  } catch (e) {
    console.error(job.key, e)
    error = (e instanceof Error ? e.message : String(e)) || 'Unbekannter Fehler'
  } finally {
    running.delete(job.key)
  }
  const id = db.insert('jobRuns', { key: job.key, at: new Date(start).toISOString(), ms: Date.now() - start, error })
  if (!error) db.run('DELETE FROM jobRuns WHERE key = ? AND error IS NULL AND id < ?', [job.key, id])
  return error
}

/** Runs the jobs of all modules in this process; the last run is remembered across restarts. */
export function startJobs(db: Db, modules: Record<string, Module>): () => void {
  const jobs = Object.entries(modules).flatMap(([name, m]) => (m.jobs ?? []).map((job) => ({ ...job, key: `job.${name}.${job.name}` })))
  const tick = async () => {
    for (const job of jobs) {
      if (running.has(job.key) || Date.now() - getSetting<number>(db, job.key, 0) < job.every * 60_000) continue
      await runJob(db, job)
    }
  }
  const timer = setInterval(() => void tick(), 60_000)
  setTimeout(() => void tick(), 3000)
  return () => clearInterval(timer)
}
