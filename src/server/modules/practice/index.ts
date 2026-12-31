import { defineModule } from '../../module.ts'
import { capacityApi } from './capacity.ts'
import { crmApi, crmRoutes } from './crm.ts'
import { deadlineApi } from './deadlines.ts'
import { deadlineRoutes, notifyDeadlines } from './deadlinePrint.ts'
import { demo, practiceDemoLast } from './demo.ts'
import { engagementApi } from './engagements.ts'
import { expenseApi } from './expenses.ts'
import { feeIssueApi, feeRoutes } from './feeIssue.ts'
import { feeMoneyApi, feeMoneyRoutes, syncPayments } from './feeMoney.ts'
import { feeApi } from './fees.ts'
import { feedApi, feedRoutes, feedSchema } from './feed.ts'
import { clearCases, gwgApi, gwgRoutes, gwgSchema } from './gwg.ts'
import { inspectionApi, inspectionRoutes, inspectionSchema } from './inspection.ts'
import { letterApi } from './letters.ts'
import { mailApi, mailSchema, readOwnBoxes } from './mails.ts'
import { mailingApi, mailingRoutes, mailingSchema, sendWaiting } from './mailings.ts'
import { manualApi, manualRoutes, manualSchema } from './manual.ts'
import { noteApi, noteSchema } from './notes.ts'
import { offerApi, offerRoutes, offerSchema } from './offers.ts'
import { orderTypeApi, orderTypeSchema } from './orderTypes.ts'
import { paperApi } from './papers.ts'
import { planApi } from './plan.ts'
import { poaApi, poaRoutes, poaSchema } from './poa.ts'
import { postApi, postRoutes } from './post.ts'
import { procedureApi } from './procedures.ts'
import { qualityRiskApi, qualityRiskSchema } from './qualityRisks.ts'
import { quotaApi, quotaSchema } from './quota.ts'
import { renewalApi, renewDue } from './renewal.ts'
import { remindJob, requestApi } from './requests.ts'
import { crmSchema, deadlineSchema, feeSchema, orderSchema, postSchema, workSchema } from './schema.ts'
import { staffApi, staffSchema } from './staff.ts'
import { statsApi } from './stats.ts'
import { taskApi, taskRoutes } from './tasks.ts'
import { timeApi } from './times.ts'
import { notifyWarnings, watchApi, watchSchema } from './watch.ts'

export default defineModule({
  migrations: [deadlineSchema, workSchema, feeSchema, postSchema, crmSchema, orderSchema, quotaSchema, feedSchema, staffSchema, gwgSchema, orderTypeSchema, offerSchema, noteSchema, mailingSchema, watchSchema, manualSchema, inspectionSchema, qualityRiskSchema, poaSchema, mailSchema],
  api: { ...deadlineApi, ...planApi, ...procedureApi, ...taskApi, ...engagementApi, ...timeApi, ...feeApi, ...feeIssueApi, ...feeMoneyApi, ...statsApi, ...letterApi, ...postApi, ...requestApi, ...crmApi, ...quotaApi, ...feedApi, ...staffApi, ...capacityApi, ...gwgApi, ...expenseApi, ...orderTypeApi, ...renewalApi, ...offerApi, ...paperApi, ...poaApi, ...noteApi, ...mailingApi, ...mailApi, ...watchApi, ...manualApi, ...inspectionApi, ...qualityRiskApi },
  routes: { ...deadlineRoutes, ...taskRoutes, ...feeRoutes, ...feeMoneyRoutes, ...postRoutes, ...crmRoutes, ...poaRoutes, ...gwgRoutes, ...offerRoutes, ...manualRoutes, ...inspectionRoutes },
  publicRoutes: { ...feedRoutes, ...mailingRoutes },
  jobs: [
    { name: 'remindDocuments', every: 360, run: remindJob },
    { name: 'syncPayments', every: 60, run: (db) => void syncPayments(db) },
    { name: 'notifyDeadlines', every: 60, run: notifyDeadlines },
    { name: 'notifyWarnings', every: 60, run: (db) => notifyWarnings(db) },
    { name: 'renewEngagements', every: 720, run: (db) => void renewDue(db) },
    { name: 'sendMailings', every: 1, run: async (db) => void (await sendWaiting(db)) },
    { name: 'clearCases', every: 1440, run: clearCases },
    { name: 'ownMail', every: 10, run: readOwnBoxes },
  ],
  demo,
  demoLast: practiceDemoLast,
})
