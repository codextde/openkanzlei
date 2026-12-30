import { type ReactNode, useState } from 'react'
import { ChevronRight, CircleHelp, FileCheck2, FileText, FolderOpen, Inbox, type LucideIcon, MessageSquare } from 'lucide-react'
import { Link } from 'wouter'
import { today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card } from '../../kit/index.ts'
import { useReceiptCounts } from '../../shell/waiting.ts'
import { NoticeList } from './Notices.tsx'
import { portalFile, when } from './parts.tsx'
import { type Todo, todoOf } from './todo.ts'

const Line = ({ href, icon: Icon, title, note, late, external }: { href: string; icon: LucideIcon; title: string; note?: ReactNode; late?: boolean; external?: boolean }) => {
  const body = (
    <>
      <Icon size={18} strokeWidth={1.8} className="text-muted shrink-0" />
      <span className="min-w-0 flex-1"><span className="block truncate">{title}</span>{note && <span className={`block text-sm ${late ? 'text-bad' : 'text-muted'}`}>{note}</span>}</span>
      <ChevronRight size={16} className="text-faint shrink-0" />
    </>
  )
  const classes = 'flex items-center gap-3 px-4 py-2.5 min-h-13 border-t border-line first:border-0 hover:bg-hover'
  return external ? <a href={href} target="_blank" rel="noreferrer" className={classes}>{body}</a> : <Link href={href} className={classes}>{body}</Link>
}
const icons = { approval: FileCheck2, question: CircleHelp, document: FileText, receipt: Inbox, message: MessageSquare } satisfies Record<Todo['kind'], LucideIcon>
const few = 3

/** What the firm waits for, on the overview of the people of a client. */
export function TodoCard() {
  const client = useClient()
  const mayReceipts = useCan('belege:read')
  const { data } = api.portal.start.use({ clientId: client.id }, { refetchInterval: 60_000 })
  const receipts = useReceiptCounts(mayReceipts && client.id)
  const [all, setAll] = useState(false)
  if (!data || (mayReceipts && !receipts.data)) return null
  const list = todoOf(data, receipts.data, today(), when)
  const more = list.length - few
  return (
    <Card title="Für Sie zu tun" flush actions={list.length > 0 && <Badge tone="accent">{list.length}</Badge>}>
      {list.length === 0 && <p className="px-4 pb-4 text-muted">Alles erledigt. Wenn wir etwas von Ihnen brauchen, steht es hier.</p>}
      {(all || more <= 1 ? list : list.slice(0, few)).map((t) => <Line key={t.key} href={t.href} icon={icons[t.kind]} title={t.title} note={t.note} late={t.late} />)}
      {!all && more > 1 && <button type="button" onClick={() => setAll(true)} className="w-full h-10 border-t border-line text-accent font-medium hover:bg-hover rounded-b-[inherit]">{more} weitere anzeigen</button>}
    </Card>
  )
}

/** Documents the client has not opened yet. */
export function NewsCard() {
  const client = useClient()
  const { data } = api.portal.start.use({ clientId: client.id }, { refetchInterval: 60_000 })
  if (!data?.files.length) return null
  return (
    <Card title="Neu von Ihrer Kanzlei" flush actions={<Button look="quiet" size="sm" href="/austausch">Alle Dokumente</Button>}>
      {data.files.map((f) => <Line key={f.id} external href={portalFile(client.id, f.documentId)} icon={FileText} title={f.name} note={`${f.folder}, ${when(f.createdAt)}`} />)}
    </Card>
  )
}

const count = (n: number, one: string, more: string) => n > 0 && `${n} ${n === 1 ? one : more}`

/** Top of a client's overview for the firm: what came in, and what the client still owes. */
export function StartCard() {
  const client = useClient()
  const { data } = api.portal.start.use({ clientId: client.id }, { refetchInterval: 60_000 })
  if (!data) return null
  const waits = [count(data.approvals.length, 'Freigabe', 'Freigaben'), count(data.questions.length, 'Frage', 'Fragen'), count(data.documents.length, 'Unterlage', 'Unterlagen')].filter(Boolean).join(', ')
  if (!data.messages.length && !data.answered.length && !data.files.length && !waits) return null
  return (
    <Card title="Vom Mandanten" flush actions={waits && <Button look="quiet" size="sm" href="/anfragen">Noch offen: {waits}</Button>}>
      {data.messages.map((m) => <Line key={`m${m.id}`} href={`/nachrichten/${m.id}`} icon={MessageSquare} title={m.subject} note={`${m.lastBy}, ${when(m.lastAt)}`} />)}
      {data.answered.map((r) => <Line key={`r${r.id}`} href="/anfragen" icon={CircleHelp} title={r.title} note={`beantwortet, ${when(r.at)}`} />)}
      {data.files.map((f) => <Line key={`f${f.id}`} href="/austausch" icon={FolderOpen} title={f.name} note={`neu in „${f.folder}“, ${when(f.createdAt)}`} />)}
      {!data.messages.length && !data.answered.length && !data.files.length && <p className="px-4 pb-4 text-muted">Nichts Neues.</p>}
    </Card>
  )
}

/** Unread notices on the firm's overview. */
export function NoticeCard() {
  const { data } = api.portal.notices.use({ unread: true, limit: 6 }, { refetchInterval: 60_000 })
  if (!data?.rows.length) return null
  return <Card title="Mitteilungen" flush actions={<Button look="quiet" size="sm" href="/mitteilungen">{data.unread > data.rows.length ? `Alle ${data.unread}` : 'Alle'}</Button>}><NoticeList rows={data.rows} /></Card>
}
