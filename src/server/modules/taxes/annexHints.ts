import { addMonths, daysInMonth, year as yearOf } from '../../../core/dates.ts'
import { euCountries } from '../../../core/einvoice/ids.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { estParams, tariffFree } from '../../../core/tax/est.ts'
import { belowUsualDays } from '../../../core/tax/est/home.ts'
import { simpleCut } from '../../../core/tax/est/timber.ts'
import { flatFarmObstacles } from '../../../core/tax/farming.ts'
import { borderJob } from './estAnnexes.ts'
import { flatFarmOf, isFlat } from './estComputed.ts'
import { specialHints } from './estSpecial.ts'
import type { Entry, Person, Reader } from './forms/types.ts'
import { isHobby, isHoliday } from './rental.ts'

const names = new Intl.DisplayNames(['de'], { type: 'region' })
/** EU, EEA and Switzerland, as people write them. */
const nearby = new Set([...euCountries, 'IS', 'LI', 'NO', 'CH'].map((code) => names.of(code)?.toLowerCase()))

type Add = (level: 'wrong' | 'check' | 'tip', topic: string, text: string) => void

/** Checks of the annexes for income from abroad, funds, company pensions, holiday flats, farms and limited liability. */
export function annexHints(r: Reader, year: number, persons: Person[], known: boolean, add: Add): void {
  for (const p of persons) {
    for (const e of r.list('abroad', p)) abroadHints(e, add)
    for (const e of r.list('border', p)) borderHints(e, year, add)
    for (const e of r.list('foreignIncome', p)) if (e.money('tax') && !e.money('income')) add('check', 'weiteres', `${e.name || 'Ausland'}: Ohne die Einkünfte aus dem Staat lässt sich keine Steuer anrechnen (§ 34c Abs. 1 EStG).`)
    if (r.one('foreign', p).money('tax')) add('check', 'weiteres', 'Die anrechenbare ausländische Steuer steht ohne Höchstbetrag in der Rechnung. Je Staat unter „Im Ausland versteuerte Einkünfte“ eingetragen, wird sie nach § 34c EStG begrenzt.')
    for (const e of r.list('fundSale', p)) fundHints(e, year, add)
    farmHints(r, p, add)
    specialHints(r, year, p, add)
  }
  for (const e of r.list('rental')) if (isHoliday(e)) holidayHints(e, year, add)
  const monuments = r.list('monument').filter((e) => e.money('deduction'))
  if (monuments.length > persons.length) add('wrong', 'haushalt', `Der Abzug für Baudenkmale gilt ${persons.length === 2 ? 'bei Ehepaaren für zwei Häuser' : 'nur für ein Haus'} (§ 10f Abs. 3 EStG).`)
  for (const e of r.list('monument')) if (e.has('completed') && year > e.number('completed') + 9) add('check', 'haushalt', `${e.name || 'Baudenkmal'}: Die zehn Jahre sind vorbei. Es gibt keinen Abzug mehr.`)
  residenceHints(r, persons, add)
  if (known) mobilityTip(r, year, persons, add)
}

function abroadHints(e: Entry, add: Add): void {
  const name = [e.name, e.text('state')].filter(Boolean).join(', ') || 'Arbeit im Ausland'
  const basis = e.text('basis') || 'treaty'
  const [days, there] = [e.number('days'), e.number('daysAbroad')]
  if (there > days && days) add('wrong', 'arbeit', `${name}: Im Ausland sind mehr Arbeitstage eingetragen als im ganzen Jahr.`)
  if (days > 260) add('check', 'arbeit', `${name}: ${days} Arbeitstage im Jahr. Urlaub, Krankheit, Feiertage und Wochenenden zählen nicht mit.`)
  if (basis === 'treaty' && e.money('exempt') && !e.flag('proof')) add('check', 'arbeit', `${name}: Für die Freistellung braucht es den Nachweis, dass der Staat auf die Steuer verzichtet hat oder dass sie bezahlt ist (§ 50d Abs. 8 EStG). Besteuert er den Lohn nicht, kann die Freistellung entfallen (§ 50d Abs. 9 EStG).`)
  if (basis === 'treaty' && there && there <= 183 && !e.money('certified') && !e.money('untaxed')) add('check', 'arbeit', `${name}: Bei höchstens 183 Tagen Aufenthalt und deutschem Arbeitgeber bleibt der Lohn nach den meisten Abkommen in Deutschland steuerpflichtig.`)
  if (e.money('exempt') && !nearby.has(e.text('state').trim().toLowerCase())) add('check', 'vorsorge', `${name}: Versicherungsbeiträge, die auf den steuerfreien Lohn entfallen, zählen nicht als Vorsorge und gehören gekürzt. Eine Ausnahme gilt für Arbeit in EU, EWR und der Schweiz (§ 10 Abs. 2 Satz 1 Nr. 1 EStG).`)
  if (basis !== 'decree') return
  if (e.has('from') && e.has('to') && e.date('to')! < addMonths(e.date('from')!, 3)) add('wrong', 'arbeit', `${name}: Der Auslandstätigkeitserlass verlangt mindestens drei Monate ohne Unterbrechung.`)
  if (!e.has('foreignRate')) add('check', 'arbeit', `${name}: Der Erlass gilt nur, wenn der Lohn im Ausland mit durchschnittlich mindestens 10 % besteuert wird. Der Steuersatz fehlt.`)
  else if (e.number('foreignRate') < 10) add('wrong', 'arbeit', `${name}: Der Lohn ist im Ausland mit weniger als 10 % besteuert. Der Auslandstätigkeitserlass gilt dann nicht.`)
}

function borderHints(e: Entry, year: number, add: Add): void {
  const { work } = borderJob(e, year)
  const name = e.name || 'Grenzgänger'
  const away = e.number('awayDays')
  if (work.country === 'CH') {
    if (away > 60) add('wrong', 'arbeit', `${name}: Mehr als 60 Tage ohne Rückkehr nach Hause. Damit entfällt die Grenzgängerregelung (Art. 15a Abs. 2 DBA Schweiz); der Lohn gehört dann unter „Arbeit im Ausland“.`)
    if (work.withheld > Math.round(work.gross * 0.045) + 100) add('check', 'arbeit', `${name}: Die Schweizer Steuer liegt über 4,5 % des Bruttolohns. Angerechnet wird bis dahin; den Rest erstattet die Schweiz.`)
    return
  }
  const country = work.country === 'AT' ? 'Österreich' : 'Frankreich'
  if (away > 45) add('wrong', 'arbeit', `${name}: Mehr als 45 Tage außerhalb der Grenzzone. Die Grenzgängerregelung mit ${country} entfällt; der Lohn gehört dann unter „Arbeit im Ausland“.`)
  else if (e.number('workDays') && away * 5 > e.number('workDays')) add('check', 'arbeit', `${name}: Mehr als ein Fünftel der Arbeitstage außerhalb der Grenzzone. Bei Beschäftigung nur in einem Teil des Jahres entfällt damit die Grenzgängerregelung.`)
}

function fundHints(e: Entry, year: number, add: Add): void {
  const bought = e.date('bought')
  const name = e.name || 'Fonds'
  if (!e.filled) return
  if (!bought) add('check', 'kapital', `${name}: Das Kaufdatum fehlt. Vor 2018 gekaufte Anteile werden in zwei Teilen besteuert, vor 2009 gekaufte haben einen Freibetrag.`)
  else if (bought >= '2009-01-01' && bought < '2018-01-01' && !e.has('oldCost') && !e.has('oldGain')) add('check', 'kapital', `${name}: Für Anteile aus der Zeit vor 2018 fehlt der tatsächliche Kaufpreis oder der Gewinn bis Ende 2017.`)
  if (bought && yearOf(bought) < year && !e.money('advances')) add('check', 'kapital', `${name}: Die Vorabpauschalen der Vorjahre fehlen. Sie mindern den Gewinn (§ 19 Abs. 1 InvStG).`)
}

function farmHints(r: Reader, p: Person, add: Add): void {
  const [farm] = r.list('farm', p).filter(isFlat)
  if (farm) {
    const reasons = flatFarmObstacles(flatFarmOf(farm, r.list('farmUse', p)))
    if (reasons.length) add('wrong', 'selbstaendig', `${farm.name || 'Betrieb'}: Durchschnittssätze nach § 13a EStG gehen nicht, wegen ${reasons.join(', ')}.`)
  } else if (r.list('farmUse', p).length) add('wrong', 'selbstaendig', 'Sondernutzungen zählen nur bei einem Betrieb mit Durchschnittssätzen (§ 13a Abs. 6 EStG).')
  for (const e of r.list('timber', p)) {
    const name = e.name || 'Holznutzung'
    if (e.flag('flat') && e.number('hectares') > 50) add('wrong', 'selbstaendig', `${name}: Pauschale Ausgaben gibt es nur bis 50 Hektar Forst (§ 51 EStDV).`)
    if (e.number('calamity') && !e.number('allowedCut') && !simpleCut(e.number('hectares'))) add('tip', 'selbstaendig', `${name}: Ohne Nutzungssatz gilt für alles Schadholz der halbe Steuersatz. Mit ihm sinkt er für die Menge darüber auf ein Viertel (§ 34b Abs. 3 Nr. 2 EStG).`)
  }
}

function holidayHints(e: Entry, year: number, add: Add): void {
  const name = e.name || 'Ferienwohnung'
  const own = (e.text('ownUse') || 'none') !== 'none'
  const days = e.number('daysOwn') + e.number('daysLet') + e.number('daysEmpty')
  if (isHobby(e)) return add('check', 'vermietung', `${name}: Bei einer Prognose mit Verlust zählen weder Einnahmen noch Ausgaben.`)
  const all = 337 + daysInMonth(year, 2)
  if (days && days !== all) add('check', 'vermietung', `${name}: Die Tage ergeben zusammen ${days}, das Jahr hat ${all}.`)
  if (!own && e.number('daysOwn')) add('wrong', 'vermietung', `${name}: Es sind Tage eigener Nutzung eingetragen, die eigene Nutzung ist aber ausgeschlossen.`)
  if (e.text('forecast') === 'positive') return
  if (own) add('check', 'vermietung', `${name}: Mit eigener Nutzung braucht es immer eine Prognose über 30 Jahre, dass Einnahmen die Ausgaben übersteigen (BMF 8.10.2004).`)
  else if (belowUsualDays(e.number('averageDays') || e.number('daysLet'), e.number('usualDays'))) add('check', 'vermietung', `${name}: Die Wohnung ist mindestens 25 % seltener vermietet als ortsüblich. Dann verlangt das Finanzamt eine Prognose über 30 Jahre; maßgebend ist der Durchschnitt von drei bis fünf Jahren (BFH IX R 23/24).`)
}

function residenceHints(r: Reader, persons: Person[], add: Add): void {
  const home = r.one('residence')
  const status = home.text('status')
  if (status === 'request' && !home.flag('certificate')) add('check', 'familie', 'Für den Antrag nach § 1 Abs. 3 EStG fehlt die Bescheinigung der ausländischen Steuerbehörde über die übrigen Einkünfte. Der Vordruck heißt „Bescheinigung EU/EWR“ oder „außerhalb EU/EWR“.')
  if (status === 'request' && !home.has('state')) add('check', 'familie', `Bitte den Wohnsitzstaat wählen. Danach richtet sich, wie viel vom Grundfreibetrag im Vergleich nach § 1 Abs. 3 EStG zählt; bis dahin ${['1', '2', '3'].includes(home.text('quarters')) ? 'gilt der frühere Eintrag zum Preisniveau' : 'zählt er ganz'}.`)
  if (status === 'part' && !home.has('from') && !home.has('until')) add('check', 'familie', 'Bei einem Umzug über die Grenze fehlt der Tag, ab dem oder bis zu dem Sie in Deutschland gewohnt haben.')
  if (status === 'limited' && persons.some((p) => r.list('job', p).some((j) => j.money('gross')))) add('check', 'arbeit', 'Bei beschränkter Steuerpflicht ist die Lohnsteuer in der Regel endgültig. Eine Veranlagung können nur Staatsangehörige aus EU, EWR und der Schweiz mit Wohnsitz dort beantragen (§ 50 Abs. 2 Satz 7, 8 EStG).')
  if (!status && (home.money('foreign') || home.money('foreignSpouse'))) add('check', 'familie', 'Unter „Steuerpflicht“ stehen Einkünfte ohne deutsche Steuer, aber kein Umzug und kein Wohnsitz im Ausland.')
}

/** Only where wages are all there is: with other income the calculation has to show it. */
function mobilityTip(r: Reader, year: number, persons: Person[], add: Add): void {
  const others = persons.some((p) => ['business', 'partnership', 'pension', 'civil', 'farm', 'provisionPay', 'foreignPension'].some((g) => r.list(g, p).some((e) => e.filled))) || r.list('rental').some((e) => e.filled)
  const gross: Cents = sum(persons.flatMap((p) => r.list('job', p)).map((j) => j.money('gross')))
  if (others || !gross || gross - persons.length * estParams(year).employeeLumpSum >= persons.length * tariffFree(year)) return
  for (const p of persons) if (!r.one('mobility', p).flag('claimed') && r.list('commute', p).some((c) => c.number('km') >= 21 && c.number('days'))) add('tip', 'arbeit', 'Das Einkommen liegt unter dem Grundfreibetrag und der Weg zur Arbeit ist länger als 20 km. Die Mobilitätsprämie von 14 % lässt sich beantragen (§ 101 EStG).')
}
