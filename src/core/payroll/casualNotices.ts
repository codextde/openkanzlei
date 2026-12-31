import { addDays, diffDays, endOfMonth, type IsoDate } from '../dates.ts'
import { isCasual, type Span } from './casual.ts'
import { euro, type NoticeDraft, type NoticeInput, periodPay, soon, withOthers, yearsOf } from './deuev.ts'
import { svParts } from './slip.ts'

/** From 2026 jobs by profession with at most three weeks between them go into one notice of the end (Gemeinsames Rundschreiben Meldeverfahren of 17 June 2026, 1.1.2.2). */
const BREAK = 21
const JOINED_FROM = '2026-01-01'

interface Run extends Span {
  /** Another job may still belong to it. */
  open: boolean
}

/** Notices for jobs of less than a week. Each job is an employment of its own; whoever does them by profession is registered from the first to the last of a row. */
export function casualNotices(i: NoticeInput): NoticeDraft[] {
  const { end } = i.record('9999-12-31')
  const keys = (day: IsoDate) => {
    const e = i.record(day)
    return { personGroup: e.personGroup, contributionGroup: e.contributionGroup, insurer: i.insurer(e) }
  }
  const same = (day: IsoDate) => JSON.stringify([keys(day), i.record(day).site])
  const [sinceDay, lastCertain] = [`${i.since}-01`, endOfMonth(`${i.until}-01`)]
  const jobs = (i.jobs ?? []).filter((j) => isCasual(i.record(j.to)))
  const runs: Run[] = []
  for (const job of jobs) {
    const last = runs.at(-1)
    const joins = last && i.record(job.to).personGroup === '118' && last.from >= JOINED_FROM && diffDays(last.to, job.from) <= BREAK && same(last.to) === same(job.to)
    if (last) last.open &&= Boolean(joins)
    if (joins) last.to = job.to
    else runs.push({ ...job, open: true })
  }
  for (const run of runs) run.open &&= i.record(run.to).personGroup === '118' && run.from >= JOINED_FROM && i.today <= addDays(run.to, BREAK)

  /** Pay of the jobs from … to …, as reported to the funds, and months without a pay slip for them. */
  const pay = (from: IsoDate, to: IsoDate) => {
    const parts = [...i.slips].flatMap(([month, s]) => (month < from.slice(0, 7) || month > to.slice(0, 7) ? [] : svParts(s).filter((p) => p.from >= from && p.to <= to && p.days > 0).map((p) => ({ p, own: periodPay(p, month) }))))
    const sum = (pick: (x: (typeof parts)[number]) => number) => euro(parts.reduce((n, x) => n + pick(x), 0))
    const reduced = parts.filter(({ p }) => p.midijob).length
    const without = [...new Set(jobs.filter((j) => j.from >= from && j.to <= to).flatMap((j) => [j.from, j.to]).filter((day) => !parts.some(({ p }) => p.from <= day && p.to >= day)).map((day) => day.slice(0, 7)))]
    return { pay: sum(({ own }) => own.regular + own.once), pensionPay: reduced ? sum(({ own }) => own.pension + own.once) : null, midijob: (reduced === 0 ? 0 : reduced === parts.length ? 1 : 2) as 0 | 1 | 2, ...(without.length ? { without } : {}) }
  }

  const list: NoticeDraft[] = []
  const blank = { pay: null, pensionPay: null, midijob: 0 as const }
  if (i.instant) for (const { from } of jobs) if (from >= sinceDay && from <= addDays(i.today, 60)) list.push({ reason: '20', start: from, end: null, due: from, ...keys(from), ...blank })
  for (const run of runs) {
    const shortTerm = i.record(run.to).personGroup === '110'
    const close = (reason: '30' | '40' | '50', from: IsoDate, to: IsoDate, due = soon(to)) => {
      if (to >= sinceDay && to <= lastCertain) list.push({ reason, start: from, end: to, due, ...keys(to), ...(shortTerm ? { ...blank, pay: 0 } : pay(from, to)) })
    }
    const pieces = yearsOf(run.from, run.to)
    // Both at once only within one year and while the registration has not gone out (1.1.4).
    if (!run.open && pieces.length === 1 && run.to <= addDays(run.from, 41) && !i.sent?.has(`10:${run.from}`)) {
      close('40', run.from, run.to)
      continue
    }
    if (run.from >= sinceDay && run.from <= addDays(i.today, 60)) list.push({ reason: '10', start: run.from, end: null, due: soon(run.from), ...keys(run.from), ...blank })
    for (const [from, to] of pieces) {
      if (to === run.to) !run.open && close('30', from, to)
      else if (!shortTerm) close('50', from, to, `${Number(to.slice(0, 4)) + 1}-02-15`)
    }
  }
  return withOthers(i, list, keys, [], end)
}
