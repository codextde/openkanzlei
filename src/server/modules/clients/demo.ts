import { addDays, today } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient } from '../../demo.ts'
import { renderPdf } from '../../pdf.ts'
import { seal } from '../../secrets.ts'
import { hashToken, newToken } from '../system/auth.ts'
import { type FileKind, type IntakeInput, zIntake } from './intakeForm.ts'

const at = (daysAgo: number, time: string) => `${addDays(today(), -daysAgo)}T${time}:00.000Z`

/** One form that a new client has filled in, one that is on its way, and a group for the colleague in payroll. */
export async function demoClients(db: Db): Promise<void> {
  const person = (email: string) => db.value<number>('SELECT id FROM users WHERE email = ?', [`${email}@openkanzlei.example`])!
  const createdBy = person('demo')
  const intake = (row: Record<string, unknown>) => db.insert('intakes', { tokenHash: hashToken(newToken()), expiresAt: at(-24, '23:59'), createdBy, ...row })

  const start = `${today().slice(0, 8)}01`
  const form: IntakeInput = {
    name: 'Holzmann & Roth GbR', legalForm: 'gbr', street: 'Am Spitalbach 9', zip: '74523', city: 'Schwäbisch Hall', email: 'hallo@holzmann-roth.example', phone: '0791 5550188', contact: 'Lena Holzmann', industry: 'Fahrradwerkstatt und Verkauf',
    start, founding: 'new', activity: 'Reparatur und Verkauf von Fahrrädern, dazu ein kleiner Verleih im Sommer.', revenueFirst: 95_000_00, revenueNext: 160_000_00, profitFirst: 18_000_00, profitNext: 42_000_00,
    smallBusiness: 'no', employees: 1, wagesFrom: start, euTrade: true, wantsVatId: true, remarks: 'Die Werkstatt haben wir schon gemietet, der Vertrag liegt bei.',
    people: [
      { name: 'Lena Holzmann', role: 'owner', share: 50, birthDate: '1991-05-14', birthPlace: 'Heilbronn', street: 'Lange Straße 31', zip: '74523', city: 'Schwäbisch Hall', email: 'lena@holzmann-roth.example' },
      { name: 'Tobias Roth', role: 'owner', share: 50, birthDate: '1988-11-02', birthPlace: 'Aalen', street: 'Heimbacher Gasse 4', zip: '74523', city: 'Schwäbisch Hall' },
    ],
    truth: true,
  }
  const filled = intake({ name: 'Lena Holzmann', email: form.email, status: 'submitted', createdAt: at(6, '09:20'), openedAt: at(5, '17:44'), submittedAt: at(1, '19:06'), data: seal(db, JSON.stringify(zIntake.parse(form))) })
  const page = async (kind: FileKind, name: string, title: string, text: string) => {
    const bytes = await renderPdf({ content: [{ text: title, style: 'title' }, { text, margin: [0, 12, 0, 0] }] })
    db.insert('intakeFiles', { intakeId: filled, kind, name, mime: 'application/pdf', size: bytes.length, body: seal(db, Buffer.from(bytes).toString('base64')) })
  }
  await page('contract', 'Gesellschaftsvertrag.pdf', 'Gesellschaftsvertrag', 'Lena Holzmann und Tobias Roth betreiben gemeinsam eine Fahrradwerkstatt mit Verkauf. Gewinn und Verlust teilen sie je zur Hälfte.')
  intake({ name: 'Yusuf Demir', email: 'yusuf@demir-dach.example', note: 'Bitte denken Sie an die Gewerbeanmeldung.', createdAt: at(3, '14:05'), openedAt: at(2, '20:31') })

  const groupId = db.insert('clientGroups', { name: 'Betriebe mit Lohn', createdAt: at(200, '08:00') })
  for (const key of ['brandt', 'linde', 'nordlicht'] as const) db.insert('clientGroupMembers', { groupId, clientId: demoClient(db, key).id })
  db.insert('clientGroupAccess', { groupId, userId: person('clara'), perms: JSON.stringify({ belege: 'read', bank: 'read' }) })
}
