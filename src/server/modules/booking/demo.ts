import { addDays, addMonths, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { type Batch, commitBatch, post } from '../ledger/service.ts'
import { demoChart } from './demoChart.ts'
import { addNote, askAboutEntry } from './notes.ts'
import { bookDue, type LineTemplate, type RecurringInput, saveAccrual, saveRecurring } from './recurring.ts'
import { saveTemplate } from './templates.ts'

/** Contracts and templates; the months before the last one are booked, the current month waits in the due list. */
export function bookingDemo(db: Db): void {
  const y = demoYear()
  const end = demoEnd()
  const userId = db.value<number>("SELECT MIN(id) FROM users WHERE kind = 'staff'")
  const bookedUntil = addDays(`${end.slice(0, 7)}-01`, -1)
  const repeat = (client: Client, name: string, every: RecurringInput['every'], day: number, entry: LineTemplate, start = `${y}-01`) => saveRecurring(db, client.id, { name, every, day, start, end: null, paused: false, entry }, undefined, userId)
  const bank = (account: string, amount: number, contra: string, text: string, taxKey: string | null = null, extra: Partial<LineTemplate> = {}): LineTemplate => ({ amount, side: 'H', account, contra, taxKey, text, ...extra })

  db.tx(() => {
    const brandt = demoClient(db, 'brandt')
    const linde = demoClient(db, 'linde')
    const nordlicht = demoClient(db, 'nordlicht')
    const petersen = demoClient(db, 'petersen')

    repeat(brandt, 'Abfallentsorgung', 'month', 22, bank('1200', 8925, '4969', 'Abfallentsorgung {Monat}', '9', { cost1: '100', doc1: 'ABF-{MM}' }))
    repeat(brandt, 'Wartung CAD-Software', 'month', 5, bank('1200', 14875, '4806', 'CAD-Wartung {MM}/{Jahr}', '9', { cost1: '300' }))
    repeat(brandt, 'Wartung Absauganlage', 'quarter', 15, bank('1200', 35700, '4805', 'Wartung Absauganlage Q{Quartal}', '9', { cost1: '100' }), `${y}-02`)
    repeat(brandt, 'Beitrag Handwerkskammer', 'year', 12, bank('1200', 41200, '4380', 'Handwerkskammer {Jahr}', null, { cost1: '300' }), `${y}-06`)
    const paid = `${y}-03-02`
    if (paid < end) {
      post(db, brandt.id, [{ ...bank('1200', 216_000, '4360', 'Maschinenversicherung März bis Februar', null, { doc1: `MV-${y}` }), date: paid }], { origin: 'recurring', userId })
      saveAccrual(db, brandt, { name: 'Maschinenversicherung', amount: 216_000, account: '4360', accrualAccount: '0980', from: `${y}-03-01`, to: addDays(`${y + 1}-03-01`, -1), by: 'months', doc1: `MV-${y}`, transferOn: paid }, userId)
    }
    repeat(linde, 'GEMA', 'quarter', 10, bank('1800', 9630, '6430', 'GEMA Q{Quartal}/{Jahr}', '8'))
    repeat(linde, 'Kassenwartung', 'month', 20, bank('1800', 4165, '6495', 'Kassenwartung {Monat}', '9'))
    repeat(nordlicht, 'Serverüberwachung', 'month', 12, bank('1800', 11900, '6495', 'Serverüberwachung {MM}/{Jahr}', '9'))
    repeat(nordlicht, 'Beitrag Handelskammer', 'year', 18, bank('1800', 18000, '6420', 'Handelskammer {Jahr}'), `${y}-04`)
    repeat(petersen, 'Rundfunkbeitrag', 'quarter', 15, bank('1200', 1836, '4390', 'Rundfunkbeitrag Q{Quartal}'), `${y}-02`)

    const lockBefore = addMonths(`${end.slice(0, 7)}-01`, -1)
    for (const client of [brandt, linde, nordlicht, petersen]) {
      bookDue(db, client.id, bookedUntil, null, userId)
      for (const batch of db.all<Batch>(`SELECT * FROM batches WHERE clientId = ? AND "end" < ? AND status = 'open' ORDER BY start, id`, [client.id, lockBefore])) commitBatch(db, client.id, batch.id, userId)
    }

    const codes: Record<string, string> = { Bankgebühren: 'bg', Bewirtung: 'bw', Bürobedarf: 'bb', Porto: 'po' }
    const firm: [Client, [name: string, entry: Partial<LineTemplate>][]][] = [
      [brandt, [
        ['Bankgebühren', { side: 'H', account: '1200', contra: '4970', text: 'Kontoführung' }], ['Bewirtung', { side: 'H', contra: '4650', taxKey: '9', text: 'Bewirtung …' }], ['Bürobedarf', { side: 'H', contra: '4930', taxKey: '9', text: 'Bürobedarf' }],
        ['Porto', { side: 'H', account: '1000', contra: '4910', text: 'Briefmarken' }], ['Privatentnahme', { side: 'H', account: '1200', contra: '1800', text: 'Privatentnahme' }],
      ]],
      [nordlicht, [
        ['Bankgebühren', { side: 'H', account: '1800', contra: '6855', text: 'Kontoführung' }], ['Bewirtung', { side: 'H', contra: '6640', taxKey: '9', text: 'Bewirtung …' }], ['Bürobedarf', { side: 'H', contra: '6815', taxKey: '9', text: 'Bürobedarf' }],
        ['Porto', { side: 'H', account: '1600', contra: '6800', text: 'Briefmarken' }], ['Privatentnahme', { side: 'H', account: '1800', contra: '2100', text: 'Privatentnahme' }],
      ]],
    ]
    for (const [client, list] of firm) for (const [name, entry] of list) saveTemplate(db, client, { name, code: codes[name], firmWide: true, entry }, userId)
    saveTemplate(db, brandt, { name: 'Diesel Transporter', code: 'di', firmWide: false, entry: { side: 'H', account: '1200', contra: '4530', taxKey: '9', text: 'Diesel', cost1: '200' } }, userId)
    saveTemplate(db, brandt, { name: 'Tilgung Darlehen', firmWide: false, entry: { amount: 150_000, side: 'H', account: '1200', contra: '0650', text: 'Tilgung Darlehen' } }, userId)
    saveTemplate(db, linde, { name: 'Einzahlung Tageseinnahmen', firmWide: false, entry: { side: 'S', account: '1800', contra: '1600', text: 'Einzahlung Tageseinnahmen' } }, userId)
    demoChart(db, userId)
    questions(db, brandt, userId)
  })
}

/** One question the client has answered, one that waits, and a to-do of the firm. */
function questions(db: Db, client: Client, userId: number | null): void {
  const last = (contra: string) => db.value<number>('SELECT id FROM entries WHERE clientId = ? AND contra = ? AND reversal = 0 ORDER BY date DESC, id DESC LIMIT 1', [client.id, contra])
  const [lettering, meal, service] = [last('4600'), last('4650'), last('4805')]
  if (lettering) {
    const id = askAboutEntry(db, client.id, { entryId: lettering, text: 'Gehört die Beschriftung zum neuen Transporter?' }, userId)
    const person = db.value<number>("SELECT u.id FROM users u JOIN clientAccess a ON a.userId = u.id WHERE a.clientId = ? AND u.kind = 'client' ORDER BY u.id LIMIT 1", [client.id])
    db.update('portalRequests', id, { status: 'answered', answer: 'Nein, wir haben den alten Sprinter neu beklebt.', answeredBy: person, answeredAt: new Date().toISOString() })
  }
  if (meal) askAboutEntry(db, client.id, { entryId: meal, text: 'Wer war beim Essen dabei, und was war der Anlass?', due: addDays(today(), 7) }, userId)
  if (service) addNote(db, client.id, { entryId: service, text: 'Rechnung mit dem Wartungsvertrag vergleichen, die Pauschale war bis Sommer niedriger.', todo: true }, userId)
}
