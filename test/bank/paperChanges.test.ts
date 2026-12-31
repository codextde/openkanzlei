import { expect, test } from 'bun:test'
import { changesOf } from '../../src/core/bank/paper/changes.ts'
import { emptyLine, type Statement, type StatementLine } from '../../src/core/bank/statement.ts'

const line = (date: string, amount: number, name: string, text = 'Rechnung 1'): StatementLine => ({ ...emptyLine, parts: [], date, valueDate: date, amount, name, text })
const statement = (lines: StatementLine[], opening: number | null = 0, closing: number | null = 100): Statement => ({ format: 'pdf', iban: null, bic: null, account: null, currency: 'EUR', number: '1', from: null, to: null, opening, closing, lines, pending: 0 })

test('Das Protokoll nennt jede Zeile, die ein Mensch gegenüber dem Papier geändert hat', () => {
  const read = [statement([line('2026-03-02', 10_000, 'Meier'), line('2026-03-03', -5_000, 'Tankstelle'), line('2026-03-03', -5_000, 'Tankstelle'), line('2026-03-04', 700, 'Zins')], null)]
  const kept = [statement([line('2026-03-02', 110_000, 'Meier'), line('2026-03-03', -5_000, 'Tankstelle'), line('2026-03-05', 700, 'Zins'), line('2026-03-09', 1, 'Neu', 'Von Hand')], 500)]
  expect(changesOf(read, kept)).toEqual([
    'Anfangsbestand 5,00 statt nichts',
    '02.03.2026, 100,00, Meier: Betrag 1.100,00 statt 100,00',
    '04.03.2026, 7,00, Zins: Tag 05.03.2026 statt 04.03.2026',
    'Ergänzt: 09.03.2026, 0,01, Neu',
    'Weggelassen: 03.03.2026, -50,00, Tankstelle',
  ])
  expect(changesOf(read, read)).toEqual([])
})
