import { z } from 'zod'
import { isIban } from '../../../core/checks.ts'
import { admin, AppError, defineModule, firm, zId } from '../../module.ts'
import { setSetting } from '../system/settings.ts'
import { legalSettings } from './base.ts'
import { accountApi, accountRoutes } from './account.ts'
import { assessmentApi, assessmentRoutes } from './assessments.ts'
import { bailiffApi } from './bailiff.ts'
import { claimApi } from './claims.ts'
import { dateApi } from './dates.ts'
import { demo } from './demo.ts'
import { dictationApi, dictationRoutes } from './dictation.ts'
import { enforcementApi, enforcementRoutes } from './enforcements.ts'
import { feeApi, feeRoutes } from './fees.ts'
import { fileApi, fileRoutes } from './files.ts'
import { refreshLibrary } from './library.ts'
import { libraryApi, libraryRoutes } from './libraryApi.ts'
import { matterApi } from './matters.ts'
import { messageApi, messageRoutes } from './messages.ts'
import { moneyApi, moneyRoutes } from './money.ts'
import { refreshPapers } from './papers.ts'
import { papersApi, papersRoutes } from './papersApi.ts'
import { claimRoutes } from './printClaims.ts'
import { readOwnLetters } from './quoting.ts'
import { receivedApi, receivedRoutes } from './received.ts'
import { legalAccountSchema, legalAssessmentSchema, legalBailiffSchema, legalEnforcementSchema, legalInputTaxSchema, legalRecordSchema, legalSchema, legalWritingSchema, libraryOwnSchema, librarySchema, libraryTriesSchema, libraryVersionSchema } from './schema.ts'
import { blockApi } from './textBlocks.ts'
import { bookApi, bookRoutes, tidyBooks } from './books.ts'
import { anchorComments, commentApi, commentRoutes } from './comments.ts'
import { stateLawRoutes } from './stateLaws.ts'
import { trustApi, trustRoutes } from './trustApi.ts'
import { ownBooks } from './trust.ts'
import { bankAccounts } from '../bank/accounts.ts'

export default defineModule({
  migrations: [legalSchema, legalAssessmentSchema, legalAccountSchema, legalEnforcementSchema, legalWritingSchema, legalInputTaxSchema, librarySchema, libraryVersionSchema, libraryTriesSchema, legalRecordSchema, libraryOwnSchema, legalBailiffSchema],
  api: {
    ...matterApi, ...dateApi, ...fileApi, ...messageApi, ...receivedApi, ...feeApi, ...assessmentApi, ...accountApi, ...moneyApi, ...trustApi, ...claimApi, ...enforcementApi, ...bailiffApi, ...blockApi, ...dictationApi, ...libraryApi, ...papersApi, ...commentApi, ...bookApi,
    settings: firm('kanzlei:read', {}, (c) => {
      const own = ownBooks(c.db)
      return { ...legalSettings(c.db), books: own && { name: c.can('kanzlei:read', own.id) ? own.name : 'Bücher der Kanzlei', accounts: bankAccounts(c.db, own.id).map((a) => ({ id: a.id, name: a.name, account: a.account })) } }
    }),
    saveSettings: admin({
      enabled: z.boolean(), pattern: z.string().trim().max(24).regex(/^[YJ0-9/_.-]*N{2,6}[YJ0-9/_.-]*$/, 'Nur N, Y, Ziffern und / - _ . sind möglich; NNNN steht für die laufende Nummer'),
      iban: z.string().trim().max(40), bank: z.string().trim().max(80), moneyDays: z.number().int().min(1, 'mindestens 1 Tag').max(365), trustAccountId: zId.nullable().optional(), safeId: z.string().trim().max(120).optional(), courtKey: z.string().trim().regex(/^(\d{8})?$/, 'Die Kennziffer hat acht Ziffern').optional(),
    }, (c, i) => {
      if (i.iban && !isIban(i.iban)) throw new AppError('Diese IBAN stimmt nicht.', 'iban')
      if (!i.enabled && c.db.value("SELECT id FROM legalMatters WHERE status <> 'closed' LIMIT 1")) throw new AppError('Es gibt noch offene Akten. Bitte zuerst ablegen, sonst wären sie nicht mehr zu sehen.')
      if (i.trustAccountId && !bankAccounts(c.db, ownBooks(c.db)?.id ?? 0).some((a) => a.id === i.trustAccountId)) throw new AppError('Dieses Bankkonto gehört nicht zu den Büchern der Kanzlei.', 'trustAccountId')
      setSetting(c.db, 'legal', { ...legalSettings(c.db), ...i })
      c.audit('update', 'legalSettings', null, i)
      return true
    }),
  },
  routes: { ...fileRoutes, ...messageRoutes, ...receivedRoutes, ...feeRoutes, ...assessmentRoutes, ...accountRoutes, ...moneyRoutes, ...trustRoutes, ...claimRoutes, ...enforcementRoutes, ...dictationRoutes, ...libraryRoutes, ...papersRoutes, ...stateLawRoutes, ...commentRoutes, ...bookRoutes },
  jobs: [{ name: 'legal.library', every: 60, run: (db) => refreshLibrary(db) }, { name: 'legal.papers', every: 5, run: (db) => refreshPapers(db) }, { name: 'legal.quotations', every: 60, run: async (db) => void (await readOwnLetters(db)) }, { name: 'legal.own', every: 60, run: async (db) => (anchorComments(db), await tidyBooks(db)) }],
  demo,
})
