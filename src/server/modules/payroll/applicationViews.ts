import { formatDate, today } from '../../../core/dates.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import refusals from '../../../data/lohn/ablehnungen-ausland.json' with { type: 'json' }
import { saveDocument } from '../files/service.ts'
import { type AnswerContext, type Of, type Option, paperHint, papersOf, stays, type View, view } from './answerParts.ts'
import { saveRequest } from './requests.ts'
import { addEmployeeDocument, changeEmployee } from './service.ts'

/** Answers to applications: work abroad, Unbedenklichkeitsbescheinigung, the insurer in charge. */

const numbered = (name: string, n: number, all: number) => `${name}${all > 1 ? ` ${n + 1}` : ''}.pdf`

/** A copy of the refused application, in the same case (Vorgangs_Id). */
function again({ db, client, sent, employee: e, userId }: AnswerContext): (() => void) | null {
  const a = sent?.about
  const row = e && a?.what === 'request' && db.one<{ id: number; end: string; data: string }>('SELECT id, "end", data FROM payRequests WHERE clientId = ? AND employeeId = ? AND kind = ? AND start = ? AND createdAt = ?', [client.id, e.id, a.key!, a.start!, a.createdAt!])
  if (!row || db.value('SELECT 1 FROM payRequests WHERE follows = ?', [row.id])) return null
  return () => void saveRequest(db, client, { employeeId: e.id, kind: a!.key as 'a1', start: a!.start!, end: row.end, data: JSON.parse(row.data), follows: row.id }, userId ?? 0)
}
export function a1View(c: AnswerContext, d: Of<'a1'>): View {
  const { db, client, row, employee: e, sent, userId } = c
  const about: [string, string | undefined] = ['Antrag', sent?.title]
  const what = d.sva ? 'Bescheinigung nach dem Abkommen' : 'A1-Bescheinigung'
  const application = d.sva ? 'SVA-Antrag' : 'A1-Antrag'
  if (d.withdrawn) return view(`${d.sva ? 'SVA' : 'A1'}-Entscheidung zurückgenommen`, [about], d.granted ? 'Die Stelle nimmt ihre Entscheidung zurück. Eine abgelegte Bescheinigung gilt nicht mehr.' : 'Die Stelle nimmt ihre Ablehnung zurück. Eine neue Entscheidung folgt.')
  const files = d.papers.length
  const from = sent?.about?.start
  const name = `${d.granted ? what : `${application}, Ablehnung`}${from ? ` ab ${from}` : ''}`
  const file = () => papersOf(db, row.id).forEach((bytes, i) => void addEmployeeDocument(db, client.id, { employeeId: e!.id, folder: 'Bescheinigungen', file: { name: numbered(name, i, files), mime: 'application/pdf', bytes, userId: userId ?? 0 } }))
  const papers: Option | null = e && files ? { key: 'papers', label: 'Beim Mitarbeiter ablegen', run: file } : null
  const list: [string, string | false][] = [['Dokumente', files > 0 && String(files)]]
  if (d.granted) return view(what, [about, ['Hinweis', d.text], ...list], files || row.state !== 'open' ? null : paperHint.open, [papers])
  // Text and hint are prescribed word for word (Verfahrensbeschreibung, 4.1.2).
  const reason = (refusals[d.sva ? 'sva' : 'a1'] as Record<string, { text: string; hint: string }>)[d.text]
  const next = again(c)
  return view(`${application} abgelehnt`, [about, ['Grund', reason ? `${d.text} ${reason.text}` : `Schlüssel ${d.text}`], ['Hinweis', reason?.hint], ...list], files ? 'Der Ablehnung liegen Schreiben bei.' : null, [
    papers, next && { key: 'again', label: papers ? 'Ablegen und neuen Antrag vorbereiten' : 'Neuen Antrag vorbereiten', run: () => (papers?.run(), next()) },
  ])
}
export const officeView = ({ sent }: AnswerContext, d: Of<'office'>): View =>
  d.payData ? view('Wer die Entgeltdaten angefordert hat', d.values, 'Fragen zur Anforderung bitte an diese Stelle. Die Antwort selbst geht elektronisch zurück.') : view('A1-Antrag wird bearbeitet', [['Antrag', sent?.title], ...d.values], 'Diese Stelle der Rentenversicherung bearbeitet den Antrag. Fragen dazu bitte dorthin.')

const deniedWords: Record<string, string> = { '1': 'Beitragsrückstand', '2': 'Kein laufendes Arbeitgeberkonto', '3': 'Beitragsnachweise fehlen', '4': 'Die Vollmacht fehlt' }
const endedWords: Record<string, string> = { '1': 'Beiträge oder Beitragsnachweise kamen nicht rechtzeitig oder nicht vollständig', '2': 'Das Arbeitgeberkonto ist geschlossen' }
export function clearanceView({ db, client, row, sent, userId }: AnswerContext, d: Of<'clearance'>): View {
  const title = 'Unbedenklichkeitsbescheinigung'
  const insurer: [string, string] = ['Krankenkasse', insurerName(sent?.about?.key ?? row.data.sender)]
  if (d.withdrawn) return view(`${title} zurückgenommen`, [insurer], 'Die Krankenkasse nimmt ihre Antwort zurück. Eine abgelegte Bescheinigung gilt nicht mehr.')
  if (d.result === 'denied') return view(`${title} abgelehnt`, [insurer, ['Grund', deniedWords[d.reason ?? ''] ?? `Schlüssel ${d.reason}`]], d.reason === '4' ? 'Bitte die Vollmacht als PDF hinterlegen, unter „Bescheinigungen“ bei den Unbedenklichkeitsbescheinigungen, und einen neuen Antrag stellen.' : 'Bitte mit der Krankenkasse klären. Danach ist ein neuer Antrag möglich.')
  if (d.result === 'ended') return view(`${title}, regelmäßiger Versand beendet`, [insurer, ['Grund', endedWords[d.reason ?? ''] ?? `Schlüssel ${d.reason}`]], 'Die Krankenkasse schickt keine weiteren Bescheinigungen. Für neue ist ein neuer Antrag nötig.')
  const files = d.papers.length
  const name = `${title} ${insurer[1]}, ${formatDate(d.created)}`
  return view(title, [insurer, ['Dokumente', files > 0 && String(files)]], files ? null : paperHint[row.state], [
    files ? { key: 'paper', label: 'Bei den Unterlagen ablegen', run: () => papersOf(db, row.id).forEach((bytes, i) => void saveDocument(db, { clientId: client.id, name: numbered(name, i, files), mime: 'application/pdf', bytes, kind: 'other', status: 'filed', title: name, date: d.created, source: 'sv', userId: userId ?? 0 })) } : null,
  ])
}

/** Asks for the insurer in charge, when another one says it is not; for a notice the person has to be asked first. */
export function insurerQuery({ db, client, employee: e, userId, row }: AnswerContext, reason: '1' | '2'): Option | null {
  if (!e || db.value("SELECT 1 FROM payRequests WHERE clientId = ? AND employeeId = ? AND kind = 'membership' AND (state = 'open' OR submittedAt >= ?)", [client.id, e.id, row.data.created])) return null
  const day = e.start > today() ? e.start : today()
  return { key: 'query', label: 'Zuständige Krankenkasse abfragen', run: () => void saveRequest(db, client, { employeeId: e.id, kind: 'membership', start: day, end: day, data: { reason, asked: false } }, userId ?? 0) }
}
export function membershipView({ db, client, employee: e, userId }: AnswerContext, d: Of<'membership'>): View {
  const title = 'Zuständige Krankenkasse'
  const insurer = d.insurer
  if (!d.member || !insurer) return view(title, [['Ergebnis', 'Keine Mitgliedschaft gefunden']], 'Der GKV-Spitzenverband findet keine Krankenkasse für diese Person. Bitte noch einmal beim Mitarbeiter nachfragen, vielleicht ist er privat oder im Ausland versichert.')
  // The answer names no question, only the person.
  const day = (e && db.value<string>("SELECT start FROM payRequests WHERE clientId = ? AND employeeId = ? AND kind = 'membership' AND start <= ? ORDER BY id DESC", [client.id, e.id, d.created])) || d.created
  const same = e?.insurer === insurer
  return view(title, [['Krankenkasse', `${insurerName(insurer)} (${insurer})`], ['Bisher', !same && e?.insurer && insurerName(e.insurer)]], same ? stays : null, [
    e && !same ? { key: 'insurer', label: `Beim Mitarbeiter eintragen, ab ${formatDate(day > e.start ? day : e.start)}`, run: () => changeEmployee(db, client.id, e.id, { insurer }, { validFrom: day > e.start ? day : e.start, userId, note: 'Auskunft des GKV-Spitzenverbands' }) } : null,
  ])
}
