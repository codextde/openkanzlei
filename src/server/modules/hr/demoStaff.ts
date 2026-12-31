import { addDays, addMonths, startOfMonth, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { addEmployeeDocument, createEmployee, employeeDocuments, employees } from '../payroll/service.ts'
import { newToken } from '../system/auth.ts'
import { addApplicantFile, eraseOldApplicants, moveApplicant, type Stage } from './applicants.ts'
import { paperPdf } from './demo.ts'
import { saveProfile } from './people.ts'
import { startPlan } from './planning.ts'
import { erasePapers, proposePapers } from './retention.ts'

/** Staff plan, applicants, training, talks, and old papers whose time is over. */
export async function demoStaff(db: Db, client: Client, boss: { id: number; name: string }): Promise<void> {
  const y = demoYear()
  const at = new Date().toISOString()
  const [reference, contract, warning, note, cv, applicantCv] = await Promise.all([
    paperPdf('Arbeitszeugnis Martin Seidel', [['Beschäftigt als', 'Tischler'], ['Bis', `30.06.${y - 4}`]], 'Zeugnis'), paperPdf('Arbeitsvertrag Martin Seidel', [['Beginn', `01.04.${y - 10}`], ['Tätigkeit', 'Tischler']], 'Vertrag'),
    paperPdf('Abmahnung', [['Anlass', 'Schutzbrille nicht getragen']], 'Schreiben'), paperPdf('Arbeitsunfähigkeit', [['Voraussichtlich bis', `19.02.${y - 5}`]], 'Bescheinigung'), paperPdf('Lebenslauf Ida Kessler', [[`seit ${y - 5}`, 'Tischlerin, Möbelbau'], [`${y - 5}`, 'Meisterprüfung'], [`${y - 11}`, 'Gesellenbrief']], 'Tischlermeisterin'),
    paperPdf('Lebenslauf Mira Hansen', [[`seit ${y - 3}`, 'Tischlerin, Innenausbau'], [`${y - 4}`, 'Gesellenbrief']], 'Tischlerin'),
  ])
  const firm = db.one<{ id: number; name: string }>("SELECT id, name FROM users WHERE kind = 'staff' ORDER BY id LIMIT 1")!
  const doomed = db.tx(() => {
    const [jonas, lea, emre, lukas, sandra, finn, renate] = employees(db, client.id) as [Staff, Staff, Staff, Staff, Staff, Staff, Staff]
    startPlan(db, client, boss.id)
    const open = db.insert('hrPositions', { clientId: client.id, title: 'Tischler Montage', department: 'Montage', managerId: jonas.id, fte: 1, salary: 3_350_00, salaries: 12, extra: 21.5, start: `${y}-10-01`, createdAt: at, createdBy: boss.id })
    for (const [e, manager] of [[lea, jonas], [emre, jonas], [sandra, jonas], [lukas, lea], [finn, lea], [renate, sandra]] as const) saveProfile(db, client.id, e.id, { managerId: manager.id })

    const advert = db.insert('hrOpenings', {
      clientId: client.id, positionId: open, title: 'Tischler Montage (m/w/d)', employment: 'full', street: client.street, zip: client.zip, city: client.city, salaryFrom: 3_200_00, salaryTo: 3_800_00, contact: 'Jonas Brandt', token: newToken(), publishedAt: `${addDays(today(), -20)}T08:00:00.000Z`, createdAt: at, createdBy: boss.id,
      text: 'Sie montieren Türen, Einbauschränke und Treppen bei unseren Kunden in Schwäbisch Hall und Umgebung. Meist fahren Sie zu zweit und sind abends wieder zu Hause.\n\nDas bringen Sie mit:\n- Gesellenbrief als Tischler oder Schreiner\n- Führerschein Klasse B\n- Freude am Umgang mit Kunden\n\nDas bieten wir:\n- 30 Tage Urlaub und eine Woche mit 40 Stunden ohne Samstag\n- Eigenes Werkzeug und ein Montagewagen\n- Meisterkurs auf Kosten der Firma',
    })
    db.insert('hrOpenings', { clientId: client.id, title: 'Auszubildende zum Tischler (m/w/d)', employment: 'apprentice', street: client.street, zip: client.zip, city: client.city, start: `${y + 1}-09-01`, text: 'Ausbildung in Werkstatt und Montage, Berufsschule in Schwäbisch Hall.', createdAt: at, createdBy: boss.id })
    db.insert('hrJobFeeds', { clientId: client.id, token: newToken() })
    const apply = (name: string, received: string, source: string, stage: Stage, notes: string[] = [], decided?: string) => {
      const id = db.insert('hrApplicants', { clientId: client.id, openingId: source === 'Stellenseite' ? advert : null, positionId: open, job: 'Tischler Montage', name, email: `${name.toLowerCase().replace(' ', '.')}@post.example`, phone: '0791 5550344', source, received, createdAt: at, createdBy: boss.id })
      moveApplicant(db, client.id, id, stage, boss, decided)
      for (const text of notes) db.insert('hrApplicantEvents', { clientId: client.id, applicantId: id, kind: 'note', text, at, userId: boss.id, userName: boss.name })
      return id
    }
    const ida = apply('Ida Kessler', addDays(today(), -17), 'Stellenbörse', 'interview', ['Telefonat: Meisterbrief, fünf Jahre Möbelbau, Führerschein BE. Kann zum 1. März anfangen.'])
    addApplicantFile(db, client.id, ida, { name: 'Lebenslauf.pdf', mime: 'application/pdf', bytes: cv })
    apply('Tom Reuter', addDays(today(), -3), 'Empfehlung', 'new')
    addApplicantFile(db, client.id, apply('Mira Hansen', addDays(today(), -1), 'Stellenseite', 'new', ['Nachricht zur Bewerbung:\nIch habe drei Jahre im Innenausbau gearbeitet und kann ab dem nächsten Ersten anfangen.']), { name: 'Lebenslauf Mira Hansen.pdf', mime: 'application/pdf', bytes: applicantCv })
    apply('Nora Falk', addMonths(today(), -2), 'Stellenbörse', 'rejected', ['Keine Erfahrung mit Montage beim Kunden.'], addMonths(today(), -1))
    apply('Kai Lindner', addMonths(today(), -9), 'Stellenbörse', 'rejected', [], addMonths(today(), -8))
    eraseOldApplicants(db)

    const course = (name: string, months: number | null, everyone: boolean, basis: string | null) => db.insert('hrCourses', { clientId: client.id, name, months, everyone, basis })
    const train = (e: Staff, courseId: number, day: string, more: object = {}) => db.insert('hrTrainings', { clientId: client.id, employeeId: e.id, courseId, day, status: day > today() ? 'planned' : 'done', createdAt: at, createdBy: boss.id, ...more })
    const safety = course('Unterweisung Arbeitsschutz', 12, true, 'Mindestens einmal im Jahr, mit Nachweis (§ 12 ArbSchG, § 4 DGUV Vorschrift 1).')
    for (const e of [lea, emre, lukas, sandra, finn]) train(e, safety, `${y}-03-10`, { provider: 'Fachkraft für Arbeitssicherheit', note: 'Maschinen, Lärm, Holzstaub, Fluchtwege', validUntil: `${y + 1}-03-09` })
    const aid = addMonths(today(), -23)
    train(emre, course('Ersthelfer', 24, false, 'In der Regel alle zwei Jahre auffrischen (§ 26 Abs. 3 DGUV Vorschrift 1).'), aid, { provider: 'Kreisverband Hohenlohe', validUntil: addDays(addMonths(aid, 24), -1), documentId: employeeDocuments(db, client.id, emre.id).find((d) => d.name === 'ersthelfer.pdf')?.id })
    train(lukas, course('CNC-Bearbeitung, Grundkurs', null, false, null), addDays(startOfMonth(addMonths(today(), 2)), 9), { provider: 'Holztechnik-Akademie Schwaben', cost: 890_00 })

    const talk = (e: Staff, day: string, row: object = {}) => db.insert('hrTalks', { clientId: client.id, employeeId: e.id, kind: 'year', day, status: day > today() ? 'planned' : 'done', createdAt: at, createdBy: boss.id, ...row })
    talk(lea, `${y}-01-22`, { review: 'Die neue Maschinenaufteilung hat sich bewährt. Zwei Aufträge kamen zu spät in die Montage.', wishes: 'Möchte die Ausbildung ganz übernehmen.', agreed: 'Lea plant die Werkstatt ab Februar allein. Der Ausbilderschein wird bezahlt.' })
    talk(lukas, `${y}-02-05`, { review: 'Sauberes Arbeiten, wenig Ausschuss.', agreed: 'CNC-Kurs im nächsten Frühjahr.' })
    talk(emre, addDays(today(), 16))
    const goals = [['Reklamationen halbieren', 'höchstens 6 im Jahr', 40, 100], ['Aufträge pünktlich an die Montage', 'mindestens 95 % am geplanten Tag', 40, 75], ['Ausbilderschein', 'Prüfung bestanden', 20, null]] as const
    goals.forEach(([title, measure, weight, achieved], position) => db.insert('hrGoals', { clientId: client.id, employeeId: lea.id, year: y, title, measure, due: `${y}-12-31`, weight, achieved, position }))
    db.insert('hrBonuses', { employeeId: lea.id, clientId: client.id, year: y, amount: 1_800_00, agreedAt: `${y}-01-22` })

    // Somebody who left years ago, and an audit that covered the time.
    saveClientSetting(db, client.id, 'hrRetention', { rules: {}, audit: { on: `${y - 2}-10-08`, until: `${y - 3}-12-31` } })
    const martin = createEmployee(db, client.id, { firstName: 'Martin', lastName: 'Seidel', birthDate: '1970-02-21', sex: 'm', start: `${y - 10}-04-01`, end: `${y - 4}-06-30`, jobTitle: 'Tischler', department: 'Werkstatt', salary: 2_950_00, kind: 'employee' }, { userId: boss.id })
    db.run('DELETE FROM payRecalc WHERE employeeId = ?', [martin])
    const paper = (employeeId: number, folder: string, title: string, date: string, bytes: Uint8Array) => addEmployeeDocument(db, client.id, { employeeId, folder, file: { name: `${title}.pdf`, title, mime: 'application/pdf', bytes, date, source: 'hr', userId: boss.id } })
    const old = [paper(martin, 'Vertrag', 'Arbeitsvertrag', `${y - 10}-04-01`, contract), paper(martin, 'Zeugnisse und Schulungen', 'Arbeitszeugnis', `${y - 4}-06-30`, reference)]
    paper(lukas.id, 'Abmahnungen', 'Abmahnung Schutzbrille', `${y - 4}-11-14`, warning)
    return { old, gone: paper(sandra.id, 'Krankmeldungen', 'Krankmeldung Februar', `${y - 5}-02-15`, note) }
  })
  proposePapers(db, fresh(db, client), [...doomed.old, doomed.gone], boss)
  erasePapers(db, fresh(db, client), [doomed.gone], firm)
}
type Staff = ReturnType<typeof employees>[number]
const fresh = (db: Db, client: Client): Client => ({ ...client, settings: db.value<string>('SELECT settings FROM clients WHERE id = ?', [client.id])! }) as never
