import { join } from 'node:path'
import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { addDays, formatDate } from '../../../core/dates.ts'
import { type Cents, formatCents, splitGross } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, demoIban } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { saveClientSetting } from '../clients/index.ts'
import { type DocumentKind, saveDocument } from '../files/service.ts'
import type { EntryRow, Partner } from '../ledger/service.ts'
import { startApproval, vote } from './approvals.ts'
import { linkEntry } from './booking.ts'
import { demoMore } from './demoMore.ts'
import { type Issuer, type Paper, paperPdf, paperReading } from './demoPapers.ts'
import { writeMessage } from './questions.ts'
import type { Place, Reading } from './read/types.ts'
import { readWaiting } from './reader.ts'
import { type Doc, type DocData, setTags } from './store.ts'
import { loadUser } from '../../access.ts'

const vatIds: Record<string, string> = { '70001': 'DE214773103', '70002': 'DE263904828', '70003': 'DE199550279', '70004': 'DE304188665' }
const goods: Record<string, Paper['items']> = {
  'Eiche Rohware': [{ name: 'Eiche Blockware 52 mm, getrocknet', share: 0.72 }, { name: 'Zuschnitt und Anlieferung', share: 0.28 }],
  'Multiplex Platten': [{ name: 'Multiplexplatten Birke 21 mm', share: 0.85 }, { name: 'Zuschnitt nach Liste', share: 0.15 }],
  Beschläge: [{ name: 'Topfbänder und Montageplatten', share: 0.6 }, { name: 'Vollauszüge 500 mm', share: 0.4 }],
  Lacke: [{ name: 'Wasserlack seidenmatt, Gebinde 25 l', share: 0.8 }, { name: 'Härter', share: 0.2 }],
  Kantenumleimer: [{ name: 'Kantenumleimer Eiche 23 mm', share: 1 }],
  'Nussbaum furniert': [{ name: 'Spanplatte Nussbaum furniert 19 mm', share: 1 }],
  'Strom und Gas': [{ name: 'Strom Gewerbe, Abrechnungsmonat', share: 0.64 }, { name: 'Erdgas, Abrechnungsmonat', share: 0.36 }],
}

export interface Filed {
  bytes: Uint8Array
  name: string
  source: string
  at: string
  userId: number | null
  data?: DocData
  mime?: string
  fields?: Partial<Doc>
}
export function file(db: Db, client: Client, f: Filed): Doc {
  const { readState = null, dueDate, fxAmount, fxRate, ...rest } = f.fields ?? {}
  const id = saveDocument(db, { clientId: client.id, name: f.name, mime: f.mime ?? 'application/pdf', bytes: f.bytes, kind: 'invoice_in', source: f.source, userId: f.userId, data: f.data, ...(rest as object) })
  db.update('documents', id, { readState, dueDate, fxAmount, fxRate, createdAt: `${f.at}T08:${String(id % 60).padStart(2, '0')}:00.000Z` })
  return db.one<Doc>('SELECT * FROM documents WHERE id = ?', [id])!
}
const read = (p: Paper) => {
  const { reading, text } = paperReading(p)
  return { data: { reading } satisfies DocData, fields: { text, number: p.number, date: p.date, dueDate: p.dueDate, partnerId: p.from.id ?? null, partnerName: p.from.name, amount: p.amount, currency: 'EUR', readState: 'done' as const } }
}

/** Papers behind entries that are in the demo ledger already, found by their number. */
async function booked(db: Db, client: Client, count: number, paper: (e: EntryRow, from: Issuer, index: number) => Omit<Paper, 'from' | 'to' | 'number' | 'date' | 'amount' | 'dueDate'>, people: (number | null)[]): Promise<Doc[]> {
  const partners = new Map(db.all<Partner>("SELECT * FROM partners WHERE clientId = ? AND kind = 'supplier'", [client.id]).map((p) => [p.account, p]))
  const entries = db.all<EntryRow>("SELECT e.* FROM entries e JOIN partners p ON p.clientId = e.clientId AND p.account = e.account AND p.kind = 'supplier' WHERE e.clientId = ? AND e.side = 'H' AND e.doc1 IS NOT NULL AND e.documentId IS NULL ORDER BY e.date DESC, e.id DESC LIMIT ?", [client.id, count])
  const papers = entries.map((e, i): Paper => {
    const partner = partners.get(e.account)!
    const from: Issuer = { ...partner, vatId: partner.vatId ?? vatIds[e.account] ?? null }
    return { from, to: client, number: e.doc1!, date: e.date, dueDate: e.dueDate, amount: e.amount, ...paper(e, from, i) }
  })
  const files = await Promise.all(papers.map((p, i) => paperPdf(p, Number(entries[i]!.account.at(-1)))))
  return db.tx(() => papers.map((p, i) => {
    const e = entries[i]!
    const at = addDays(e.date, 1)
    const doc = file(db, client, { bytes: files[i]!, name: `${p.from.name.split(' ').slice(0, 2).join('-').replace('&', 'und')}_${p.number}.pdf`, source: (['upload', 'mail', 'upload', 'camera'] as const)[i % 4]!, at, userId: people[i % people.length]!, ...read(p) })
    linkEntry(db, client.id, doc, e.id, people[0]!)
    db.update('documents', doc.id, { bookedAt: `${addDays(at, 2)}T10:00:00.000Z`, bookedBy: people[0] })
    return doc
  }))
}

/** A photographed till receipt. The amount is smudged, so it has to be looked at. */
function receipt(date: string, gross: Cents): { bytes: Uint8Array; reading: Reading; text: string } {
  const [width, height] = [620, 900]
  const canvas = createCanvas(width, height)
  const g = canvas.getContext('2d')
  if (!GlobalFonts.has('Beleg')) GlobalFonts.registerFromPath(join(import.meta.dir, '../../../../node_modules/pdfmake/fonts/Roboto/Roboto-Regular.ttf'), 'Beleg')
  g.fillStyle = '#b9b2a6'
  g.fillRect(0, 0, width, height)
  g.fillStyle = '#fbfaf6'
  g.fillRect(60, 40, width - 120, height - 80)
  const { net, tax } = splitGross(gross, 19)
  const places: Record<string, Place> = {}
  const line = (y: number, left: string, right = '', size = 22, colour = '#26262a', key?: string) => {
    g.font = `${size}px Beleg`
    g.fillStyle = colour
    g.fillText(left, 90, y)
    const w = g.measureText(right).width
    g.fillText(right, width - 90 - w, y)
    if (key) places[key] = { page: 0, box: right ? [(width - 94 - w) / width, (y - size) / height, (w + 8) / width, (size * 1.35) / height] : [86 / width, (y - size) / height, (g.measureText(left).width + 8) / width, (size * 1.35) / height] }
  }
  line(110, 'Autohof Kupfertal', '', 32, '#26262a', 'partner')
  line(145, 'Am Autobahnkreuz 3, 74635 Kupferzell', '', 18)
  line(215, 'Beleg-Nr.', '004417', 22, '#26262a', 'number')
  line(250, 'Datum', formatDate(date), 22, '#26262a', 'date')
  line(330, 'Diesel, Säule 4')
  line(365, `${(gross / 169.9).toFixed(2).replace('.', ',')} l x 1,699 €/l`)
  line(450, 'Netto', formatCents(net))
  line(485, 'MwSt 19 %', formatCents(tax))
  line(550, 'Summe EUR', formatCents(gross), 32, '#8f8b84', 'gross')
  line(640, 'Kartenzahlung girocard')
  line(760, 'Vielen Dank und gute Fahrt', '', 18)
  const field = <T extends string | number>(value: T, sure: number, key?: string) => ({ value, sure, from: 'ocr' as const, place: key ? places[key] : undefined })
  return {
    bytes: new Uint8Array(canvas.toBuffer('image/jpeg', 82)), text: `Autohof Kupfertal\nBeleg-Nr. 004417\n${formatDate(date)}\nDiesel, Säule 4\nSumme EUR ${formatCents(gross)}\nKartenzahlung`,
    reading: {
      source: 'ocr', kind: 'receipt', credit: false, partnerId: null, skonto: null, paid: 'card', messages: [], pages: 1,
      fields: { partner: field('Autohof Kupfertal', 0.86, 'partner'), number: field('004417', 0.91, 'number'), date: field(date, 0.94, 'date'), gross: field(gross, 0.58, 'gross'), currency: field('EUR', 0.95) },
      taxes: [{ category: 'S', rate: 19, net, tax }], lines: [{ text: 'Diesel', net, category: 'S', rate: 19 }],
    },
  }
}

const archive: [title: string, kind: DocumentKind, folder: string, months: number, text: string[]][] = [
  ['Mietvertrag Werkstatt Industriestraße 8', 'contract', 'Verträge', 60, ['Vermietet werden die Werkstatt mit 640 m² und zwei Stellplätze.', 'Die Miete beträgt monatlich 2.800,00 € zuzüglich 19 % Umsatzsteuer, zusammen 3.332,00 €.', 'Der Vertrag läuft auf unbestimmte Zeit. Die Kündigungsfrist beträgt sechs Monate zum Jahresende.']],
  ['Leasingvertrag Transporter', 'contract', 'Verträge', 26, ['Gegenstand ist ein Transporter mit Kofferaufbau.', 'Die Rate beträgt monatlich 514,00 € zuzüglich Umsatzsteuer, die Laufzeit 48 Monate.', 'Eine Kaufoption ist nicht vereinbart.']],
  ['Betriebshaftpflicht, Versicherungsschein', 'contract', 'Versicherungen', 14, ['Versichert sind Schäden aus dem Betrieb einer Bau- und Möbeltischlerei.', 'Die Deckungssumme beträgt 5.000.000 € je Schadenfall, der Beitrag 412,00 € im Monat.']],
  ['Wartungsprotokoll Absauganlage', 'other', 'Werkstatt', 3, ['Die Absauganlage wurde geprüft. Filter und Dichtungen sind erneuert.', 'Die nächste Prüfung ist in zwölf Monaten fällig.']],
]

export async function demo(db: Db): Promise<void> {
  const who = (email: string) => loadUser(db, db.value<number>('SELECT id FROM users WHERE email = ?', [`${email}@openkanzlei.example`])!)!
  const [mehmet, jonas] = [who('mehmet'), who('brandt')]
  const nordlicht = demoClient(db, 'nordlicht')
  const end = demoEnd()
  const ago = (days: number) => addDays(end, -days)
  saveClientSetting(db, demoClient(db, 'brandt').id, 'documents', { active: true, required: true, auto: false, steps: [{ name: 'Geschäftsführung', from: 250_000, needed: 1, people: [jonas.id] }] })
  const brandt = demoClient(db, 'brandt')

  const done = await booked(db, brandt, 28, (e, from, i) => {
    const italy = from.country === 'IT'
    return { rate: italy ? 0 : 19, category: italy ? 'K' : 'S', items: goods[e.text ?? ''] ?? [{ name: e.text ?? 'Lieferung', share: 1 }], zugferd: e.account === '70001' && i < 16, skonto: e.account === '70001' ? { days: 14, percent: 2 } : undefined, paid: e.account === '70004' ? 'debit' : undefined }
  }, [mehmet.id, jonas.id])
  await booked(db, nordlicht, 8, () => ({ rate: 0, category: 'AE', english: true, paid: 'debit', items: [{ name: 'Virtual servers, Frankfurt region', share: 0.7 }, { name: 'Managed database', share: 0.3 }] }), [mehmet.id])

  const supplier = (account: string): Issuer => {
    const p = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [brandt.id, account])!
    return { ...p, vatId: p.vatId ?? vatIds[account] ?? null }
  }
  const twin = done.find((d) => d.partnerName === 'Beschläge Franke AG')!
  const plain = { rate: 19, category: 'S' } as const
  const fresh: (Paper & { name: string; at: string; source: string; client: Client })[] = [
    { ...plain, from: supplier('70001'), to: brandt, number: 'RE91204', date: ago(4), dueDate: ago(-26), amount: 187_425, items: goods['Multiplex Platten']!, skonto: { days: 14, percent: 2 }, zugferd: true, name: 'Kocher_RE91204.pdf', at: ago(3), source: 'mail' },
    { ...plain, from: supplier('70002'), to: brandt, number: 'R47311', date: ago(5), dueDate: ago(-25), amount: 68_901, items: goods.Beschläge!, name: 'Franke_R47311.pdf', at: ago(3), source: 'mail' },
    { rate: 0, category: 'K', from: supplier('70005'), to: brandt, number: 'F70188', date: ago(8), dueDate: ago(-22), amount: 124_000, items: goods['Nussbaum furniert']!, name: 'Legno-Bello_F70188.pdf', at: ago(6), source: 'upload' },
    { ...plain, from: { name: 'Hallnet Telefon und Internet GmbH', street: 'Salinenstraße 30', zip: '74523', city: 'Schwäbisch Hall', country: 'DE', vatId: 'DE288401530', iban: demoIban('62250030', 880_120) }, to: brandt, number: 'HN-2204518', date: ago(20), dueDate: ago(18), amount: 11_888, items: [{ name: 'Telefon und Internet Gewerbe', share: 1 }], paid: 'debit', name: 'Hallnet_Dezember.pdf', at: ago(17), source: 'mail' },
    { ...plain, from: { name: 'Maschinenservice Obermüller GmbH', street: 'Kupferweg 9', zip: '74653', city: 'Künzelsau', country: 'DE', vatId: 'DE277619401', iban: demoIban('62091800', 990_340) }, to: brandt, number: '2611-083', date: ago(6), dueDate: ago(-8), amount: 45_220, items: [{ name: 'Wartung und Reparatur Formatkreissäge', share: 0.75 }, { name: 'Anfahrt', share: 0.25 }], name: 'Rechnung Obermüller.pdf', at: ago(2), source: 'upload' },
    { ...plain, from: supplier('70002'), to: brandt, number: twin.number!, date: twin.date!, dueDate: twin.dueDate, amount: twin.amount!, items: goods.Beschläge!, name: 'Franke Kopie.pdf', at: ago(1), source: 'camera' },
    { ...plain, from: supplier('70003'), to: brandt, number: 'RE81240', date: ago(3), dueDate: ago(-11), amount: 321_300, items: goods.Lacke!, name: 'Riedel_RE81240.pdf', at: ago(2), source: 'mail' },
    { ...plain, from: supplier('70001'), to: brandt, number: 'RE90877', date: ago(12), dueDate: ago(-18), amount: 284_410, items: goods['Eiche Rohware']!, name: 'Kocher_RE90877.pdf', at: ago(10), source: 'mail' },
    { ...plain, from: { name: 'Bürowelt Hansen GmbH', street: 'Speicherstraße 14', zip: '20457', city: 'Hamburg', country: 'DE', vatId: 'DE304188665', iban: demoIban('20050550', 770_210) }, to: nordlicht, number: 'BW-60311', date: ago(7), dueDate: ago(-7), amount: 21_420, items: [{ name: 'Druckerpapier und Toner', share: 0.8 }, { name: 'Ordner', share: 0.2 }], name: 'Buerowelt_BW-60311.pdf', at: ago(5), source: 'upload' },
  ].map((p) => ({ ...p, client: p.to })) as never
  const files = await Promise.all(fresh.map((p, i) => paperPdf(p, p.name.includes('Kopie') ? 4 : i)))
  const papers = await Promise.all(archive.map(([title, , , , text]) => reportPdf(db, brandt, { title, content: text.map((t) => ({ text: t, margin: [0, 0, 0, 8] })) })))
  const diesel = receipt(ago(9), 9_345)

  const ids = db.tx(() => {
    archive.forEach(([title, kind, folder, months, text], i) => file(db, brandt, { bytes: papers[i]!, name: `${title}.pdf`, source: 'upload', at: ago(months * 30), userId: i % 2 ? mehmet.id : jonas.id, fields: { kind, folder, title, status: 'filed', date: ago(months * 30), text: `${title}\n${text.join('\n')}` } }))
    const f = diesel.reading.fields
    const photo = file(db, brandt, { bytes: diesel.bytes, name: 'Tankbeleg.jpg', mime: 'image/jpeg', source: 'camera', at: ago(8), userId: jonas.id, data: { reading: diesel.reading, autoKind: true }, fields: { kind: 'receipt', number: f.number!.value, date: f.date!.value, partnerName: f.partner!.value, amount: f.gross!.value, currency: 'EUR', text: diesel.text, readState: 'done' } })
    const list = fresh.map((p, i) => file(db, p.client, { bytes: files[i]!, name: p.name, source: p.source, at: p.at, userId: p.source === 'mail' ? null : jonas.id, data: { autoKind: true, ...(p.source === 'mail' && { mail: { from: `rechnung@${p.from.name.split(' ')[0]!.toLowerCase().replaceAll('ß', 'ss').replace(/[^a-z]/g, '')}.example`, subject: `Rechnung ${p.number}`, date: `${p.at}T06:12:00.000Z` } }) }, fields: { kind: 'other', readState: 'waiting' } }).id)
    return { photo: photo.id, list }
  })
  // The open ones go through the real reader, so they show where each value stands.
  await readWaiting(db)

  db.tx(() => {
    const get = (id: number) => db.one<Doc>('SELECT * FROM documents WHERE id = ?', [id])!
    const [, , , , service, , lacquer, oak] = ids.list as [number, number, number, number, number, number, number, number]
    startApproval(db, brandt, get(lacquer), mehmet.id)
    startApproval(db, brandt, get(oak), mehmet.id)
    vote(db, brandt, get(oak), jonas, false, 'Es fehlen zwei Bohlen. Gutschrift ist angefordert.')
    writeMessage(db, brandt.id, get(ids.photo), mehmet, 'Welches Fahrzeug wurde betankt?', false)
    writeMessage(db, brandt.id, get(service), jonas, 'Können wir die Reparatur sofort als Aufwand buchen?', false)
    writeMessage(db, brandt.id, done[2]!, mehmet, 'Für welchen Auftrag war das Material?', false)
    writeMessage(db, brandt.id, done[2]!, jonas, 'Für die Regalwand im Architekturbüro.', false)
    for (const doc of done.filter((d) => d.partnerName?.startsWith('Holz')).slice(0, 5)) setTags(db, doc.id, ['Material', 'Holz'])
  })
  await demoMore(db, { mehmet, jonas, chief: who('demo'), clara: who('clara') }, ago)
}
