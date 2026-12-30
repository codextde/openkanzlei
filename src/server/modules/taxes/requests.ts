import { z } from 'zod'
import { addMonths, formatDate, today, year as yearOf } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zId } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { placeOf } from '../practice/plan.ts'
import { filedReader } from './corporate.ts'
import type { Outcome } from './figures.ts'
import { formOf } from './forms/index.ts'
import { type RequestKey, requestOf, requests, requestsFor } from './forms/requests.ts'
import { allGroups, type FormDef, Reader, splitPath, type Suggestions, withAutomatic } from './forms/types.ts'
import type { Hint } from './hints.ts'
import { clearanceDraft, exemptionDraft, type LetterDraft } from './letterTexts.ts'
import { sendToOffice } from './letters.ts'
import { bodyData, bodyHints, nvSmallOutcome } from './bodyRequests.ts'
import { optionData, optionDue, optionHints } from './option.ts'
import { nvHints, nvOutcome, personalData, wageReliefHints, wageReliefOutcome } from './personalRequests.ts'
import { Filler, putAddress, registrationData } from './registrationData.ts'
import { dataOf, getReturn, isDone, logReturn, type ReturnRow } from './store.ts'
import { taxClassHints, taxClassOutcome } from './taxClassRequest.ts'

type Add = (level: Hint['level'], topic: string, text: string) => void
const isRegistration = (form: string | null) => form !== null && form.startsWith('register')

function letterData(c: Client, key: RequestKey): Suggestions {
  const f = new Filler()
  f.one('applicant', 'name', c.name)
  putAddress(f, 'applicant', c)
  f.one('applicant', 'taxNumber', c.taxNumber)
  if (key === 'exemption48b') {
    f.one('applicant', 'activity', c.industry)
    f.one('scope', 'kind', 'period', 'Üblich')
    f.one('abroad', 'outside', c.country !== 'DE')
  } else {
    f.one('use', 'copies', 1, 'Üblich')
  }
  return f.suggestions
}

/** The questionnaires share their sources; each asks only some of it. */
function fitting(form: FormDef, suggestions: Suggestions): Suggestions {
  const known = new Set(allGroups(form).flatMap((g) => g.fields.map((f) => `${g.id}/${f.id}`)))
  return Object.fromEntries(Object.entries(suggestions).filter(([path]) => known.has(`${splitPath(path).group}/${splitPath(path).field}`)))
}

/** A form beside the annual returns: what is entered, what we know already, and what it comes to. */
export function requestFigures(db: Db, c: Client, row: ReturnRow): { reader: Reader; outcome: Outcome | null } {
  const form = formOf(row)
  const key = row.form as RequestKey
  const data = dataOf(row)
  const filed = filedReader(row, form)
  if (filed) return { reader: filed, outcome: null }
  if (isRegistration(key)) {
    const { suggestions, entries } = registrationData(db, c, key, data)
    return { reader: new Reader(form, withAutomatic(data, entries), fitting(form, suggestions)), outcome: null }
  }
  if (key === 'wageRelief' || key === 'nv') {
    const reader = new Reader(form, data, personalData(db, c, key, row.year))
    return { reader, outcome: key === 'nv' ? nvOutcome(reader, row.year) : wageReliefOutcome(reader, c, row.year) }
  }
  if (key === 'taxClass') {
    const reader = new Reader(form, data, fitting(form, personalData(db, c, key, row.year)))
    return { reader, outcome: taxClassOutcome(reader, c, row.year) }
  }
  if (key === 'corporateOption') return { reader: new Reader(form, data, optionData(c, row.year)), outcome: null }
  if (key === 'nvExempt' || key === 'nvSmall') {
    const reader = new Reader(form, data, bodyData(db, c, key, row.year))
    return { reader, outcome: key === 'nvSmall' ? nvSmallOutcome(reader, row.year) : null }
  }
  return { reader: new Reader(form, data, letterData(c, key)), outcome: null }
}

// § 19 Abs. 1 and § 20 Satz 1 Nr. 1 UStG, in force since 2025 and 2024. In the year of the start the lower limit of § 19 counts.
const smallBusiness = 25_000_00
const cashBasis = 800_000_00
function registrationHints(r: Reader, add: Add): void {
  const [start, topic] = [startOf(r), r.form.topics.some((t) => t.id === 'betrieb') ? 'betrieb' : 'gesellschaft']
  if (!start) add('wrong', topic, 'Der Beginn der Tätigkeit fehlt. Einen Monat danach muss der Fragebogen beim Finanzamt sein (§ 138 Abs. 4 AO).')
  if (!r.one('activity').has('text')) add('wrong', topic, 'Die Beschreibung der Tätigkeit fehlt.')
  if (!r.one('bank').has('iban')) add('check', topic, 'Ohne Bankverbindung kann das Finanzamt nichts erstatten.')
  const vat = r.one('vat')
  if (vat.text('small') === 'use' && vat.money('first') > smallBusiness) add('check', 'umsatzsteuer', 'Kleinunternehmer ist im Jahr der Eröffnung nur, wer höchstens 25.000 € umsetzt (§ 19 Abs. 1 UStG).')
  if (vat.text('method') === 'ist' && vat.text('reason') === 'turnover' && vat.money('first') > cashBasis) add('check', 'umsatzsteuer', 'Die Istversteuerung wegen des Umsatzes geht nur bis 800.000 € im Jahr (§ 20 UStG).')
  if (vat.text('method') === 'ist' && !vat.has('reason')) add('check', 'umsatzsteuer', 'Für die Istversteuerung verlangt der Fragebogen einen Grund.')
  if (!vat.has('small')) add('check', 'umsatzsteuer', 'Offen ist, ob die Regelung für Kleinunternehmer gelten soll.')
}
function exemptionHints(r: Reader, add: Add): void {
  const scope = r.one('scope')
  const [from, until] = [scope.date('from'), scope.date('until')]
  if (!r.one('applicant').has('taxNumber')) add('wrong', 'antrag', 'Die Steuernummer fehlt. Sie steht später auf der Bescheinigung.')
  if (scope.text('kind') === 'order' && !r.list('order').length) add('wrong', 'antrag', 'Der Auftrag fehlt, für den die Bescheinigung gelten soll.')
  if (from && until && until < from) add('wrong', 'antrag', 'Das Ende liegt vor dem Beginn.')
  if (from && until && until >= addMonths(from, 36)) add('wrong', 'antrag', 'Die Bescheinigung gilt höchstens drei Jahre.')
  if (r.one('abroad').flag('outside') && !r.one('abroad').has('agent')) add('wrong', 'antrag', 'Ein Betrieb mit Sitz im Ausland braucht eine empfangsbevollmächtigte Person im Inland (§ 48b Abs. 1 EStG).')
}
export function requestHints(db: Db, c: Client, row: Pick<ReturnRow, 'form' | 'year'>, r: Reader, outcome: Outcome | null, add: Add): void {
  if (isRegistration(row.form)) {
    registrationHints(r, add)
    bodyHints(db, c, row.form!, r, row.year, outcome, add)
  } else if (row.form === 'nvExempt' || row.form === 'nvSmall') bodyHints(db, c, row.form, r, row.year, outcome, add)
  else if (row.form === 'taxClass') taxClassHints(r, c, row.year, add)
  else if (row.form === 'wageRelief') wageReliefHints(r, outcome, add)
  else if (row.form === 'nv') nvHints(db, c, r, row.year, outcome, add)
  else if (row.form === 'exemption48b') exemptionHints(r, add)
  else if (row.form === 'corporateOption') optionHints(c, r, add)
  else if (!r.one('use').has('recipient')) add('check', 'antrag', 'Offen ist, wem die Bescheinigung vorgelegt wird. Das Finanzamt fragt meist danach.')
}

const startOf = (r: Reader) => r.one(r.form.topics.some((t) => t.id === 'betrieb') ? 'business' : 'company').date('start')
/** § 138 Abs. 4 AO, § 39a Abs. 2 Satz 3 EStG. The others have no deadline. */
export function requestDue(db: Db, c: Client, row: Pick<ReturnRow, 'form' | 'year'>, reader: Reader): string | null {
  // § 39 Abs. 6 EStG has the same day for a change of the tax class.
  if (row.form === 'wageRelief' || row.form === 'taxClass') return nextWorkday(`${row.year}-11-30`, placeOf(db, c.id))
  if (row.form === 'corporateOption') return optionDue(reader)
  const start = isRegistration(row.form) ? startOf(reader) : null
  return start ? nextWorkday(addMonths(start, 1), placeOf(db, c.id)) : null
}

function draftFor(c: Client, r: Reader, form: string): LetterDraft {
  const who = r.one('applicant')
  const applicant = { name: who.text('name'), taxNumber: who.text('taxNumber') || null, address: [who.text('street'), [who.text('zip'), who.text('city')].filter(Boolean).join(' ')].filter(Boolean).join(', ') }
  if (form === 'clearance') {
    const use = r.one('use')
    return clearanceDraft({ applicant, recipient: use.text('recipient'), reason: use.text('reason'), copies: use.number('copies', 1) })
  }
  const [scope, abroad] = [r.one('scope'), r.one('abroad')]
  const day = (field: string) => (scope.has(field) ? formatDate(scope.date(field)!) : null)
  return exemptionDraft({
    applicant, activity: who.text('activity'), from: day('from'), until: day('until'), old: day('old'), agent: abroad.flag('outside') ? abroad.text('agent') : '',
    orders: scope.text('kind') === 'order' ? r.list('order').map((o) => [o.text('customer'), o.text('work'), o.money('amount') ? formatEuro(o.money('amount')) : ''].filter(Boolean).join(', ')) : [],
  })
}
function letterOf(db: Db, c: Client, id: number): { row: ReturnRow; draft: LetterDraft } {
  const row = getReturn(db, c.id, id)
  if (requestOf(row.form)?.way !== 'letter') throw new AppError('Dafür gibt es einen eigenen Vordruck. Ein Brief genügt hier nicht.')
  return { row, draft: draftFor(c, requestFigures(db, c, row).reader, row.form!) }
}

export const requestApi = {
  /** The forms that fit the legal form. */
  requests: client('steuern:read', {}, (c) => {
    const now = today()
    // From November on these are about the next year; the tax class can be changed for this one until the end of November.
    const later = (form: RequestKey) => (/^(wageRelief|nv)/.test(form) && now.slice(5) >= '11-01') || (form === 'taxClass' && now.slice(5) >= '12-01')
    return requestsFor(c.client.legalForm).map((form) => ({ form, title: requests[form].title, text: requests[form].text, year: yearOf(now) + (later(form) ? 1 : 0) }))
  }),
  requestLetter: client('steuern:read', { id: zId }, (c, i) => letterOf(c.db, c.client, i.id).draft),
  sendRequestLetter: client('steuern:write', { id: zId, subject: z.string().trim().min(3).max(300), body: z.string().trim().min(20, 'Der Brief ist leer.').max(12_000), channel: z.enum(['post', 'fax', 'besst', 'elster', 'hand']) }, async (c, i) => {
    requireStaff(c.user)
    const { row } = letterOf(c.db, c.client, i.id)
    if (isDone(row)) throw new AppError('Dieser Antrag ist schon abgegeben.')
    const documentId = await sendToOffice(c.db, c.client, i, c.user)
    c.db.tx(() => {
      logReturn(c.db, row.id, 'letter', c.user.id, i.subject.split('\n')[0]!)
      c.audit('requestLetter', 'taxReturn', row.id, { documentId, channel: i.channel })
    })
    return { documentId }
  }),
}
