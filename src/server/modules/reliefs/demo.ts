import { addDays, endOfMonth, makeDate, today, year as yearOf } from '../../../core/dates.ts'
import { isWorkday } from '../../../core/tax/deadlines.ts'
import { emptyCertificate, emptyCertificateYear } from '../../../core/tax/reliefs/certificate.ts'
import { drinkLaw } from '../../../core/tax/reliefs/drinks.ts'
import { energyLaw } from '../../../core/tax/reliefs/energy.ts'
import { segmentsOf } from '../../../core/tax/reliefs/research.ts'
import type { Db } from '../../db.ts'
import { getClient } from '../../access.ts'
import { demoClient, demoEnd, demoYear, random } from '../../demo.ts'
import { bookDuty, saveAnswers } from './duties.ts'
import { reportDemo } from './demoReports.ts'
import { saveCertificate } from './certificate.ts'
import { saveDrink } from './drinks.ts'
import { fileClaim, payClaim, saveFacts, saveFirm, savePeriod, saveUse } from './energy.ts'
import { type PersonData, periodsOf, saveCost, saveHours, saveProject, wageProposals } from './research.ts'

const euro = (amount: number) => Math.round(amount * 100)

/** A small software house that develops a forecast, with time sheets of the running year. */
function research(db: Db): void {
  const owner = demoClient(db, 'nordlicht')
  const y = demoYear()
  const forecast = saveProject(db, owner, {
    title: 'Fahrplanprognose für Hafenfähren', number: `${y - 1}-0417-3381`, mode: 'own', start: makeDate(y - 1, 2, 3), end: null, appliedOn: makeDate(y - 1, 1, 14), decidedOn: makeDate(y - 1, 4, 22), certificate: `BSFZ ${y - 1}/3381`, aid: 0,
    note: 'Lernendes Modell für Ankunftszeiten bei Wind und Tide. Offen war, ob die Prognose ohne Radardaten genau genug wird.',
  })
  const berth = saveProject(db, owner, { title: 'Liegeplatzplanung mit unsicheren Ankünften', number: null, mode: 'cooperation', start: makeDate(y, 9, 1), end: makeDate(y + 1, 8, 31), appliedOn: makeDate(y, 11, 12), decidedOn: null, certificate: null, aid: 0, note: null })
  const month = (year: number, n: number) => makeDate(year, n, 1).slice(0, 7)
  saveCertificate(db, owner, berth, {
    ...emptyCertificate(), field: 'Informatik, Künstliche Intelligenz', cooperation: true, use: 'Neues Modul der Hafensoftware, Markteinführung ein Jahr nach dem Ende', keywords: ['Liegeplatzplanung', 'Robuste Optimierung', 'Hafenlogistik'],
    common: 'Ein Planungsverfahren, das Liegeplätze zuteilt, obwohl die Ankunft der Schiffe unsicher ist. Das Institut liefert die Verkehrsdaten, das Unternehmen das Rechenverfahren.',
    goal: 'Übliche Planung rechnet mit einer festen Ankunftszeit und wird bei jeder Verspätung hinfällig. Ziel ist ein Verfahren, das mit Wahrscheinlichkeiten je Ankunft rechnet und trotzdem in unter einer Minute einen gültigen Plan liefert. Unbekannt ist, wie sich die Unsicherheit mehrerer Schiffe gemeinsam abbilden lässt, ohne dass die Rechenzeit explodiert.',
    state: 'Verfügbare Programme planen mit festen Zeiten und Pufferzuschlägen. Ein Verfahren mit gemeinsamen Verteilungen für kleine Häfen ist nicht bekannt.',
    work: 'Aus drei Jahren Ankunftsdaten wird ein Modell der Verspätungen gelernt. Darauf aufbauend wird ein Szenarioverfahren entwickelt, das Pläne gegen viele mögliche Tagesverläufe prüft. Beide Teile werden an einem Hafen ohne Eingriff in den Betrieb erprobt und mit der bisherigen Planung verglichen.',
    risk: 'Die Verspätungen hängen über Wetter und Tide zusammen. Möglicherweise reichen die Daten nicht, um diese Abhängigkeit zu lernen. Dann bleibt der Plan zu vorsichtig und bringt keinen Vorteil. Offen ist auch, ob die Zahl der Szenarien klein genug wird, um in einer Minute zu rechnen.',
    partners: [{ id: 'p1', name: 'Institut für Meeresdaten GmbH', kind: 'Unabhängiges Unternehmen', legalForm: 'GmbH', country: 'DE', address: 'Kaistraße 4, 24114 Kiel' }],
    packages: [{ title: 'Modell der Verspätungen', from: month(y, 9), to: month(y + 1, 2), by: ['own'], months: 5, hours: 0 }, { title: 'Szenarioverfahren', from: month(y + 1, 1), to: month(y + 1, 7), by: ['own'], months: 7, hours: 0 }],
    years: [{ ...emptyCertificateYear(y), pay: euro(23_800), science: 2, technical: 2 }, { ...emptyCertificateYear(y + 1), pay: euro(49_600), science: 3, technical: 5, material: euro(3_200) }],
  })
  const person = (p: Partial<PersonData> & Pick<PersonData, 'name' | 'segment'>): PersonData => ({ kind: 'person', role: 'wages', activity: '', pay: 0, social: 0, weekHours: 40, weekDays: 5, weeks: 52, absent: 0, months: 12, hours: {}, ...p })
  const [now, last] = periodsOf(db, owner)
  if (!now || !last) return
  const before = segmentsOf(last).at(-1)!.from
  saveCost(db, owner, { fiscalEnd: last.end, projectId: null, cost: person({ name: 'Tim Petersen', activity: 'Modellentwicklung', segment: before, pay: euro(51_600), social: euro(10_785.4), absent: 44, hours: { [forecast]: 960 } }) })
  saveCost(db, owner, { fiscalEnd: last.end, projectId: null, cost: person({ name: 'Svea Harms', activity: 'Wissenschaftliche Leitung', segment: before, pay: euro(56_400), absent: 41, hours: { [forecast]: 420 } }) })
  saveCost(db, owner, { fiscalEnd: last.end, projectId: forecast, cost: { kind: 'contract', segment: before, name: 'Institut für Meeresdaten GmbH', address: 'Kaistraße 4, 24114 Kiel', country: 'DE', taxNumber: '', ordered: makeDate(y - 1, 3, 10), fee: euro(18_500) } })

  const segment = segmentsOf(now).at(-1)!
  const next = random(41)
  for (const w of wageProposals(db, owner, now, segment)) {
    const share = w.name.startsWith('Svea') ? 2 : 5
    const id = saveCost(db, owner, { fiscalEnd: now.end, projectId: null, cost: person({ ...w, activity: w.activity || 'Entwicklung', segment: segment.from, absent: w.vacation + w.sick + 9 }) })
    for (let from = segment.from; from <= demoEnd(); from = addDays(endOfMonth(from), 1)) {
      const days = Array.from({ length: Number(endOfMonth(from).slice(8)) }, (_, n) => addDays(from, n))
      const hours = days.map((d) => (d > demoEnd() || !isWorkday(d, 'HH') || next.int(1, 9) === 1 ? 0 : share + next.int(-1, 1)))
      const later = from >= makeDate(y, 9, 1)
      saveHours(db, owner, { personId: id, projectId: forecast, month: from.slice(0, 7), hours })
      if (later && share > 2) saveHours(db, owner, { personId: id, projectId: berth, month: from.slice(0, 7), hours: hours.map((h) => (h ? 2 : 0)) })
    }
  }
}

/** A joinery with its electricity and gas bills: last year is settled, this year is open. */
function energy(db: Db): void {
  const owner = demoClient(db, 'brandt')
  const y = Math.min(demoYear(), energyLaw.years[1]!)
  const use = (year: number, energy: 'strom' | 'erdgas', name: string, quantity: number, note: string | null = null) => saveUse(db, owner, { year, month: null, energy, use: name, quantity, note })
  saveFirm(db, owner, y - 1, 'production')
  use(y - 1, 'strom', 'betrieb', 186_400, 'Jahresrechnung, Zähler Werkstatt')
  use(y - 1, 'strom', 'mobil', 6_200, 'Ladepunkt Hof')
  use(y - 1, 'erdgas', 'heizen', 238_000)
  for (const [relief, paid] of [['9b', euro(3_478)], ['54', euro(78.44)]] as const) {
    fileClaim(db, owner, { year: y - 1, relief, part: 0, date: makeDate(y, 2, 18) }, null)
    payClaim(db, owner, { year: y - 1, relief, part: 0, date: makeDate(y, 4, 9), amount: paid })
  }
  use(y, 'strom', 'betrieb', 171_900, 'Abschläge und Zählerstand')
  use(y, 'strom', 'mobil', 7_400, 'Ladepunkt Hof')
  use(y, 'erdgas', 'heizen', 214_000)
}

/** Public utilities: quarterly refunds for the water works and the electric buses, a power plant on reduced gas. */
function utilities(db: Db): void {
  const id = db.value<number>("SELECT id FROM clients WHERE name = 'Stadtwerke Kocherau GmbH'")
  const y = Math.min(demoYear(), energyLaw.years[1]!) - 1
  if (!id) return
  const owner = getClient(db, id)
  saveFirm(db, owner, y, 'production')
  saveFacts(db, owner, y, 'production', { identifier: owner.vatId ?? '', branch: '40.13 Elektrizitätsverteilung', size: 'medium', fishery: false, primary: false, young: false, covered: false, answers: { insolvency: false, halfLost: false, rescue: false, recovery: false } })
  savePeriod(db, owner, { year: y, relief: '9b', period: 'quarter' })
  savePeriod(db, owner, { year: y, relief: '9c', period: 'quarter' })
  const buses = [['SHA-SW 71E', 1], ['SHA-SW 72E', 1.08]] as const
  for (const [n, pumps] of [171_000, 158_400, 163_900, 176_200].entries()) {
    saveUse(db, owner, { year: y, month: n * 3 + 1, energy: 'strom', use: 'betrieb', quantity: pumps, note: 'Wasserwerk, Pumpen' })
    for (const [plate, factor] of buses) saveUse(db, owner, { year: y, month: n * 3 + 1, energy: 'strom', use: 'oepnv', quantity: 0, note: plate, trip: { km: Math.round(14_200 * factor), lineKm: Math.round(12_900 * factor), total: Math.round((n % 3 ? 16_400 : 18_900) * factor) } })
  }
  for (const [n, diesel] of [6_120, 5_480, 5_310, 6_290].entries()) saveUse(db, owner, { year: y, month: n * 3 + 1, energy: 'diesel', use: 'nahverkehr', quantity: 0, note: 'SHA-SW 64', trip: { km: 15_600, lineKm: 13_900, total: diesel } })
  saveUse(db, owner, { year: y, month: null, energy: 'erdgas', use: 'anlage', quantity: 7_850_000, note: 'Blockheizkraftwerk Freibad und Schule' })
  for (const [part, filed] of [[1, makeDate(y, 4, 22)], [2, makeDate(y, 7, 16)]] as const) {
    fileClaim(db, owner, { year: y, relief: '9b', part, date: filed }, null)
    payClaim(db, owner, { year: y, relief: '9b', part, date: addDays(filed, 40), amount: euro(part === 1 ? 3_170 : 3_168) })
  }
}

/** A café that orders lemonade from Austria: the first quarter with the tax, and the last one in later years. */
function drinks(db: Db): void {
  const owner = demoClient(db, 'linde')
  const y = Math.max(drinkLaw.from, demoYear())
  db.insert('drinkTaxYears', { clientId: owner.id, year: y, buyerMonthly: 1 })
  for (const [n, litres] of [420, 380, 510].entries()) {
    const month = `${y}-0${n + 1}`
    saveDrink(db, owner, { month, way: 'buyer', product: 'Almkräuter-Limonade', sugar: 7.8, litres })
    saveDrink(db, owner, { month, way: 'buyer', product: 'Holundersirup, 1 zu 7 gemischt', sugar: 9.1, litres: litres / 10 })
  }
  saveDrink(db, owner, { month: `${y}-01`, way: 'buyer', product: 'Zitronenwasser ohne Süße', sugar: 1.2, litres: 240 })
}

function dutyChecks(db: Db): void {
  const y = demoYear()
  saveAnswers(db, demoClient(db, 'brandt'), y, { group: 'none', relatedAbroad: false, arrangement: false, foreign: 'none', platform: false, plastic: false, packaging: 'system', packGlass: 0, packPaper: 3.4, packOther: 1.1, ownersReported: true })
  if (makeDate(y + 1, 6, 1) >= today()) bookDuty(db, demoClient(db, 'brandt'), y, 'packaging')
  saveAnswers(db, demoClient(db, 'nordlicht'), y, { group: 'none', platform: true, plastic: false, packaging: 'none', foreign: 'corporation', foreignShare: 12.5, foreignCost: euro(24_000), foreignListed: false })
}

export function reliefDemo(db: Db): void {
  if (db.value('SELECT 1 FROM researchProjects LIMIT 1') || yearOf(today()) < 2025) return
  db.tx(() => {
    research(db)
    energy(db)
    utilities(db)
    drinks(db)
    dutyChecks(db)
    reportDemo(db)
  })
}
