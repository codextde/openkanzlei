import type { Client } from '../../module.ts'
import { hasSpouse } from './est.ts'
import type { Person, Reader } from './forms/types.ts'
import type { ReturnRow } from './store.ts'

export interface Expected {
  key: string
  title: string
}

/** What the client has to bring, from the entries of this year (names carried over from last year count). */
export function expectedDocuments(row: Pick<ReturnRow, 'kind' | 'year'>, client: Client, r: Reader): Expected[] {
  const list: Expected[] = []
  const add = (key: string, title: string) => void list.push({ key, title })
  if (row.kind === 'kst') {
    add('accounts', `Beschluss über die Verwendung des Ergebnisses ${row.year}`)
    add('certificates', `Steuerbescheinigungen der Banken ${row.year}`)
    if (r.list('participation').length) add('participations', `Steuerbescheinigungen zu Beteiligungen ${row.year}`)
    return list
  }
  if (row.kind === 'gewst') {
    if (r.list('municipality').length > 1) add('wages', `Arbeitslöhne je Betriebsstätte ${row.year}`)
    return list
  }
  if (row.kind === 'fest') {
    if (r.form.sheet !== 'sole') for (const p of r.list('partner')) add(`special:${p.id}`, `Eigene Ausgaben für die Beteiligung ${row.year}, ${p.name || 'Beteiligte Person'}`)
    return list
  }
  if (row.kind === 'other') return list

  const persons: Person[] = hasSpouse(r) ? ['A', 'B'] : ['A']
  for (const p of persons) {
    const who = r.one('person', p).text('firstName')
    const from = who ? `, ${who}` : ''
    for (const j of r.list('job', p)) add(`job:${p}:${j.id}`, `Lohnsteuerbescheinigung ${row.year} von ${j.name || 'Arbeitgeber'}${from}`)
    for (const b of r.list('bank', p)) add(`bank:${p}:${b.id}`, `Steuerbescheinigung ${row.year} von ${b.name || 'Bank'}${from}`)
    for (const x of r.list('pension', p)) add(`pension:${p}:${x.id}`, `Rentenbescheid oder Rentenbezugsmitteilung ${row.year}, ${x.name || 'Rente'}${from}`)
    for (const x of r.list('business', p)) if (!x.has('client')) add(`business:${p}:${x.id}`, `Unterlagen zum Betrieb ${x.name}${from}`)
    if (r.one('riester', p).filled || r.suggestions[`riester:${p}`]) add(`riester:${p}`, `Bescheinigung zum Riester-Vertrag ${row.year}${from}`)
    for (const x of r.list('abroad', p)) add(`abroad:${p}:${x.id}`, `Aufstellung der Arbeitstage ${row.year} und Steuerbescheid aus ${x.text('state') || 'dem Ausland'}${from}`)
    for (const x of r.list('border', p)) add(`border:${p}:${x.id}`, `Lohnausweis ${row.year} von ${x.name || 'Arbeitgeber'} mit Bescheinigung der Nichtrückkehrtage${from}`)
    if (r.list('fund', p).length || r.list('fundSale', p).length) add(`funds:${p}`, `Jahresaufstellung ${row.year} des ausländischen Depots mit Kurswerten und Verkäufen${from}`)
    for (const x of r.list('sharedCapital', p)) add(`sharedCapital:${p}:${x.id}`, `Mitteilung über Kapitalerträge und Steuern ${row.year}, ${x.name || 'Beteiligung'}${from}`)
    for (const x of r.list('provisionPay', p)) add(`provisionPay:${p}:${x.id}`, `Leistungsmitteilung ${row.year}, ${x.name || 'Riester oder Betriebsrente'}${from}`)
    for (const x of r.list('foreignPension', p)) add(`foreignPension:${p}:${x.id}`, `Rentenbescheid ${row.year}, ${x.name || 'Rente aus dem Ausland'}${from}`)
    for (const x of r.list('foreignIncome', p)) add(`foreignIncome:${p}:${x.id}`, `Steuerbescheid und Zahlungsbeleg ${row.year} aus ${x.name || 'dem Ausland'}${from}`)
    for (const x of r.list('farm', p)) add(`farm:${p}:${x.id}`, `Flächen am 15. Mai, Tierbestand und Einnahmen, ${x.name || 'Betrieb'}${from}`)
    for (const x of r.list('timber', p)) add(`timber:${p}:${x.id}`, `Schadensmeldung und Holzabrechnungen, ${x.name || 'Forst'}${from}`)
    if (r.list('job', p).length) add(`work:${p}`, `Belege zu Fortbildung, Arbeitsmitteln und Homeoffice-Tagen${from}`)
  }
  for (const c of r.list('child')) add(`child:${c.id}`, `Rechnungen und Überweisungen zur Kinderbetreuung, ${c.name || 'Kind'}`)
  for (const o of r.list('rental')) {
    add(`rental:${o.id}`, `Nebenkostenabrechnung und Rechnungen ${row.year}, ${o.name || 'Objekt'}`)
    add(`loan:${o.id}`, `Zinsbescheinigung ${row.year}, ${o.name || 'Objekt'}`)
    if (o.text('use') === 'holiday') add(`calendar:${o.id}`, `Belegungskalender ${row.year}, ${o.name || 'Ferienwohnung'}`)
  }
  for (const m of r.list('monument')) add(`monument:${m.id}`, `Bescheinigung der Denkmalbehörde und Rechnungen, ${m.name || 'Baudenkmal'}`)
  if (r.one('residence').text('status') === 'request') add('residence', `Bescheinigung der ausländischen Steuerbehörde über die Einkünfte ${row.year}`)
  add('insurance', `Beitragsbescheinigungen der Versicherungen ${row.year}`)
  add('donations', 'Zuwendungsbestätigungen für Spenden')
  add('household', 'Rechnungen von Handwerkern und Haushaltshilfen mit Überweisung')
  add('health', 'Rechnungen über Arzt-, Zahnarzt- und Medikamentenkosten')
  return client.legalForm === 'privat' ? list : list.filter((e) => e.key !== 'health' || r.list('burden').length > 0)
}
