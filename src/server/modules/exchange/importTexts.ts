import { type PostingText, readTexts, writeTexts } from '../../../core/exchange/postingTexts.ts'
import { fitAccount } from '../../../core/exchange/datevBookings.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { saveTemplate, templates } from '../booking/templates.ts'
import { getChart } from '../ledger/chart.ts'
import { datevOf, type ImportRow, sheetOf } from './importFile.ts'
import { item } from './importRun.ts'
import { empty, note, type Plan } from './importMaster.ts'

const nameOf = (t: PostingText) => `${t.nr} ${t.text}`.trim().slice(0, 80)

/** Posting texts become templates of the client: number or first letters in the search of the template picker bring them up. */
export function texts(db: Db, client: Client, i: ImportRow): Plan {
  const check = empty()
  let list: PostingText[]
  if (i.info.columns) {
    const sheet = sheetOf(db, i)
    list = readTexts(sheet.header, sheet.rows.map((cells, n) => ({ cells, line: sheet.lines[n]! })))
  } else {
    const file = datevOf(db, i)
    const rows: { cells: string[]; line: number }[] = []
    file.rows((cells, line) => rows.push({ cells: [...cells], line }))
    list = readTexts(file.names, rows)
  }
  const chart = getChart(db, client)
  const own = templates(db, client).filter((t) => t.clientId === client.id)
  const known = new Map(own.map((t) => [t.name, t]))
  const codes = new Set(own.map((t) => t.code?.toLowerCase()))
  /** The number becomes the code that brings the text up while booking, unless another template has it. */
  const codeFor = (nr: string) => (/^\S{1,12}$/.test(nr) && !codes.has(nr.toLowerCase()) ? (codes.add(nr.toLowerCase()), nr) : null)
  const account = (nr: string) => (nr ? chart.get(fitAccount(nr, i.info.header?.accountLength ?? client.accountLength, client.accountLength) ?? '')?.nr : undefined)
  const fresh = new Map<string, { code: string | null; entry: Parameters<typeof saveTemplate>[2]['entry'] }>()
  for (const t of list) {
    const name = nameOf(t)
    if (!t.text) {
      note(check, t.line, t.nr, 'Ohne Text', '', 'skipped')
      continue
    }
    const [debit, credit] = [account(t.debit), account(t.credit)]
    const state = known.has(name) || fresh.has(name) ? 'same' : 'new'
    note(check, t.line, t.nr, t.text, [debit && `Soll ${debit}`, credit && `Haben ${credit}`].filter(Boolean).join(', '), state)
    if (state === 'new') fresh.set(name, { code: codeFor(t.nr), entry: { text: t.text, ...(debit || credit ? { account: debit ?? credit, contra: debit ? credit : undefined, side: debit ? 'S' : 'H' } : {}) } })
  }
  if (check.counts.new) check.notes.push('Die Texte stehen danach unter „Vorlagen“ mit der Nummer als Kürzel: Als Buchungstext getippt, bringt sie den Text.')
  return {
    check,
    run(userId) {
      for (const [name, { code, entry }] of fresh) item(db, i.id, 'template', saveTemplate(db, client, { name, code, firmWide: false, entry }, userId))
      return {}
    },
  }
}

/** Texts of the templates, for the move to another program. */
export function textSheet(db: Db, client: Client): { rows: number; csv: string } {
  const list = templates(db, client).filter((t) => t.entry.text).map((t, n) => ({ nr: t.code ?? t.name.match(/^\d{1,6}(?=\s|$)/)?.[0] ?? String(n + 1), text: t.entry.text! }))
  return { rows: list.length, csv: writeTexts(list) }
}
