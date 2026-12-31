import { defineModule } from '../../module.ts'
import { onFilingSent } from '../elster/service.ts'
import { onPosted } from '../ledger/service.ts'
import { deadlineFeed } from '../practice/service.ts'
import { emit, emitEntry } from '../system/webhooks.ts'
import { appointmentApi, appointmentEvents, appointmentFile, remindAppointments } from './appointments.ts'
import { approvalApi, remindApprovals } from './approvals.ts'
import { demoPortal } from './demo.ts'
import { fileApi, fileRoute, uploadRoute } from './files.ts'
import { messageApi } from './messages.ts'
import { mailNotices, noticeApi } from './notices.ts'
import { peopleApi } from './people.ts'
import { peopleGroupApi } from './peopleGroups.ts'
import { remindRequests, requestApi } from './requests.ts'
import { portalSchema } from './schema.ts'
import { onApprovalAnswered } from './service.ts'
import { startApi } from './start.ts'

deadlineFeed(appointmentEvents)
onPosted((db, e) => emitEntry(db, e.client.id, e.entry.id))
onFilingSent((db, f) => emit(db, 'filing.sent', f.clientId, { filingId: f.id, type: f.type, period: f.period, status: f.status }))
onApprovalAnswered((db, a) => emit(db, 'approval.answered', a.clientId, { approvalId: a.id, ref: a.ref, status: a.status, answeredAt: a.answeredAt }))

export default defineModule({
  migrations: portalSchema,
  api: { ...startApi, ...approvalApi, ...messageApi, ...requestApi, ...fileApi, ...noticeApi, ...peopleApi, ...peopleGroupApi, ...appointmentApi },
  routes: {
    'POST /portal/:clientId/upload': uploadRoute,
    'GET /portal/:clientId/files/:id': fileRoute,
    'GET /portal/:clientId/appointments/:id': appointmentFile,
  },
  jobs: [
    { name: 'mailNotices', every: 5, run: async (db) => void (await mailNotices(db)) },
    { name: 'reminders', every: 720, run: (db) => db.tx(() => (remindApprovals(db), remindRequests(db), remindAppointments(db))) },
    { name: 'forgetNotices', every: 1440, run: (db) => void db.run('DELETE FROM notices WHERE readAt < ?', [new Date(Date.now() - 180 * 86_400_000).toISOString()]) },
  ],
  demo: demoPortal,
})
