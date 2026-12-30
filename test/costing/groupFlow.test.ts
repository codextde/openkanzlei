import { describe, expect, test } from 'bun:test'
import type { Positions } from '../../src/core/costing/consolidation.ts'
import { equityStatement } from '../../src/core/costing/groupEquity.ts'
import { type FlowDetails, groupCashflow, type YearChange } from '../../src/core/costing/groupFlow.ts'
import { decisiveQuestions, fillGroupText, groupPapers, groupQuestions, pickGroupBlocks } from '../../src/core/costing/groupNotes.ts'

const nothing = { intangible: 0, tangible: 0, financial: 0 }
const details: FlowDetails = { written: nothing, disposed: nothing, disposalGain: 0, loansTaken: 0, otherLoans: 0, unwinding: { expense: 0, income: 0 }, associates: { change: 0, received: 0 } }
const none = { result: 0, currency: 0 }
const still = { left: 0, scopeCurrency: 0, sharesCurrency: 0 }
const change = (more: Partial<YearChange> & { before: Positions; after: Positions }): YearChange => ({ scope: {}, gain: 0, sold: 0, joined: 0, shares: {}, currency: {}, rounding: 0, minority: { before: none, after: none, ...still }, ...more })
const flows = (c: YearChange, d: Partial<FlowDetails> = {}, moves: Parameters<typeof groupCashflow>[3] = []) => {
  const equity = equityStatement(c, [])
  const cash = groupCashflow(c, equity.flows, { ...details, ...d }, moves)
  return { equity, cash, at: (id: string) => cash.find((r) => r.id === id)?.amount ?? 0, cell: (row: string, column: string) => equity.rows.find((r) => r.id === row)!.values[column] ?? 0 }
}

/** A year worked out on paper. Debit minus credit; "fund" is the bank less an overdraft of 10 last year. */
const before: Positions = {
  'aktiva.A.I.3': 100, 'aktiva.A.II.3': 400, 'aktiva.B.I.3': 200, 'aktiva.B.II.1': 150, fund: 80,
  'passiva.A.I': -100, 'passiva.A.III.4': -50, 'passiva.A.IV': -130, 'passiva.A.NB': -60, 'passiva.B.3': -30, 'passiva.B.2': -20, 'passiva.C.2': -300, 'passiva.C.4': -200,
  'guv.1': -1000, 'guv.5a': 600, 'guv.8': 350, 'guv.nb': 10,
}
const after: Positions = {
  // Bought for 150, sold for 35 what stood at 20, written off 80 and 10 on goodwill.
  'aktiva.A.I.3': 90, 'aktiva.A.II.3': 450, 'aktiva.B.I.3': 230, 'aktiva.B.II.1': 160, fund: 171,
  // 40 new capital, 10 into reserves, 30 and 5 paid out, 120 borrowed, 70 repaid.
  'passiva.A.I': -140, 'passiva.A.III.4': -60, 'passiva.A.IV': -130, 'passiva.A.NB': -67, 'passiva.B.3': -36, 'passiva.B.2': -25, 'passiva.C.2': -350, 'passiva.C.4': -225,
  'guv.1': -1200, 'guv.4': -15, 'guv.5a': 700, 'guv.7a': 90, 'guv.8': 290, 'guv.11': -5, 'guv.13': 25, 'guv.14': 35, 'guv.nb': 12,
}
const year = change({ before, after, minority: { before: { result: 10, currency: 0 }, after: { result: 12, currency: 0 }, ...still } })
const facts: Partial<FlowDetails> = { written: { ...nothing, intangible: 10, tangible: 80 }, disposed: { ...nothing, tangible: 20 }, disposalGain: 15, loansTaken: 120, unwinding: { expense: 2, income: 0 } }

test('das Beispiel geht auf', () => {
  for (const p of [before, after]) expect(Object.values(p).reduce((a, b) => a + b, 0)).toBe(0)
})

describe('Konzern-Kapitalflussrechnung nach DRS 21', () => {
  test('ein Jahr mit Investition, Verkauf, Kredit, Steuern und Ausschüttung', () => {
    const { at } = flows(year, facts)
    expect(['result', 'depreciation', 'provisions', 'assets', 'liabilities', 'disposalGain', 'interest', 'taxExpense', 'taxPaid', 'operating'].map(at)).toEqual([80, 90, 4, -40, 25, -15, 20, 35, -30, 169])
    expect(['disposalTangible', 'investTangible', 'investIntangible', 'interestReceived', 'investing'].map(at)).toEqual([35, -150, 0, 5, -110])
    expect(['equityInParent', 'loansTaken', 'loansRepaid', 'interestPaid', 'dividendsParent', 'dividendsMinority', 'financing'].map(at)).toEqual([40, 120, -70, -23, -30, -5, 32])
    expect(['change', 'opening', 'closing'].map(at)).toEqual([91, 80, 171])
  })

  test('der Kauf einer Tochter steht als Kaufpreis abzüglich ihrer Bank da, nicht als Investition', () => {
    // Paid 50 for assets of 60, a bank account of 15 and debts of 35: goodwill 10.
    const scope = { 'aktiva.A.II.3': 60, 'aktiva.A.I.3': 10, 'passiva.C.4': -35, fund: -35 }
    const { at } = flows(change({ before: { fund: 200, 'passiva.A.I': -200 }, after: { 'aktiva.A.II.3': 60, 'aktiva.A.I.3': 10, 'passiva.C.4': -35, fund: 165, 'passiva.A.I': -200 }, scope }))
    expect(['scopeOut', 'investTangible', 'investIntangible', 'liabilities', 'operating', 'change', 'closing'].map(at)).toEqual([-35, 0, 0, 0, 0, -35, 165])
  })

  test('eine Tochter, deren Anteile schon da waren, bringt ihre Bank ohne Zahlung mit', () => {
    // Shares of 50 become assets of 60, goodwill of 10 and debts of 35; the bank of 15 is no payment (Tz. 36).
    const scope = { 'aktiva.A.II.3': 60, 'aktiva.A.I.3': 10, 'aktiva.A.III.1': -50, 'passiva.C.4': -35, fund: 15 }
    const { at } = flows(change({ before: { fund: 150, 'aktiva.A.III.1': 50, 'passiva.A.I': -200 }, after: { 'aktiva.A.II.3': 60, 'aktiva.A.I.3': 10, 'passiva.C.4': -35, fund: 165, 'passiva.A.I': -200 }, scope, joined: 15 }))
    expect(['investFinancial', 'scopeOut', 'investing', 'change', 'scopeEffect', 'closing'].map(at)).toEqual([0, 0, 0, 0, 15, 165])
  })

  test('ein anderer Kurs ändert den Bestand, ist aber kein Zahlungsstrom', () => {
    const { at, cell } = flows(change({ before: { fund: 100, 'passiva.A.I': -100 }, after: { fund: 80, 'passiva.A.I': -100, 'passiva.A.WU': 20 }, currency: { fund: -20, 'passiva.A.WU': 20 } }))
    expect(['operating', 'investing', 'financing', 'change', 'currencyEffect', 'closing'].map(at)).toEqual([0, 0, 0, 0, -20, 80])
    expect([cell('currency', 'currency'), cell('closing', 'currency')]).toEqual([-20, -20])
  })

  test('Umgliederungen verschieben zwischen Zeilen, die Summe bleibt', () => {
    // 6 of the dividend is still owed to the owners, it stands among the other debts.
    const { at } = flows(year, facts, [{ from: 'liabilities', to: 'dividendsParent', amount: 6 }])
    expect(['liabilities', 'dividendsParent', 'operating', 'financing', 'change'].map(at)).toEqual([19, -24, 163, 38, 91])
  })
})

describe('Konzern-Eigenkapitalspiegel nach DRS 22', () => {
  test('jede Bewegung steht in ihrer Zeile, Anfang und Ende stimmen mit der Bilanz', () => {
    const { equity, cell } = flows(year, facts)
    const row = (id: string) => ['capital', 'reserves', 'retained', 'result', 'parent', 'minority', 'minorityResult', 'minorities', 'group'].map((c) => cell(id, c))
    expect(row('opening')).toEqual([100, 50, 130, 40, 320, 50, 10, 60, 380])
    expect(row('carry')).toEqual([0, 0, 40, -40, 0, 10, -10, 0, 0])
    expect(row('capital')).toEqual([40, 0, 0, 0, 40, 0, 0, 0, 40])
    expect(row('transfer')).toEqual([0, 10, -10, 0, 0, 0, 0, 0, 0])
    expect(row('dividends')).toEqual([0, 0, -30, 0, -30, -5, 0, -5, -35])
    expect(row('other')).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(row('result')).toEqual([0, 0, 0, 68, 68, 0, 12, 12, 80])
    expect(row('closing')).toEqual([140, 60, 130, 68, 398, 55, 12, 67, 465])
    expect(equity.flows).toEqual({ equityInParent: 40, equityOutParent: 0, equityInMinority: 0, equityOutMinority: 0, dividendsParent: -30, dividendsMinority: -5 })
  })

  test('was sich nicht erklärt, bleibt als sonstige Veränderung sichtbar und lässt sich umgliedern', () => {
    const c = change({ before: { fund: 100, 'passiva.A.I': -100 }, after: { fund: 130, 'passiva.A.I': -100, 'passiva.A.IV': -30 } })
    const at = (e: ReturnType<typeof equityStatement>, id: string) => e.rows.find((r) => r.id === id)!.values.retained ?? 0
    expect(at(equityStatement(c, []), 'other')).toBe(30)
    const moved = equityStatement(c, [{ column: 'retained', from: 'other', to: 'capital', amount: 30 }])
    expect([at(moved, 'other'), at(moved, 'capital'), at(moved, 'closing'), moved.flows.equityInParent]).toEqual([0, 30, 30, 30])
  })
})

describe('Bausteine für Konzernanhang und Konzernlagebericht', () => {
  const facts = (yes: string[]) => ({ pos: (id: string) => yes.includes(id), value: (n: string) => yes.includes(n), flag: (n: string) => yes.includes(n), legal: () => false, size: () => false })
  test('jeder Baustein hat eine lesbare Bedingung, einen bekannten Abschnitt und Namen für seine Lücken', () => {
    for (const [paper, { blocks, sections }] of Object.entries(groupPapers)) {
      expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length)
      for (const b of blocks) {
        expect([b.id, b.section in sections]).toEqual([b.id, true])
        for (const [, flag] of (b.condition ?? '').matchAll(/flag\((\w+)\)/g)) expect([b.id, flag! in groupQuestions || ['segmente', 'neue_tochter', 'abgang', 'anteile_erwerb', 'anteile_kapital', 'anderer_stichtag', 'fremdwaehrung', 'tochter', 'quotal', 'at_equity'].includes(flag!)]).toEqual([b.id, true])
      }
      expect(() => pickGroupBlocks(paper as 'anhang', facts([]))).not.toThrow()
    }
  })
  test('die Antwort auf eine Frage tauscht den Baustein aus', () => {
    const ids = (yes: string[]) => pickGroupBlocks('anhang', facts(yes)).blocks.map((b) => b.id)
    expect(ids([]).filter((id) => id.includes('nachtrag') || id.startsWith('allg.'))).toEqual(['allg.mutter', 'allg.pflicht', 'allg.gkv', 'sonst.kein_nachtrag'])
    expect(ids(['nachtrag', 'freiwillig']).filter((id) => id.includes('nachtrag') || id.startsWith('allg.'))).toEqual(['allg.mutter', 'allg.freiwillig', 'allg.gkv', 'sonst.nachtrag'])
  })
  test('was niemand beantwortet hat, behauptet kein Baustein', () => {
    const { blocks, waiting } = pickGroupBlocks('anhang', facts(['passiva.C']), decisiveQuestions)
    expect(blocks.map((b) => b.id).filter((id) => /nachtrag|einheitlich|sicherheiten|allg\.(pflicht|freiwillig)/.test(id))).toEqual([])
    expect(waiting.toSorted()).toEqual(['einheitlich', 'freiwillig', 'nachtrag', 'ungesichert'])
  })
  test('eine Lücke bleibt sichtbar', () => {
    expect(fillGroupText('Umsatz {{umsatz}} EUR. {{prognose}}.\n\n{{table.kreis}}', { umsatz: '10,00' })).toEqual({ parts: [{ kind: 'text', text: 'Umsatz 10,00 EUR. [Erwartung für das nächste Jahr].' }, { kind: 'table', name: 'kreis' }], missing: ['prognose'] })
  })
})
