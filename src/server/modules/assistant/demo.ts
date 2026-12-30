import type { Content } from 'pdfmake/interfaces'
import { addDays, addMonths, formatDate, formatMonth, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd } from '../../demo.ts'
import { renderPdf } from '../../pdf.ts'
import { fiscalYearAt } from '../clients/index.ts'
import type { MatterRow } from '../legal/base.ts'
import { fileInto } from '../legal/files.ts'
import { bwa } from '../reports/service.ts'
import type { RecipeField } from './recipes.ts'
import type { Source } from './tools.ts'

const recipes: { name: string; description: string; prompt: string; fields: RecipeField[]; sources: Source[]; letter: boolean; shared: boolean; by: string }[] = [
  {
    name: 'Monatsbrief zur BWA', description: 'Erklärt dem Mandanten den Monat in einfachen Worten.', letter: true, shared: true, by: 'demo@openkanzlei.example', sources: ['figures'],
    prompt: 'Schreiben Sie dem Mandanten zur BWA für {Monat}, höchstens acht Sätze, ohne Fachbegriffe. Zuerst Umsatz und Ergebnis mit Vorjahr, dann die drei größten Veränderungen mit Betrag und dem Konto, von dem sie kommen. Zum Schluss eine Sache, auf die er im nächsten Monat achten soll.',
    fields: [{ label: 'Monat', kind: 'month', options: [], required: true }],
  },
  {
    name: 'Bescheid erklären', description: 'Was das Finanzamt will, bis wann, und was zu tun ist.', letter: false, shared: true, by: 'demo@openkanzlei.example', sources: ['documents'],
    prompt: 'Erklären Sie den Bescheid in einfachen Worten, für {Leser}. Erstens: Was wurde festgesetzt, was ist zu zahlen, bis wann? Zweitens: Wo weicht der Bescheid von dem ab, was eingereicht wurde? Drittens: Was ist jetzt zu tun, mit Datum?',
    fields: [{ label: 'Bescheid', kind: 'document', options: [], required: true }, { label: 'Leser', kind: 'choice', options: ['den Mandanten', 'die Sachbearbeitung'], required: true }],
  },
  {
    name: 'Fragen vor dem Jahresabschluss', description: 'Liste offener Punkte aus den Konten.', letter: false, shared: true, by: 'mehmet@openkanzlei.example', sources: ['figures', 'documents'],
    prompt: 'Sehen Sie die Konten des Jahres {Jahr} durch und schreiben Sie eine Liste von Fragen an den Mandanten: ungeklärte Posten, auffällige Beträge, Rechnungen ohne Zahlung seit mehr als 90 Tagen, private Anteile. Je Frage das Konto und die Buchung nennen. Keine Fragen, deren Antwort schon aus einem Beleg hervorgeht.',
    fields: [{ label: 'Jahr', kind: 'text', options: [], required: true }, { label: 'Darauf besonders achten', kind: 'long', options: [], required: false }],
  },
  {
    name: 'Notiz für die Übergabe', description: 'Stand beim Mandanten auf einer halben Seite.', letter: false, shared: false, by: 'demo@openkanzlei.example', sources: ['figures', 'documents'],
    prompt: 'Fassen Sie auf einer halben Seite zusammen, was eine Kollegin wissen muss, die den Mandanten übernimmt: letzter gebuchter Monat, offene Posten, neue Schreiben, Besonderheiten auf den Konten.', fields: [],
  },
]

/** A court order with a hearing and two periods, so that the search for periods in a file has something to find. */
async function courtOrder(db: Db): Promise<void> {
  const matter = db.one<MatterRow>("SELECT * FROM legalMatters WHERE court LIKE 'Landgericht%' ORDER BY id LIMIT 1")
  if (!matter) return
  const [day, reply] = [nextWorkday(addDays(today(), 45), 'BW'), nextWorkday(addDays(today(), 24), 'BW')]
  const p = (text: string, extra = {}) => ({ text, margin: [0, 0, 0, 10], ...extra })
  const bytes = await renderPdf({ content: [
    p(matter.court!, { bold: true, fontSize: 14 }), p(`Geschäftsnummer: ${matter.courtRef}`), p('Verfügung', { bold: true, fontSize: 12, margin: [0, 16, 0, 10] }),
    p(`Termin zur Güteverhandlung und mündlichen Verhandlung wird bestimmt auf ${formatDate(day)}, 10:30 Uhr, Saal 104.`), p(`Der klagenden Partei wird aufgegeben, bis zum ${formatDate(reply)} zur Klageerwiderung Stellung zu nehmen.`),
    p('Die Parteien mögen binnen zwei Wochen mitteilen, ob sie einer Entscheidung durch den Einzelrichter widersprechen.'), p('Dr. Falk\nVorsitzender Richter am Landgericht', { margin: [0, 20, 0, 0] }),
  ] as Content[] })
  fileInto(db, matter, { name: 'Verfügung Landgericht.pdf', bytes, title: 'Verfügung des Landgerichts, Termin und Stellungnahme', userId: null })
}

export async function demo(db: Db): Promise<void> {
  await courtOrder(db)
  const at = new Date().toISOString()
  const person = (email: string) => db.value<number>('SELECT id FROM users WHERE email = ?', [email])!
  const ids = recipes.map(({ by, fields, sources, ...r }) => db.insert('assistantRecipes', { ...r, fields: JSON.stringify(fields), sources: JSON.stringify(sources), createdBy: person(by), createdAt: at, updatedAt: at }))

  // One finished run with the figures of the demo books, so that its result can be looked at without a model.
  const client = demoClient(db, 'brandt')
  const month = addMonths(`${demoEnd().slice(0, 7)}-01`, -1).slice(0, 7)
  const fy = fiscalYearAt(db, client.id, `${month}-01`)
  if (!fy) return
  const report = bwa(db, client.id, fy, { month })
  const row = (key: RegExp) => report.rows.find((r) => key.test(r.label))
  const sales = row(/^Umsatzerlöse|^Gesamtleistung/)
  const result = [...report.rows].reverse().find((r) => r.sum && r.amount !== 0)
  if (!sales || !result) return
  const compare = (now: number, before: number) => (before ? `${formatEuro(Math.abs(now - before))} ${now >= before ? 'mehr' : 'weniger'} als im Vorjahr` : 'ein Vorjahr zum Vergleich fehlt')
  const userId = person('demo@openkanzlei.example')
  const chatId = db.insert('assistantChats', { clientId: client.id, userId, title: `Monatsbrief zur BWA ${formatMonth(month)}`, recipeId: ids[0]!, sources: '["figures"]', createdAt: at, updatedAt: at })
  const answer = `Ihre Zahlen für ${formatMonth(month)}\n\nSehr geehrte Damen und Herren,\n\nim ${formatMonth(month)} haben Sie Leistungen für ${formatEuro(sales.amount)} abgerechnet, das sind ${compare(sales.amount, sales.previous)}. Nach allen Kosten bleiben ${formatEuro(result.amount)}, ${compare(result.amount, result.previous)}.\n\nBitte achten Sie im nächsten Monat darauf, Rechnungen gleich nach der Montage zu schreiben. Dann sehen wir früher, wo Sie stehen.\n\nMit freundlichen Grüßen\n\nJohanna Sommer\nSteuerberatung`
  db.insert('assistantMessages', { chatId, question: `Monatsbrief zur BWA\nMonat: ${formatMonth(month)}`, prompt: recipes[0]!.prompt.replace('{Monat}', formatMonth(month)), answer, steps: JSON.stringify([`Liest die BWA ${formatMonth(month)}`]), at })
  db.insert('assistantDrafts', { clientId: client.id, userId, office: true, address: '{}', subject: 'Fristverlängerung Umsatzsteuererklärung', body: 'Sehr geehrte Damen und Herren,\n\nfür die Umsatzsteuererklärung bitten wir um Verlängerung der Frist bis zum [Datum]. Die Unterlagen des Mandanten liegen noch nicht vollständig vor.\n\nMit freundlichen Grüßen\n\nJohanna Sommer\nSteuerberatung', createdAt: at, updatedAt: at })
}
