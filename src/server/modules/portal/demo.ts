import { addDays, formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoYear } from '../../demo.ts'
import type { Area, Client } from '../../module.ts'
import { letterPdf, renderPdf } from '../../pdf.ts'
import { file } from '../documents/demo.ts'
import { type Paper, paperPdf, paperReading } from '../documents/demoPapers.ts'
import { saveDocument } from '../files/service.ts'
import type { EntryRow } from '../ledger/service.ts'
import { writeAccess } from '../system/admission.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { record, writeProof } from './approvals.ts'
import { askClient, notify, requestApproval, shareWithClient } from './service.ts'

const ago = (days: number, time = '09:12') => `${addDays(today(), -days)}T${time}:00.000Z`
const p = (text: string) => ({ text, margin: [0, 0, 0, 8] as [number, number, number, number] })

type Line = [from: number, daysAgo: number, time: string, text: string, internal?: boolean]

/** A receipt the client sent for a payment. It was paid with 2 % discount, so the firm has to look at it and connect it. */
async function answeredReceipt(db: Db, client: Client, clerk: number, sender: number): Promise<void> {
  const paid = db.one<EntryRow>("SELECT * FROM entries e WHERE clientId = ? AND text = 'Fahrzeugbeschriftung' AND NOT EXISTS (SELECT 1 FROM documentEntries d WHERE d.entryId = e.id) ORDER BY date DESC LIMIT 1", [client.id])
  if (!paid) return
  const paper: Paper = { from: { name: 'Werbetechnik Kocher', street: 'Lindenweg 4', zip: '74532', city: 'Ilshofen', country: 'DE', vatId: null, iban: null }, to: client, number: 'WK-3318', date: addDays(paid.date, -6), dueDate: addDays(paid.date, 8), amount: Math.round(paid.amount / 0.98), rate: 19, category: 'S', items: [{ name: 'Folienbeschriftung Transporter, beidseitig', share: 0.8 }, { name: 'Montage', share: 0.2 }] }
  const { reading, text } = paperReading(paper)
  const doc = file(db, client, { bytes: await paperPdf(paper, 5), name: 'Werbetechnik-Kocher_WK-3318.pdf', source: 'portal', at: addDays(today(), -1), userId: sender, data: { reading }, fields: { text, folder: 'Portal', number: paper.number, date: paper.date, dueDate: paper.dueDate, partnerName: paper.from.name, amount: paper.amount, currency: 'EUR', readState: 'done' } })
  const request = askClient(db, { clientId: client.id, kind: 'document', title: `Beleg fehlt: ${paid.text}, ${formatEuro(paid.amount)}`, text: `Buchung vom ${formatDate(paid.date)}. Bitte laden Sie die Rechnung oder Quittung hoch.`, area: 'belege', ref: `entry:${paid.id}`, userId: clerk })
  db.insert('portalRequestFiles', { requestId: request, documentId: doc.id })
  db.update('portalRequests', request, { status: 'answered', answer: 'Hier ist die Rechnung, wir haben 2 % Skonto abgezogen.', answeredBy: sender, answeredAt: ago(1, '08:31'), createdAt: ago(4) })
}

/** What passes between the firm and two of its clients. */
export async function demoPortal(db: Db): Promise<void> {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const person = (email: string) => db.value<number>('SELECT id FROM users WHERE email = ?', [`${email}@openkanzlei.example`])!
  const [johanna, mehmet, clara, jonas] = [person('demo'), person('mehmet'), person('clara'), person('brandt')]
  const brandt = demoClient(db, 'brandt')
  const linde = demoClient(db, 'linde')
  const y = demoYear()
  db.run('UPDATE clientAccess SET manage = 1 WHERE userId = ? AND clientId = ?', [jonas, brandt.id])
  const hash = db.value<string>('SELECT passwordHash FROM users WHERE id = ?', [jonas])!
  const guest = (email: string, name: string, clientId: number, perms: Partial<Record<Area, string>>, approve: number) => {
    const userId = db.insert('users', { email: `${email}@openkanzlei.example`, name, kind: 'client', role: 'client', passwordHash: hash, createdAt: ago(200) })
    db.insert('clientAccess', { userId, clientId, perms: JSON.stringify(perms), approve })
    return userId
  }
  const petra = guest('petra', 'Petra Brandt', brandt.id, { stammdaten: 'read', belege: 'write', lohn: 'write', auftrag: 'write' }, 0)
  const desk = db.insert('peopleGroups', { clientId: brandt.id, name: 'Büro', perms: JSON.stringify({ stammdaten: 'read', belege: 'write', auftrag: 'write', bank: 'read' }), createdAt: ago(90), createdBy: jonas })
  writeAccess(db, guest('miriam', 'Miriam Brandt', brandt.id, {}, 0), { clientId: brandt.id, perms: {}, groupId: desk })
  const marta = guest('linde', 'Marta Linde', linde.id, { stammdaten: 'read', belege: 'write', rewe: 'read', bank: 'read', steuern: 'read', abschluss: 'read' }, 1)

  const letter = async (client: Client, subject: string, paragraphs: string[], daysAgo: number, title = subject) =>
    saveDocument(db, {
      clientId: client.id, name: `${title.replace(/[^\p{L}\d]+/gu, '-')}.pdf`, title, mime: 'application/pdf', kind: 'letter', status: 'filed', folder: 'Schriftverkehr', date: addDays(today(), -daysAgo), userId: johanna, source: 'portal',
      bytes: await letterPdf(db, { to: { ...client }, date: addDays(today(), -daysAgo), subject, facts: [['Mandant', String(client.number)], ['Ihr Kontakt', 'Johanna Sommer']], content: [...paragraphs.map(p), { text: `Freundliche Grüße\n\n${firm.owner}\n${firm.name}`, margin: [0, 10, 0, 0] }] }),
    })

  // Letters to release: two are open, one was released and one sent back earlier.
  const fee = await letter(brandt, `Vergütung für das Jahr ${y + 1}`, [
    'Guten Tag, Herr Brandt,', `für ${y + 1} schlagen wir vor, die laufende Buchführung wie bisher monatlich pauschal mit 450,00 Euro zuzüglich Umsatzsteuer abzurechnen. Die Lohnabrechnung kostet weiterhin 14,50 Euro je Person und Monat.`,
    'Der Jahresabschluss und die Steuererklärungen werden nach der Steuerberatervergütungsverordnung abgerechnet. Die Vereinbarung gilt für ein Jahr und verlängert sich nicht von selbst.', 'Wenn Sie einverstanden sind, geben Sie dieses Schreiben bitte frei.',
  ], 3)
  requestApproval(db, { clientId: brandt.id, title: `Vergütung ${y + 1}`, message: 'Unverändert zum Vorjahr. Bitte bis zum Monatsende freigeben, damit die Vereinbarung rechtzeitig gilt.', documentId: fee, ref: 'demo:fee', area: 'stammdaten', due: addDays(today(), 9), userId: johanna })
  const prepay = await letter(linde, 'Antrag auf Herabsetzung der Vorauszahlungen', [
    'Guten Tag, Frau Linde,', 'Ihr Gewinn liegt in diesem Jahr unter dem des Vorjahres. Wir möchten deshalb beim Finanzamt beantragen, die Vorauszahlungen zur Einkommensteuer ab dem nächsten Termin herabzusetzen (§ 37 Abs. 3 EStG).', 'Bitte bestätigen Sie uns, dass wir den Antrag so stellen dürfen.',
  ], 2)
  requestApproval(db, { clientId: linde.id, title: 'Antrag auf niedrigere Vorauszahlungen', message: 'Nach Ihrer Freigabe schicken wir den Antrag an das Finanzamt.', documentId: prepay, ref: 'demo:prepay', area: 'steuern', due: addDays(today(), 5), userId: johanna })
  const past = (title: string, message: string, documentId: number, days: number) => {
    const sha = db.value<string>('SELECT sha FROM documents WHERE id = ?', [documentId])
    return db.insert('approvals', { clientId: brandt.id, ref: `demo:past:${documentId}`, area: 'stammdaten', title, message, documentId, sha, requestedBy: johanna, requestedAt: ago(days, '14:20') })
  }
  const jonasSays = { userId: jonas, name: 'Jonas Brandt', email: 'brandt@openkanzlei.example', method: 'password' as const }
  const order = await letter(brandt, 'Auftrag für den Antrag auf Forschungszulage', ['Guten Tag, Herr Brandt,', 'Sie beauftragen uns, für die Entwicklung Ihres Klemmsystems die Bescheinigung nach dem Forschungszulagengesetz zu beantragen und die Zulage beim Finanzamt festsetzen zu lassen.', 'Wir rechnen nach Zeit ab, höchstens acht Stunden.'], 74)
  const released = past('Auftrag Forschungszulage', 'Wie besprochen, mit einer Obergrenze von acht Stunden.', order, 74)
  record(db, released, { ...jonasSays, decision: 'approved', comment: null }, ago(72, '18:41'))
  await writeProof(db, released)
  const notice = await letter(brandt, 'Schreiben an Ihre Kunden zur neuen Bankverbindung', ['Sehr geehrte Damen und Herren,', 'unsere Bankverbindung hat sich geändert. Bitte überweisen Sie künftige Rechnungen auf das unten genannte Konto.'], 41, 'Kundenschreiben Bankverbindung')
  const returned = past('Kundenschreiben Bankverbindung', 'Bitte prüfen Sie den Text, bevor wir ihn verschicken.', notice, 41)
  record(db, returned, { ...jonasSays, decision: 'rejected', comment: 'Bitte noch erwähnen, dass das alte Konto bis Ende des Jahres offen bleibt.' }, ago(40, '07:55'))
  await writeProof(db, returned)

  const thread = (client: Client, subject: string, area: Area, assignedTo: number, status: 'open' | 'done', lines: Line[]) => {
    const firmSide = (id: number) => [johanna, mehmet, clara].includes(id)
    const shown = lines.filter((l) => !l[4])
    const last = shown.at(-1)!
    const id = db.insert('portalThreads', { clientId: client.id, area, subject, status, assignedTo, createdAt: ago(lines[0]![1], lines[0]![2]), createdBy: lines[0]![0], lastAt: ago(last[1], last[2]), lastFrom: firmSide(last[0]) ? 'firm' : 'client' })
    const messages = lines.map(([userId, days, time, text, internal]) => ({ userId, at: ago(days, time), id: db.insert('portalMessages', { threadId: id, clientId: client.id, userId, side: firmSide(userId) ? 'firm' : 'client', internal: internal ? 1 : 0, text, at: ago(days, time) }) }))
    // Everybody has read up to the own last message; finished threads are read by all.
    for (const userId of [johanna, mehmet, clara, client.id === brandt.id ? jonas : marta, ...(client.id === brandt.id ? [petra] : [])]) {
      const seen = status === 'done' ? messages.at(-1) : messages.findLast((m) => m.userId === userId)
      if (seen) db.insert('portalReads', { threadId: id, userId, messageId: seen.id, at: seen.at })
    }
    return messages
  }
  thread(brandt, 'Neuer Transporter: kaufen oder leasen', 'stammdaten', johanna, 'open', [
    [jonas, 4, '06:48', 'Guten Morgen, Frau Sommer, unser alter Transporter macht es nicht mehr lange. Der Händler bietet einen neuen für 38.900 Euro netto an oder Leasing für 529 Euro im Monat über 48 Monate. Was ist für uns besser?'],
    [johanna, 4, '10:15', 'Guten Tag, Herr Brandt, das rechne ich Ihnen gern durch. Brauchen Sie das Fahrzeug noch in diesem Jahr, und wie viele Kilometer fahren Sie damit im Jahr?'],
    [mehmet, 3, '08:02', 'Der alte Transporter ist geleast, der Vertrag läuft noch fünf Monate. Bitte bei der Rechnung bedenken.', true],
    [jonas, 1, '16:37', 'Lieferung wäre im Februar. Wir fahren etwa 22.000 Kilometer im Jahr, fast nur im Landkreis.'],
  ])
  thread(brandt, 'Lohn: neue Mitarbeiterin ab nächstem Monat', 'lohn', clara, 'open', [
    [petra, 9, '09:30', 'Hallo Frau Neumann, ab dem nächsten Monat fängt Frau Yilmaz im Büro an, 20 Stunden in der Woche. Was brauchen Sie von uns?'],
    [clara, 8, '11:05', 'Guten Tag, Frau Brandt, bitte schicken Sie uns den Arbeitsvertrag, die Steuer-Identifikationsnummer, die Sozialversicherungsnummer und den Namen der Krankenkasse. Die Anmeldung übernehmen wir.'],
  ])
  const statement = await renderPdf({ content: [{ text: 'VR Bank', style: 'title' }, { text: 'Zins- und Tilgungsplan', style: 'h2' }, p('Darlehen zur Finanzierung des Maschinenparks'), p('Tilgung monatlich 1.500,00 Euro, Zinssatz 4,05 % im Jahr, fest bis zum Ende der Laufzeit.')] })
  const plan = saveDocument(db, { clientId: brandt.id, name: 'Tilgungsplan-VR-Bank.pdf', title: 'Tilgungsplan VR Bank', mime: 'application/pdf', bytes: statement, kind: 'contract', status: 'filed', folder: 'Verträge', source: 'portal', userId: jonas })
  const talk = thread(brandt, 'Tilgungsplan der Bank', 'stammdaten', mehmet, 'done', [
    [mehmet, 33, '08:20', 'Guten Tag, Herr Brandt, für die Abstimmung des Darlehens fehlt uns der aktuelle Tilgungsplan. Können Sie ihn hochladen?'],
    [jonas, 32, '17:10', 'Hier ist er.'],
    [mehmet, 31, '07:58', 'Danke, das passt zu unseren Zahlen.'],
  ])
  db.insert('portalAttachments', { messageId: talk[1]!.id, documentId: plan })
  db.insert('portalShares', { clientId: brandt.id, documentId: plan, area: 'belege', folder: 'Verträge', side: 'client', createdBy: jonas, createdAt: ago(32, '17:10'), seenAt: ago(31), seenBy: mehmet })
  thread(linde, 'Neue Kasse ab Januar', 'stammdaten', mehmet, 'open', [[marta, 2, '19:22', 'Guten Abend, ich bekomme im Januar eine neue Kasse. Muss ich sie beim Finanzamt melden, und brauchen Sie etwas davon?']])

  askClient(db, { clientId: brandt.id, kind: 'question', title: 'Geschenke an Kunden über 50 Euro?', text: 'Haben Sie in diesem Jahr einem Kunden Geschenke für zusammen mehr als 50 Euro gemacht? Dann dürfen wir sie nicht abziehen (§ 4 Abs. 5 Nr. 1 EStG). Bitte nennen Sie uns Name und Betrag, sonst genügt ein Nein.', due: addDays(today(), 6), area: 'belege', userId: mehmet })
  askClient(db, { clientId: brandt.id, kind: 'document', title: `Inventurliste zum 31.12.${y}`, text: 'Holz, Beschläge und angefangene Aufträge, bewertet zu Einkaufspreisen. Ein Foto der Liste reicht.', due: addDays(today(), 16), area: 'belege', userId: johanna })
  const asked = askClient(db, { clientId: brandt.id, kind: 'question', title: 'Bewirtung im Gasthof Rössle', text: 'Wer war dabei, und was war der Anlass?', area: 'belege', userId: mehmet })
  db.update('portalRequests', asked, { status: 'answered', answer: 'Herr Lenz und Frau Krämer vom Architekturbüro, wir haben die Treppen für das Hotel besprochen.', answeredBy: jonas, answeredAt: ago(1, '12:04'), createdAt: ago(3) })
  askClient(db, { clientId: linde.id, kind: 'document', title: 'Pachtvertrag Terrasse', text: 'Die Abbuchung der Stadt ist neu. Bitte schicken Sie uns den Vertrag dazu.', due: addDays(today(), 8), area: 'belege', userId: mehmet })

  await answeredReceipt(db, brandt, mehmet, jonas)

  const tips = await letter(brandt, 'Aufbewahrung: Was Sie ab Januar wegwerfen dürfen', ['Guten Tag, Herr Brandt,', `Rechnungen und Kontoauszüge aus dem Jahr ${y - 8} und früher dürfen Sie ab dem 1. Januar ${y + 1} vernichten, Bücher und Jahresabschlüsse aus dem Jahr ${y - 10} und früher ebenfalls. Entscheidend ist das Jahr, in dem das Dokument entstanden ist oder die letzte Eintragung gemacht wurde (§ 147 AO).`, 'Ausnahme: Unterlagen zu offenen Steuerbescheiden oder laufenden Prüfungen bleiben bitte liegen.'], 6, 'Aufbewahrungsfristen')
  shareWithClient(db, { clientId: brandt.id, documentId: tips, note: 'Kurz zum Jahreswechsel.', userId: johanna })
  notify(db, { userId: johanna, clientId: brandt.id, title: 'Neue Nachricht von Jonas Brandt', href: `/m/${brandt.id}/nachrichten` })
  notify(db, { userId: mehmet, clientId: linde.id, title: 'Neue Nachricht von Marta Linde', href: `/m/${linde.id}/nachrichten` })

  // Two talks are agreed, more times are on offer for the coming weeks.
  const office = { place: 'Gerbergasse 12, Besprechungszimmer', video: null }
  const call = { place: null, video: 'https://video.openkanzlei.example/sommer' }
  const slot = (userId: number, day: string, time: string, where: typeof office | typeof call, minutes = 45) => {
    const at = `${day}T${time}`
    return { at, minutes, userId, ...where, slotId: db.insert('appointmentSlots', { userId, at, minutes, ...where, createdAt: ago(8), createdBy: userId }) }
  }
  const agreed = (of: ReturnType<typeof slot>, clientId: number, guestId: number, subject: string) =>
    db.insert('appointments', { ...of, uid: `${crypto.randomUUID()}@openkanzlei`, clientId, guestId, subject, createdAt: ago(3, '18:20'), createdBy: guestId })
  const day = (days: number) => nextWorkday(addDays(today(), days), 'BW')
  agreed(slot(johanna, day(6), '10:00', office), brandt.id, jonas, 'Transporter kaufen oder leasen, Investitionsabzugsbetrag')
  agreed(slot(mehmet, day(9), '14:00', call, 30), linde.id, marta, 'Neue Kasse: was ist zu melden?')
  for (const days of [6, 13, 20]) for (const time of ['11:00', '14:00', '15:00']) slot(johanna, day(days), time, office)
  for (const days of [8, 16]) for (const time of ['09:00', '09:45', '10:30']) slot(mehmet, day(days), time, call, 30)
}
