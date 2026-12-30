import { defineModule } from '../../module.ts'
import { accountApi } from './account.ts'
import { activitiesPdf } from './activities.ts'
import { auditApi, auditCsv } from './audit.ts'
import { nightlyBackup } from './backup.ts'
import { backupDownload, dataApi } from './data.ts'
import { deletionProof } from './deletion.ts'
import { demoSystem } from './demo.ts'
import { exportRoute } from './export.ts'
import { firmApi, letterhead } from './firm.ts'
import { clearUploads, importApi, importPiece } from './importClient.ts'
import { infoApi } from './info.ts'
import { loginApi } from './login.ts'
import { mergeApi } from './mergeClients.ts'
import { passkeyApi } from './passkeys.ts'
import { peopleApi } from './people.ts'
import { pushApi, pushJobs } from './push.ts'
import { systemSchema } from './schema.ts'
import { siteApi } from './sites.ts'
import { statusApi, weeklyCheck } from './status.ts'
import { substituteApi } from './substitutes.ts'
import { forgetViews, viewApi, viewCsv } from './views.ts'
import { webhookApi, webhookJobs } from './webhooks.ts'

export default defineModule({
  migrations: systemSchema,
  api: { ...loginApi, ...accountApi, ...passkeyApi, ...peopleApi, ...firmApi, ...auditApi, ...webhookApi, ...pushApi, ...dataApi, ...importApi, ...mergeApi, ...statusApi, ...substituteApi, ...siteApi, ...viewApi, ...infoApi },
  routes: {
    'GET /system/letterhead.pdf': letterhead,
    'GET /system/audit.csv': auditCsv,
    'GET /system/views.csv': viewCsv,
    'GET /system/activities.pdf': activitiesPdf,
    'GET /system/backups/:id': backupDownload,
    'GET /system/export/:clientId': exportRoute,
    'GET /system/deletions/:id': deletionProof,
    'POST /system/import/:id/:file': importPiece,
  },
  jobs: [
    { name: 'checkData', every: 60, run: weeklyCheck },
    {
      name: 'expireSessions', every: 720, run: (db) => {
        db.run('DELETE FROM sessions WHERE expiresAt < ?', [new Date().toISOString()])
        db.run('DELETE FROM jobRuns WHERE at < ?', [new Date(Date.now() - 90 * 86_400_000).toISOString()])
        clearUploads(db)
        forgetViews(db)
      },
    },
    { name: 'backup', every: 60, run: nightlyBackup },
    ...webhookJobs,
    ...pushJobs,
  ],
  demo: demoSystem,
})
