import { addDays, addMonths, makeDate } from '../../../core/dates.ts'
import { riskFactors, safeguards } from '../../../core/practice/gwg.ts'
import { type OfferLine, offerTotals } from '../../../core/practice/offer.ts'
import { emptyFilter } from '../../../core/practice/mailing.ts'
import { demandDue } from '../../../core/practice/quota.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import { mimeMessage } from '../../mail.ts'
import type { Client } from '../../module.ts'
import { mailHead } from '../documents/mime.ts'
import { setSetting } from '../system/settings.ts'
import { addEngagement } from './engagements.ts'
import { addCase } from './gwg.ts'
import type { EngagementKind, qualificationKinds, trainingKinds } from './kinds.ts'
import { addInspection, closeInspection, type InspectionRow } from './inspection.ts'
import { enter, fileMail } from './mails.ts'
import { addStandards } from './manual.ts'
import { addNote, type NoteRow } from './notes.ts'
import { offerTexts } from './offers.ts'
import { orderType, startTypeProcedure, typeDefaults } from './orderTypes.ts'
import { placeOf } from './place.ts'
import { type DeadlineRow, logDeadline, noticeFor, setDeadline } from './service.ts'
import { addTask } from './tasks.ts'

interface World {
  db: Db
  now: string
  /** The year that is running. */
  y: number
  c: Record<'brandt' | 'linde' | 'nordlicht' | 'weber' | 'kern' | 'petersen', Client>
  johanna: number
  mehmet: number
  clara: number
}
const at = (day: string, time = '09:00') => `${day}T${time}:00.000Z`

/** The parts of the demo firm that are about the firm itself. */
export function demoFirm(w: World): void {
  returns(w)
  staff(w)
  moneyLaundering(w)
  orders(w)
  offers(w)
  contacts(w)
  quality(w)
}

function returns({ db, now, y, c, johanna }: World): void {
  const milestones = [{ date: makeDate(y, 9, 30), percent: 10 }, { date: makeDate(y, 12, 31), percent: 40 }, { date: makeDate(y + 1, 2, 28), percent: 100 }]
  db.insert('returnQuotas', { taxYear: y - 1, milestones: JSON.stringify(milestones), note: 'Teilnahme von der Oberfinanzdirektion bestätigt.', changedAt: at(makeDate(y, 5, 12)), changedBy: johanna })
  const notice = addDays(now, -95)
  const { served, due } = demandDue(y - 1, notice, placeOf(db, c.linde.id))
  db.insert('returnDemands', { clientId: c.linde.id, taxYear: y - 1, notice, delivery: 'post', served, due, reason: 'payment', createdAt: at(served), createdBy: johanna })
  for (const row of db.all<DeadlineRow>("SELECT * FROM deadlines WHERE clientId = ? AND kind = 'return' AND ref LIKE ? AND status = 'open' AND due > ?", [c.linde.id, `%:${y - 1}`, due])) {
    db.update('deadlines', row.id, { due, notice: noticeFor('return', due, placeOf(db, c.linde.id)) })
    logDeadline(db, row.id, 'moved', johanna, 'Vorab angefordert (§ 149 Abs. 4 AO)', { from: row.due, to: due })
  }
}

function staff({ db, now, y, johanna, mehmet, clara }: World): void {
  const plan = (userId: number, homeDays: number[], skills: EngagementKind[], trainingHours: number) => db.insert('staffPlans', { userId, homeDays: JSON.stringify(homeDays), skills: JSON.stringify(skills), trainingHours })
  plan(johanna, [5], ['accounts', 'returns', 'advice'], 40)
  plan(mehmet, [2, 4], ['bookkeeping', 'accounts', 'returns'], 24)
  plan(clara, [3], ['payroll', 'bookkeeping'], 16)
  const can = (userId: number, kind: keyof typeof qualificationKinds, title: string, since: string, validUntil: string | null = null) => db.insert('staffQualifications', { userId, kind, title, since, validUntil, createdAt: at(now), createdBy: userId })
  can(johanna, 'title', 'Steuerberaterin', makeDate(y - 13, 3, 14))
  can(johanna, 'specialist', 'Fachberaterin für Unternehmensnachfolge', makeDate(y - 5, 6, 1))
  can(mehmet, 'degree', 'Steuerfachwirt', makeDate(y - 6, 3, 20))
  can(clara, 'certificate', 'Fachassistentin Lohn und Gehalt', makeDate(y - 3, 11, 5))
  can(clara, 'certificate', 'Ersthelferin', addMonths(now, -19), addMonths(now, 5))
  const course = (userId: number, date: string, minutes: number, kind: keyof typeof trainingKinds, title: string, provider: string | null, aml = 0) => db.insert('staffTrainings', { userId, date, minutes, kind, title, provider, aml, createdAt: at(date < now ? date : now), createdBy: userId })
  for (const userId of [johanna, mehmet]) course(userId, makeDate(y, 2, 11), 45, 'internal', 'Geldwäsche: Annahme, Prüfung, Verdacht', null, 1)
  course(clara, addMonths(now, -14), 45, 'internal', 'Geldwäsche: Annahme, Prüfung, Verdacht', null, 1)
  course(johanna, makeDate(y, 3, 5), 360, 'seminar', 'Unternehmensnachfolge im Mittelstand', 'Steuerakademie Süd')
  course(johanna, makeDate(y, 9, 17), 420, 'seminar', 'Bewertung kleiner Unternehmen', 'Steuerakademie Süd')
  course(mehmet, makeDate(y, 6, 9), 180, 'online', 'E-Rechnung im laufenden Betrieb', 'Steuerakademie Süd')
  course(mehmet, makeDate(y, 11, 4), 240, 'online', 'Jahresabschluss: Was sich ändert', 'Fortbildungswerk Franken')
  course(clara, makeDate(y, 11, 26), 240, 'online', 'Lohnsteuer zum Jahreswechsel', 'Fortbildungswerk Franken')
  course(clara, nextWorkday(addDays(now, 16), 'BW'), 180, 'online', 'Sozialversicherung: Neue Rechengrößen', 'Fortbildungswerk Franken')
}

function moneyLaundering({ db, now, johanna, mehmet }: World): void {
  setSetting(db, 'practice.gwg', { leadId: johanna, officerId: null, deputyId: mehmet, trainingMonths: 12 })
  const notes: Record<string, string> = {
    cash: 'Ein Café mit hohem Barumsatz und ein Hofladen. Beide seit Jahren bekannt.', owners: 'Zwei Kapitalgesellschaften, die Gesellschafter sind persönlich bekannt.', pep: 'Zurzeit kein Fall.', unusual: 'Neue Mandanten kommen fast immer auf Empfehlung.',
    wealth: 'Ein Ehepaar mit Einkünften aus Vermietung.', thirdParty: 'Die Kanzlei führt kein Anderkonto.', formation: 'Etwa eine Gründung und eine Übergabe im Jahr.', remote: 'Nur in Ausnahmen, dann mit Online-Ausweis.', highRiskCountries: 'Nordlicht verkauft Software in Drittstaaten, bisher ohne Bezug zu Ländern der Liste.', domestic: 'Alle Mandanten sitzen in Deutschland.',
  }
  const approved = addDays(addMonths(now, -11), -4)
  const reviewAt = addMonths(approved, 12)
  const id = db.insert('amlAnalyses', {
    version: 1, status: 'approved', factors: JSON.stringify(riskFactors.map((f) => ({ ...f, note: notes[f.key] ?? '' }))), national: 1, approvedAt: at(approved, '10:30'), approvedBy: johanna, reviewAt, createdAt: at(addDays(approved, -6)), createdBy: johanna, changedAt: at(approved),
    summary: 'Regionale Kanzlei mit wenigen, überwiegend langjährigen Mandanten. Erhöht ist das Risiko bei Betrieben mit viel Bargeld, deshalb prüfen wir dort jeden Monat die Kasse. Treuhand und Zahlungen über eigene Konten bieten wir nicht an.',
  })
  setDeadline(db, { clientId: null, kind: 'other', title: 'Risikoanalyse nach dem Geldwäschegesetz überprüfen', due: reviewAt, ref: `gwg:analysis:${id}`, userId: johanna })
  const checked = addMonths(now, -7)
  for (const [key, state, note] of [['rules', 'ok', 'Ablauf „Neuer Mandant“ im Handbuch'], ['officer', 'na', 'Die Kammer hat für Kanzleien unserer Größe keine Bestellung angeordnet.'], ['staff', 'ok', ''], ['training', 'ok', 'Jährlich im Februar'], ['audit', 'na', 'Drei Personen, ein Standort: Die Leitung prüft selbst.'], ['whistleblowing', 'ok', ''], ['inquiries', 'ok', ''], ['goaml', 'gap', 'Passwort abgelaufen, neues ist beantragt.']] as const) {
    const s = safeguards.find((x) => x.key === key)!
    const date = state === 'gap' ? addDays(now, -12) : checked
    const row = db.insert('amlSafeguards', { key, state, note, date, nextAt: addMonths(date, state === 'gap' ? 1 : s.every), createdAt: at(date), createdBy: johanna })
    setDeadline(db, { clientId: null, kind: 'other', title: `GwG: ${s.title}`, due: addMonths(date, state === 'gap' ? 1 : s.every), ref: `gwg:safeguard:${row}`, userId: johanna })
  }
  addCase(db, { clientId: null, facts: 'Anruf eines Interessenten, der einen Autohandel übernehmen will. Er möchte 60.000 € bar anzahlen und bat darum, dass die Kanzlei das Geld entgegennimmt und weiterleitet. Zur Herkunft wollte er nichts sagen.', by: null })
}

function orders({ db, now, y, c, johanna, mehmet, clara }: World): void {
  const type = (name: string, o: Record<string, string | number | null>) => db.insert('engagementTypes', { name, changedAt: at(now), changedBy: johanna, ...o })
  const audit = type('Betriebsprüfung', { kind: 'advice', dueMonths: 6, budgetMinutes: 1200, billing: 'hours', hourlyRate: 14_500, procedureKey: 'betriebspruefung' })
  type('Lohnabrechnung mit Zeiterfassung', { kind: 'payroll', budgetMinutes: 1800, billing: 'monthly', fee: 21_500, procedureKey: 'lohnmonat', renews: 1 })
  const row = { clientId: c.linde.id, year: y, userId: johanna, status: 'working' as const, createdBy: johanna }
  startTypeProcedure(db, { ...typeDefaults(orderType(db, audit), y), ...row, id: addEngagement(db, { ...typeDefaults(orderType(db, audit), y), ...row, title: `Umsatzsteuer-Sonderprüfung ${y}` }) }, johanna)
  const parent = db.value<number>("SELECT id FROM engagements WHERE clientId = ? AND kind = 'advice' AND year = ?", [c.brandt.id, y])!
  addEngagement(db, { clientId: c.brandt.id, year: y, kind: 'advice', title: `Unternehmensbewertung ${y}`, parentId: parent, userId: mehmet, status: 'working', due: addMonths(now, 1), budgetMinutes: 900, billing: 'flat', fee: 240_000, createdBy: johanna })
  addEngagement(db, { clientId: c.brandt.id, year: y, kind: 'advice', title: `Schenkungsteuererklärung ${y}`, parentId: parent, userId: johanna, status: 'planned', due: addMonths(now, 3), budgetMinutes: 480, billing: 'stbvv', services: JSON.stringify([{ service: '24.1.13', value: 60_000_000, rate: 6, quantity: 1 }]), createdBy: johanna })
  addEngagement(db, { clientId: c.weber.id, year: y + 1, kind: 'payroll', title: `Lohn ${y + 1}`, status: 'planned', budgetMinutes: 960, billing: 'monthly', fee: 9_500, createdBy: johanna })
  db.run("UPDATE engagements SET renews = 1 WHERE year = ? AND kind IN ('bookkeeping','payroll')", [y + 1])
  db.insert('feeExpenses', { clientId: c.nordlicht.id, date: addDays(now, -6), text: 'Beglaubigung der Gesellschafterliste', amount: 7_500, createdAt: at(addDays(now, -6)), createdBy: clara })
}

function offers({ db, now, y, johanna }: World): void {
  setSetting(db, 'practice.liability', { form: 'partners', insured: 200_000_000, terms: 200_000_000 })
  const line = (l: Partial<OfferLine> & Pick<OfferLine, 'title' | 'kind'>): OfferLine => ({ billing: 'stbvv', rhythm: 'year', fee: null, hourlyRate: null, minutes: 0, services: [], ...l })
  const start = [
    line({ title: 'Laufende Buchführung', kind: 'bookkeeping', rhythm: 'month', services: [{ service: '33.1', value: 48_000_000, rate: 7, quantity: 1 }] }),
    line({ title: 'Lohnabrechnung für 12 Personen', kind: 'payroll', rhythm: 'month', services: [{ service: '34.2', value: null, rate: 1_800, quantity: 12 }] }),
    line({ title: 'Jahresabschluss', kind: 'accounts', services: [{ service: '35.1.1a', value: 42_000_000, rate: 25, quantity: 1 }] }),
  ]
  const add = (nr: number, days: number, o: Record<string, unknown> & { lines: OfferLine[] }) => {
    const date = addDays(now, -days)
    const { yearly, once } = offerTotals(o.lines, date, 19)
    db.insert('offers', { number: `A${date.slice(0, 4)}-${String(nr).padStart(3, '0')}`, date, validUntil: addDays(date, 30), title: 'Angebot über steuerliche Beratung', ...offerTexts, vatRate: 19, yearly, once, createdAt: at(date), createdBy: johanna, ...o, lines: JSON.stringify(o.lines) })
  }
  const bakery = { name: 'Bäckerei Häfner GmbH', contact: 'Ralf Häfner', street: 'Blockgasse 14', zip: '74523', city: 'Schwäbisch Hall' }
  add(1, 71, { clientId: null, recipient: JSON.stringify({ name: 'Yusuf Aksoy', street: 'Kocherweg 3', zip: '74653', city: 'Künzelsau' }), email: 'aksoy@example.org', status: 'declined', sentAt: at(addDays(now, -71)), decidedAt: at(addDays(now, -60)), reason: 'Bleibt beim bisherigen Berater', lines: [line({ title: 'Einkommensteuererklärung', kind: 'returns', services: [{ service: '24.1.1', value: 6_500_000, rate: 3, quantity: 1 }] })] })
  add(2, 9, { clientId: null, recipient: JSON.stringify(bakery), email: 'info@baeckerei-haefner.example', status: 'sent', sentAt: at(addDays(now, -9), '15:20'), lines: start })
  add(3, 2, { clientId: null, recipient: JSON.stringify({ name: 'Jana Wirth', street: 'Am Einkorn 21', zip: '74523', city: 'Schwäbisch Hall' }), email: 'jana@example.org', status: 'draft', title: `Angebot zur Gründung ${y}`, lines: [line({ title: 'Beratung zur Gründung', kind: 'advice', billing: 'hours', rhythm: 'once', hourlyRate: 14_500, minutes: 240 }), line({ title: 'Fragebogen zur steuerlichen Erfassung', kind: 'other', billing: 'flat', rhythm: 'once', fee: 18_000 })] })
}

function contacts({ db, now, c, johanna, mehmet, clara }: World): void {
  const note = (key: keyof typeof c, days: number, by: number, kind: NoteRow['kind'], person: string, subject: string, text: string, followIn?: number) =>
    addNote(db, { clientId: c[key].id, date: addDays(now, -days), kind, person, subject, text, createdBy: by, followUp: followIn === undefined ? null : { due: nextWorkday(addDays(now, followIn), 'BW'), userId: by } })
  note('brandt', 1, johanna, 'meeting', 'Jonas Brandt', 'Übergabe an die Tochter', 'Miriam soll bis Ende nächsten Jahres die Geschäftsführung übernehmen. Herr Brandt möchte noch zwei Jahre als Berater bleiben. Offen: Pensionszusage und Schenkung der Anteile.', 9)
  note('linde', 3, mehmet, 'call', 'Marta Linde', 'Neue Kasse', 'Überlegt, im Frühjahr auf eine Kasse mit Bestellung am Tisch umzusteigen. Wir sollen die Anforderungen an den Export zusammenstellen.', 12)
  note('nordlicht', 6, johanna, 'call', 'Svea Harms', 'Kapitalerhöhung', 'Der Investor will bis Ende des Quartals zeichnen. Notar ist angefragt.')
  note('kern', 11, mehmet, 'email', 'Lena Kern', 'Photovoltaik auf dem Dach', 'Frage, ob die Anlage steuerfrei bleibt. Beantwortet: ja, solange sie unter der Grenze des § 3 Nr. 72 EStG liegt.')
  note('petersen', 18, clara, 'call', 'Inga Petersen', 'Aushilfen im Dezember', 'Zwei Minijobber zusätzlich, Unterlagen kommen per Portal.')

  const mail = (key: keyof typeof c, days: number, by: number, direction: 'in' | 'out', person: string, subject: string, text: string) => {
    const own = db.value<string>('SELECT email FROM users WHERE id = ?', [by])!
    const [from, to] = direction === 'in' ? [c[key].email!, own] : [own, c[key].email!]
    const bytes = new TextEncoder().encode(mimeMessage({ to, subject, text, fromName: direction === 'in' ? person : undefined }, from))
    const head = { ...mailHead(bytes), day: addDays(now, -days) }
    enter(db, head, { clientIds: [c[key].id], direction, partner: direction === 'in' ? `${person} <${from}>` : to }, by, () => fileMail(db, c[key].id, bytes, head, by))
  }
  mail('brandt', 8, johanna, 'in', 'Jonas Brandt', 'Frage zur Pensionszusage', 'Guten Tag Frau Sommer,\n\nwas passiert mit meiner Pensionszusage, wenn ich die Geschäftsführung abgebe und noch zwei Jahre berate?\n\nViele Grüße\nJonas Brandt')
  mail('brandt', 7, johanna, 'out', 'Jonas Brandt', 'AW: Frage zur Pensionszusage', 'Guten Tag Herr Brandt,\n\ndas klären wir am besten persönlich. Passt Ihnen ein Termin in der nächsten Woche?\n\nViele Grüße\nJohanna Sommer')
  mail('linde', 4, mehmet, 'in', 'Marta Linde', 'Angebot für die neue Kasse', 'Guten Tag Herr Aydin,\n\nder Händler hat mir zwei Geräte angeboten. Worauf muss ich beim Export achten?\n\nMarta Linde')

  db.run("UPDATE clientContacts SET mailingAt = ?, mailingHow = 'form' WHERE mailing = 1", [addMonths(now, -10)])
  const base = 'https://kanzlei.example'
  const sent = addDays(now, -27)
  const news = db.insert('mailings', { purpose: 'news', subject: 'E-Rechnung: Einladung zum Frühstück in der Kanzlei', body: '{{anrede}},\n\nwir zeigen bei Kaffee und Brezeln, wie Rechnungen ohne Papier ankommen, geprüft und bezahlt werden. Bringen Sie gern Ihre Fragen mit.\n\nBitte antworten Sie kurz, ob Sie kommen.', filter: JSON.stringify(emptyFilter), base, status: 'sent', createdAt: at(addDays(sent, -2)), createdBy: johanna, sentAt: at(sent, '08:30'), sentBy: johanna })
  for (const p of db.all<{ id: number; clientId: number; name: string; email: string }>("SELECT p.id, p.clientId, p.name, COALESCE(p.email, c.email) AS email FROM clientContacts p JOIN clients c ON c.id = p.clientId WHERE p.mailing = 1")) db.insert('mailingRecipients', { mailingId: news, clientId: p.clientId, contactId: p.id, name: p.name, email: p.email, greeting: `Guten Tag ${p.name}`, state: 'sent', token: crypto.randomUUID(), sentAt: at(sent, '08:31') })
  for (const key of ['weber', 'kern', 'petersen'] as const) db.insert('mailingRecipients', { mailingId: news, clientId: c[key].id, name: c[key].contact ?? c[key].name, email: c[key].email, greeting: 'Guten Tag', state: 'skipped', reason: 'Keine Einwilligung' })
  db.insert('mailings', { purpose: 'mandate', subject: 'Unterlagen für den Jahresabschluss', body: '{{anrede}},\n\ndas Jahr geht zu Ende. Bitte zählen Sie Ihren Bestand und laden Sie die Listen bis Ende Januar im Mandantenportal hoch.', filter: JSON.stringify({ ...emptyFilter, kinds: ['accounts'] }), createdAt: at(addDays(now, -1)), createdBy: mehmet })
}

function quality({ db, now, y, johanna, mehmet, clara }: World): void {
  addStandards(db, 'office', johanna)
  const day = addMonths(now, -9)
  db.run("UPDATE qmChapters SET status = 'approved', createdAt = ?, approvedAt = ?, approvedBy = ?", [at(addDays(day, -10)), at(day, '16:00'), johanna])
  for (const { id, key } of db.all<{ id: number; key: string }>('SELECT id, key FROM qmChapters')) for (const userId of [johanna, mehmet, clara]) if (userId !== clara || key !== 'fehler') db.insert('qmReads', { chapterId: id, userId, at: at(addDays(day, 3), '11:15') })
  const old = db.one<{ position: number; title: string; law: string; text: string }>("SELECT position, title, law, text FROM qmChapters WHERE key = 'technik'")!
  db.insert('qmChapters', { ...old, key: 'technik', version: 2, part: 'office', text: `${old.text}\n\nEigene Geräte dürfen nur mit Gerätesperre und Freigabe der Leitung auf Mandantendaten zugreifen.`, reason: 'Feststellung aus der Nachschau', createdAt: at(addDays(now, -4)), createdBy: johanna })

  const closed = addMonths(now, -11)
  const id = addInspection(db, { year: y - 1, audit: false, inspectorId: mehmet, size: 4, by: johanna }, now)
  db.run("UPDATE qmChecks SET result = 'ok' WHERE inspectionId = ?", [id])
  const finding = (chapter: string | null, level: 'hint' | 'flaw', title: string, cause: string, measure: string, userId: number, o: Record<string, unknown>) => {
    const checkId = chapter && db.value<number>('SELECT id FROM qmChecks WHERE inspectionId = ? AND chapter = ? ORDER BY position DESC LIMIT 1', [id, chapter])
    const taskId = addTask(db, { clientId: null, title: `Nachschau: ${title}`, text: measure, due: addMonths(closed, 3), userId, link: '/aufgaben?ansicht=nachschau', createdBy: johanna })
    db.update('firmTasks', taskId, { status: 'done', doneAt: at(addMonths(closed, 2)), doneBy: userId })
    if (checkId) db.update('qmChecks', checkId, { result: 'finding' })
    db.insert('qmFindings', { inspectionId: id, checkId, level, title, cause, measure, taskId, createdAt: at(closed), createdBy: mehmet, ...o })
  }
  finding('fristen', 'flaw', 'Zwei Fristen wurden verspätet abgehakt', 'Vertretung im Urlaub war nicht geregelt.', 'Vertretung vor jedem Urlaub eintragen, Tagesliste am Abend abzeichnen.', clara, { effective: 1, effectNote: 'Seit März keine verspätete Frist mehr.', effectAt: addMonths(closed, 6), effectBy: johanna })
  finding(null, 'hint', 'Private Telefone ohne Regelung', 'Das Handbuch sagt dazu nichts.', 'Regel für eigene Geräte in das Kapitel Technik aufnehmen.', johanna, {})
  db.update('qmInspections', id, { summary: 'Die Kanzlei arbeitet nach dem Handbuch. In der Stichprobe war jede Erklärung freigegeben und durchgesehen. Nachzubessern ist die Vertretung bei Fristen, dazu eine kleine Lücke bei eigenen Geräten.', createdAt: at(addDays(closed, -14)) })
  closeInspection(db, db.one<InspectionRow>('SELECT * FROM qmInspections WHERE id = ?', [id])!, johanna, closed)
  db.update('qmInspections', id, { finishedAt: at(closed, '17:20') })
}
