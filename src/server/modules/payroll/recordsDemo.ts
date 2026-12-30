import { addDays, addMonths, endOfMonth, localTime, today } from '../../../core/dates.ts'
import { childQueriesSince } from '../../../core/payroll/childCount.ts'
import { childReceiver } from '../../../core/payroll/childRecord.ts'
import { hasRates, insurerName } from '../../../core/payroll/params.ts'
import { usualValues, usualVersion } from '../../../core/payroll/payDataRequest.ts'
import { type FieldValues, latin1, latin1Bytes } from '../../../core/payroll/recordFormat.ts'
import { readAnswers } from '../../../core/payroll/svAnswers.ts'
import { pensionReceiver } from '../../../core/payroll/svBuild.ts'
import { stamp, svLine } from '../../../core/payroll/svRecords.ts'
import type { Db } from '../../db.ts'
import { demoEnd } from '../../demo.ts'
import { getClient } from '../../access.ts'
import type { Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { importAnswers } from './answers.ts'
import { saveRequest } from './requests.ts'
import { employee } from './service.ts'
import { payrollSettings } from './settings.ts'
import { svGroups, svItems, writeSvFile } from './svFiles.ts'

/** What the files for the social security bodies need from a client. The Unternehmensnummer is made up, only its check digit is right. */
export function recordsDemo(db: Db, clientId: number, own: { office: string; firm: string; form?: string; branch?: string; contact: string; phone: string }): void {
  const client = getClient(db, clientId)
  const s = payrollSettings(client)
  saveClientSetting(db, clientId, 'payroll', { ...s, bg: { ...s.bg, pin: '40718' } })
  // The letter came two weeks ago and names the four years before this one.
  const now = Number(today().slice(0, 4))
  saveClientSetting(db, clientId, 'eubp', { sender: '', announced: addDays(today(), -14), from: `${now - 4}-01-01`, to: `${now - 1}-12-31`, electronic: false, contact: { sex: 'W', name: own.contact, phone: own.phone, email: 'lohn@openkanzlei.example' }, reason: 1, questions: null, resultMail: '' })
  saveClientSetting(db, clientId, 'svFiles', { firm: null, form: own.form ?? '35001', branch: own.branch ?? '', accident: { office: own.office, firm: own.firm, institution: '' }, bank: { iban: '', bic: '', holder: '' } })
}
/** The minijobber draws unemployment benefit: the agency asks for her side income. */
export const sideIncomeDemo = (db: Db, client: Client, employeeId: number, month: string, userId: number): number =>
  saveRequest(db, client, { employeeId, kind: 'sideIncome', start: `${month}-01`, end: endOfMonth(`${month}-01`), data: { same: true } }, userId)

/** The first file without mistakes has been written already, so that the list shows one. */
export function writtenDemo(db: Db, clientId: number, userId: number): void {
  const client = getClient(db, clientId)
  const month = demoEnd().slice(0, 7)
  if (!hasRates(month)) return
  const created = localTime()
  const ready = svGroups(db, client, svItems(db, client, month, created), created).find((g) => !g.findings.length)
  if (ready) writeSvFile(db, client, month, ready, userId)
}

/** Four answers have come in: one health insurer asks for the monthly notice, the new one of Emre confirms his membership, the Bundeszentralamt knows of a third child of his, and the Elterngeldstelle wants his pay for it. */
export function answersDemo(db: Db, clientId: number, who: { asked: number; joined: number }, userId: number): void {
  const client = getClient(db, clientId)
  const month = demoEnd().slice(0, 7)
  const { companyNumber } = payrollSettings(client)
  const sentAt = stamp(`${demoEnd()}T06:10:00`)
  const answer = (id: number, gd: number, block: (first: string) => FieldValues): void => {
    const e = employee(db, clientId, id, demoEnd())
    const sender = e.insurer!
    const head = { vfmm: 'KKSAG', absn: sender, epnr: companyNumber, ed: demoEnd(), dtnr: 1, vernr: '01' }
    const values = { vf: 'DEUEV', absn: sender, epnr: companyNumber, vernr: 1, ed: sentAt, vsnr: e.svNumber, bbnrag: companyNumber, 'az-ag': String(e.number), gd, 'ds-id': `DEMO${gd}${sentAt.slice(0, 8)}`, ...block(`${month}-01`), DBNA: [{ fmna: latin1(e.lastName), vona: latin1(e.firstName) }] }
    const text = [{ name: 'VOSZ', values: { ...head, naab: latin1(insurerName(sender)) } }, { name: 'DSKK', values }, { name: 'NCSZ', values: { ...head, zlsz: 1 } }].map((r) => `${svLine(r)}\n`).join('')
    importAnswers(db, client, readAnswers(latin1Bytes(text)), userId)
  }
  answer(who.joined, 4, (first) => ({ DBMB: [{ kennzst: 'N', mgst: 'J', zrbm: first }] }))
  answer(who.asked, 1, (first) => ({ DBMM: [{ kennzst: 'N', zrbg: `${addMonths(first, -1).slice(0, 7)}-01`, zren: endOfMonth(first) }] }))
  const { number, children, svNumber } = employee(db, clientId, who.joined, demoEnd())
  importAnswers(db, client, {
    mark: 'RPA', sender: childReceiver, receiver: companyNumber, accepted: [], other: 0, breaches: [],
    answers: [{
      key: 'children:DEMO', reference: null, company: companyNumber, mark: null, sender: childReceiver, created: demoEnd(), person: { number: String(number), svNumber: null, firstName: null, lastName: null, birthDate: null },
      data: { kind: 'children', ended: false, codes: [], asked: demoEnd(), parentFrom: childQueriesSince, counts: [{ from: childQueriesSince, count: children.length }, { from: `${month}-01`, count: children.length + 1 }] },
    }],
  }, userId)
  const months = db.all<{ month: string }>("SELECT month FROM payRuns WHERE clientId = ? AND status = 'locked' ORDER BY month DESC LIMIT 12", [clientId]).map((r) => r.month).toReversed()
  if (months.length) importAnswers(db, client, {
    mark: 'RVA', sender: pensionReceiver, receiver: companyNumber, accepted: [], other: 0, breaches: [],
    answers: [{
      key: 'payData:DEMO-BEEG-1', reference: null, company: companyNumber, mark: null, sender: pensionReceiver, created: demoEnd(), person: { number: String(number), svNumber, firstName: null, lastName: null, birthDate: null },
      data: { kind: 'payData', use: 'BEEG', version: usualVersion.BEEG!, company: companyNumber, values: usualValues.BEEG!, months },
    }],
  }, userId)
}
