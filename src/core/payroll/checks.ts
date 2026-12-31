import activities from '../../data/lohn/taetigkeiten.json' with { type: 'json' }
import { addMonths, formatDate, isDate } from '../dates.ts'
import { isIban } from '../checks.ts'
import { type Cents, formatEuro } from '../money.ts'
import { abroadFindings } from './abroadCheck.ts'
import { casualProblem } from './casual.ts'
import { commuterProblems } from './commuter.ts'
import { inboundProblems } from './inbound.ts'
import { jobFindings } from './jobChecks.ts'
import { keyProblem } from './keys.ts'
import { officialFindings } from './officialChecks.ts'
import { insurerName, successorOf, yearParams } from './params.ts'
import { pensionStart } from './partialRetirementKinds.ts'
import { pensionerProblems } from './pensioner.ts'
import { retirementFindings } from './partialRetirementChecks.ts'
import { seaFindings } from './sea.ts'
import { creditFindings } from './timeCredit.ts'
import { qualificationFindings } from './qualification.ts'
import { pensionFindings } from './pensionChecks.ts'
import { kindKeys, monthHours } from './kinds.ts'
import { trainingFindings } from './trainingPay.ts'
import { transferFindings } from './transfer.ts'
import type { EmployeeRecord } from './record.ts'

/** Unternehmensnummer of the accident insurance: eleven digits, a check digit, three digits for the firm (weights 4 and 9, 3.1 of the description of the Lohnnachweis). */
export function isFirmNumber(nr: string): boolean {
  if (!/^\d{15}$/.test(nr) || nr.endsWith('000')) return false
  const sum = [...nr.slice(0, 11)].reduce((n, d, i) => n + Number(d) * (i % 2 ? 9 : 4), 0)
  return (10 - (sum % 10)) % 10 === Number(nr[11])
}

/** The Knappschaft as collecting office of mining firms (§ 133 SGB VI). */
const miners = '98094032'

/** The first two digits of an insurance number: the office of the pension insurance that gave it out. */
const areas = new Set([2, 3, 4, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 28, 29, 38, 39, 40, 42, 43, 44, ...Array.from({ length: 14 }, (_, i) => 48 + i), 63, 64, 65, 66, 68, 69, 78, 79, 80, 81, 82, 89])
export const isAreaNumber = (nr: string): boolean => areas.has(Number(nr.slice(0, 2)))

const digitSum = (n: number) => (n > 9 ? Math.floor(n / 10) + (n % 10) : n)

/** Versicherungsnummer of the pension insurance: letter as two digits, weights, sum of digit sums modulo 10 (Anlage 1 VKVV). */
export function isSvNumber(text: string): boolean {
  const nr = text.replace(/\s/g, '').toUpperCase()
  const m = /^(\d{2})(\d{2})(\d{2})(\d{2})([A-Z])(\d{2})(\d)$/.exec(nr)
  if (!m) return false
  const month = Number(m[3])
  const day = Number(m[2]) % 50 || 0
  if (month < 1 || month > 12 || day > 31) return false
  const letter = String(m[5]!.charCodeAt(0) - 64).padStart(2, '0')
  const digits = `${nr.slice(0, 8)}${letter}${m[6]}`
  const weights = [2, 1, 2, 5, 7, 1, 2, 1, 2, 1, 2, 1]
  return [...digits].reduce((n, d, i) => n + digitSum(Number(d) * weights[i]!), 0) % 10 === Number(m[7])
}
/** Builds a number with its check digit, for examples. */
export function makeSvNumber(area: string, birthDate: string, letter: string, serial: string): string {
  const base = `${area}${birthDate.slice(8, 10)}${birthDate.slice(5, 7)}${birthDate.slice(2, 4)}${letter}${serial}`
  for (let d = 0; d < 10; d++) if (isSvNumber(`${base}${d}`)) return `${base}${d}`
  throw new Error('No check digit')
}

/** Steuer-Identifikationsnummer: 11 digits, ISO 7064 MOD 11,10; one digit of the first ten occurs twice or three times. */
export function isTaxId(text: string): boolean {
  const nr = text.replace(/\s/g, '')
  if (!/^[1-9]\d{10}$/.test(nr)) return false
  const counts = new Map<string, number>()
  for (const d of nr.slice(0, 10)) counts.set(d, (counts.get(d) ?? 0) + 1)
  if (Math.max(...counts.values()) > 3 || counts.size > 9) return false
  let product = 10
  for (const d of nr.slice(0, 10)) {
    const sum = (Number(d) + product) % 10 || 10
    product = (sum * 2) % 11
  }
  return (11 - product) % 10 === Number(nr[10])
}

/** Numbers from 100 to 110 are given out for other purposes, as those of paying offices. */
export const isCompanyNumber = (text: string): boolean => /^(0(?!00)\d\d|11[1-9]|1[2-9]\d|[2-9]\d\d)\d{5}$/.test(text) && closes(text)
/** Whoever has no Betriebsnummer sends under an A and seven digits (Gemeinsames Rundschreiben, 1.3.2.4). */
export const isSenderNumber = (text: string): boolean => isCompanyNumber(text) || (/^A\d{7}$/.test(text) && closes(text.slice(1)))
function closes(digits: string): boolean {
  const last = Number(digits.at(-1))
  const sum = [...digits.slice(0, -1)].reduce((n, d, i) => n + digitSum(Number(d) * (i % 2 ? 2 : 1)), 0)
  // Numbers given out by some offices end with the sum plus 5.
  return sum % 10 === last || (sum + 5) % 10 === last
}

const occupations = new Set(activities.codes.split(' '))
/** Tätigkeitsschlüssel: occupation, school, training, leased out, form of the contract. */
export const isActivityKey = (key: string): boolean => /^\d{5}[12349][1234569][12][1234]$/.test(key) && occupations.has(key.slice(0, 5))

export interface Finding {
  /** stop: pay cannot be calculated or reported correctly. hint: worth a look. */
  level: 'stop' | 'hint'
  field: keyof EmployeeRecord
  text: string
}

/** Missing or implausible master data in plain words. `fullWeek`: weekly hours of a full-time job in this firm. */
export function checkRecord(e: EmployeeRecord, month: string, fullWeek: number): Finding[] {
  const list: Finding[] = [...pensionFindings(e, month), ...retirementFindings(e, month), ...creditFindings(e, month, yearParams(Math.min(2027, Math.max(2025, Number(month.slice(0, 4))))).minijob.grenzeMonat), ...qualificationFindings(e), ...transferFindings(e), ...seaFindings(e), ...jobFindings(e, month), ...officialFindings(e), ...trainingFindings(e, month, fullWeek), ...abroadFindings(e, month), ...commuterProblems(e.commuter, e, month).map((text): Finding => ({ level: 'hint', field: 'commuter', text })), ...inboundProblems(e.inbound, month).map((text): Finding => ({ level: 'hint', field: 'inbound', text }))]
  const pension = e.kind === 'companyPension'
  const stop = (field: Finding['field'], text: string) => void list.push({ level: 'stop', field, text })
  const hint = (field: Finding['field'], text: string) => void list.push({ level: 'hint', field, text })
  const p = yearParams(Math.min(2027, Math.max(2025, Number(month.slice(0, 4)))))
  const last = `${month}-28`
  const sv = e.personGroup !== ''

  if (!e.birthDate) stop('birthDate', 'Das Geburtsdatum fehlt.')
  if (!e.street || !e.zip || !e.city) hint('street', 'Die Anschrift ist unvollständig.')
  if (e.salary === 0 && !['intern', 'casual'].includes(e.kind) && !pension && !e.inbound && !['107', '111'].includes(e.personGroup)) stop('salary', e.tariff ? 'In der Tariftabelle steht für diese Zeit kein Betrag.' : e.payKind === 'hourly' ? 'Der Stundenlohn fehlt.' : 'Das Gehalt fehlt.')
  if (e.payBy === 'transfer' && !e.iban) stop('iban', 'Die Bankverbindung fehlt.')
  if (e.iban && !isIban(e.iban)) stop('iban', 'Die IBAN stimmt nicht.')

  if (e.taxMode === 'elstam') {
    if (!e.taxClass) stop('taxClass', 'Die Steuerklasse fehlt. Ohne sie gilt Klasse VI.')
    if (!e.taxIdNumber) stop('taxIdNumber', 'Die Steuer-Identifikationsnummer fehlt.')
    if (e.taxClass === 6 && e.mainJob) hint('mainJob', 'Steuerklasse VI steht für eine Nebenbeschäftigung, eingetragen ist die Hauptbeschäftigung.')
    if (e.factor && e.taxClass !== 4) hint('factor', 'Ein Faktor gilt nur mit Steuerklasse IV.')
    if (!e.elstamDate) hint('elstamDate', 'Die Steuermerkmale sind noch nicht mit der ELStAM-Liste abgeglichen.')
  } else if (e.kind !== 'minijob' && e.kind !== 'shortterm' && !(e.kind === 'casual' && e.taxMode === 'flat25')) stop('taxMode', 'Pauschale Steuer gibt es nur für Minijobs und kurzfristige Beschäftigung.')
  if (e.taxIdNumber && !isTaxId(e.taxIdNumber)) stop('taxIdNumber', 'Die Steuer-Identifikationsnummer stimmt nicht (Prüfziffer).')

  // Whoever stays insured at home needs no German keys.
  if (sv && !e.inbound?.proof) {
    if (!e.svNumber) hint('svNumber', 'Die Versicherungsnummer fehlt. Bei der Anmeldung zählen dann Geburtsname und Geburtsort.')
    else if (!isSvNumber(e.svNumber)) stop('svNumber', 'Die Versicherungsnummer stimmt nicht (Prüfziffer).')
    else if (!isAreaNumber(e.svNumber)) stop('svNumber', `Die Versicherungsnummer stimmt nicht: Die Bereichsnummer ${e.svNumber.slice(0, 2)} gibt es nicht.`)
    else if (e.birthDate && e.svNumber.slice(6, 8) !== e.birthDate.slice(2, 4)) hint('svNumber', 'Das Geburtsjahr in der Versicherungsnummer passt nicht zum Geburtsdatum.')
    if (!e.nationality) stop('nationality', 'Die Staatsangehörigkeit fehlt.')
    if (!e.insurer && e.personGroup !== '109' && e.personGroup !== '110') stop('insurer', 'Die Krankenkasse fehlt.')
    if (e.insurer === miners && !e.sea) stop('insurer', 'Für Betriebe des Bergbaus gelten eigene Beiträge und Meldungen, die rechnet dieses Programm nicht. Alle anderen Mitglieder der Knappschaft haben die Kasse 98000006.')
    const insurer = e.insurer && successorOf(e.insurer, `${month}-01`)
    if (insurer && insurer !== e.insurer) hint('insurer', `Die ${insurerName(e.insurer)} ist aufgegangen in ${insurerName(insurer)}. Beiträge und Meldungen gehen schon dorthin, bitte auch hier eintragen.`)
    if (!e.activityKey) hint('activityKey', 'Der Tätigkeitsschlüssel fehlt.')
    else if (!isActivityKey(e.activityKey)) hint('activityKey', `Den Tätigkeitsschlüssel gibt es nicht, die Meldungen bleiben damit liegen. ${occupations.has(e.activityKey.slice(0, 5)) ? 'Die letzten vier Stellen nennen Schule, Ausbildung, Leiharbeit und Vertrag.' : 'Die ersten fünf Stellen nennen den Beruf. Sie stehen im Schlüsselverzeichnis der Bundesagentur für Arbeit.'}`)
    if (!e.hazardClass) hint('hazardClass', 'Die Gefahrtarifstelle der Berufsgenossenschaft fehlt.')
    if (e.contributionGroup[0] === '0' && e.personGroup === '101' && !e.privateHealth && !e.voluntary?.selfPays) hint('privateHealth', 'Ohne gesetzliche Krankenversicherung braucht der Arbeitgeberzuschuss die Prämie der privaten.')
    if (/^0..[12]$/.test(e.contributionGroup) && !e.voluntary?.selfPays && !['106', '109', '110', '190'].includes(e.personGroup)) stop('contributionGroup', `Beitragsgruppe ${e.contributionGroup}: Pflegeversicherung ohne Krankenversicherung gibt es nur, wenn der Mitarbeiter als freiwilliges Mitglied selbst zahlt. Dann bitte bei „Krankenversichert“ angeben, sonst an vierter Stelle 0 eintragen.`)
    if (e.children.length && !e.parent) hint('parent', 'Kinder sind eingetragen, die Elterneigenschaft ist nicht nachgewiesen.')
  }
  if (e.personGroup === '110' && !e.insurer && !e.healthCover) stop('healthCover', 'Wie ist der kurzfristig Beschäftigte krankenversichert? Die Anmeldung braucht die Angabe.')
  for (const p of pensionerProblems(e, `${month}-01` < e.start ? e.start : `${month}-01`)) stop(p.field, p.text)
  const wrong = keyProblem(e)
  if (wrong) stop(wrong.field, wrong.text)
  const casual = casualProblem(e)
  if (casual) stop('personGroup', casual)
  const keys = kindKeys[e.kind]
  if (sv && keys.personGroup && keys.personGroup !== e.personGroup && !(e.kind === 'trainee' && ['121', '122'].includes(e.personGroup)) && !(e.kind === 'intern' && e.personGroup === '105') && !(e.kind === 'volunteer' && ['119', '120'].includes(e.personGroup)) && !(e.partialRetirement && e.personGroup === '103') && e.kind !== 'casual') hint('personGroup', `Personengruppe ${e.personGroup} ist für diese Beschäftigung ungewöhnlich, üblich ist ${keys.personGroup}.`)

  if (e.birthDate && isDate(e.birthDate)) {
    const age = (years: number) => addMonths(e.birthDate!, years * 12)
    if (age(18) > last && e.kind !== 'trainee' && !pension) hint('birthDate', 'Der Mitarbeiter ist unter 18. Es gilt das Jugendarbeitsschutzgesetz.')
    const retired = pensionStart(e.birthDate)
    if (retired <= last && sv && e.contributionGroup[2] === '1') stop('contributionGroup', `Seit ${formatDate(retired)} ist die Regelaltersgrenze erreicht. Zur Arbeitslosenversicherung zahlt nur noch der Arbeitgeber (§ 28 Abs. 1 Nr. 1, § 346 Abs. 3 SGB III): Bitte an dritter Stelle der Beitragsgruppen 2 eintragen, mit voller Rente Personengruppe 119.`)
    else if (retired <= last && !['pensioner', 'earlyPensioner', 'minijob', 'owner', 'official', 'companyPension'].includes(e.kind)) hint('kind', 'Die Regelaltersgrenze ist erreicht. Bitte prüfen, ob Rente bezogen wird.')
    if (e.activePension && retired > last) stop('activePension', 'Die Aktivrente gilt erst nach der Regelaltersgrenze.')
  }
  const monthly: Cents = e.payKind === 'hourly' ? Math.round(monthHours(e) * e.salary) : e.salary
  if (e.kind === 'minijob' && monthly > p.minijob.grenzeMonat) stop('salary', `Der Lohn von ${formatEuro(monthly)} liegt über der Minijob-Grenze von ${formatEuro(p.minijob.grenzeMonat)}.`)
  if (e.kind === 'employee' && e.contributionGroup === '1111' && monthly * 12 > p.grenzen.jaeg) hint('contributionGroup', `Das Jahresentgelt liegt über ${formatEuro(p.grenzen.jaeg)}. Bitte prüfen, ob die Krankenversicherung freiwillig ist (Gruppe 9111 oder 0110).`)
  if (e.car && (e.car.listPrice < 500_000 || e.car.listPrice > 30_000_000)) hint('car', 'Der Listenpreis des Firmenwagens ist ungewöhnlich.')
  if (e.car?.method === 'percent' && e.car.commute === 'trips' && !e.car.km) hint('car', 'Für den Arbeitsweg mit dem Firmenwagen fehlt die Entfernung.')
  if (e.car?.method === 'logbook' && e.car.logbook && !e.car.privateNet && !e.car.privateNoVat) hint('car', 'Zum Fahrtenbuch fehlen die Nettokosten. Die Umsatzsteuer wird bis dahin aus dem Wert für die Lohnsteuer gerechnet.')
  if (e.end && e.end >= `${month}-01` && !e.endReason && !pension) hint('endReason', `Zum Austritt am ${formatDate(e.end)} fehlt der Grund.`)
  if (e.netPay && (e.partialRetirement || pension)) stop('netPay', 'Einen Nettolohn zusammen mit Altersteilzeit oder Betriebsrente rechnet das Programm nicht hoch.')
  if (e.netPay && e.netPay !== 'tax' && (e.privateHealth || e.contributionGroup[0] === '9')) hint('netPay', 'Der Arbeitgeber trägt nur die gesetzlichen Beiträge. Den eigenen Teil der freiwilligen oder privaten Krankenversicherung zahlt der Mitarbeiter.')
  if (e.netPay && (e.construction || e.tariff?.fund)) hint('netPay', 'Sozialkasse und Zusatzversorgung rechnen mit dem vereinbarten Betrag, ohne die übernommenen Abzüge. Bitte die Meldungen prüfen.')
  if (e.costs.length && e.costs.reduce((n, c) => n + c.percent, 0) !== 100) stop('costs', 'Die Anteile der Kostenstellen ergeben nicht 100 %.')
  return list
}
