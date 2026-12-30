import { useEffect, useState } from 'react'
import { Square, Trash2 } from 'lucide-react'
import { formatMinutes } from '~/core/practice/schedule.ts'
import { api, type Out } from '../../api.ts'
import { Button, cx } from '../../kit/index.ts'

type Running = NonNullable<Out<'practice', 'timer'>>

export const useActivities = () => api.practice.activities.use().data?.filter((a) => a.active) ?? []

function Clock({ since }: { since: string }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 10_000)
    return () => clearInterval(timer)
  }, [])
  return <span className="tabular-nums">{formatMinutes(Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60_000)))}</span>
}

export function RunningTimer({ timer, large }: { timer: Running; large?: boolean }) {
  const stop = api.practice.stopTimer.useMutation({ success: (o, i) => (i?.discard ? 'Verworfen.' : o.id ? 'Zeit gespeichert.' : 'Unter einer Minute, nichts gespeichert.') })
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className={cx('font-semibold', large ? 'text-2xl' : 'text-xl')}><Clock since={timer.startedAt} /></span>
      <span className="min-w-0 flex-1"><span className="block truncate">{timer.clientName ?? 'Kanzlei'}<span className="text-muted">, {timer.activityName}</span></span><span className="block text-sm text-muted truncate">{[timer.engagement, timer.text].filter(Boolean).join(' · ')}</span></span>
      <span className="flex gap-2">
        <Button icon={Square} busy={stop.isPending} onClick={() => stop.mutate({})}>Stopp</Button>
        <Button look="quiet" icon={Trash2} aria-label="Laufende Zeit verwerfen" onClick={() => stop.mutate({ discard: true })} />
      </span>
    </div>
  )
}
