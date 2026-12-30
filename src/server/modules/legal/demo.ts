import { addDays, addMonths, today, weekday } from '../../../core/dates.ts'
import type { CostRiskInput } from '../../../core/legal/costs.ts'
import { encodeWav, speechRate } from '../../../core/legal/wav.ts'
import { periodRule } from '../../../core/legal/periods.ts'
import type { RvgInput } from '../../../core/fees/rvg.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoIban, demoYear } from '../../demo.ts'
import { renderLetter } from '../practice/letters.ts'
import { setDeadline } from '../practice/service.ts'
import { addTime, ensureActivities } from '../practice/times.ts'
import { setSetting } from '../system/settings.ts'
import type { MatterRow } from './base.ts'
import { addClaim } from './claims.ts'
import { bookPeriod, periodsFor } from './dates.ts'
import { demoAccount } from './demoAccount.ts'
import { demoLibrary, demoOwnLibrary } from './demoLibrary.ts'
import { demoMessages, summons } from './demoMessages.ts'
import { addDictation } from './dictation.ts'
import { fileInto } from './files.ts'
import { addMatter, addNote } from './matters.ts'

const textBlocks: [title: string, area: string | null, text: string][] = [
  ['Fristsetzung mit Klageandrohung', 'civil', 'Zur Zahlung von {{forderung}} haben wir uns eine Frist bis zum {{frist}} notiert. Geht der Betrag bis dahin nicht ein, werden wir unserer Mandantschaft raten, Klage zu erheben. Die Kosten dafür hätten Sie zu tragen.'],
  ['Hinweis zu Kosten im Arbeitsrecht', 'labour', 'Bitte beachten Sie: Im Urteilsverfahren des ersten Rechtszugs vor dem Arbeitsgericht trägt jede Seite die Kosten ihres Anwalts selbst, auch wenn sie gewinnt (§ 12a Abs. 1 ArbGG).'],
  ['Unterlagen anfordern', null, 'Für {{sache}} ({{akte}}) fehlen uns noch: [Unterlagen]. Bitte schicken Sie uns diese bis zum {{frist}}.'],
]
/** Two soft tones instead of a voice. */
const tones = () => encodeWav(Float32Array.from({ length: 4 * speechRate }, (_, n) => Math.sin((n / speechRate) * 2 * Math.PI * (n < 2 * speechRate ? 440 : 330)) * 0.12 * Math.exp(-(n % (2 * speechRate)) / speechRate)))

/** Notices of the Bundesfinanzhof of 7 May 2026, as they stood in its public feed. */
const notices: [docNo: string, fileNumber: string, title: string][] = [
  ['STRE202610084', 'III R 18/25', 'Betriebsausgabenabzug für Fahrten zwischen Wohnung und Betriebsstätte - Anforderungen an eine Betriebsstätte gemäß § 4 Abs. 5 Satz 1 Nr. 6 des Einkommensteuergesetzes'],
  ['STRE202610085', 'III R 28/24', 'Zur gewerbesteuerlichen Hinzurechnung von Hotelzimmermieten bei einem Veranstalter für Konferenzen, Events und Reisen'],
  ['STRE202610087', 'IV R 29/23', 'Obligatorische Festsetzung des Verspätungszuschlags für nicht fristgemäß abgegebene Gewinnfeststellungserklärung - keine Berücksichtigung von Vorauszahlungen'],
  ['STRE202610088', 'V R 7/24', 'Vollverzinsung nach § 233a AO und Unionsrecht'],
]

const workday = (day: string) => addDays(day, weekday(day) > 5 ? 8 - weekday(day) : 0)

/** Three matters of the demo firm: a claim, a dismissal, an appeal. */
export async function demo(db: Db): Promise<void> {
  const userId = db.value<number>("SELECT id FROM users WHERE kind = 'staff' ORDER BY id")
  const now = today()
  const y = demoYear()
  setSetting(db, 'legal', { enabled: true, pattern: 'NNNN/YY', iban: demoIban('62250030', 7654321), bank: 'Sparkasse Schwäbisch Hall, Anderkonto', moneyDays: 14 })
  const matterRow = (id: number) => db.one<MatterRow>('SELECT * FROM legalMatters WHERE id = ?', [id])!
  const fee = (matterId: number, title: string, kind: 'rvg' | 'risk', input: RvgInput | CostRiskInput) => db.insert('legalFees', { matterId, title, kind, input: JSON.stringify(input), createdAt: new Date().toISOString(), createdBy: userId })
  const period = (matterId: number, key: string, event: string) => periodsFor(periodRule(key)!, event, 'BW').forEach((p) => bookPeriod(db, matterRow(matterId), p, userId, userId))
  const courtDate = (matterId: number, title: string, due: string) => setDeadline(db, { clientId: matterRow(matterId).clientId, kind: 'court', title: `${title}, ${matterRow(matterId).number} ${matterRow(matterId).title}`, due, strict: true, ref: `legal:${matterId}:${crypto.randomUUID()}`, userId })
  const hearing = (matterId: number, at: string, kind: string, place: string, note: string | null = null) => db.insert('legalHearings', { matterId, at, kind, place, note, userId })
  const letter = await renderLetter(db, { to: { name: 'Möbelhaus Winkler e.K.', street: 'Marktstraße 14', zip: '74613', city: 'Öhringen' }, subject: 'Zahlungsaufforderung', facts: [['Unser Zeichen', `0001/${String(y).slice(2)}`]], body: 'Sehr geehrte Damen und Herren,\n\nwir vertreten die Tischlerei Brandt GmbH. Bitte zahlen Sie den offenen Betrag aus der Rechnung über den Ladenausbau binnen zwei Wochen.' })

  const paper = await summons()

  db.tx(() => {
    ensureActivities(db)
    for (const [docNo, fileNumber, title] of notices) db.insert('rulings', { docNo, fileNumber, title, court: 'BFH', panel: '', published: '2026-05-07', kind: '', ecli: '', norms: '', headnote: '', text: '', url: `https://www.bundesfinanzhof.de/de/entscheidung/entscheidungen-online/detail/${docNo}/`, loadedAt: new Date().toISOString() })
    demoLibrary(db, userId)
    demoOwnLibrary(db, userId)
    const brandt = demoClient(db, 'brandt')
    const linde = demoClient(db, 'linde')
    const kern = demoClient(db, 'kern')
    const time = (matterId: number, clientId: number, date: string, minutes: number, text: string) => {
      if (userId) db.insert('legalTimes', { timeId: addTime(db, userId, { date, minutes, clientId, activity: 'BER', text: `${matterRow(matterId).number}: ${text}`, billable: true }), matterId })
    }

    const claimDay = `${y}-04-20`
    const first = addMatter(db, { clientId: brandt.id, title: 'Werklohn Ladenausbau Winkler', area: 'civil', side: 'claimant', value: 18_640_00, court: 'Landgericht Heilbronn', courtRef: `4 O 217/${String(y).slice(2)}`, opened: `${y}-06-08`, userId, summary: 'Ladenausbau im Frühjahr abgenommen, Schlussrechnung offen. Der Gegner rügt Mängel an zwei Regalen, hat aber keine Frist gesetzt.' }, [
      { role: 'opponent', name: 'Möbelhaus Winkler e.K.', represented: 'Bernd Winkler', street: 'Marktstraße 14', zip: '74613', city: 'Öhringen', email: 'info@moebel-winkler.example' }, { role: 'opponentLawyer', name: 'Rechtsanwältin Petra Sonntag', street: 'Allee 5', zip: '74072', city: 'Heilbronn', ref: '311/26 S' }, { role: 'witness', name: 'Karl Dorn', city: 'Schwäbisch Hall', note: 'Geselle, war bei der Abnahme dabei' },
    ], userId)
    const debtorId = db.value<number>("SELECT id FROM legalParties WHERE matterId = ? AND role = 'opponent'", [first])
    courtDate(first, 'Erwiderung auf die Klageerwiderung', workday(addDays(now, 17)))
    hearing(first, `${workday(addMonths(now, 1))}T10:30`, 'settlement', 'Landgericht Heilbronn, Saal 104', 'Persönliches Erscheinen von Jonas Brandt ist angeordnet.')
    addClaim(db, matterRow(first), {
      title: 'Schlussrechnung Ladenausbau', debtorId, reason: `Rechnung ${y}-087 vom 20.03.${y}`, catalogue: 44, limitationFrom: `${y}-03-20`,
      entries: [{ date: `${y}-03-20`, kind: 'principal', text: `Rechnung ${y}-087, Ladenausbau`, amount: 18_640_00, interest: 'business', interestFrom: claimDay }, { date: claimDay, kind: 'cost', text: 'Verzugspauschale, § 288 Abs. 5 BGB', amount: 40_00 }, { date: `${y}-07-02`, kind: 'cost', text: 'Handelsregisterauszug', amount: 4_50 }, { date: `${y}-09-15`, kind: 'payment', text: 'Teilzahlung', amount: 4_000_00 }, { date: addDays(now, -20), kind: 'payment', text: 'Weitere Teilzahlung', amount: 1_200_00 }],
    }, userId)
    addClaim(db, matterRow(first), {
      title: 'Reparatur Empfangstresen', debtorId, reason: `Rechnung ${y - 1}-012 vom 14.01.${y - 1}`, catalogue: 26, limitation: 'titled', limitationFrom: `${y - 1}-06-24`, titleKind: 'enforcementOrder', titleDate: `${y - 1}-06-05`, titleRef: `${String(y - 1).slice(2)}-0419277-0-3`, titleCourt: 'Amtsgericht Stuttgart',
      plan: { first: `${y}-08-15`, monthly: 250_00 },
      entries: [{ date: `${y - 1}-01-14`, kind: 'principal', text: `Rechnung ${y - 1}-012, Reparatur`, amount: 2_380_00, interest: 'business', interestFrom: `${y - 1}-02-14` }, { date: `${y - 1}-06-05`, kind: 'cost', text: 'Kosten des Mahnverfahrens', amount: 262_50, costKind: 'order' }, ...['08', '09', '10', '11'].map((m) => ({ date: `${y}-${m}-15`, kind: 'payment' as const, text: 'Rate', amount: 250_00 }))],
    }, userId)
    fee(first, 'Kosten erster Instanz', 'rvg', { value: 18_640_00, vatPercent: 19, positions: [{ no: 2300, rate: 1.3 }, { no: 7002 }, { no: 3100 }, { no: 3104 }] })
    fee(first, 'Kostenrisiko bis zum BGH', 'risk', { value: 18_640_00, preCourt: 1.3, settlement: false, vatOwn: 0, vatOther: 19, clients: 1, opponents: 1, evidence: 2_500_00, labour: false })
    for (const [date, direction, amount, party, purpose] of [[`${y}-09-15`, 'in', 4_000_00, 'Möbelhaus Winkler e.K.', 'Teilzahlung auf die Schlussrechnung'], [`${y}-09-17`, 'out', 4_000_00, brandt.name, 'Weiterleitung'], [addDays(now, -20), 'in', 1_200_00, 'Möbelhaus Winkler e.K.', 'Weitere Teilzahlung']] as const) db.insert('legalMoney', { matterId: first, date, direction, amount, party, purpose, createdAt: new Date().toISOString(), createdBy: userId })
    fileInto(db, matterRow(first), { name: 'Zahlungsaufforderung Winkler.pdf', bytes: letter, title: 'Zahlungsaufforderung an Möbelhaus Winkler', userId })
    for (const [title, area, text] of textBlocks) db.insert('legalTextBlocks', { title, area, text, changedAt: new Date().toISOString(), changedBy: userId })
    const dictation = addDictation(db, matterRow(first), { title: 'Nachlass anbieten (Beispiel mit Signalton)', bytes: tones(), userId: db.value<number>("SELECT id FROM users WHERE name = 'Clara Neumann'"), due: workday(addDays(now, 1)), by: userId })
    db.update('legalDictations', dictation, { text: 'Sehr geehrte Frau Kollegin,\n\nunsere Mandantschaft bietet ohne Anerkennung einer Rechtspflicht einen Nachlass von 500 € auf die Schlussrechnung an, wenn der Rest bis [Datum] auf unserem Anderkonto eingeht.' })
    if (userId) demoMessages(db, matterRow(first), paper, userId)
    addNote(db, first, 'call', 'Herr Brandt will keine Klage gegen die Regale ausfechten und würde einem Nachlass von 500 € zustimmen.', userId, `${addDays(now, -9)}T09:20:00.000Z`)
    time(first, brandt.id, addDays(now, -9), 25, 'Telefonat mit dem Mandanten')
    time(first, brandt.id, addDays(now, -6), 90, 'Klageerwiderung geprüft')

    const second = addMatter(db, { clientId: linde.id, title: 'Kündigungsschutzklage Seidel', area: 'labour', side: 'defendant', value: 7_200_00, court: 'Arbeitsgericht Heilbronn', courtRef: `2 Ca 388/${String(y).slice(2)}`, opened: addDays(now, -25), userId, insurer: 'Schwaben Rechtsschutz AG', insurerNumber: 'RS 4471-902', cover: 'granted', summary: 'Aushilfe klagt gegen die Kündigung zum Jahresende. Ziel ist ein Vergleich mit einer Abfindung bis 1.200 €.' }, [
      { role: 'opponent', name: 'Mira Seidel', street: 'Haller Weg 9', zip: '74564', city: 'Crailsheim' }, { role: 'opponentLawyer', name: 'Rechtsanwalt Oskar Thiel', city: 'Crailsheim' }, { role: 'insurer', name: 'Schwaben Rechtsschutz AG', street: 'Königstraße 80', zip: '70173', city: 'Stuttgart', ref: 'RS 4471-902' },
    ], userId)
    hearing(second, `${workday(addDays(now, 16))}T09:15`, 'settlement', 'Arbeitsgericht Heilbronn, Kammer Crailsheim', 'Vergleich bis 1.200 € ist freigegeben.')
    courtDate(second, 'Stellungnahme zur Klage', workday(addDays(now, 9)))
    fee(second, 'Vorschuss Rechtsschutz', 'rvg', { value: 7_200_00, vatPercent: 19, positions: [{ no: 3100 }, { no: 3104 }, { no: 1003 }, { no: 7002 }] })
    addNote(db, second, 'received', 'Deckungszusage der Rechtsschutzversicherung, Selbstbeteiligung 150 €.', userId, `${addDays(now, -14)}T08:05:00.000Z`)
    time(second, linde.id, addDays(now, -15), 45, 'Klage gelesen, Erwiderung entworfen')

    const third = addMatter(db, { clientId: kern.id, title: 'Klage gegen Einkommensteuerbescheid', area: 'tax', side: 'claimant', value: 4_380_00, court: 'Finanzgericht Baden-Württemberg', courtRef: `6 K 1140/${String(y).slice(2)}`, opened: addDays(now, -40), userId, summary: 'Streit über die Aufteilung von Erhaltungsaufwand am Mehrfamilienhaus.' }, [{ role: 'opponent', name: 'Finanzamt Schwäbisch Hall', street: 'Bahnhofstraße 25', zip: '74523', city: 'Schwäbisch Hall' }], userId)
    period(third, 'revisionFgo', workday(addDays(now, -8)))
    addNote(db, third, 'note', 'Urteil zugestellt. Revision ist zugelassen; mit den Mandanten bis Mitte des Monats klären, ob sie weitergehen.', userId, `${addDays(now, -8)}T14:40:00.000Z`)
    fee(third, 'Kosten der Revision', 'rvg', { value: 4_380_00, clients: 2, vatPercent: 19, positions: [{ no: 3206 }, { no: 3210 }, { no: 7002 }] })
    demoAccount(db, userId)
  })
}
