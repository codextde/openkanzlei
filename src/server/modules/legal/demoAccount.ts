import { addDays, addMonths, today } from '../../../core/dates.ts'
import type { AssessmentInput } from '../../../core/legal/assessment.ts'
import { bailiffBill } from '../../../core/legal/bailiffCosts.ts'
import { bailiffFees } from '../../../core/legal/enforcement.ts'
import type { FrameInput } from '../../../core/legal/frameFees.ts'
import type { RvgInput } from '../../../core/fees/rvg.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoIban, demoYear } from '../../demo.ts'
import { bookTransaction } from '../bank/booking.ts'
import { issue } from '../practice/feeIssue.ts'
import { addPayment } from '../practice/feeMoney.ts'
import type { InvoiceRow } from '../practice/fees.ts'
import type { MatterRow } from './base.ts'
import { demoBooks, demoFirm } from './demoBooks.ts'
import { draftEnforcement } from './enforcements.ts'
import { draftFee } from './fees.ts'
import type { FeeRow } from './feeData.ts'
import { addMatter, addNote } from './matters.ts'
import type { MoneyRow } from './moneyData.ts'
import { connectTrust, outlayAccount, postMoney, trustBooks } from './trust.ts'
import { addClaim } from './claims.ts'

/** The firm's own books with the trust account, a won case with everything on its account, and a defence. */
export function demoAccount(db: Db, userId: number | null): void {
  const now = today()
  const y = demoYear()
  const { own, business } = demoFirm(db)
  const ownId = own.id
  const trustId = connectTrust(db)
  db.update('bankAccounts', trustId, { startDate: `${y - 1}-01-01`, startBalance: 0 })
  const books = trustBooks(db)!
  const line = (bankAccountId: number, date: string, amount: number, name: string, text: string) => db.insert('bankTransactions', { clientId: ownId, bankAccountId, date, valueDate: date, amount, name, text, hash: crypto.randomUUID() })
  const stamp = { createdAt: new Date().toISOString(), createdBy: userId }
  const matterRow = (id: number) => db.one<MatterRow>('SELECT * FROM legalMatters WHERE id = ?', [id])!

  // Money of the first matters: posted, the last payment still waits for its bank line.
  const posted = db.all<MoneyRow & { number: string }>('SELECT x.*, m.number FROM legalMoney x JOIN legalMatters m ON m.id = x.matterId ORDER BY x.date, x.id')
  for (const row of posted) {
    const entryId = postMoney(db, books, row, row.number, userId)
    const tx = line(trustId, row.date, row.direction === 'in' ? row.amount : -row.amount, row.party, row.purpose)
    if (row !== posted.at(-1)) bookTransaction(db, own, { id: tx, lines: [], entryIds: [entryId] }, userId)
  }

  const brandt = demoClient(db, 'brandt')
  const verdict = addDays(now, -34)
  const case1 = addMatter(db, { clientId: brandt.id, title: 'Rückzahlung Anzahlung Plattenaufteilsäge', area: 'civil', side: 'claimant', value: 7_400_00, court: 'Landgericht Heilbronn', courtRef: `2 O 88/${String(y).slice(2)}`, opened: addMonths(verdict, -7), userId, summary: 'Die Säge kam nie, der Händler behielt die Anzahlung. Das Landgericht hat der Klage voll stattgegeben, die Gegenseite trägt die Kosten.' }, [
    { role: 'opponent', name: 'Maschinenhandel Rieger GmbH', represented: 'Tobias Rieger', street: 'Gewerbepark 3', zip: '74229', city: 'Oedheim' }, { role: 'court', name: 'Landgericht Heilbronn', street: 'Wilhelmstraße 8', zip: '74072', city: 'Heilbronn' },
  ], userId)
  const calculation = (matterId: number, title: string, kind: 'rvg' | 'frame', input: RvgInput | FrameInput): FeeRow => {
    const id = db.insert('legalFees', { matterId, title, kind, input: JSON.stringify(input), ...stamp })
    return db.one<FeeRow>('SELECT * FROM legalFees WHERE id = ?', [id])!
  }
  const invoice = (row: FeeRow, advance: boolean, date: string): InvoiceRow => {
    const id = draftFee(db, matterRow(row.matterId), row, { advance, date, userId: userId ?? 0 })
    db.update('legalFees', row.id, { invoiceId: id })
    issue(db, db.one<InvoiceRow>('SELECT * FROM feeInvoices WHERE id = ?', [id])!, userId)
    return db.one<InvoiceRow>('SELECT * FROM feeInvoices WHERE id = ?', [id])!
  }
  const start = addMonths(verdict, -6)
  const advance = invoice(calculation(case1, 'Vorschuss für die Klage', 'rvg', { value: 7_400_00, vatPercent: 19, positions: [{ no: 3100 }, { no: 7002 }] }), true, start)
  addPayment(db, advance.id, { date: addDays(start, 9), amount: advance.gross, method: 'transfer' }, userId)
  const court = line(business, addDays(start, 11), -609_00, 'Landesoberkasse Baden-Württemberg', `Vorschuss Gerichtskosten 2 O 88/${String(y).slice(2)}`)
  bookTransaction(db, own, { id: court, lines: [{ amount: -609_00, contra: outlayAccount(db, own), doc1: matterRow(case1).number, text: 'Gerichtskosten, Landesoberkasse' }] }, userId)
  db.insert('legalOutlays', { matterId: case1, date: addDays(start, 11), direction: 'out', amount: 609_00, party: 'Landgericht Heilbronn', text: 'Gerichtskosten', transactionId: court, ...stamp })
  line(business, addDays(now, -5), -145_00, 'Landesoberkasse Baden-Württemberg', 'Zeugenentschädigung 2 O 88')
  for (const [text, amount] of [['Bahnfahrt zum Termin, Nr. 7004 VV RVG', 31_60], ['Handelsregisterauszug Rieger GmbH, Vorbemerkung 7 Abs. 1 VV RVG', 4_50]] as const) db.insert('legalExpenses', { expenseId: db.insert('feeExpenses', { clientId: brandt.id, date: addDays(verdict, -20), text, amount, ...stamp }), matterId: case1 })
  const full = calculation(case1, 'Erste Instanz', 'rvg', { value: 7_400_00, vatPercent: 19, positions: [{ no: 3100 }, { no: 3104 }, { no: 7002 }] })
  const paid = invoice(full, false, addDays(now, -11))
  addPayment(db, paid.id, { date: addDays(now, -6), amount: 500_00, method: 'transfer', note: 'Teilzahlung' }, userId)
  const input: AssessmentInput & { feeId: number } = { feeId: full.id, kind: 'opponent', source: { kind: 'rvg', input: JSON.parse(full.input) as RvgInput }, credit: false, vat: false, court: [{ text: 'Gerichtskosten', amount: 609_00 }], quota: 100, others: 0, paid: 0, consent: false }
  db.insert('legalAssessments', { matterId: case1, title: 'Gegen die Gegenseite, §§ 103, 104 ZPO', input: JSON.stringify(input), basis: JSON.stringify({ kind: 'judgment', date: verdict, ref: null }), status: 'filed', filedOn: addDays(now, -14), ...stamp })
  const debtorId = db.value<number>("SELECT id FROM legalParties WHERE matterId = ? AND role = 'opponent'", [case1])
  const claimId = addClaim(db, matterRow(case1), {
    title: 'Anzahlung aus dem Urteil', debtorId, reason: 'Rückzahlung der Anzahlung nach Rücktritt', catalogue: 11, limitation: 'titled', limitationFrom: verdict, titleKind: 'judgment', titleDate: verdict, titleRef: `2 O 88/${String(y).slice(2)}`, titleCourt: 'Landgericht Heilbronn',
    entries: [{ date: verdict, kind: 'principal', text: 'Zuerkannte Anzahlung', amount: 7_400_00, interest: 'business', interestFrom: addMonths(verdict, -9) }],
  }, userId)
  const bailiff = draftEnforcement(db, matterRow(case1), { claimIds: [claimId], kind: 'bailiff' }, 'Johanna Sommer')
  const bank = draftEnforcement(db, matterRow(case1), { claimIds: [claimId], kind: 'attachment' }, 'Johanna Sommer')
  const office = { street: 'Knorrstraße 1', city: '74074 Heilbronn' }
  for (const input of [
    { ...bailiff, office: { name: 'Gerichtsvollzieherverteilerstelle beim Amtsgericht Heilbronn', ...office } },
    { ...bank, court: { name: 'Amtsgericht Heilbronn', ...office }, thirdParties: [{ type: 'bank', kind: 'company', name: 'Volksbank Unterland Muster eG', firstName: '', street: 'Allee', houseNumber: '11', zip: '74072', city: 'Heilbronn', ref: demoIban('62090100', 4711), claim: '' }] },
  ]) db.insert('legalEnforcements', { matterId: case1, input: JSON.stringify(input), ...stamp })
  // A first try without force: nothing agreed, the bailiff has sent his bill.
  const [tried, fee] = [addDays(verdict, 6), bailiffFees(7_400_00, ['settlement'], 0)[0]!]
  const attempt = db.insert('legalEnforcements', { matterId: case1, input: JSON.stringify({ ...bailiff, office: { name: 'Gerichtsvollzieherverteilerstelle beim Amtsgericht Heilbronn', ...office }, settlement: 'only', minRate: 500_00, seizure: false, disclosure: 'none', arrest: false }), status: 'filed', filedOn: tried, costs: fee.total, ...stamp })
  const cost = { claimId, kind: 'cost', costKind: 'enforcement', enforcementId: attempt, ...stamp }
  db.insert('legalClaimEntries', { ...cost, date: tried, text: `Anwaltskosten ${fee.label}, Nr. 3309 VV RVG`, amount: fee.total })
  db.insert('legalClaimEntries', { ...cost, date: addDays(verdict, 25), text: `Gerichtsvollzieher, DR II 418/${String(y).slice(2)}`, amount: bailiffBill({ items: [{ no: 207, count: 1 }], hours: 0, distance: 1, double: false, other: 0 }).total, step: 'bailiff' })
  addNote(db, case1, 'received', 'Urteil zugestellt: Klage voll begründet, die Beklagte trägt die Kosten.', userId, `${addDays(verdict, 3)}T09:10:00.000Z`)

  const kern = demoClient(db, 'kern')
  const case2 = addMatter(db, { clientId: kern.id, title: 'Bußgeldbescheid Abstand A 6', area: 'criminal', side: 'defendant', court: 'Amtsgericht Heilbronn', courtRef: `34 OWi 512/${String(y).slice(2)}`, opened: addDays(now, -70), userId, summary: 'Abstandsverstoß bei 131 km/h, Bußgeld 240 € und ein Monat Fahrverbot. Messprotokoll fehlt bisher in der Akte.' }, [{ role: 'court', name: 'Amtsgericht Heilbronn', street: 'Knorrstraße 1', zip: '74074', city: 'Heilbronn' }], userId)
  calculation(case2, 'Verteidigung bis zum Amtsgericht', 'frame', { area: 'fine', appointed: false, clients: 1, vatPercent: 19, positions: [{ no: 5100 }, { no: 5103 }, { no: 5109 }, { no: 5110 }, { no: 7002 }] })
  demoBooks(db, own, business, userId)
}
