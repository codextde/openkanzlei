import { addDays, addMonths, endOfMonth, today } from '../../../core/dates.ts'
import { loadUser } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, demoYear } from '../../demo.ts'
import { fiscalYearAt, saveClientSetting } from '../clients/index.ts'
import { hashToken, newToken } from '../system/auth.ts'
import { addProposal, type PostingInput } from './connect/proposals.ts'
import { runExport, trialSheet } from './exportDatev.ts'
import { getImport, receive } from './importFile.ts'
import { runMaster } from './importMaster.ts'
import { lookThrough } from './look.ts'
import { saveMove } from './move.ts'
import { finishDemoProcedure } from './procedure.ts'
import { dlsYears, runDls } from './wageTax.ts'

/** An export, a move that is nearly done, a procedure documentation and a tax auditor: all from the books as they are. */
export async function demoExchange(db: Db): Promise<void> {
  const chief = db.value<number>("SELECT id FROM users WHERE email = 'demo@openkanzlei.example'")!
  saveClientSetting(db, demoClient(db, 'brandt').id, 'exchange', { consultant: 1234567, clientNumber: 4711 })
  const brandt = demoClient(db, 'brandt')
  const y = demoYear()
  // The last month that is locked for sure, see seedDemo().
  const locked = addDays(addMonths(`${demoEnd().slice(0, 7)}-01`, -1), -1)
  db.tx(() => {
    const year = fiscalYearAt(db, brandt.id, locked)!
    runExport(db, brandt, loadUser(db, chief)!, { fiscalYearId: year.id, from: year.start, to: endOfMonth(locked), content: ['bookings', 'partners', 'accounts', 'terms'], onlyNew: true })
    const [wages] = dlsYears(db, brandt.id)
    if (wages) runDls(db, brandt, [wages], chief)

    const petersen = demoClient(db, 'petersen')
    const before = fiscalYearAt(db, petersen.id, `${y - 1}-12-31`)!
    saveMove(db, petersen.id, { source: 'datev', firstYear: before.start, skipped: ['recurring', 'terms', 'accounts', 'partners'], oldFirm: { name: 'Steuerkanzlei Nordwind', street: 'Am Deich 4', zip: '24340', city: 'Eckernförde' } })
    const { ids } = receive(db, petersen, lookThrough([{ name: `Summen_und_Salden_${before.end}.csv`, bytes: trialSheet(db, petersen, before, before.end) }]), chief)
    runMaster(db, petersen, getImport(db, petersen.id, ids[0]!), chief)

    const weber = demoClient(db, 'weber')
    const passwordHash = db.value<string>('SELECT passwordHash FROM users WHERE id = ?', [chief])
    const userId = db.insert('users', { email: 'pruefung@finanzamt.example', name: 'Ralf Steinbrecher', kind: 'client', role: 'client', perms: '{}', passwordHash, createdAt: new Date().toISOString() })
    db.insert('exchangeAuditors', { clientId: weber.id, userId, office: 'Finanzamt Schwäbisch Hall', start: `${y - 1}-01-01`, end: `${y - 1}-12-31`, validFrom: addDays(today(), -10), validUntil: addDays(today(), 50), documents: 1, note: 'Prüfungsanordnung liegt vor', createdAt: new Date().toISOString(), createdBy: chief })
    demoTill(db, chief, locked)
  })
  await finishDemoProcedure(db, brandt, chief)
}

/** The till of the farm shop sends its daily takings; three days wait to be booked. Nobody knows the key. */
function demoTill(db: Db, chief: number, last: string): void {
  const shop = demoClient(db, 'petersen')
  const token = newToken()
  const at = new Date().toISOString()
  const id = db.insert('exchangeConnections', { clientId: shop.id, name: 'Ladenkasse', tokenHash: hashToken(token), hint: token.slice(-4), scopes: JSON.stringify(['documents:write', 'postings:write']), userId: chief, createdAt: at, lastUsed: today() })
  const day = addDays(last, 2)
  const takings: [number, string, number, string][] = [[0, '8300', 842_35, '7 %'], [0, '8400', 118_60, '19 %'], [1, '8300', 1_016_80, '7 %'], [1, '8400', 96_40, '19 %'], [2, '8300', 1_204_15, '7 %']]
  for (const [n, credit, amount, rate] of takings) {
    const posting: PostingInput = { date: addDays(day, n), amount, debit: '1000', credit, number: `Z-${611 + n}`, text: `Tagesumsatz ${rate}` }
    db.insert('exchangeDeliveries', { connectionId: id, clientId: shop.id, entity: 'posting', refId: addProposal(db, shop.id, { id, name: 'Ladenkasse' }, posting, null), externalId: `z-${611 + n}-${credit}`, createdAt: at })
  }
}
