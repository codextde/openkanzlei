import { addDays, makeDate, today, year } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient } from '../../demo.ts'
import type { User } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { saveClientSetting } from '../clients/index.ts'
import { type DocumentKind, eraseDocument, forgetBytes, keepUntil, saveDocument } from '../files/service.ts'
import { file } from './demo.ts'
import { type Paper, paperPdf, paperReading } from './demoPapers.ts'
import { type Run, seal } from './disposal.ts'
import { decide, type Flow, type Stage, startRun } from './flows.ts'
import { propose } from './proposal.ts'
import { addVersion, dataOf, type Doc, setData } from './store.ts'
import { setType } from './types.ts'

type People = Record<'mehmet' | 'jonas' | 'chief' | 'clara', User>
type Ago = (days: number) => string

const letters: [title: string, kind: DocumentKind, folder: string, text: string[]][] = [
  ['Gesellschafterbeschluss Geschäftsführervergütung', 'contract', 'Gesellschaft', ['Die Gesellschafterversammlung beschließt eine Tantieme für den Geschäftsführer in Höhe von 8 % des Jahresüberschusses.', 'Der Beschluss gilt ab dem laufenden Wirtschaftsjahr.']],
  ['Gewährleistung Dachdecker Strauß', 'letter', 'Schriftverkehr', ['Das Dach der Werkstatt ist an zwei Stellen undicht. Wir fordern Sie auf, die Mängel innerhalb von vier Wochen zu beseitigen.', 'Bis dahin behalten wir 4.200,00 € der Schlussrechnung ein.']],
  ['Arbeitsvertrag Tischlergeselle, Entwurf', 'contract', 'Verträge', ['Die regelmäßige Arbeitszeit beträgt 39 Stunden in der Woche.', 'Der Stundenlohn beträgt 21,40 € brutto. Die Probezeit dauert sechs Monate.']],
  ['Wartungsvertrag Absauganlage', 'contract', 'Verträge', ['Die Anlage wird zweimal im Jahr gewartet. Die Pauschale beträgt 380,00 € je Termin.', 'Der Vertrag läuft drei Jahre.']],
]
const long: [title: string, kind: DocumentKind, years: number][] = [
  ['Rechnung Dentallabor Seidel', 'invoice_in', 9], ['Rechnung Praxisbedarf Kolb', 'invoice_in', 9], ['Kontoauszug Dezember', 'bank', 9], ['Schreiben an die Krankenkasse', 'letter', 8], ['Wartungsvertrag Röntgengerät', 'contract', 8],
]

/** Examples for access, round trips, own kinds, check-out, foreign currency and deletion. */
export async function demoMore(db: Db, { mehmet, jonas, chief, clara }: People, ago: Ago): Promise<void> {
  const brandt = demoClient(db, 'brandt')
  const weber = demoClient(db, 'weber')
  const y = year(ago(0))
  const oldDate = (years: number, i: number) => makeDate(y - years, 3 + i, 10 + i)
  const dollars: Paper = { from: { name: 'Hudson Router Bits Inc.', street: '12 Mill Road', zip: 'NY 12207', city: 'Albany', country: 'US', vatId: null, iban: null }, to: brandt, number: 'HRB-20418', date: ago(11), dueDate: ago(-19), amount: 118_800, rate: 0, category: 'AE', english: true, currency: 'USD', items: [{ name: 'Router bits, carbide, set of 12', share: 0.88 }, { name: 'Shipping', share: 0.12 }] }
  const pdf = (title: string, text: string[], client = brandt) => reportPdf(db, client, { title, content: text.map((t) => ({ text: t, margin: [0, 0, 0, 8] })) })
  const [papers, second, invoice, old, waiting] = await Promise.all([
    Promise.all(letters.map(([title, , , text]) => pdf(title, text))), pdf(letters[2]![0], [...letters[2]![3], 'Der Urlaub beträgt 30 Tage im Kalenderjahr.']), paperPdf(dollars, 3),
    Promise.all(long.map(([title]) => pdf(title, ['Unterlage aus einem abgeschlossenen Jahr.'], weber))), pdf('Kontoauszug November', ['Unterlage aus einem abgeschlossenen Jahr.'], weber),
  ])

  db.tx(() => {
    const now = new Date().toISOString()
    const get = (id: number) => db.one<Doc>('SELECT * FROM documents WHERE id = ?', [id])!
    const named = (title: string) => db.one<Doc>('SELECT * FROM documents WHERE clientId = ? AND title = ?', [brandt.id, title])!
    const [salary, dispute, work, service] = letters.map(([title, kind, folder, text], i) => file(db, brandt, { bytes: papers[i]!, name: `${title}.pdf`, source: 'upload', at: ago(40 - i * 9), userId: mehmet.id, fields: { kind, folder, title, status: 'filed', date: ago(40 - i * 9), text: `${title}\n${text.join('\n')}` } })) as [Doc, Doc, Doc, Doc]

    // Somebody besides the head of the firm may release a deletion.
    db.run("UPDATE users SET perms = json_set(perms, '$.belege', 'commit') WHERE id = ?", [mehmet.id])
    const group = (name: string, people: User[]) => {
      const id = db.insert('documentGroups', { name, createdAt: now, createdBy: chief.id })
      for (const p of people) db.insert('documentGroupMembers', { groupId: id, userId: p.id })
      return id
    }
    const head = group('Kanzleileitung', [chief])
    group('Personal', [chief, clara])
    db.update('documents', salary.id, { limited: 1 })
    db.insert('documentAccess', { documentId: salary.id, kind: 'group', refId: head })
    db.insert('documentAccess', { documentId: salary.id, kind: 'user', refId: jonas.id })
    db.update('documents', dispute.id, { hold: 'Mängelstreit mit Dachdecker Strauß', holdBy: mehmet.id, holdAt: now })

    // A draft in its second version, checked out, and a signed contract that stays as it is.
    addVersion(db, work, { name: work.name, bytes: second, note: 'Urlaub ergänzt' }, mehmet.id)
    db.update('documents', work.id, { readState: null, text: `${work.text}\nDer Urlaub beträgt 30 Tage im Kalenderjahr.`, lockedBy: mehmet.id, lockedAt: now, lockNote: 'Klausel zu Überstunden' })
    db.update('documents', named('Leasingvertrag Transporter').id, { finalAt: `${ago(20)}T09:00:00.000Z`, finalBy: mehmet.id })

    const fields = [{ key: 'objekt', label: 'Objekt', type: 'text', required: true, options: [] }, { key: 'miete', label: 'Monatsmiete', type: 'money', required: true, options: [] }, { key: 'laufzeit', label: 'Laufzeit', type: 'choice', required: false, options: ['befristet', 'unbefristet'] }, { key: 'ende', label: 'Läuft bis', type: 'date', required: false, options: [] }]
    const typeId = db.insert('documentTypes', { name: 'Mietvertrag', kind: 'contract', folder: 'Verträge', keepYears: null, fields: JSON.stringify(fields), createdAt: now, createdBy: chief.id })
    const lease = named('Mietvertrag Werkstatt Industriestraße 8')
    setType(db, lease, typeId)
    for (const [field, value] of [['objekt', 'Werkstatt Industriestraße 8'], ['miete', '2800.00'], ['laufzeit', 'unbefristet']] as const) db.insert('documentValues', { documentId: lease.id, field, value })

    const stages: Stage[] = [{ name: 'Fachlich prüfen', mode: 'work', people: [mehmet.id], groups: [], needed: 1, days: 3 }, { name: 'Zeichnung der Leitung', mode: 'sign', people: [], groups: [head], needed: 1, days: 2 }]
    const flow: Flow = { id: 0, name: 'Verträge prüfen und zeichnen', clientId: null, kinds: ['contract'], typeIds: [], auto: false, stages }
    flow.id = db.insert('documentFlows', { name: flow.name, clientId: null, kinds: JSON.stringify(flow.kinds), typeIds: '[]', auto: 0, stages: JSON.stringify(stages), createdAt: now, createdBy: chief.id })
    const say = (doc: Doc, user: User, comment: string | null) => decide(db, get(doc.id), db.value<number>("SELECT s.id FROM documentRunSteps s JOIN documentRuns r ON r.id = s.runId WHERE r.documentId = ? AND s.status = 'open'", [doc.id])!, user, true, comment)
    startRun(db, get(service.id), flow, mehmet.id, 'Der Wartungsvertrag soll zum Monatsende beginnen.')
    say(service, mehmet, 'Pauschale und Laufzeit passen.')
    startRun(db, lease, flow, chief.id)
    say(lease, mehmet, null)
    say(lease, chief, 'Kündigungsfrist im Kalender eingetragen.')
    db.insert('substitutes', { userId: chief.id, substituteId: mehmet.id, start: addDays(today(), 12), end: addDays(today(), 26), note: 'Urlaub', createdAt: now, createdBy: chief.id })

    // The client enters data and looks at the proposal.
    saveClientSetting(db, brandt.id, 'documentClient', { depth: 'proposal' })
    const repair = db.one<Doc>("SELECT * FROM documents WHERE clientId = ? AND number = '2611-083'", [brandt.id])
    const lines = repair && propose(db, brandt, repair)?.lines
    if (repair && lines) setData(db, repair.id, { ...dataOf(repair), payment: { state: 'transfer', date: ago(1), by: 'client' }, suggestion: { accounts: lines.map((l) => l.account), note: 'Das war die Säge in der großen Halle.', by: jonas.id, at: now }, handedOver: { by: jonas.id, at: now } })

    const { reading, text } = paperReading(dollars)
    const rate = 1.08
    file(db, brandt, { bytes: invoice, name: 'Hudson_HRB-20418.pdf', source: 'mail', at: ago(9), userId: null, data: { reading, mail: { from: 'billing@hudson-router-bits.example', subject: 'Invoice HRB-20418', date: `${ago(9)}T14:20:00.000Z` } }, fields: { text, number: dollars.number, date: dollars.date, dueDate: dollars.dueDate, partnerName: dollars.from.name, currency: 'USD', fxAmount: dollars.amount, fxRate: rate, amount: Math.round(dollars.amount / rate), readState: 'done' } })

    long.forEach(([title, kind, years], i) => file(db, weber, { bytes: old[i]!, name: `${title}.pdf`, source: 'upload', at: oldDate(years, i), userId: mehmet.id, fields: { kind, title: `${title} ${y - years}`, status: 'filed', folder: String(y - years), date: oldDate(years, i), text: title } }))
    lastJanuary(db, weber.id, ago(0) < makeDate(y, 1, 10) ? y - 1 : y, mehmet.id, chief.id)
    const extract = file(db, weber, { bytes: waiting, name: 'Kontoauszug November.pdf', source: 'upload', at: makeDate(y - 9, 12, 2), userId: mehmet.id, fields: { kind: 'bank', title: `Kontoauszug November ${y - 9}`, status: 'filed', folder: String(y - 9), date: makeDate(y - 9, 11, 30), text: 'Kontoauszug November' } })
    const open = db.insert('documentDisposals', { year: y, status: 'waiting', note: 'Kontoauszüge der Praxis', createdAt: now, createdBy: mehmet.id, submittedAt: now, submittedBy: mehmet.id })
    db.insert('documentDisposalItems', { disposalId: open, documentId: extract.id, clientId: weber.id, name: extract.title, kind: extract.kind, date: extract.date, keepUntil: extract.keepUntil, size: extract.size, sha: extract.sha })
  })
}

/** The run of last January. Its documents are gone, only the proof is left. */
function lastJanuary(db: Db, clientId: number, y: number, first: number, second: number): void {
  const [made, released] = [`${y}-01-08T08:40:00.000Z`, `${y}-01-09T09:15:00.000Z`]
  const id = db.insert('documentDisposals', { year: y, note: 'Jahreslauf', status: 'released', createdAt: made, createdBy: first, submittedAt: made, submittedBy: first, releasedAt: released, releasedBy: second })
  ;(['invoice_in', 'invoice_in', 'bank', 'letter'] as const).forEach((kind, i) => {
    const date = makeDate(y - (kind === 'letter' ? 7 : 9), 2 + i, 11)
    // Really filed and really erased, so that their numbers are used up as well.
    const documentId = saveDocument(db, { clientId, name: 'alt.txt', mime: 'text/plain', bytes: new TextEncoder().encode(`${kind} ${date}`), kind, date })
    const [sha] = eraseDocument(db, documentId)
    forgetBytes(db, [sha!])
    db.insert('documentDisposalItems', { disposalId: id, documentId, clientId, name: '', kind, date, keepUntil: keepUntil(kind, date), size: 48_210 + i * 9_113, sha: sha!, state: 'deleted' })
  })
  seal(db, db.one<Run>('SELECT * FROM documentDisposals WHERE id = ?', [id])!, `${y}-01-09T09:15:20.000Z`)
}
