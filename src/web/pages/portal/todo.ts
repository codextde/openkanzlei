import { formatDate } from '~/core/dates.ts'
import type { Out } from '../../api.ts'

type Start = Pick<Out<'portal', 'start'>, 'mayApprove' | 'approvals' | 'questions' | 'documents' | 'messages'>
type Receipts = Pick<Out<'documents', 'counts'>, 'questions' | 'mine' | 'toCheck'>
export interface Todo {
  key: string
  kind: 'approval' | 'question' | 'document' | 'receipt' | 'message'
  href: string
  title: string
  note: string
  late: boolean
}

const many = (n: number, one: string, more: string) => (n === 1 ? one : `${n} ${more}`)

/** What the firm waits for, in one list: what is due first, then the receipts, then what has time. */
export function todoOf(start: Start, receipts: Receipts | undefined, now: string, when: (at: string) => string): Todo[] {
  const until = (due: string | null) => due && `${due < now ? 'war fällig am' : 'bitte bis'} ${formatDate(due)}`
  const line = (due: string | null, todo: Omit<Todo, 'note' | 'late'>, ...notes: (string | null)[]) => ({ ...todo, due, late: due !== null && due < now, note: [...notes, until(due)].filter(Boolean).join(', ') })
  const asked = [
    ...start.approvals.map((a) => line(a.due, { key: `a${a.id}`, kind: 'approval', href: `/freigaben/${a.id}`, title: a.title }, start.mayApprove ? 'Prüfen und freigeben' : 'Wartet auf Freigabe in Ihrem Unternehmen')),
    ...start.questions.map((q) => line(q.due, { key: `q${q.id}`, kind: 'question', href: '/anfragen', title: q.title }, q.due ? null : 'Frage Ihrer Kanzlei')),
    ...start.documents.map((d) => line(d.due, { key: d.id, kind: 'document', href: '/anfragen', title: d.title }, 'Unterlage fehlt')),
  ]
  const { questions = 0, mine = 0, toCheck = 0 } = receipts ?? {}
  const own = [
    questions > 0 && line(null, { key: 'asked', kind: 'question', href: '/belege', title: many(questions, 'Eine Frage zu einem Beleg', 'Fragen zu Belegen') }, 'Frage Ihrer Kanzlei'),
    mine > 0 && line(null, { key: 'mine', kind: 'receipt', href: '/rechnungsfreigabe', title: many(mine, 'Eine Rechnung wartet auf Ihre Freigabe', 'Rechnungen warten auf Ihre Freigabe') }, 'Prüfen und freigeben'),
    toCheck > 0 && line(null, { key: 'check', kind: 'receipt', href: '/belege', title: many(toCheck, 'Ein Beleg wartet auf Ihre Angaben', 'Belege warten auf Ihre Angaben') }, 'Kurz prüfen und übergeben'),
  ].filter((x) => x !== false)
  const due = asked.filter((x) => x.due).sort((a, b) => a.due!.localeCompare(b.due!))
  return [...due, ...own, ...asked.filter((x) => !x.due), ...start.messages.map((m) => line(null, { key: `m${m.id}`, kind: 'message', href: `/nachrichten/${m.id}`, title: m.subject }, `Neue Nachricht von ${m.lastBy}, ${when(m.lastAt)}`))]
}
