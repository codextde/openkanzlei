import { addMonths, daysInMonth } from '../../../../core/dates.ts'
import type { Db } from '../../../db.ts'
import { demoClient, demoEnd, demoYear, random } from '../../../demo.ts'
import { store } from '../../costing/assignments.ts'
import type { Activate } from '../types.ts'
import { careDemo } from './careDemo.ts'

/** Practice Dr. Weber: income stays on 8100 and is told apart by the booking text; two dentists as cost centres. */
export async function demo(db: Db, activatePack: Activate): Promise<void> {
  careDemo(db, activatePack)
  db.tx(() => {
    const client = demoClient(db, 'weber')
    const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
    const r = random(83)
    activatePack(db, client, 'health', userId)
    const doctors = [{ cost1: '10', name: 'Dr. Anke Weber', percent: 65, hours: 128 }, { cost1: '20', name: 'Zahnärztin Mira Held', percent: 35, hours: 84 }]
    const ids = doctors.map(({ hours: _, ...d }) => {
      db.run('INSERT OR IGNORE INTO costCenters (clientId, dimension, nr, name) VALUES (?, 1, ?, ?)', [client.id, d.cost1, d.name])
      return db.insert('healthDoctors', { clientId: client.id, ...d })
    })
    const from = `${demoYear() - 1}-01-01`
    const income = db.all<{ id: number; text: string }>("SELECT DISTINCT e.id, e.text FROM entries e JOIN postings p ON p.entryId = e.id WHERE e.clientId = ? AND p.account LIKE '8100%' AND e.date >= ? ORDER BY e.id", [client.id, from])
    for (const e of income) {
      const share = e.text.startsWith('Kassen') ? 0.62 : r.next() < 0.66 ? 1 : 0
      const shares = [{ cost1: '10', cost2: null, share }, { cost1: '20', cost2: null, share: Math.round((1 - share) * 100) / 100 }].filter((s) => s.share > 0)
      store(db, client.id, e.id, shares, 'manual', userId)
    }
    for (let month = from; month.slice(0, 7) <= demoEnd().slice(0, 7); month = addMonths(month, 1)) {
      const part = month.slice(0, 7) === demoEnd().slice(0, 7) ? Number(demoEnd().slice(8)) / daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7))) : 1
      doctors.forEach((d, i) => {
        const hours = Math.round(d.hours * (0.9 + r.next() * 0.16) * part)
        db.insert('healthWork', { clientId: client.id, doctorId: ids[i]!, month: month.slice(0, 7), hours, cases: Math.round(hours * 1.45) })
      })
    }
  })
}
