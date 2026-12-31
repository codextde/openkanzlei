import { defineModule } from '../../module.ts'
import { isFiled, onFilingSent } from '../elster/service.ts'
import { finishDeadline } from '../practice/service.ts'
import { followCashOffice } from './cashOffice.ts'
import { answersApi } from './answersApi.ts'
import { casualApi } from './casual.ts'
import { constructionApi } from './constructionApi.ts'
import { constructionRoutes } from './constructionFiles.ts'
import { demo } from './demo.ts'
import { eubpApi, eubpRoutes } from './eubpApi.ts'
import { routes } from './files.ts'
import { formsApi } from './formsApi.ts'
import { formsRoutes } from './formsFiles.ts'
import { inputApi } from './inputApi.ts'
import { officeApi } from './officeApi.ts'
import { partialRetirementApi } from './partialRetirementApi.ts'
import { timeCreditApi, timeCreditRoutes } from './timeCredit.ts'
import { partialRetirementRoutes } from './partialRetirementFiles.ts'
import { pensionApi } from './pensionApi.ts'
import { pensionRoutes } from './pensionFiles.ts'
import { peopleApi } from './peopleApi.ts'
import { clearanceApi, clearanceRoutes } from './clearanceApi.ts'
import { requestRoutes } from './requestFiles.ts'
import { requestsApi } from './requestsApi.ts'
import { svFileRoutes, svFilesApi } from './svFilesApi.ts'
import { applyMasterFile, keepMasterFile, masterDataApi } from './masterData.ts'
import { recheckApi } from './recheck.ts'
import { runApi } from './runApi.ts'
import { payrollSchema } from './schema.ts'
import { tariffApi } from './tariffApi.ts'
import { tariffRoutes } from './tariffFiles.ts'
import { shortTimeApi } from './shortTimeApi.ts'
import { shortTimeRoutes } from './shortTimeFiles.ts'
import { sickClaimRoutes } from './sickClaims.ts'
import { transportApi, transportRoutes } from './transport/api.ts'
import { forgetUnread } from './transport/fetch.ts'

onFilingSent((db, filing) => {
  if (filing.type === 'LStA' && isFiled(filing.status)) finishDeadline(db, `lsta:${filing.clientId}:${filing.period}`)
})

followCashOffice()

export default defineModule({ migrations: payrollSchema, api: { ...requestsApi, ...answersApi, ...peopleApi, ...inputApi, ...casualApi, ...runApi, ...recheckApi, ...masterDataApi, ...officeApi, ...tariffApi, ...constructionApi, ...shortTimeApi, ...partialRetirementApi, ...timeCreditApi, ...pensionApi, ...formsApi, ...eubpApi, ...svFilesApi, ...clearanceApi, ...transportApi }, routes: { ...routes, ...constructionRoutes, ...shortTimeRoutes, ...sickClaimRoutes, ...tariffRoutes, ...partialRetirementRoutes, ...timeCreditRoutes, ...pensionRoutes, ...formsRoutes, ...requestRoutes, ...eubpRoutes, ...svFileRoutes, ...clearanceRoutes, ...transportRoutes }, ready: applyMasterFile, jobs: [{ name: 'forgetSvAnswers', every: 720, run: forgetUnread }, { name: 'masterFile', every: 1440, run: keepMasterFile }], demo })
