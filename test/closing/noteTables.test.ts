import { beforeAll, describe, expect, test } from 'bun:test'
import { noteBlocks, placeholders } from '../../src/core/closing/notes.ts'
import { carryRows, printTable, type TableBooks, tableForms, type TableKey, tableKeys, tableProblems } from '../../src/core/closing/noteTables.ts'
import type { Client } from '../../src/server/module.ts'
import { type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { gapsOf } from '../../src/server/modules/closing/versions.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

const books = (o: { now?: Record<string, number>; last?: Record<string, number>; additions?: Record<string, number>; employees?: number } = {}): TableBooks => ({
  amount: (id) => o.now?.[id] ?? 0, previous: (id) => o.last?.[id] ?? 0, additions: (id) => o.additions?.[id] ?? 0, employees: o.employees ?? 0, name: (id) => ({ 'guv.4': 'Sonstige betriebliche Erträge', 'aktiva.A.II.1': 'Grundstücke' })[id] ?? id,
})
const print = (key: TableKey, rows: Parameters<typeof printTable>[1]) => printTable(key, rows, { now: '2026', before: '2025', name: books().name })

describe('Tabellen im Anhang: Regeln', () => {
  test('jede Tabelle der Bausteine, die niemand sonst füllt, hat ein Formular', () => {
    const fromBooks = ['anlagenspiegel', 'verbindlichkeitenspiegel', 'sonstige_rueckstellungen', 'geschaeftsfuehrer', 'umsatzerloese', 'publizitaet']
    const used = [...new Set(noteBlocks.flatMap((b) => placeholders(b.text)).filter((p) => p.startsWith('table.')).map((p) => p.slice(6)))]
    expect(used.filter((name) => !fromBooks.includes(name)).sort()).toEqual([...tableKeys].sort())
  })

  test('das neue Jahr beginnt mit den Zeilen und Zahlen des alten', () => {
    expect(carryRows('mitarbeiter_gruppen', [{ gruppe: 'Werkstatt', zahl: 12.5, vorjahr: 11 }, { gruppe: 'Lager', zahl: null, vorjahr: 3 }])).toEqual([{ gruppe: 'Werkstatt', zahl: null, vorjahr: 12.5 }])
    expect(carryRows('latente_steuern', [{ posten: 'Rückstellungen', seite: 'aktiv', anfang: 1_000_00, ende: 1_500_00 }])).toEqual([{ posten: 'Rückstellungen', seite: 'aktiv', anfang: 1_500_00, ende: null }])
    // Equity and result stay the last known ones, but somebody has to say of which year (§ 285 Nr. 11 HGB).
    expect(carryRows('anteilsbesitz', [{ name: 'Nord GmbH', sitz: 'Kiel', anteil: 60, eigenkapital: 80_000_00, ergebnis: -5_000_00, jahr: '2024', buchwert: 25_000_00 }])).toEqual([{ name: 'Nord GmbH', sitz: 'Kiel', anteil: 60, eigenkapital: 80_000_00, ergebnis: -5_000_00, jahr: null, buchwert: 25_000_00 }])
    expect(carryRows('haftungsverhaeltnisse', [{ art: 'Bürgschaften, Wechsel- und Scheckbürgschaften', betrag: 50_000_00, vorjahr: null, pension: null, verbundene: 20_000_00, sicherheit: 'Grundschuld' }])[1]).toEqual({ art: 'Bürgschaften, Wechsel- und Scheckbürgschaften', betrag: null, vorjahr: 50_000_00, pension: null, verbundene: null, sicherheit: 'Grundschuld' })
  })

  test('latente Steuern: Überhang am Anfang und am Ende wie in der Bilanz (§ 285 Nr. 30 HGB)', () => {
    const rows = [{ posten: 'Anlagevermögen', seite: 'passiv', anfang: 20_000_00, ende: 26_000_00 }, { posten: 'Pensionsrückstellungen', seite: 'aktiv', anfang: 5_000_00, ende: 8_000_00 }]
    expect(tableProblems('latente_steuern', rows, books({ now: { 'passiva.E': 18_000_00 }, last: { 'passiva.E': 15_000_00 } }))).toEqual([])
    // Shown gross: 26.000 on one side, 8.000 on the other.
    expect(tableProblems('latente_steuern', rows, books({ now: { 'passiva.E': 26_000_00, 'aktiva.D': 8_000_00 }, last: { 'passiva.E': 15_000_00 } }))).toEqual([])
    const wrong = tableProblems('latente_steuern', rows, books({ now: { 'passiva.E': 17_000_00 }, last: { 'passiva.E': 14_000_00 } }))
    expect(wrong).toHaveLength(2)
    expect(wrong[0]).toContain('15.000,00')
    expect(wrong[0]).toContain('14.000,00')
    expect(wrong[1]).toContain('18.000,00')
    expect(wrong[1]).toContain('17.000,00')
    const table = print('latente_steuern', rows)!
    expect(table.columns.map((c) => c.label)).toEqual(['Posten', 'Stand am Beginn EUR', 'Veränderung EUR', 'Stand am Ende EUR'])
    expect(table.rows.map((r) => r.cells)).toEqual([['Passive latente Steuern'], ['Anlagevermögen', 20_000_00, 6_000_00, 26_000_00], ['Aktive latente Steuern'], ['Pensionsrückstellungen', 5_000_00, 3_000_00, 8_000_00], ['Überhang der passiven latenten Steuern', 15_000_00, 3_000_00, 18_000_00]])
  })

  test('Anteilsbesitz: Buchwerte wie in den Finanzanlagen; Eigenkapital und Ergebnis nur bei beherrschendem Einfluss Pflicht (§ 285 Nr. 11, § 286 Abs. 3 Satz 2 HGB)', () => {
    const north = { name: 'Nord GmbH', sitz: 'Kiel', anteil: 60, eigenkapital: 80_000_00, ergebnis: 5_000_00, jahr: '2025', buchwert: 25_000_00 }
    const south = { name: 'Süd GmbH', sitz: 'Ulm', anteil: 25, eigenkapital: null, ergebnis: null, jahr: null, buchwert: 10_000_00 }
    const shares = books({ now: { 'aktiva.A.III.1': 25_000_00, 'aktiva.A.III.3': 10_000_00 } })
    expect(tableProblems('anteilsbesitz', [north, south], shares)).toEqual([])
    expect(tableProblems('anteilsbesitz', [north], shares)).toEqual([expect.stringContaining('35.000,00')])
    expect(tableProblems('anteilsbesitz', [{ ...north, eigenkapital: null }, south], shares)).toEqual([expect.stringContaining('Eigenkapital')])
    expect(tableProblems('anteilsbesitz', [{ ...north, sitz: '', anteil: 160 }, south], shares)).toHaveLength(2)
    // The book value stays in the house.
    expect(print('anteilsbesitz', [south])).toMatchObject({ columns: [{ label: 'Name' }, { label: 'Sitz' }, { label: 'Anteil in %' }, { label: 'Eigenkapital EUR' }, { label: 'Ergebnis EUR' }, { label: 'Geschäftsjahr' }], rows: [{ cells: ['Süd GmbH', 'Ulm', '25', null, null, null] }] })
  })

  test('Haftungsverhältnisse: nur was besteht, „davon“ höchstens so viel wie der Betrag (§§ 251, 268 Abs. 7 HGB)', () => {
    const [bills, guarantees, warranties, securities] = tableForms.haftungsverhaeltnisse.fixed!.map((art) => ({ art, betrag: null, vorjahr: null, pension: null, verbundene: null, sicherheit: null }))
    const rows = [bills!, { ...guarantees!, betrag: 50_000_00, vorjahr: 60_000_00, verbundene: 20_000_00 }, warranties!, { ...securities!, vorjahr: 5_000_00 }]
    expect(tableProblems('haftungsverhaeltnisse', rows, books())).toEqual([])
    expect(tableProblems('haftungsverhaeltnisse', [{ ...guarantees!, betrag: 10_000_00, pension: 8_000_00, verbundene: 12_000_00 }], books())).toEqual([expect.stringContaining('12.000,00')])
    const table = print('haftungsverhaeltnisse', rows)!
    expect(table.columns.map((c) => c.label)).toEqual(['Art', '2026 EUR', '2025 EUR', 'davon verbundene und assoziierte Unternehmen EUR'])
    expect(table.rows.map((r) => r.cells)).toEqual([[guarantees!.art, 50_000_00, 60_000_00, 20_000_00], [securities!.art, null, 5_000_00, null], ['Summe', 50_000_00, 65_000_00, 20_000_00]])
    expect(print('haftungsverhaeltnisse', [bills!, { ...guarantees!, vorjahr: 60_000_00 }])).toBeNull()
  })

  test('Mitarbeiter: die Gruppen ergeben den Durchschnitt der Größenklasse (§ 285 Nr. 7, § 267 Abs. 5 HGB)', () => {
    const rows = [{ gruppe: 'Werkstatt', zahl: 8.25, vorjahr: 8 }, { gruppe: 'Verwaltung', zahl: 4, vorjahr: null }]
    expect(tableProblems('mitarbeiter_gruppen', rows, books({ employees: 12.3 }))).toEqual([])
    expect(tableProblems('mitarbeiter_gruppen', rows, books({ employees: 14 }))).toEqual([expect.stringMatching(/12,3.*14/)])
    expect(print('mitarbeiter_gruppen', rows)!.rows.at(-1)).toEqual({ cells: ['Summe', '12,25', '8'], look: 'sum' })
  })

  test('Posten der GuV und Zugänge begrenzen, was dazu genannt wird', () => {
    const rows = [{ art: 'Versicherung', posten: 'guv.4', betrag: 7_000_00, vorjahr: null }, { art: 'Verkauf der Halle', posten: 'guv.4', betrag: 4_000_00, vorjahr: null }]
    for (const key of ['aussergewoehnliche_posten', 'periodenfremde_posten'] as const) {
      expect(tableProblems(key, rows, books({ now: { 'guv.4': 11_000_00 } }))).toEqual([])
      expect(tableProblems(key, rows, books({ now: { 'guv.4': 10_000_00 } }))).toEqual([expect.stringMatching(/Sonstige betriebliche Erträge.*11\.000,00.*10\.000,00/)])
    }
    expect(tableProblems('aktivierte_zinsen', [{ posten: 'aktiva.A.II.1', betrag: 3_000_00, vorjahr: null }], books({ additions: { 'aktiva.A.II.1': 2_000_00 } }))).toEqual([expect.stringMatching(/Grundstücke.*3\.000,00.*2\.000,00/)])
    expect(tableProblems('derivate', [{ art: 'Zinsswap', umfang: '500.000 EUR', zeitwert: -4_000_00, buchwert: null, posten: null, grund: null, vorjahr: null }], books())).toEqual([])
    expect(tableProblems('derivate', [{ art: 'Zinsswap', umfang: '500.000 EUR', zeitwert: null, buchwert: 1_000_00, posten: null, grund: null, vorjahr: null }], books())).toHaveLength(2)
    expect(tableProblems('nahestehende', [{ beziehung: 'Gesellschafter', geschaeft: '', wert: 12_000_00, vorjahr: null }], books())).toEqual([expect.stringContaining('Art des Geschäfts')])
  })
})

describe('Tabellen im Anhang: Programm', () => {
  let w: World
  let client: Client
  let years: FiscalYear[]
  const book = (date: string, amount: number, account: string, contra: string) => post(w.db, client.id, [{ date, amount, side: 'S', account, contra }], { userId: 1 })
  const notes = (fy: FiscalYear) => w.call('closing.notes', { clientId: client.id, fiscalYearId: fy.id, kind: 'anhang' })
  const form = async (fy: FiscalYear, key: TableKey) => (await notes(fy)).forms[key]
  const save = (fy: FiscalYear, table: TableKey, rows: unknown) => w.call('closing.saveNoteTable', { clientId: client.id, fiscalYearId: fy.id, table, rows })

  beforeAll(async () => {
    w = await world()
    client = testClient(w.db, { fiscalYearStart: '2025-01-01', city: 'Kiel' })
    await w.call('clients.addYear', { clientId: client.id })
    years = fiscalYears(w.db, client.id).sort((a, b) => a.start.localeCompare(b.start))
  })

  test('Anteilsbesitz kommt mit Buchwert aus der Bilanz, die Lücken sperren die endgültige Fassung', async () => {
    const [y25] = years as [FiscalYear]
    book('2025-02-01', 25_000_00, '0510', '0800')
    await w.call('closing.saveSize', { clientId: client.id, fiscalYearId: y25.id, employees: 60, listed: false, holding: false, chosen: 'mittel' })
    const table = await form(y25, 'anteilsbesitz')
    expect(table.rows).toEqual([{ name: 'Beteiligungen', sitz: null, anteil: null, eigenkapital: null, ergebnis: null, jahr: null, buchwert: 25_000_00 }])
    expect(table.saved).toBe(false)
    expect(gapsOf(w.db, client, y25, 'accounts').some((g) => g.includes('Anteilsbesitz'))).toBe(true)
    await save(y25, 'anteilsbesitz', [{ name: 'Nord GmbH', sitz: 'Kiel', anteil: 60, eigenkapital: 80_000_00, ergebnis: 5_000_00, jahr: '2024', buchwert: 20_000_00 }])
    expect((await form(y25, 'anteilsbesitz')).problems).toEqual([expect.stringContaining('25.000,00')])
    expect(gapsOf(w.db, client, y25, 'accounts').some((g) => g.includes('Anteilsbesitz'))).toBe(true)
    await save(y25, 'anteilsbesitz', [{ name: 'Nord GmbH', sitz: 'Kiel', anteil: 60, eigenkapital: 80_000_00, ergebnis: 5_000_00, jahr: '2024', buchwert: 25_000_00 }])
    expect((await form(y25, 'anteilsbesitz')).problems).toEqual([])
    expect(gapsOf(w.db, client, y25, 'accounts').some((g) => g.includes('Anteilsbesitz'))).toBe(false)
  })

  test('das nächste Jahr hat die Zeilen und die Vorjahreszahlen; leere Zeilen und fremde Felder werden nicht gespeichert', async () => {
    const [y25, y26] = years as [FiscalYear, FiscalYear]
    await save(y25, 'mitarbeiter_gruppen', [{ gruppe: 'Werkstatt', zahl: 45, vorjahr: null, fremd: 1 }, { gruppe: 'Verwaltung', zahl: 15, vorjahr: null }, { gruppe: '', zahl: null, vorjahr: null }])
    const saved = await form(y25, 'mitarbeiter_gruppen')
    expect(saved).toMatchObject({ saved: true, problems: [], rows: [{ gruppe: 'Werkstatt', zahl: 45, vorjahr: null }, { gruppe: 'Verwaltung', zahl: 15, vorjahr: null }] })
    await w.call('closing.saveSize', { clientId: client.id, fiscalYearId: y26.id, employees: 61, listed: false, holding: false, chosen: 'mittel' })
    expect((await form(y26, 'mitarbeiter_gruppen')).rows).toEqual([{ gruppe: 'Werkstatt', zahl: null, vorjahr: 45 }, { gruppe: 'Verwaltung', zahl: null, vorjahr: 15 }])
    expect((await notes(y26)).missing.map((m: { name: string }) => m.name)).toContain('table.mitarbeiter_gruppen')
    // Same share and book value, but of which year are the figures?
    expect((await form(y26, 'anteilsbesitz')).problems).toEqual([expect.stringContaining('Geschäftsjahr')])
  })

  test('Haftungsverhältnisse nach Ja: vier Arten; falsche Zellen werden abgelehnt; null bringt den Vorschlag zurück', async () => {
    const [y25] = years as [FiscalYear]
    await w.call('closing.saveAnswers', { clientId: client.id, fiscalYearId: y25.id, flags: { haftungsverhaeltnisse: true } })
    const { rows } = await form(y25, 'haftungsverhaeltnisse')
    expect(rows.map((r: { art: string }) => r.art)).toEqual([...tableForms.haftungsverhaeltnisse.fixed!])
    rows[1].betrag = 50_000_00
    await save(y25, 'haftungsverhaeltnisse', rows)
    expect((await notes(y25)).tables.haftungsverhaeltnisse.rows[0].cells[1]).toBe(50_000_00)
    await expect(save(y25, 'haftungsverhaeltnisse', [{ ...rows[1], betrag: 'viel' }])).rejects.toThrow('Betrag')
    await save(y25, 'haftungsverhaeltnisse', null)
    expect((await form(y25, 'haftungsverhaeltnisse')).saved).toBe(false)
  })

  test('latente Steuern kommen aus der Bilanz', async () => {
    const [y25, y26] = years as [FiscalYear, FiscalYear]
    book('2025-12-31', 3_000_00, '0800', '0968')
    expect(await form(y25, 'latente_steuern')).toMatchObject({ problems: [], rows: [{ posten: 'Passive latente Steuern', seite: 'passiv', anfang: 0, ende: 3_000_00 }] })
    book('2026-12-31', 1_000_00, '0800', '0968')
    expect(await form(y26, 'latente_steuern')).toMatchObject({ problems: [], rows: [{ anfang: 3_000_00, ende: 4_000_00 }] })
  })
})
