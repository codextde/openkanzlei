import { addDays, addMonths, startOfMonth, today, year as yearOf } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient } from '../../demo.ts'
import { saveCharge } from './store.ts'

/** Three notices to check: one is too high, one is right, one is only a forecast. */
export function chargesDemo(db: Db): void {
  const joinery = demoClient(db, 'brandt')
  if (db.value('SELECT id FROM charges WHERE clientId = ? LIMIT 1', [joinery.id])) return
  const month = (back: number, day: number) => addDays(addMonths(startOfMonth(today()), -back), day - 1)
  const old = yearOf(today()) - 3
  db.tx(() => {
    saveCharge(db, joinery, {
      title: `Umsatzsteuer, Säumniszuschlag ${month(5, 10).slice(5, 7)}/${month(5, 10).slice(0, 4)}`, assessed: 18_450, assessedOn: month(2, 6), note: 'Angefordert wurden drei Monate. Die Überweisung ging im zweiten Monat ein.',
      input: { kind: 'latePayment', amount: 618_000, due: month(5, 10), filed: null, payments: [{ date: month(4, 14), amount: 618_000 }], asOf: month(4, 14), cash: false },
    }, null)
    saveCharge(db, joinery, {
      title: `Gewerbesteuer ${old}, Zinsen nach Betriebsprüfung`, assessed: null, assessedOn: null, note: 'Vorausberechnung für die Schlussbesprechung.',
      input: { kind: 'full', taxYear: old, farming: false, prepayments: 1_420_000, payments: [{ date: `${old}-11-15`, amount: 1_420_000 }], steps: [{ effective: `${old + 1}-11-20`, target: 1_515_000, special: [] }, { effective: month(0, 15), target: 1_890_000, special: [] }] },
    }, null)
    saveCharge(db, joinery, {
      title: `Körperschaftsteuer ${old}, Verspätungszuschlag`, assessed: 15_000, assessedOn: month(8, 12), note: null,
      input: { kind: 'lateFee', of: 'annual', taxYear: old, advised: true, farming: false, due: null, ordered: null, extended: null, requested: null, filed: `${old + 2}-11-18`, effective: null, tax: 2_310_000, credited: 1_860_000, income: 0 },
    }, null)
  })
}
