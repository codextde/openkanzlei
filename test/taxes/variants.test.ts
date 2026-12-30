import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readNotice } from '../../src/core/elster/notice.ts'
import { readNoticeLines } from '../../src/core/elster/noticeLines.ts'
import { amountFields } from '../../src/core/elster/readable.ts'
import { readCertificates } from '../../src/core/tax/certificates.ts'
import { readAccount } from '../../src/core/tax/notices/account.ts'
import { type AccountLine, readPrepayments } from '../../src/core/tax/notices/prepayments.ts'
import { rowsOf } from '../../src/core/tax/notices/rows.ts'
import { townIn } from '../../src/core/tax/notices/town.ts'
import { readAssessmentText } from '../../src/server/modules/taxes/readAssessment.ts'
import { spoil } from './spoil.ts'
import { accounts } from './variants/accounts.ts'
import { advances } from './variants/advance.ts'
import { assessments, type Variant } from './variants/assessments.ts'
import { papers } from './variants/papers.ts'
import { prepaid } from './variants/prepaid.ts'
import { trades } from './variants/trade.ts'

// Twenty invented letters for each reader, read as they are and again with every amount, row and column spoiled the way scans do it.
// Each reading has to be right, or say what it does not know. A row that is gone without a trace is the one thing nobody can notice.
setDefaultTimeout(120_000)

interface Found {
  /** What the reader claims, as text to compare. */
  got: string[]
  want: string[]
  /** It leaves something to be typed or shows a row nobody could place. */
  asks: boolean
}
type Read = (text: string, truth: Record<string, any>) => Found
const cents = (euros: number) => Math.round(euros * 100)
const fieldsOf = (read: Record<string, any>, truth: Record<string, any>): Found => {
  const named = Object.keys(truth).filter((k) => read[k] !== null)
  return { got: named.map((k) => `${k} ${read[k]}`), want: Object.entries(truth).map(([k, v]) => `${k} ${v}`), asks: named.length < Object.values(truth).filter((v) => v !== null).length }
}
const taxLine = (l: AccountLine) => `${l.period} ${l.amount}`

const assessment: Read = (text, truth) => {
  const read = readAssessmentText(text)
  return read.kind ? fieldsOf(read as unknown as Record<string, unknown>, truth) : { got: [], want: [], asks: true }
}
const trade: Read = (text, { lines, ...truth }) => {
  const read = readAssessmentText(text)
  if (read.kind !== 'gewst') return { got: [], want: [], asks: true }
  const found = fieldsOf(read as unknown as Record<string, unknown>, truth)
  return { got: [...found.got, ...read.account.map(taxLine)], want: [...found.want, ...lines.map(([period, amount]: [string, number]) => `${period} ${amount}`)], asks: found.asks || read.unclear.length + read.doubt.length > 0 }
}
const prepayments: Read = (text, { tax, lines }) => {
  const read = readPrepayments(rowsOf(text), tax)
  return { got: read.lines.map(taxLine), want: lines.map(([period, amount]: [string, number]) => `${period} ${amount}`), asks: read.unclear.length > 0 }
}
const account: Read = (text, truth) => {
  const read = readAccount(text)
  const total = read.lines.reduce((sum, l) => sum + (l.amount ?? 0) - l.paid, 0)
  const asks = !read.lines.length || read.unclear.length > 0 || read.lines.some((l) => l.amount === null) || (read.printed !== null && read.printed !== total)
  const said = read.lines.filter((l) => l.amount !== null).map((l) => `${l.kind === 'assessment' ? '' : `${l.kind} `}${l.tax} ${l.period} ${l.amount! / 100} ${l.paid / 100}`)
  // Beside a row that is asked, or a sum that does not fit, a line may still miss its payment.
  return { got: asks ? [] : [...said, `open ${read.open}`], want: [...truth.lines, `open ${truth.open}`], asks }
}
const advance: Read = (text, { type, amount, date, lines }) => {
  const [head, { lines: read, unclear }] = [readNotice(text), readNoticeLines(text, type, amountFields(type, type === 'USt' ? '2025' : '2026'))]
  const found = fieldsOf(head as unknown as Record<string, unknown>, { amount: cents(amount), date })
  return { got: [...found.got, ...Object.entries(read).map(([k, v]) => `${k} ${v}`)], want: [...found.want, ...Object.entries<number>(lines).map(([k, v]) => `${k} ${cents(v)}`)], asks: found.asks || unclear.length > 0 }
}
const certificate: Read = (text, { kind, issuer, values }) => {
  const list = readCertificates(text)
  return {
    got: list.flatMap((c) => [`kind ${c.kind}`, ...(c.issuer === null ? [] : [`from ${c.issuer}`]), ...c.values.filter((v) => typeof v.value === 'number').map((v) => `${v.group}.${v.field} ${v.value}`)]),
    want: [`kind ${kind}`, `from ${issuer}`, ...Object.entries<number>(values).map(([k, v]) => `${k} ${cents(v)}`)], asks: !list.length || list.some((c) => c.unclear.length > 0 || c.issuer === null),
  }
}

const readers: [name: string, list: Variant[], read: Read, options?: { rowsMayVanish?: boolean }][] = [
  ['income tax assessments', assessments, assessment], ['trade tax notices', trades, trade], ['prepayment notices', prepaid, prepayments],
  ['statements, reminders, interest', accounts, account, { rowsMayVanish: true }], ['notices of VAT and wage tax', advances, advance], ['certificates', papers, certificate, { rowsMayVanish: true }],
]
describe.each(readers)('%s', (_, list, read, options = {}) => {
  test('twenty of them', () => expect(list.length).toBeGreaterThanOrEqual(20))
  test.each(list.map((v) => [v.name, v] as const))('%s', (_name, { text, truth }) => {
    const plain = read(text, truth)
    expect(plain).toEqual({ got: expect.any(Array), want: expect.any(Array), asks: false })
    expect(plain.want.filter((w) => !plain.got.includes(w) && !w.endsWith(' null'))).toEqual([])
    expect(plain.got.filter((g) => !plain.want.includes(g))).toEqual([])
    const wrong = spoil(text).flatMap((s) => {
      if (options.rowsMayVanish && !s.complete) return []
      const { got, want, asks } = read(s.text, truth)
      const [more, less] = [got.filter((g) => !want.includes(g)), want.filter((w) => !got.includes(w) && !w.endsWith(' null'))]
      return more.length || (less.length && !asks && s.complete) ? [`${s.name} | ${more.join(', ')} | missing ${less.join(', ')}`] : []
    })
    expect(wrong).toEqual([])
  })
})

test('harmless changes do not make a reader ask', () => {
  const harmless = /^(O for 0|dots between|wide columns|empty lines)/
  const asked = readers.flatMap(([name, list, read]) => list.flatMap((v) => spoil(v.text).filter((s) => harmless.test(s.name) && read(s.text, v.truth).asks).map((s) => `${name}, ${v.name}: ${s.name}`)))
  expect(asked).toEqual([])
})

test.each([
  ['Stadt Musterstadt - Steueramt', 'Musterstadt'], ['Gemeinde Neustadt an der Weide   Datum: 12.11.2026', 'Neustadt an der Weide'], ['Landeshauptstadt Musterburg, Am Markt 6', 'Musterburg'], ['Der Oberbürgermeister der Stadt Neben-Stadt', 'Neben-Stadt'],
  ['Stadtverwaltung Bad Musterbach', 'Bad Musterbach'], ['Verbandsgemeinde Musterland\nOrtsgemeinde Nebenau', 'Nebenau'], ['Stadt Halle (Saale) Fachbereich Finanzen', 'Halle (Saale)'], ['STADT MUSTERSTADT', 'Musterstadt'], ['Stadt Rheinau Der Bürgermeister', 'Rheinau'],
  ['Finanzamt Musterstadt', null], ['Muster GmbH\nAn der Stadt 5', null], ['Gemeinde  Hebesatz  Betrag', null], ['Gemeinde Hebesatz', null],
])('town in the letterhead: %s', (text, town) => expect(townIn(rowsOf(text))).toBe(town))
