import { norm } from './tableWords.ts'

/** Posting texts of other programs: Buchungstextkonstanten (category 67) and Textschlüssel (category 44), or a plain table. */

export interface PostingText {
  line: number
  nr: string
  text: string
  debit: string
  credit: string
}
const textWords = ['buchungstext', 'buchungstextkonstante', 'textkonstante', 'konstante', 'beschriftung', 'text', 'bezeichnung', 'langtext']
const numberWords = ['tsnr', 'nummer', 'nr', 'textnummer', 'buchungstextnummer', 'konstantennummer', 'textschlussel', 'schlussel', 'kurzel', 'kurzbezeichnung']

/** Which column holds what, by the headings. No description of category 67 is public, so the longest texts decide when no heading is known. */
export function textColumns(names: string[], rows: string[][]): { nr: number; text: number; debit: number; credit: number } {
  const heads = names.map(norm)
  const by = (words: string[]) => words.map((w) => heads.indexOf(norm(w))).find((i) => i >= 0) ?? -1
  let text = by(textWords)
  if (text < 0) {
    const length = names.map((_, i) => rows.slice(0, 200).reduce((n, r) => n + (r[i] ?? '').replace(/[\d\W]/g, '').length, 0))
    text = length.indexOf(Math.max(0, ...length))
  }
  const nr = by(numberWords)
  return { nr: nr >= 0 ? nr : text === 0 ? -1 : 0, text, debit: by(['kontosoll', 'sollkonto']), credit: by(['kontohaben', 'habenkonto']) }
}
export const isTextTable = (names: string[]): boolean => {
  const heads = names.map(norm)
  return names.length <= 6 && heads.some((h) => ['buchungstext', 'textkonstante', 'buchungstextkonstante'].includes(h)) && heads.some((h) => numberWords.map(norm).includes(h)) && !heads.some((h) => /datum|betrag|umsatz/.test(h))
}
export function readTexts(names: string[], rows: { cells: string[]; line: number }[]): PostingText[] {
  const at = textColumns(names, rows.map((r) => r.cells))
  return rows.map(({ cells, line }) => {
    const c = (i: number) => (i < 0 ? '' : (cells[i] ?? '').trim())
    const account = (i: number) => c(i).match(/^\d{1,9}$/)?.[0]?.replace(/^0+$/, '') ?? ''
    return { line, nr: c(at.nr).slice(0, 20), text: c(at.text).slice(0, 60), debit: account(at.debit), credit: account(at.credit) }
  })
}
const quoted = (value: string) => `"${value.replaceAll('"', '""')}"`
export const writeTexts = (list: { nr: string; text: string }[]): string => ['Nummer;Buchungstext', ...list.map((t) => `${t.nr};${quoted(t.text)}`), ''].join('\r\n')
