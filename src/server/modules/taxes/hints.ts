import { addMonths, makeDate, year as yearOf } from '../../../core/dates.ts'
import { ageOn } from '../../../core/hr/worktime.ts'
import { type Cents, formatCents, sum } from '../../../core/money.ts'
import { isTaxId } from '../../../core/payroll/checks.ts'
import { estParams, mulDiv } from '../../../core/tax/est.ts'
import { computeGewst } from '../../../core/tax/gewst.ts'
import { computeKst } from '../../../core/tax/kst.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { annexHints } from './annexHints.ts'
import { statusHints } from './bodyTax.ts'
import { fiscalYearsOf, isCorporation } from './books.ts'
import { gewstInput, kstInput, propertyTaxOf, taxPaidCounts, tradeTaxBefore } from './corporate.ts'
import { hasSpouse, isEstYear, taxedSale } from './est.ts'
import type { Outcome } from './figures.ts'
import { type Person, type Reader, splitPath, type Value } from './forms/types.ts'
import { formQuestion, lossNote, originalOf, taxedAs, tradeLoss } from './formChange.ts'
import { familyHints } from './familyHints.ts'
import { laterHints } from './laterHints.ts'
import { limits } from './limits.ts'
import { farmBooks } from './farmBooks.ts'
import { kindLabel, ownIncome } from './incomeKind.ts'
import { ownHints } from './ownHints.ts'
import { rentalResult } from './rental.ts'
import { requestHints } from './requests.ts'
import { isSole, soleHints } from './soleFest.ts'
import { openStatus } from './states.ts'
import { lossAt, type ReturnRow } from './store.ts'

export interface Hint {
  /** wrong: cannot be right. check: unusual. tip: money may be left on the table. */
  level: 'wrong' | 'check' | 'tip'
  text: string
  topic?: string
}
const euro = (cents: Cents) => `${formatCents(cents).replace(/,00$/, '')}\u00a0€`

/** Plain-language checks of one return. */
export function hintsFor(db: Db, row: Pick<ReturnRow, 'kind' | 'year' | 'form'>, client: Client, reader: Reader, previous: Record<string, Value> | null, outcome: Outcome | null): Hint[] {
  const list: Hint[] = []
  const add = (level: Hint['level'], topic: string, text: string) => void list.push({ level, topic, text })
  if (row.kind === 'est') {
    estHints(reader, row.year, add)
    ownHints(db, client, row.year, reader, hasSpouse(reader) ? ['A', 'B'] : ['A'], add)
    laterHints(db, client, row.year, reader, hasSpouse(reader) ? ['A', 'B'] : ['A'], add)
    if (reader.one('residence').text('status') !== 'limited') familyHints(reader, row.year, hasSpouse(reader), previous, add)
  } else if (row.kind === 'fest') festHints(db, client, row.year, reader, add)
  else if (row.kind === 'kst') kstHints(db, reader, client, row.year, add)
  else if (row.kind === 'gewst') gewstHints(db, reader, client, row.year, add)
  else if (row.form) requestHints(db, client, row, reader, outcome, add)
  for (const text of outcome?.warnings ?? []) list.push(text.startsWith(openStatus) ? { level: 'wrong', topic: row.kind === 'kst' ? 'ergebnis' : 'gewinn', text } : { level: 'check', text })
  if (previous) comparisons(reader, previous, add)
  return list
}
type Add = (level: Hint['level'], topic: string, text: string) => void

function festHints(db: Db, client: Client, year: number, r: Reader, add: Add): void {
  if (isSole(client)) return soleHints(db, client, year, r, add)
  const own = ownIncome(db, client)
  const stands = r.one('result').text('kind')
  if (own && stands && stands !== own.kind) add('wrong', 'gewinn', `Die Einkünfte der Gesellschaft sind ${kindLabel(own.kind)} (${own.source}). Hier steht eine andere Art. Festlegen lässt sie sich unter „Steuererklärungen“ für jedes Jahr.`)
  if (own?.kind === 'farm') for (const text of farmBooks(db, client, year)?.hints ?? []) add('check', 'gewinn', text)
  if (r.one('result').money('saleGain')) add('check', 'gewinn', 'Im Gewinn steckt ein Veräußerungsgewinn (§ 14 EStG). In der Einkommensteuer der Beteiligten gibt es dafür Freibetrag und ermäßigten Steuersatz; dort bitte den Anteil unter „Land- und Forstwirtschaft“ als Verkauf eintragen und beim Anteil abziehen.')
}

/** A lasting source of income or cost that was there last year and is empty now. */
function comparisons(r: Reader, previous: Record<string, Value>, add: Add): void {
  for (const topic of r.form.topics) {
    const missing: string[] = []
    for (const group of topic.groups) {
      for (const field of group.fields) {
        if (field.type !== 'money' || field.keep || field.info) continue
        for (const [path, value] of Object.entries(previous)) {
          const at = splitPath(path)
          if (at.group !== group.id || at.field !== field.id || Math.abs(Number(value)) < 5_000) continue
          const entry = r.list(group.id, at.person ?? undefined).find((e) => e.id === at.item)
          if (entry && !entry.has(field.id)) missing.push(`${group.list ? `${entry.name || group.list}, ` : ''}${field.label}`)
        }
      }
    }
    if (missing.length) add('check', topic.id, `Im Vorjahr ausgefüllt, jetzt leer: ${missing.slice(0, 4).join('; ')}${missing.length > 4 ? ` und ${missing.length - 4} weitere` : ''}.`)
  }
}

function estHints(r: Reader, year: number, add: Add): void {
  const spouse = hasSpouse(r)
  const persons: Person[] = spouse ? ['A', 'B'] : ['A']
  const end = makeDate(year, 12, 31)
  // § 50 Abs. 1 Satz 4 EStG: § 10, § 32 and § 35a do not apply, donations (§ 10b) still do.
  const limited = r.one('residence').text('status') === 'limited'
  for (const p of persons) {
    const master = r.one('person', p)
    const who = master.text('firstName') || 'Person'
    if (!master.has('birthDate')) add('check', 'familie', `${who}: Das Geburtsdatum fehlt. Davon hängt der Altersentlastungsbetrag ab.`)
    if (!isTaxId(master.text('taxId'))) add('check', 'familie', master.has('taxId') ? `${who}: Die Identifikationsnummer stimmt nicht, bitte mit der Lohnsteuerbescheinigung vergleichen.` : `${who}: Die Identifikationsnummer fehlt.`)
    const religion = master.text('religion')
    for (const job of r.list('job', p)) {
      const gross = job.money('gross')
      if (gross > 2_000_000 && !job.money('wageTax')) add('check', 'arbeit', `${job.name}: ${euro(gross)} Lohn, aber keine Lohnsteuer eingetragen.`)
      if (job.money('wageTax') > gross / 2) add('wrong', 'arbeit', `${job.name}: Die Lohnsteuer ist höher als die Hälfte des Lohns.`)
      if (gross > 1_000_000 && !job.money('health')) add('check', 'arbeit', `${job.name}: Beiträge zur Krankenversicherung fehlen (Nr. 25 der Bescheinigung).`)
      if (job.money('church') && religion !== 'ev' && religion !== 'rk') add('check', 'familie', `${who}: Es wurde Kirchensteuer einbehalten, eingetragen ist aber keine Kirche.`)
    }
    const days = sum(r.list('commute', p).map((c) => c.number('days')))
    const homeOffice = r.one('costs', p).number('homeOffice')
    if (days > 230) add('check', 'arbeit', `${who}: ${days} Fahrten zur Arbeit. Bei einer Fünftagewoche erkennt das Finanzamt meist höchstens 230 an.`)
    else if (days + homeOffice > 230) add('check', 'arbeit', `${who}: Fahrten und Homeoffice ergeben zusammen ${days + homeOffice} Tage. Beides am selben Tag geht nur ohne eigenen Arbeitsplatz im Betrieb.`)
    if (homeOffice > 210) add('check', 'arbeit', `${who}: Für Homeoffice zählen höchstens 210 Tage.`)
    if (r.one('costs', p).money('room') && homeOffice) add('wrong', 'arbeit', `${who}: Arbeitszimmer und Tagespauschale schließen sich aus. Gerechnet wird mit dem Arbeitszimmer.`)
    for (const c of r.list('commute', p)) {
      if (c.number('km') > 120) add('check', 'arbeit', `${who}: ${c.number('km')} km einfacher Weg zur Arbeit. Bitte die Angabe prüfen.`)
      if (c.number('days') && !c.number('km') && !c.money('tickets')) add('wrong', 'arbeit', `${who}: Die Entfernung zur Arbeit fehlt.`)
    }
    for (const x of r.list('pension', p)) if ((x.text('kind') || 'statutory') === 'statutory' && x.has('start') && yearOf(x.date('start')!) < year - 1 && !x.has('taxFree')) add('check', 'rente', `${x.name}: Der festgeschriebene steuerfreie Teil fehlt. Er steht im Bescheid des Vorjahres.`)
    for (const s of r.list('sale', p)) {
      const property = s.text('kind') === 'property'
      if (!taxedSale(s.date('bought'), s.date('sold'), property)) add('tip', 'sonstiges', `${s.name}: Zwischen Kauf und Verkauf liegen mehr als ${property ? 'zehn Jahre' : 'ein Jahr'}. Der Gewinn ist steuerfrei und zählt nicht mit.`)
    }
    if (!limited && r.one('insurance', p).money('basic') === 0 && r.list('business', p).some((b) => b.money('profit') > 8_000_000)) add('tip', 'vorsorge', `${who}: Kein Beitrag zu einer Basisrente. Bei diesem Gewinn mindert er die Steuer deutlich.`)
  }

  const banks = persons.flatMap((p) => r.list('bank', p))
  const allowance = spouse ? 200_000 : 100_000
  const used = sum(banks.map((b) => b.money('allowance')))
  const withheld = sum(banks.map((b) => b.money('tax')))
  if (withheld && used < allowance) add('tip', 'kapital', `Vom Sparer-Pauschbetrag sind bei den Banken nur ${euro(used)} von ${euro(allowance)} genutzt. Der Rest wird hier angerechnet; für die Zukunft die Freistellungsaufträge anders verteilen.`)

  for (const c of limited ? [] : r.list('child')) {
    if (c.has('birthDate') && ageOn(c.date('birthDate')!, makeDate(year, 1, 1)) >= 18 && !c.number('training') && !c.number('degree')) add('check', 'familie', `${c.name} ist volljährig. Kindergeld und Freibetrag gibt es nur mit Ausbildung, Studium oder Freiwilligendienst.`)
    if (c.has('birthDate') && c.date('birthDate')! > end) add('wrong', 'familie', `${c.name} ist nach dem Ende des Jahres geboren.`)
    if (c.money('childcare') && c.has('birthDate') && ageOn(c.date('birthDate')!, makeDate(year, 1, 1)) >= 14) add('wrong', 'familie', `${c.name}: Kinderbetreuung zählt nur bis zum 14. Geburtstag.`)
  }

  for (const o of r.list('rental')) {
    const { ratio, income, expenses } = rentalResult(o)
    const name = o.name || 'Objekt'
    if (ratio !== null && ratio < 0.5) add('check', 'vermietung', `${name}: Die Miete liegt unter der Hälfte der ortsüblichen Miete. Die Ausgaben zählen nur zu ${Math.round(ratio * 100)} % (§ 21 Abs. 2 EStG).`)
    else if (ratio !== null && ratio < 0.66) add('check', 'vermietung', `${name}: Die Miete liegt bei ${Math.round(ratio * 100)} % der ortsüblichen Miete. Unter 66 % verlangt das Finanzamt eine Prognose, dass sich die Vermietung auf Dauer rechnet.`)
    if (o.has('bought') && o.money('repairs') > o.money('cost') * limits.earlyRepairs && o.money('cost') && makeDate(year, 1, 1) <= addMonths(o.date('bought')!, 36)) add('check', 'vermietung', `${name}: Reparaturen über 15 % der Gebäudekosten in den ersten drei Jahren werden abgeschrieben und nicht sofort abgezogen (§ 6 Abs. 1 Nr. 1a EStG). Die Grenze gilt für den Betrag ohne Umsatzsteuer.`)
    if (o.money('cost') && !o.has('bought')) add('check', 'vermietung', `${name}: Das Kaufdatum fehlt, deshalb gibt es keine Abschreibung.`)
    if (income && expenses > income * 3) add('check', 'vermietung', `${name}: Die Ausgaben sind mehr als dreimal so hoch wie die Miete. Bitte Unterlagen bereithalten.`)
  }
  const special = r.one('special')
  if (r.list('donation').some((d) => d.money('amount') > limits.donationReceipt)) add('check', 'sonderausgaben', 'Für Spenden über 300 € braucht es eine Zuwendungsbestätigung. Darunter reicht der Kontoauszug.')
  const churchWithheld = sum(persons.flatMap((p) => r.list('job', p)).map((j) => j.money('church')))
  if (!limited && churchWithheld && !special.has('churchPaid')) add('tip', 'sonderausgaben', `Gezahlte Kirchensteuer fehlt unter Sonderausgaben. Allein laut Lohnsteuerbescheinigung sind es ${euro(churchWithheld)}.`)
  const household = limited ? [] : r.list('household')
  const craftsmen = sum(household.filter((h) => (h.text('kind') || 'craftsmen') === 'craftsmen').map((h) => h.money('labour')))
  const rule = isEstYear(year) ? estParams(year).craftsmen : null
  const most = rule ? mulDiv(rule.max, 100, rule.percent) : Infinity
  if (craftsmen > most) add('check', 'haushalt', `Handwerkerlohn zählt bis ${euro(most)} im Jahr. ${euro(craftsmen - most)} bleiben ohne Wirkung; Rechnungen lassen sich mit einer Anzahlung auf zwei Jahre verteilen.`)
  for (const h of household) if (h.money('total') && h.money('labour') >= h.money('total') && (h.text('kind') || 'craftsmen') === 'craftsmen') add('check', 'haushalt', `${h.name}: Der Lohnanteil ist so hoch wie die ganze Rechnung. Material zählt nicht.`)
  annexHints(r, year, persons, isEstYear(year), add)
}

function kstHints(db: Db, r: Reader, client: Client, year: number, add: Add): void {
  const asked = formQuestion(db, client)
  if (asked) add('wrong', 'ergebnis', asked)
  if (fiscalYearsOf(db, client.id, year - 1).length && !isCorporation(taxedAs(db, originalOf(client), year - 1))) add('check', 'einlagekonto', `Das erste Jahr mit Körperschaftsteuer. Verluste und Zinsvorträge aus der Zeit davor gehen nicht über. Was zum 31.12.${year - 1} als Eigenkapital in der Steuerbilanz steht, gehört nach einer Option auf das Einlagekonto (§ 1a Abs. 2 Satz 4 KStG), nach einer Einbringung oder einem Formwechsel der Teil über dem Nennkapital. Bitte als Anfangsbestand eintragen.`)
  const input = kstInput(r, year)
  const exempt = Boolean(input.exempt)
  statusHints(db, client, r, year, computeKst(input).totalIncome, add)
  const loss = r.one('loss')
  if (loss.flag('acquired') && !loss.has('changedOn') && !loss.has('untilChange')) add('check', 'verluste', 'Der Tag des Erwerbs fehlt. Bis dahin zählt der Verlustvortrag noch gegen den Gewinn, und ein Verlust dieser Monate geht mit unter (§ 8c KStG).')
  const income = r.one('result').money('profit')
  // A subsidiary that transfers everything is left with a result of zero.
  const [control, result] = [r.one('control'), r.one('result')]
  if (!result.has('profit') && !control.money('transferred') && !control.money('absorbed')) add('check', 'ergebnis', `Für ${year} gibt es noch kein Ergebnis in der Buchführung.`)
  if (!r.one('taxes').has('tradeTax') && income > 0 && !exempt) add('check', 'ergebnis', 'Es ist noch keine Gewerbesteuer als Aufwand gebucht. Sobald die Rückstellung im Abschluss steht, ändert sich das Ergebnis, das Einkommen bleibt gleich.')
  for (const p of r.list('participation')) if (p.money('amount') && !p.has('share') && (p.text('kind') || 'dividend') === 'dividend') add('check', 'steuerfrei', `${p.name || 'Beteiligung'}: Die Beteiligungsquote fehlt. Ohne sie wird die Dividende voll besteuert.`)
  const open = r.one('shares').money('smallDividend')
  if (open) add('check', 'steuerfrei', `Dividenden über ${euro(open)} werden voll besteuert, weil die Beteiligungsquote fehlt. Ab 10 % am 1. Januar sind sie zu 95 % steuerfrei; dann bitte unter „Beteiligungen“ eintragen (§ 8b Abs. 4 KStG).`)
  const planned = r.one('exempt').money('investment')
  // § 7g Abs. 1 Satz 2 Nr. 1 Buchst. b EStG: the profit without the deduction and what is added back from earlier ones.
  const profit = computeKst(input).incomeBeforeDonations + planned - r.one('exempt').money('investmentBack')
  if (planned > limits.investmentDeduction) add('wrong', 'steuerfrei', 'Der Investitionsabzugsbetrag ist auf 200.000 € begrenzt.')
  if (planned && profit > limits.investmentProfit) add('wrong', 'steuerfrei', `Der Gewinn liegt mit ${euro(profit)} über 200.000 €. Ein Investitionsabzugsbetrag ist dann nicht möglich (§ 7g Abs. 1 EStG).`)
  if (!planned && profit > 0 && profit <= limits.investmentProfit) add('tip', 'steuerfrei', `Der Gewinn liegt unter 200.000 €. Die Hälfte des Preises geplanter Maschinen, Fahrzeuge oder Computer lässt sich schon jetzt abziehen, höchstens 200.000 € (§ 7g Abs. 1 EStG).`)
  const c = r.one('contribution')
  if (c.money('paidOut') && !c.has('equity')) add('check', 'einlagekonto', 'Für die Ausschüttung fehlt das Eigenkapital des Vorjahres. Davon hängt ab, ob sie aus dem Einlagekonto kommt.')
}

function gewstHints(db: Db, r: Reader, client: Client, year: number, add: Add): void {
  const asked = formQuestion(db, client)
  if (asked) add('wrong', 'gewinn', asked)
  const taxed = taxedAs(db, client, year)
  const change = tradeLoss(db, taxed, year)
  const note = change.note && lossNote(lossAt(db, client.id, 'gewst', year - 1)?.amount ?? tradeTaxBefore(db, taxed, year)?.lossForward ?? 0, change, year)
  if (note) add(change.ask && !r.one('loss').has(change.part === null ? 'forward' : 'share') ? 'wrong' : 'check', 'verluste', `${note}${change.ask ? ` Bitte ${change.part === null ? 'den Verlust, der bleibt,' : 'den Anteil des früheren Inhabers'} eintragen.` : ' Bitte mit der Verlustfeststellung vergleichen.'}`)
  const places = r.list('municipality')
  const association = r.one('profit').flag('association')
  const own = ownIncome(db, client)
  if (own && own.kind !== 'trade') return add('wrong', 'gewinn', `Die Einkünfte sind ${kindLabel(own.kind)} (${own.source}). Darauf gibt es keine Gewerbesteuer (§ 2 Abs. 1 GewStG, § 15 Abs. 2 EStG). Diese Erklärung entfällt; ihre Zahlen zählen in der Einkommensteuer nicht mit.`)
  if (association && !r.one('loss').money('forward') && computeGewst(gewstInput(r, client, year)).tradeIncome <= limits.associationReturn) add('tip', 'gewinn', 'Bis 5.000 € Gewerbeertrag des steuerpflichtigen Geschäftsbetriebs ist keine Erklärung nötig, außer das Finanzamt verlangt sie (§ 25 Abs. 1 Nr. 3 bis 7 GewStDV).')
  else if (!places.length && !client.tradeTaxRate) add('wrong', 'gemeinden', 'Der Hebesatz fehlt. Er steht in den Stammdaten des Mandanten oder hier bei den Gemeinden.')
  if (places.length > 1 && places.every((p) => !p.money('wages'))) add('check', 'gemeinden', 'Für die Zerlegung fehlen die Arbeitslöhne je Gemeinde. Verteilt wird zu gleichen Teilen.')
  const property = r.one('reductions')
  if (year < taxPaidCounts && !property.money('property') && !property.money('extendedProperty') && propertyTaxOf(db, client, year)) add('check', 'kuerzungen', `Es ist Grundsteuer gebucht. Bis ${taxPaidCounts - 1} mindert sie den Gewerbeertrag nicht selbst, sondern 1,2 % vom erhöhten Einheitswert der Grundstücke. Bitte den Einheitswert vom letzten Bescheid eintragen (§ 9 Nr. 1 Satz 1, § 36 Abs. 4b GewStG).`)
  if (property.money('property') && property.money('extendedProperty')) add('wrong', 'kuerzungen', 'Grundsteuer und erweiterte Kürzung gehen nicht zusammen.')
}
