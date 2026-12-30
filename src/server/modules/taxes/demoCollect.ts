import { addDays, formatDate, makeDate, today } from '../../../core/dates.ts'
import { type Cents, formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { moneyCell, renderPdf } from '../../pdf.ts'
import { saveDocument } from '../files/service.ts'

const euro = (n: number): Cents => Math.round(n * 100)
type Row = [line: string, purpose: string, month: number, day: number, amount: number, part: number | null, note: string, paper: boolean]

/** Thomas Kern signs in himself and has collected receipts since spring; one line is already in the return. */
export async function demoCollect(db: Db, kern: Client, returnId: number, by: number | null): Promise<void> {
  const y = demoYear()
  const hash = db.value<string>("SELECT passwordHash FROM users WHERE email = 'brandt@openkanzlei.example'")
  const at = (month: number, day: number) => [makeDate(y, month, day), addDays(today(), -2)].sort()[0]!
  const rows: Row[] = [
    ['health', 'medical', 2, 11, 380, 0, 'Zahnarztpraxis am Markt, Inlay', true], ['health', 'medical', 5, 6, 289.9, 60, 'Optik Kocher, Brille Lena', true], ['health', 'medical', 9, 23, 24.65, null, 'Apotheke, Zuzahlungen', false],
    ['household', 'craftsmen', 6, 18, 214.2, 148.75, 'Dachdeckerei Ulmer, Rinne', true], ['household', 'services', 10, 2, 340, 340, 'Gartenpflege Seitz', false],
    ['work:A', 'tools', 3, 4, 239, null, 'Schreibtischstuhl', true], ['work:A', 'tools', 4, 14, 49.9, null, 'Fachbuch Messtechnik', false],
  ]
  const papers = await Promise.all(rows.map(([, , month, day, amount, , note, paper]) => paper ? renderPdf({ content: [{ text: note.split(',')[0]!, style: 'title' }, { text: `Rechnung vom ${formatDate(at(month, day))} an Familie Kern, Lindenweg 5, Michelfeld`, margin: [0, 8, 0, 12] }, { table: { widths: ['*', 80], body: [[note.split(', ')[1] ?? note, moneyCell(euro(amount))], [{ text: 'Summe', bold: true }, moneyCell(euro(amount), { bold: true })]] } }, { text: `Betrag ${formatEuro(euro(amount))} per Überweisung erhalten.`, margin: [0, 12, 0, 0] }] }) : null))
  db.tx(() => {
    const userId = db.insert('users', { email: 'kern@openkanzlei.example', name: 'Thomas Kern', kind: 'client', role: 'client', passwordHash: hash, createdAt: `${addDays(today(), -220)}T09:00:00.000Z` })
    db.insert('clientAccess', { userId, clientId: kern.id, perms: JSON.stringify({ stammdaten: 'read', belege: 'write', steuern: 'read' }), approve: 1 })
    for (const [i, [key, purpose, month, day, amount, part, note]] of rows.entries()) {
      const date = at(month, day)
      const bytes = papers[i]
      const documentId = bytes && saveDocument(db, { clientId: kern.id, name: `${note.split(',')[0]}.pdf`, mime: 'application/pdf', bytes, kind: 'tax', status: 'filed', title: note, date, amount: euro(amount), source: 'portal', data: { taxReturn: returnId, year: y }, userId })
      const taken = key === 'work:A'
      if (documentId) db.insert('taxFieldDocuments', { returnId, path: `paper:${key}`, documentId })
      if (documentId && taken) db.insert('taxFieldDocuments', { returnId, path: `costs:A/1/${purpose}`, documentId })
      db.insert('taxReceipts', { returnId, key, documentId, purpose, date, amount: euro(amount), part: part === null ? null : euro(part), note, createdAt: `${date}T18:20:00.000Z`, createdBy: userId, takenAt: taken ? `${addDays(today(), -9)}T09:00:00.000Z` : null, takenBy: taken ? by : null })
    }
  })
}
