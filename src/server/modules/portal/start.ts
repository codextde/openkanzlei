import { client } from '../../module.ts'
import { missingItems, requestsFor } from './requests.ts'
import { mayApprove, readableAreas } from './rights.ts'
import { sharesFor } from './files.ts'
import { threadsOf } from './messages.ts'

export const startApi = {
  /** What waits: for the client the things to answer, for the firm the things that came in. */
  start: client('stammdaten:read', {}, (c) => {
    const { db, clientId, user } = c
    const areas = readableAreas(db, user, clientId)
    const staff = user.kind === 'staff'
    const requests = requestsFor(db, clientId, areas)
    const approvals = db
      .all<{ id: number; title: string; due: string | null; answered: number }>(
        `SELECT id, title, due, EXISTS (SELECT 1 FROM approvalAnswers w WHERE w.approvalId = a.id AND w.userId = $userId) AS answered FROM approvals a
         WHERE clientId = $clientId AND status = 'open' AND area IN (SELECT value FROM json_each($areas)) ORDER BY due IS NULL, due, id`, { clientId, areas, userId: user.id })
      .filter((a) => !a.answered)
    const threads = threadsOf(db, user, clientId)
    return {
      mayApprove: mayApprove(c),
      approvals: approvals.map(({ id, title, due }) => ({ id, title, due })),
      questions: requests.filter((r) => r.kind === 'question' && r.status === 'open').map(({ id, title, due }) => ({ id, title, due })),
      documents: [
        ...requests.filter((r) => r.kind === 'document' && r.status === 'open').map(({ id, title, due }) => ({ id: `r${id}`, title, due })),
        ...(c.can('belege:read') ? missingItems(db, clientId) : []).filter((m) => !m.receivedAt).map((m) => ({ id: `m${m.id}`, title: m.title, due: m.due })),
      ],
      answered: requests.filter((r) => r.status === 'answered').map(({ id, title, answeredAt }) => ({ id, title, at: answeredAt })),
      messages: threads.filter((t) => t.unread > 0 && (!staff || t.lastFrom === 'client')).slice(0, 5).map(({ id, subject, lastBy, lastAt, unread }) => ({ id, subject, lastBy, lastAt, unread })),
      waiting: threads.filter((t) => t.status === 'open' && t.lastFrom === 'client').length,
      files: sharesFor(db, clientId, areas, c.user.id).filter((s) => s.side === (staff ? 'client' : 'firm') && !s.seenAt).slice(0, 8).map(({ id, documentId, name, title, folder, createdAt, mime }) => ({ id, documentId, name: title ?? name, folder, createdAt, mime })),
    }
  }),
}
