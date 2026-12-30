import { type ReactNode, useEffect, useState } from 'react'
import { ChevronRight, CircleAlert, Clock, Coffee, FileText, Hourglass, LogIn, LogOut, type LucideIcon, Play } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { Button, Callout, Card, cx, Page, Spinner, Stat, Stats } from '../../../kit/index.ts'
import { clock, dayText, daysText, hour, spanText } from '../parts.tsx'
import { SelfPage, useJob } from './frame.tsx'

type Data = Out<'hr', 'myStart'>

/** Everything an employee wants to know at a glance. */
export default function Start() {
  const jobs = useJob()
  const { data, error } = api.hr.myStart.use({ job: jobs.job }, { refetchInterval: 60_000 })
  if (error) return <Page narrow title="Willkommen"><Callout tone="warn">{error.message}</Callout></Page>
  if (!data) return <Spinner />
  return (
    <SelfPage jobs={jobs} title={`Guten Tag, ${data.name}`} hint={`${data.employer}, ${dayText(data.day)}`}>
      {data.clock && <ClockCard data={data} job={jobs.job} />}
      {data.absence && <Callout tone="accent">Heute eingetragen: {data.absence.kind === 'sick' ? 'krank. Gute Besserung!' : `abwesend bis ${formatDate(data.absence.end)}.`}</Callout>}
      {data.todo.length > 0 && <Card title="Für Sie zu tun" flush>{data.todo.map((t) => <Line key={t.key} href={t.href} icon={CircleAlert} tone="text-warn" title={t.title} />)}</Card>}
      <Stats>
        {data.leave && <Stat href="/urlaub" label="Urlaub übrig" value={daysText(data.leave.rest)} delta={data.leave.lapses ? `Resturlaub nehmen bis ${formatDate(data.leave.lapses)}` : data.leave.planned ? `${daysText(data.leave.planned)} geplant` : undefined} tone={data.leave.lapses ? 'warn' : 'plain'} />}
        <Stat href="/lohn" label="Nächste Zahlung" value={formatDate(data.payDay)} />
        {data.clock && <Stat href="/zeiten" label="Zeitkonto" value={`${clock(data.clock.balance, true)} Std.`} />}
      </Stats>
      {data.waiting.length > 0 && <Card title="Wartet auf den Arbeitgeber" flush>{data.waiting.map((w) => <Line key={w.key} href={w.href} icon={Hourglass} title={w.title} />)}</Card>}
      {(data.payslip || data.next) && (
        <Card flush>
          {data.payslip && <Line external href={`/api/hr/me/payslip/${data.jobId}/${data.payslip.id}`} icon={FileText} title={`Abrechnung ${formatMonth(data.payslip.month)}`} note={`Auszahlung ${formatEuro(data.payslip.payout)}`} />}
          {data.next && <Line href="/urlaub" icon={Clock} title={data.next.label} note={spanText(data.next.start, data.next.end)} />}
        </Card>
      )}
    </SelfPage>
  )
}

export function Line({ href, icon: Icon, title, note, tone = 'text-muted', external }: { href: string; icon: LucideIcon; title: ReactNode; note?: ReactNode; tone?: string; external?: boolean }) {
  const body = <><Icon size={18} strokeWidth={1.8} className={cx('shrink-0', tone)} /><span className="min-w-0 flex-1"><span className="block">{title}</span>{note && <span className="block text-sm text-muted">{note}</span>}</span><ChevronRight size={16} className="text-faint shrink-0" /></>
  const classes = 'flex items-center gap-3 px-4 py-2.5 min-h-13 border-t border-line first:border-0 hover:bg-hover'
  return external ? <a href={href} target="_blank" rel="noreferrer" className={classes}>{body}</a> : <Link href={href} className={classes}>{body}</Link>
}

/** Start, break and stop with one tap. */
function ClockCard({ data, job }: { data: Data; job?: number }) {
  const c = data.clock!
  const tap = api.hr.myClock.useMutation()
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [])
  const running = c.running
  const paused = running?.breaks.at(-1)?.[1] === null
  const worked = c.today?.worked ?? 0
  const go = (action: 'in' | 'pause' | 'resume' | 'out') => tap.mutate({ job, action })
  const big = 'h-14! text-lg'
  return (
    <Card>
      <div className="flex items-baseline justify-between gap-4 mb-3">
        <span><span className="text-2xl font-semibold tabular-nums">{clock(worked)}</span><span className="text-muted"> Std. heute</span></span>
        <span className="text-muted">{running ? (paused ? `Pause seit ${hour(running.breaks.at(-1)![0])}` : `seit ${hour(running.start)}`) : c.planned ? `geplant ${clock(c.planned)}` : 'heute frei'}</span>
      </div>
      {!running ? <Button look="primary" icon={LogIn} busy={tap.isPending} className={cx(big, 'w-full')} onClick={() => go('in')}>Kommen</Button> : (
        <div className="grid grid-cols-2 gap-3">
          {paused ? <Button look="primary" icon={Play} busy={tap.isPending} className={big} onClick={() => go('resume')}>Weiter</Button> : <Button icon={Coffee} busy={tap.isPending} className={big} onClick={() => go('pause')}>Pause</Button>}
          <Button look={paused ? 'plain' : 'primary'} icon={LogOut} busy={tap.isPending} className={big} onClick={() => go('out')}>Gehen</Button>
        </div>
      )}
    </Card>
  )
}
