// bun tools/load.ts <demo folder> [clients] [entries]: adds a large firm to a demo folder, to see how the program behaves with real amounts of data.
import { addDays, today, year } from '../src/core/dates.ts'
import type { EntryInput } from '../src/core/ledger/types.ts'
import { migrate } from '../src/server/app.ts'
import { Db } from '../src/server/db.ts'
import { createClient } from '../src/server/modules/clients/index.ts'
import { modules } from '../src/server/modules/index.ts'
import { commitBatch, post } from '../src/server/modules/ledger/service.ts'

const [folder, clients = '300', entries = '80000'] = process.argv.slice(2)
if (!folder) throw new Error('Welcher Ordner?')
const db = new Db(folder)
migrate(db, modules)
const y = year(today())
const span = Math.round((Date.parse(today()) - Date.parse(`${y}-01-01`)) / 864e5)
const base = { chart: 'skr04', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month', country: 'DE', state: 'BW', zip: '74523', city: 'Schwäbisch Hall', fiscalYearStart: `${y}-01-01` } as const

function fill(clientId: number, count: number, customers: number): void {
  const rows: EntryInput[] = []
  for (let i = 0; rows.length < count; i++) {
    const day = Math.floor((i * 2.5 * span) / count)
    const date = addDays(`${y}-01-01`, Math.min(day, span))
    const customer = String(10_001 + ((i * 7919) % customers))
    const amount = 1_190 + ((i * 7907) % 90_000)
    rows.push({ date, amount, side: 'S', account: customer, contra: '4400', doc1: `RE${100_000 + i}`, text: `Bestellung ${500_000 + i}` })
    if (i % 12 !== 0) rows.push({ date: addDays(date, Math.min(9, span - Math.min(day, span))), amount, side: 'S', account: '1800', contra: customer, doc1: `RE${100_000 + i}`, text: `Zahlung RE${100_000 + i}` })
    if (i % 2 === 0) rows.push({ date, amount: Math.round(amount * 0.6), side: 'H', account: String(70_001 + (i % 40)), contra: '5400', doc1: `ER${i}`, text: 'Wareneinkauf' })
  }
  for (let i = 0; i < rows.length; i += 5_000) post(db, clientId, rows.slice(i, i + 5_000))
}

const start = performance.now()
const big = createClient(db, { ...base, number: 20_000, name: 'Versandhaus Großkunde GmbH', legalForm: 'gmbh' })
fill(big, Number(entries), 3_000)
for (const b of db.all<{ id: number }>('SELECT id FROM batches WHERE clientId = ? AND "end" < ? ORDER BY start, id', [big, addDays(today(), -60)])) commitBatch(db, big, b.id, 1)
console.log(`${entries} Buchungen: ${Math.round(performance.now() - start)} ms, Mandant ${big}`)
for (let i = 1; i <= Number(clients); i++) {
  const id = createClient(db, { ...base, number: 20_000 + i, name: `Mandant ${String(i).padStart(4, '0')} GmbH`, legalForm: 'gmbh' })
  db.tx(() => fill(id, 300, 40))
}
console.log(`${clients} Mandanten: ${Math.round(performance.now() - start)} ms`)
db.close()
