import { addDays } from '../../../core/dates.ts'
import { isWorkday, type Place } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import { random } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { billProjects } from './projectBill.ts'
import { billInstalment, reachMilestone, savePlan } from './projectPlan.ts'
import { saveExpense, saveProject, saveTime, saveWorker, zExpense, zProject } from './projects.ts'

interface Plan {
  name: string
  /** Account of the customer. */
  account: string
  project?: Record<string, unknown>
  rates?: { worker?: string; activity?: string; price: number }[]
  /** Who does what: days back from the end, about how long, the texts in turn. */
  work: { worker: string; activity: string | null; from: number; to: number; minutes: [number, number]; texts: string[] }[]
  expenses?: { back: number; text: string; amount: number }[]
  /** Puts everything until then on a draft. */
  billed?: number
}

function fill(db: Db, client: Client, end: string, o: { workers: { name: string; rate?: number; employee?: string }[]; plans: Plan[]; seed: number }): void {
  const r = random(o.seed)
  const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id")!
  const article = (number: string) => db.value<number>('SELECT id FROM articles WHERE clientId = ? AND number = ?', [client.id, number])!
  const employee = (lastName: string) => db.value<number>('SELECT id FROM employees WHERE clientId = ? AND lastName = ? ORDER BY id LIMIT 1', [client.id, lastName])
  const workers = Object.fromEntries(o.workers.map((w) => [w.name, saveWorker(db, client.id, { name: w.name, rate: w.rate ?? null, employeeId: w.employee ? employee(w.employee) : null, active: true })])) as Record<string, number>
  for (const p of o.plans) {
    const partnerId = db.value<number>('SELECT id FROM partners WHERE clientId = ? AND account = ?', [client.id, p.account])!
    const project = saveProject(db, client, zProject.parse({ name: p.name, partnerId, ...p.project }), (p.rates ?? []).map((x) => ({ workerId: x.worker ? workers[x.worker]! : null, articleId: x.activity ? article(x.activity) : null, price: x.price })), {})
    for (const w of p.work) {
      for (let back = w.from, n = 0; back >= w.to; back--) {
        const date = addDays(end, -back)
        if (!isWorkday(date, client.state as Place) || (n > 0 && r.int(0, 3) === 0)) continue
        saveTime(db, client.id, { projectId: project, workerId: workers[w.worker]!, articleId: w.activity ? article(w.activity) : null, date, minutes: r.int(w.minutes[0] / 15, w.minutes[1] / 15) * 15, text: w.texts[n++ % w.texts.length]! }, userId)
      }
    }
    for (const e of p.expenses ?? []) saveExpense(db, client.id, zExpense.parse({ projectId: project, date: addDays(end, -e.back), text: e.text, amount: e.amount }), userId)
    if (p.billed !== undefined) billProjects(db, client, { projectIds: [project], until: addDays(end, -p.billed), date: end, group: 'activity', timeSheet: true }, userId)
  }
}

/** The kitchen at a fixed price: the first instalment is on a draft, the second is due, the third waits for its milestone. */
export async function kitchenPlan(db: Db, client: Client, end: string): Promise<void> {
  const row = { percent: null, amount: null, milestone: false, due: null, lineId: null }
  const projectId = db.value<number>("SELECT id FROM salesProjects WHERE clientId = ? AND name = 'Einbauküche Vogt, Festpreis'", [client.id])!
  db.tx(() => savePlan(db, client, projectId, { price: 1_260_000, rate: 19, orderId: null, instalments: [
    { ...row, kind: 'advance', name: 'Bei Auftrag', percent: 30, due: addDays(end, -3) }, { ...row, kind: 'part', name: 'Hauswirtschaftsraum, montiert und abgenommen', amount: 240_000, milestone: true, due: addDays(end, -1) }, { ...row, kind: 'advance', name: 'Fronten geliefert', percent: 25, milestone: true, due: addDays(end, 25) },
  ] }))
  const [first, second] = db.all<{ id: number }>('SELECT id FROM salesInstalments WHERE projectId = ? ORDER BY position', [projectId]) as [{ id: number }, { id: number }]
  db.tx(() => reachMilestone(db, client.id, second.id, addDays(end, -1)))
  await billInstalment(db, client, first.id, db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id")!)
}

export const brandtProjects = (db: Db, client: Client, end: string): void => fill(db, client, end, {
  seed: 83,
  workers: [{ name: 'Lea Hofmann', employee: 'Hofmann' }, { name: 'Emre Yildiz', employee: 'Yildiz' }, { name: 'Pavel Novak', rate: 5200 }],
  plans: [
    {
      name: 'Umbau Besprechungsraum', account: '10002', project: { budgetMinutes: 90 * 60, costCenter: '100' }, rates: [{ worker: 'Lea Hofmann', price: 7400 }],
      work: [
        { worker: 'Lea Hofmann', activity: 'S-002', from: 24, to: 3, minutes: [60, 240], texts: ['Aufmaß vor Ort', 'Werkplanung', 'Abstimmung mit dem Bauherrn', 'Montageleitung'] },
        { worker: 'Emre Yildiz', activity: 'S-001', from: 16, to: 1, minutes: [240, 450], texts: ['Zuschnitt Wandpaneele', 'Kanten und Oberfläche', 'Montage Wandpaneele', 'Montage Schiebetür'] },
      ],
      expenses: [{ back: 12, text: 'Schiebetürbeschlag, Sonderanfertigung', amount: 18_640 }, { back: 9, text: 'Entsorgung Altmöbel', amount: 9500 }],
    },
    { name: 'Reparaturen Wohnanlage Karl-Kurz-Straße', account: '10003', project: { rate: 5800 }, work: [{ worker: 'Pavel Novak', activity: null, from: 40, to: 2, minutes: [45, 180], texts: ['Türen nachgestellt', 'Schloss getauscht', 'Fenstergriffe erneuert'] }], expenses: [{ back: 20, text: 'Einsteckschlösser, 3 Stück', amount: 7410 }], billed: 10 },
    { name: 'Einbauküche Vogt, Festpreis', account: '10006', project: { billable: false, budgetMinutes: 40 * 60 }, work: [{ worker: 'Emre Yildiz', activity: 'S-001', from: 60, to: 50, minutes: [300, 480], texts: ['Korpusse gebaut', 'Fronten', 'Montage'] }] },
  ],
})

export const nordlichtProjects = (db: Db, client: Client, end: string): void => fill(db, client, end, {
  seed: 89,
  workers: [{ name: 'Svea Harms', employee: 'Harms', rate: 13_500 }, { name: 'Tim Petersen', employee: 'Petersen' }, { name: 'Aylin Demir', employee: 'Demir' }],
  plans: [
    {
      name: 'Kundenportal, Ausbaustufe 2', account: '10001', project: { budgetMinutes: 90 * 60 },
      work: [
        { worker: 'Tim Petersen', activity: '1001', from: 27, to: 1, minutes: [180, 420], texts: ['Schnittstelle Sendungsdaten', 'Anmeldung mit Passkey', 'Tests', 'Fehler aus der Abnahme'] },
        { worker: 'Aylin Demir', activity: '1001', from: 25, to: 8, minutes: [120, 300], texts: ['Entwürfe Startseite', 'Barrierefreiheit geprüft', 'Bausteine angepasst'] },
        { worker: 'Svea Harms', activity: '1002', from: 25, to: 6, minutes: [60, 120], texts: ['Abstimmung mit dem Kunden', 'Planung der nächsten Wochen'] },
      ],
    },
    { name: 'Data platform', account: '10002', work: [{ worker: 'Tim Petersen', activity: '1001', from: 20, to: 5, minutes: [60, 180], texts: ['Import of tracking data', 'Dashboard'] }], expenses: [{ back: 13, text: 'Train Hamburg – Amsterdam', amount: 14_380 }] },
  ],
})
