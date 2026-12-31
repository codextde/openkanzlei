import { beforeEach, expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { xlsx } from '../../src/core/xlsx.ts'
import { isZip } from '../../src/core/zip.ts'
import type { Client } from '../../src/server/module.ts'
import { readBytes } from '../../src/server/modules/files/service.ts'
import { savePartner } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { send, take, trial } from './help.ts'

let w: World
let c: Client
let year: number
beforeEach(async () => {
  w = await world()
  c = testClient(w.db)
  year = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
  savePartner(w.db, c, { kind: 'customer', name: 'Kundin', account: '10001' })
})
const labels = (names: string[]) => names.map((label, i) => ({ label, type: (['date', 'money', 'number', 'number', 'text'] as const)[i]! }))
const bookings = (name: string, rows: (string | number)[][], names = ['Wann', 'Wieviel', 'Von', 'An', 'Nr']) => ({ name, title: ['Export vom 01.05.2026'], columns: labels(names), rows })
const files = async (pack: string) => w.call('exchange.importPackage', { clientId: c.id, package: pack })

test('Buchungen aus Excel: Tage und Zahlen, wie Excel sie speichert, eigene Spalten einmal zugeordnet', async () => {
  const book = xlsx([bookings('Tabelle1', [['2026-04-03', 119_000, 10001, 8400, 'RE-9'], ['2026-04-04', 5_950, 4930, 1200, 'K-1']])])
  const { ids: [id] } = await send(w, c.id, [{ name: 'journal.xlsx', bytes: book }])
  // Excel counts two lines above the heading.
  await w.call('exchange.saveImport', { clientId: c.id, id, options: { mapping: { date: 0, amount: 1, account: 2, contra: 3, doc1: 4 } } })
  expect((await w.call('exchange.importCheck', { clientId: c.id, id })).bookings.sample[0].line).toBe(4)
  await w.call('exchange.saveImport', { clientId: c.id, id, options: { mapping: null } })
  await expect(take(w, c.id, id!)).rejects.toThrow('Spalten zuordnen')
  expect((await w.call('exchange.importColumns', { clientId: c.id, id })).slice(0, 2)).toEqual([{ name: 'Wann', examples: ['03.04.2026', '04.04.2026'] }, { name: 'Wieviel', examples: ['1190', '59,5'] }])
  await take(w, c.id, id!, { mapping: { date: 0, amount: 1, account: 2, contra: 3, doc1: 4 } })
  expect(await trial(w, c.id, year)).toEqual({ 1200: -5_950, 1776: -19_000, 4930: 5_950, 8400: -100_000, 10001: 119_000 })
  // The same columns in a CSV file are known now, and the same bookings are there already.
  const again = await send(w, c.id, [{ name: 'journal.csv', bytes: 'Wann;Wieviel;Von;An;Nr\n03.04.2026;1.190,00;10001;8400;RE-9\n' }])
  expect((await w.call('exchange.importCheck', { clientId: c.id, id: again.ids[0] })).bookings).toMatchObject({ problems: [], ready: 0, duplicates: [2] })
})

test('Jedes Blatt mit einer Tabelle steht für sich und wird einzeln eingelesen', async () => {
  const known = ['Datum', 'Betrag', 'Konto', 'Gegenkonto', 'Belegnummer']
  const book = xlsx([
    { name: 'Hinweis', columns: [{ label: 'Bitte lesen' }], rows: [['Stand April']] }, bookings('April', [['2026-04-03', 10_000, 4930, 1200, 'A']], known), bookings('Mai', [['2026-05-04', 20_000, 4930, 1200, 'B']], known),
    { name: 'Konten', columns: [{ label: 'Kontonummer', type: 'number' }, { label: 'Bezeichnung' }, { label: 'Notiz' }], rows: [[4930, 'Büro und mehr', 'x']] },
  ])
  const list = await files((await send(w, c.id, [{ name: 'jahr.xlsx', bytes: book }])).package)
  expect(list.map((f: any) => [f.name, f.kind, f.total])).toEqual([['jahr.xlsx, Blatt Konten', 'csvAccounts', 1], ['jahr.xlsx, Blatt April', 'csvBookings', 1], ['jahr.xlsx, Blatt Mai', 'csvBookings', 1]])
  await take(w, c.id, list[2].id)
  expect(await trial(w, c.id, year)).toEqual({ 1200: -20_000, 4930: 20_000 })
})

test('Excel in einem ZIP; was keine Tabelle ist, sagt es', async () => {
  const book = xlsx([bookings('T', [['2026-04-03', 10_000, 4930, 1200, 'A']])])
  const list = await files((await send(w, c.id, [{ name: 'a.zip', bytes: zipSync({ 'x/buchungen.xlsx': book }) }, { name: 'alt.xls', bytes: 'x' }, { name: 'kaputt.xlsx', bytes: 'x' }, { name: 'leer.xlsx', bytes: xlsx([{ name: 'A', columns: [{ label: 'A' }], rows: [] }]) }])).package)
  expect(list.map((f: any) => [f.name, f.kind, f.info.why ?? null])).toEqual([
    ['buchungen.xlsx', 'csvBookings', null],
    ['alt.xls', 'unknown', 'Dieses Format von Tabellen lässt sich hier nicht lesen. Bitte in Excel als .xlsx speichern.'],
    ['kaputt.xlsx', 'unknown', 'Diese Datei ist keine Arbeitsmappe von Excel.'],
    ['leer.xlsx', 'unknown', 'In der Datei ist keine Tabelle mit Überschriften.'],
  ])
})

test('Eine Arbeitsmappe voller Zahlen hält den Server nicht an: was gelesen ist, liegt als Tabelle da', async () => {
  // 64 KB that hold half a million cells.
  const row = `<row>${'<c><v>1.5</v></c>'.repeat(1000)}</row>`
  const head = `<row>${['Belegdatum', 'Betrag', 'Konto', 'Gegenkonto'].map((t) => `<c t="inlineStr"><is><t>${t}</t></is></c>`).join('')}</row>`
  const bytes = zipSync({
    'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="S" r:id="r0"/></sheets></workbook>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${head}${row.repeat(500)}</sheetData></worksheet>`),
  })
  const { ids: [id] } = await send(w, c.id, [{ name: 'buchungen.xlsx', bytes }])
  const sha = w.db.value<string>('SELECT sha FROM exchangeImports WHERE id = ?', [id!])!
  expect(isZip(readBytes(w.db, sha))).toBe(false)
  let [last, worst] = [performance.now(), 0]
  const timer = setInterval(() => ([worst, last] = [Math.max(worst, performance.now() - last), performance.now()]), 20)
  expect((await w.call('exchange.importColumns', { clientId: c.id, id }))[1]).toEqual({ name: 'Betrag', examples: ['1,5'] })
  await Bun.sleep(40)
  clearInterval(timer)
  expect(worst).toBeLessThan(1000)
})
