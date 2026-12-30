import { useState } from 'react'
import { Bell, CheckCheck } from 'lucide-react'
import { Link } from 'wouter'
import { api, type Out } from '../../api.ts'
import { Button, Card, cx, Empty, Page, Segmented, Spinner } from '../../kit/index.ts'
import { when } from './parts.tsx'

export type Notice = Out<'portal', 'notices'>['rows'][number]

export default function Notices() {
  const [show, setShow] = useState<'all' | 'unread'>('unread')
  const data = api.portal.notices.use({ unread: show === 'unread', limit: 300 }, { refetchInterval: 60_000 })
  const read = api.portal.readNotices.useMutation()
  return (
    <Page title="Mitteilungen" narrow actions={<>
      <Segmented label="Anzeigen" value={show} onChange={setShow} items={[{ value: 'unread', label: 'Ungelesen' }, { value: 'all', label: 'Alle' }]} />
      <Button icon={CheckCheck} disabled={!data.data?.unread} onClick={() => read.mutate({})}>Alle gelesen</Button>
    </>}>
      <Card flush>{!data.data ? <Spinner /> : data.data.rows.length === 0 ? <Empty icon={Bell} title={show === 'unread' ? 'Keine neuen Mitteilungen' : 'Noch keine Mitteilungen'}>Ob und wie oft Sie dazu eine E-Mail bekommen, legen Sie unter „Mein Zugang“ fest.</Empty> : <NoticeList rows={data.data.rows} />}</Card>
    </Page>
  )
}

/** Opening a line marks it as read. */
export function NoticeList({ rows }: { rows: Notice[] }) {
  const read = api.portal.readNotices.useMutation()
  return (
    <ul>
      {rows.map((n) => {
        const body = (
          <>
            <i className={cx('size-2 rounded-full shrink-0 mt-1.5', n.readAt ? 'bg-transparent' : 'bg-accent')} aria-label={n.readAt ? undefined : 'Ungelesen'} />
            <span className="min-w-0 flex-1">
              <span className={cx('block', !n.readAt && 'font-medium')}>{n.title}</span>
              {(n.text || n.clientName) && <span className="block text-sm text-muted">{[n.clientName, n.text].filter(Boolean).join(' · ')}</span>}
            </span>
            <span className="text-sm text-faint whitespace-nowrap">{when(n.createdAt)}</span>
          </>
        )
        const classes = 'w-full flex items-start gap-3 px-4 py-2.5 text-left hover:bg-hover'
        const mark = () => !n.readAt && read.mutate({ id: n.id })
        return <li key={n.id} className="border-b border-line last:border-0">{n.href ? <Link href={`~${n.href}`} className={classes} onClick={mark}>{body}</Link> : <button type="button" className={classes} onClick={mark}>{body}</button>}</li>
      })}
    </ul>
  )
}
