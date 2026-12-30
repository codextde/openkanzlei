import { formatDate } from '../../../core/dates.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { missing, requestKind, type RequestKindName } from '../../../core/payroll/requestKinds.ts'
import type { XmlFields } from '../../../core/payroll/xmlSchema.ts'
import { a1OtherSheet, a1Sheet } from './requestA1.ts'
import { workCertificate } from './requestAgency.ts'
import { workAbroad } from './requestAgencyEu.ts'
import { partialBenefit, voluntaryInsurance } from './requestAgencyOther.ts'
import { monthOf } from './requestAmounts.ts'
import { companion, injury, priorSick, rehabilitation, sickPay } from './requestBenefits.ts'
import { childSick } from './requestChild.ts'
import { maternityPay } from './requestMaternity.ts'
import { answerText, type Fields, type Part, type RequestSheet, type SheetInput } from './requestParts.ts'
import { exceptionSheet } from './requestException.ts'
import { copayData, otherData, parentalData } from './requestPayData.ts'
import { benefitEnd, changeover, childDays, contributable } from './requestShort.ts'
import { sideIncome } from './requestSideIncome.ts'
import { svaSheet } from './requestSva.ts'
import { payrollSettings } from './settings.ts'

/** Allowed only when the person was asked before and the insurance number is there (Grundsätze, 1.3 and 1.5). */
function insurerQuery({ person, start, answers: a }: SheetInput): Part {
  const e = person.record(monthOf(start))
  return {
    until: 'Sobald die Krankenkasse gebraucht wird', fields: [['Gebraucht für', answerText(requestKind('membership').questions[0]!, a.reason)], ['Gesucht ab', formatDate(start)]],
    gaps: [...(a.reason === '1' && a.asked !== true ? [requestKind('membership').questions[1]!.label] : []), ...(e.svNumber ? [] : ['Versicherungsnummer, sie wird vorher bei der Rentenversicherung abgefragt'])],
  }
}

/** The number of children for past months (§ 55a SGB XI). */
function childPeriod({ person, start, end }: SheetInput): Part {
  const e = person.record(monthOf(start))
  return { fields: [['Zeitraum', `${formatDate(start)} bis ${formatDate(end)}`], ['Steuer-Identifikationsnummer', e.taxIdNumber]], gaps: [...(e.taxIdNumber ? [] : ['Steuer-Identifikationsnummer']), ...(e.birthDate ? [] : ['Geburtsdatum'])] }
}

const builders: Record<RequestKindName, (i: SheetInput) => Part> = {
  sick: sickPay, childSick, companion, injury, childInjury: childSick, rehab: rehabilitation, retraining: rehabilitation, retrainingAccident: rehabilitation, retrainingAgency: rehabilitation,
  maternity: maternityPay, prior: priorSick, benefitEnd, contributable, childDays, changeover,
  // Reported month by month with the other notices (reason 58); the sheets of earlier ones are stored.
  multi: () => ({ fields: [] }), parental: parentalData, copay: copayData, payData: otherData, work: workCertificate, workAbroad, sideIncome, partialBenefit, voluntaryInsurance, exception: exceptionSheet, childHistory: childPeriod, fundRest: () => ({ fields: [] }), a1: a1Sheet, a1Official: a1OtherSheet, a1Several: a1OtherSheet, a1Global: a1OtherSheet, a1Border: a1OtherSheet, a1Crew: a1OtherSheet, membership: insurerQuery, sva: svaSheet, svaException: svaSheet,
}
/** What the data record of a certificate says: blocks of a record with positions, or elements of an XML record. */
export function requestRecord(i: SheetInput): { blocks: FieldValues | null; xml: XmlFields | null } {
  const { record = null, xml = null } = builders[i.kind](i)
  return { blocks: record, xml }
}

export function requestSheet(i: SheetInput): RequestSheet {
  const e = i.person.record(monthOf(i.start))
  const s = payrollSettings(i.client)
  const kind = requestKind(i.kind)
  const own = builders[i.kind](i)
  const head: Fields = [
    ['Meldung', /^[A-Z]/.test(kind.code) ? kind.title : `${kind.code} ${kind.title}`], ['Betriebsnummer des Arbeitgebers', s.companyNumber], ['Name des Arbeitgebers', i.client.name], ['Krankenkasse', e.insurer && `${insurerName(e.insurer)} (${e.insurer})`],
    ['Personalnummer', i.number], ['Versicherungsnummer', e.svNumber], ['Name', e.lastName], ['Vorname', e.firstName], ['Geburtsdatum', e.birthDate && formatDate(e.birthDate)],
  ]
  const open = missing(kind.questions, i.answers)
  return {
    until: own.until ?? '', tables: own.tables ?? [], warnings: own.warnings ?? [],
    fields: [...head, ...own.fields].filter((f): f is [string, string | number] => f[1] !== null && f[1] !== undefined && f[1] !== false && f[1] !== '').map(([k, v]) => [k, String(v)]),
    gaps: [...(s.companyNumber ? [] : ['Betriebsnummer des Arbeitgebers']), ...open, ...(own.gaps ?? [])],
  }
}
