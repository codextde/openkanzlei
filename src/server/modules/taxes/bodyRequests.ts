import { formatEuro, sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { rate, settingsOf } from '../industry/nonprofit/settings.ts'
import type { Outcome } from './figures.ts'
import type { Reader, Suggestions } from './forms/types.ts'
import type { Hint } from './hints.ts'
import { Filler, putAddress } from './registrationData.ts'

type Add = (level: Hint['level'], topic: string, text: string) => void
const pack = 'Angaben zur Gemeinnützigkeit'

/** Association or foundation: what the non-profit pages know about statutes, purposes and notice. */
export function putStatutes(f: Filler, db: Db, c: Client): void {
  const s = settingsOf(db, c)
  f.one('company', 'statutes', s.statutes, pack)
  f.one('purpose', 'text', s.purposes, pack)
  f.one('purpose', 'exemption', s.notice ? '9' : null, pack)
}

/** The applications for NV 2 B and NV 3 B, § 44a EStG. */
export function bodyData(db: Db, c: Client, key: 'nvExempt' | 'nvSmall', year: number): Suggestions {
  const f = new Filler()
  const s = settingsOf(db, c)
  f.one('applicant', 'name', c.name)
  putAddress(f, 'applicant', c)
  f.one('applicant', 'taxNumber', c.taxNumber)
  f.one('applicant', 'agent', c.contact)
  f.one('scope', 'from', `${year}-01-01`, 'Beginn des Jahres')
  if (key === 'nvSmall') {
    f.one('applicant', 'statutes', s.statutes, pack)
    f.one('applicant', 'purpose', s.purposes, pack)
    return f.suggestions
  }
  f.one('free', 'kind', s.notice ? 'charity' : null, pack)
  f.one('free', 'notice', s.notice?.kind, pack)
  f.one('free', 'noticeDate', s.notice?.date, pack)
  f.one('free', 'office', s.notice?.office, pack)
  f.one('free', 'purpose', s.purposes, pack)
  return f.suggestions
}

/** § 20 Abs. 9 EStG with § 8 Abs. 1 KStG */
const saverAllowance = 1_000_00
export function nvSmallOutcome(r: Reader, year: number): Outcome | null {
  const e = r.one('expected')
  if (!e.filled) return null
  const income = Math.max(0, e.money('capital') - saverAllowance) + sum(['trade', 'rent', 'farm', 'other'].map((x) => e.money(x))) - e.money('deductions')
  const allowance = rate('corporateAllowance', `${year}-12-31`)
  const taxed = Math.max(0, income - allowance)
  return {
    steps: [], warnings: [], total: null, payable: null, lossForward: 0,
    headline: [{ label: 'Erwartetes Einkommen', amount: income }, { label: 'Freibetrag, § 24 KStG', amount: allowance }, { label: 'Zu versteuern', amount: taxed }],
  }
}

export function bodyHints(db: Db, c: Client, form: string, r: Reader, year: number, outcome: Outcome | null, add: Add): void {
  const day = `${year}-12-31`
  if (form === 'nvSmall') {
    if (!outcome) return add('wrong', 'antrag', 'Das erwartete Einkommen fehlt. Ohne diese Angaben erteilt das Finanzamt keine Bescheinigung.')
    if (outcome.headline[2]!.amount) add('wrong', 'antrag', `Das Einkommen liegt über dem Freibetrag von ${formatEuro(outcome.headline[1]!.amount)}. Dann gibt es die Bescheinigung nicht (§ 44a Abs. 1 Satz 4, Abs. 2 EStG).`)
    if (settingsOf(db, c).notice) add('check', 'antrag', 'Für gemeinnützige Körperschaften gibt es die Bescheinigung NV 2 B. Dafür ist der andere Antrag der richtige.')
    if (r.one('expected').money('capital') <= saverAllowance) add('check', 'antrag', `Bis ${formatEuro(saverAllowance)} Kapitalerträge im Jahr genügt ein Freistellungsauftrag bei der Bank.`)
    return
  }
  if (form === 'nvExempt') {
    const free = r.one('free')
    if (!free.has('kind')) add('wrong', 'antrag', 'Der Grund der Befreiung fehlt.')
    else if (free.text('kind') !== 'public' && !free.has('noticeDate')) add('wrong', 'antrag', 'Das Datum des Freistellungsbescheids oder der Feststellung nach § 60a AO fehlt.')
    if (r.one('capital').flag('trade')) add('wrong', 'antrag', 'Für Kapitalerträge eines steuerpflichtigen wirtschaftlichen Geschäftsbetriebs gilt die Bescheinigung nicht (§ 44a Abs. 4 Satz 5 EStG).')
    return
  }
  if (form === 'registerForeign') {
    const inland = r.one('inland')
    if (!['managed', 'branch', 'site', 'agent', 'land'].some((field) => inland.has(field))) add('wrong', 'gesellschaft', 'Die Verbindung zu Deutschland fehlt: Geschäftsleitung, Betriebsstätte, Vertreter oder Grundbesitz.')
    if (!inland.flag('managed') && !inland.has('receiver')) add('check', 'gesellschaft', 'Ohne Geschäftsleitung im Inland kann das Finanzamt eine empfangsbevollmächtigte Person verlangen (§ 123 AO).')
    if (!r.one('home').has('state')) add('wrong', 'gesellschaft', 'Der Staat fehlt, nach dessen Recht die Gesellschaft gegründet ist.')
    return
  }
  if (form !== 'registerBody') return
  const purpose = r.one('purpose')
  if (!purpose.has('text')) add('wrong', 'zweck', 'Der Zweck laut Satzung fehlt.')
  else if (!purpose.flag('statute') && !purpose.has('exemption')) add('check', 'zweck', 'Soll der Verein gemeinnützig sein, gehört der Antrag auf Feststellung der Satzung dazu (§ 60a AO). Ohne sie darf er keine Zuwendungsbestätigungen ausstellen.')
  const limit = rate('businessLimit', day)
  const receipts = Math.max(r.one('forecastFirst').money('receipts'), r.one('forecastNext').money('receipts'))
  if (receipts && receipts <= limit) add('check', 'zweck', `Einnahmen steuerpflichtiger Geschäftsbetriebe bis ${formatEuro(limit)} im Jahr lösen bei gemeinnützigen Körperschaften keine Körperschaft- und Gewerbesteuer aus (§ 64 Abs. 3 AO).`)
}
