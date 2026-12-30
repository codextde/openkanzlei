import { addDays, formatDate, today, weekday } from '../../../core/dates.ts'
import { courtOf, standardOn } from '../../../core/legal/xjustiz.ts'
import type { Db } from '../../db.ts'
import { renderPdf } from '../../pdf.ts'
import { zipOf } from '../reports/package.ts'
import type { MatterRow } from './base.ts'
import { fileMessage } from './received.ts'

const text = 'In dem Rechtsstreit Brandt gegen Winkler wird Termin zur Güteverhandlung bestimmt. Das persönliche Erscheinen von Jonas Brandt ist angeordnet. Um Rücksendung des Empfangsbekenntnisses wird gebeten.'
export const summons = (): Promise<Uint8Array> => renderPdf({ content: [{ text: 'Landgericht Heilbronn', bold: true, margin: [0, 40, 0, 20] }, { text: 'Ladung (Beispiel)', bold: true, margin: [0, 0, 0, 12] }, text] })

/** A summons that came through the beA, and an answer to the court that waits to be sent. */
export function demoMessages(db: Db, matter: MatterRow, paper: Uint8Array, userId: number): void {
  const now = today()
  const yesterday = addDays(now, -1)
  const day = addDays(yesterday, Math.min(0, 5 - weekday(yesterday)))
  const planned = db.one<{ at: string; place: string }>("SELECT at, place FROM legalHearings WHERE matterId = ? AND state = 'planned' ORDER BY at", [matter.id])
  const sender = matter.court!
  fileMessage(db, matter, {
    zip: zipOf([{ name: 'Ladung.pdf', bytes: paper }]), files: [{ name: 'Ladung.pdf', title: 'Ladung zur Güteverhandlung', kind: '012', date: day, bytes: paper }],
    record: { version: standardOn(day), id: 'demo-ladung', answers: '', at: day, sender, court: courtOf(sender)?.code ?? null, theirRef: matter.courtRef ?? '', ourRef: matter.number, area: '047', title: 'Ladung zur Güteverhandlung', urgent: false, documents: [{ files: ['Ladung.pdf'], title: 'Ladung zur Güteverhandlung', kind: '012', date: day, receipt: true }], hearings: planned ? [{ at: planned.at, kind: 'settlement', label: 'Güteverhandlung', place: planned.place }] : [], receipt: null },
  }, userId)
  const letter = db.value<number>("SELECT d.id FROM legalDocuments l JOIN documents d ON d.id = l.documentId WHERE l.matterId = ? AND d.mime = 'application/pdf' ORDER BY d.id", [matter.id])!
  db.insert('legalMessages', {
    matterId: matter.id, recipient: sender, reference: matter.courtRef, subject: 'Vergleichsvorschlag', documents: JSON.stringify([letter]), createdAt: new Date().toISOString(), createdBy: userId,
    body: `Sehr geehrte Damen und Herren,\n\ndie Klägerin ist bereit, sich zu vergleichen. Sie lässt 500 € von der Schlussrechnung nach, wenn der Rest bis zum ${formatDate(addDays(now, 28))} auf unserem Anderkonto eingeht.`,
    record: JSON.stringify({ court: courtOf(sender)?.code, reference: 'number', area: '047', roles: 'claim', answering: false, urgent: false, title: 'Tischlerei Brandt GmbH ./. Möbelhaus Winkler e.K.', kinds: ['015', '015'], personIds: [], clientIsPerson: false, id: crypto.randomUUID(), ids: [crypto.randomUUID(), crypto.randomUUID()] }),
  })
}
