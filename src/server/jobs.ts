import type { Db } from './db.ts'
import type { Job, Module } from './module.ts'
import { getSetting, setSetting } from './modules/system/settings.ts'

const running = new Set<string>()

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
