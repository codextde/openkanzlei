import { formatDate } from '../../../core/dates.ts'
import { withoutCollective } from '../../../core/exchange/compare.ts'
import { csvAccounts, csvPartners } from '../../../core/exchange/csvMaster.ts'
import { type BalanceLine, csvBalances, type CsvSheet, ledgerLength } from '../../../core/exchange/csvTable.ts'
import { type Mapping, signature } from '../../../core/exchange/tableWords.ts'
import { fitAccount } from '../../../core/exchange/datevBookings.ts'
import { type Address, readAccountName, readAddress, readSeries, readTerm } from '../../../core/exchange/datevMaster.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveRecurring } from '../booking/recurring.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { type Chart, forgetChart, getChart } from '../ledger/chart.ts'
import { openBatch, type Partner, post } from '../ledger/service.ts'
import { nearest, type Problem } from './importCheck.ts'
import { dateIn, datevOf, type ImportRow, remember, sheetOf } from './importFile.ts'
import { finish, item } from './importRun.ts'
import { texts } from './importTexts.ts'
import { count } from './settings.ts'

export interface MasterCheck {
  rows: number
  /** What happens to each row, for the preview. */
  sample: { line: number; key: string; name: string; detail: string; state: 'new' | 'changed' | 'same' | 'skipped' }[]
  counts: { new: number; changed: number; same: number; skipped: number }
  problems: Problem[]
  notes: string[]
}
type State = MasterCheck['sample'][number]['state']
export interface Plan {
  check: MasterCheck
  run: (userId: number | null) => Record<string, unknown>
}

export const empty = (): MasterCheck => ({ rows: 0, sample: [], counts: { new: 0, changed: 0, same: 0, skipped: 0 }, problems: [], notes: [] })
export const note = (check: MasterCheck, line: number, key: string, name: string, detail: string, state: State) => {
  check.rows++
  check.counts[state]++
  if (check.sample.length < 200) check.sample.push({ line, key, name, detail, state })
}
const trouble = (check: MasterCheck, value: string, message: string, line: number, kind: Problem['kind'] = 'row', like?: string) => {
  const known = check.problems.find((p) => p.kind === kind && p.value === value && p.message === message)
  if (known) return known.count++, void (known.lines.length < 12 && known.lines.push(line))
  check.problems.push({ kind, value, message, count: 1, amount: 0, lines: [line], like })
}

const plans = { terms, accounts, csvAccounts: accounts, partners, csvPartners: partners, texts, recurring, balances } as const
export type MasterKind = keyof typeof plans
export const isMaster = (kind: string): kind is MasterKind => kind in plans
export const planMaster = (db: Db, client: Client, i: ImportRow): Plan => plans[i.kind as MasterKind](db, client, i)

export function runMaster(db: Db, client: Client, i: ImportRow, userId: number | null): void {
  db.tx(() => {
    const plan = planMaster(db, client, i)
    if (plan.check.problems.length) throw new AppError(`Noch nicht alles geklärt: ${plan.check.problems[0]!.message}`)
    const result = plan.run(userId)
    forgetChart(db, client.id)
    finish(db, i, { ...plan.check.counts, ...result })
    writeAudit(db, userId, client.id, 'import', 'exchangeImport', i.id, { file: i.name, sha: i.sha, ...plan.check.counts })
  })
}

function terms(db: Db, client: Client, i: ImportRow): Plan {
  const check = empty()
  const list: ReturnType<typeof readTerm>[] = []
  datevOf(db, i).rows((cells, line) => {
    const t = readTerm(cells, line)
    if (!t.nr) return trouble(check, '', 'Die Nummer der Zahlungsbedingung fehlt.', line)
    note(check, line, String(t.nr), t.name, t.byDate ? 'Fällig an einem Tag im Monat, das gibt es hier nicht' : `${t.discountPercent ? `${t.discountDays} Tage ${t.discountPercent.toLocaleString('de-DE')} %, ` : ''}${t.days} Tage netto`, t.byDate ? 'skipped' : 'new')
    if (!t.byDate) list.push(t)
  })
  return {
    check,
    run() {
      for (const t of list) {
        db.run('INSERT INTO exchangeTerms (clientId, nr, name, days, discountDays, discountPercent) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name, days = excluded.days, discountDays = excluded.discountDays, discountPercent = excluded.discountPercent', [client.id, t.nr, t.name, t.days, t.discountDays, t.discountPercent])
        item(db, i.id, 'term', t.nr)
      }
      return {}
    },
  }
}

const fit = (i: ImportRow, client: Client, nr: string, length = i.info.header?.accountLength ?? client.accountLength) => i.options.accounts[nr]?.map ?? fitAccount(nr, length, client.accountLength)
/** Rows of a file in the DATEV format or of any other table. */
function rowsOf<T>(db: Db, i: ImportRow, check: MasterCheck, datev: (cells: string[], line: number) => T, table: (sheet: CsvSheet, mapping: Mapping<string>) => T[], needed: string): T[] {
  if (!i.info.columns) {
    const list: T[] = []
    datevOf(db, i).rows((cells, line) => list.push(datev(cells, line)))
    return list
  }
  const mapping = i.options.mapping
  if (mapping?.account !== undefined && mapping.name !== undefined) return table(sheetOf(db, i), mapping)
  trouble(check, 'columns', `Bitte zuerst die Spalten zuordnen: ${needed} werden gebraucht.`, 1, 'file')
  return []
}

function accounts(db: Db, client: Client, i: ImportRow): Plan {
  const check = empty()
  const chart = getChart(db, client)
  const list: { nr: string; name: string; like: string | null; partner: number | null }[] = []
  const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9äöüß]/g, '').slice(0, 24) === b.toLowerCase().replace(/[^a-z0-9äöüß]/g, '').slice(0, 24)
  const rows = rowsOf(db, i, check, readAccountName, csvAccounts, 'Konto und Bezeichnung')
  const length = i.info.columns ? ledgerLength(rows.map((r) => r.nr), client.accountLength) : undefined
  for (const a of rows) read(a)
  function read(a: ReturnType<typeof readAccountName>) {
    const { line } = a
    if (!a.name || a.language !== 'de-DE') return note(check, line, a.nr, a.name, 'Nur deutsche Namen werden übernommen', 'skipped')
    const nr = fit(i, client, i.info.columns ? a.nr.padStart(4, '0') : a.nr, length)
    if (!nr) return note(check, line, a.nr, a.name, `Passt nicht zu ${client.accountLength} Stellen`, 'skipped')
    const found = chart.get(nr)
    if (found?.partnerId) {
      const state = same(found.name, a.name) ? 'same' : /^(Debitor|Kreditor) \d+$/.test(found.name) ? 'changed' : 'same'
      if (state === 'changed') list.push({ nr, name: a.name, like: null, partner: found.partnerId })
      return note(check, line, nr, a.name, state === 'changed' ? 'Name für das Personenkonto' : 'Personenkonto, Name bleibt', state)
    }
    if (chart.isPersonal(nr)) return note(check, line, nr, a.name, 'Personenkonto ohne Adresse', 'skipped')
    if (found && (same(found.name, a.name) || !i.options.overwrite)) return note(check, line, nr, a.name, `Hier: ${found.name}`, 'same')
    const like = found ? null : (i.options.accounts[a.nr]?.like ?? nearest(chart, nr)?.nr ?? null)
    if (!found && !like) return note(check, line, nr, a.name, 'Kein ähnliches Konto als Vorbild', 'skipped')
    list.push({ nr, name: a.name, like, partner: null })
    note(check, line, nr, a.name, found ? `Bisher: ${found.name}` : `Neu, wie ${like} ${chart.get(like!)?.name ?? ''}`, found ? 'changed' : 'new')
  }
  return {
    check,
    run() {
      for (const a of list) {
        if (a.partner) {
          item(db, i.id, 'partner', a.partner, db.one('SELECT name FROM partners WHERE id = ?', [a.partner]))
          db.update('partners', a.partner, { name: a.name })
          continue
        }
        item(db, i.id, 'account', a.nr, db.one('SELECT name FROM accountOverrides WHERE clientId = ? AND nr = ?', [client.id, a.nr]))
        db.run("INSERT INTO accountOverrides (clientId, nr, name, basedOn, props) VALUES (?, ?, ?, ?, '{}') ON CONFLICT DO UPDATE SET name = excluded.name, hidden = 0", [client.id, a.nr, a.name, a.like])
      }
      return {}
    },
  }
}

export const taken = ['name', 'contact', 'street', 'zip', 'city', 'country', 'email', 'phone', 'vatId', 'taxNumber', 'iban', 'bic', 'customerNumber', 'termDays', 'discountDays', 'discountPercent', 'dunningBlocked', 'paymentBlocked', 'mandateRef'] as const

function partners(db: Db, client: Client, i: ImportRow): Plan {
  const check = empty()
  const known = new Map(db.all<{ nr: number; days: number; discountDays: number | null; discountPercent: number | null }>('SELECT nr, days, discountDays, discountPercent FROM exchangeTerms WHERE clientId = ?', [client.id]).map((t) => [t.nr, t]))
  const here = new Map(db.all<Partner>('SELECT * FROM partners WHERE clientId = ?', [client.id]).map((p) => [p.account, p]))
  const list: { address: Address; id: number | null; change: Record<string, string | number | null> }[] = []
  let noTerm = 0
  const rows = rowsOf(db, i, check, readAddress, csvPartners, 'Kontonummer und Name')
  const length = i.info.columns ? Math.max(4, ...rows.map((r) => r.account.length - 1)) : undefined
  for (const a of rows) read(a)
  function read(a: (typeof rows)[number]) {
    const { line } = a
    if (a.errors.length) return trouble(check, '', a.errors[0]!, line)
    const account = fit(i, client, a.account, length)
    if (!account || account.length !== client.accountLength + 1) return trouble(check, a.account, `Die Nummer ${a.account} passt nicht zu ${client.accountLength + 1} Stellen.`, line)
    const term = a.term ? known.get(a.term) : undefined
    if (a.term && !term && a.termDays === null) noTerm++
    const address: Address = { ...a, account, ...(term ? { termDays: term.days, discountDays: term.discountDays, discountPercent: term.discountPercent } : {}) }
    const old = here.get(account)
    if (!old) {
      list.push({ address, id: null, change: {} })
      return note(check, line, account, a.name, [a.zip, a.city].filter(Boolean).join(' '), 'new')
    }
    const automatic = /^(Debitor|Kreditor) \d+$/.test(old.name)
    const change = Object.fromEntries(taken.filter((k) => address[k] !== null && address[k] !== undefined && address[k] !== '' && address[k] !== old[k] && (automatic || i.options.overwrite)).map((k) => [k, address[k]!]))
    if (Object.keys(change).length === 0) return note(check, line, account, a.name, 'Unverändert', 'same')
    list.push({ address, id: old.id, change })
    note(check, line, account, a.name, `Geändert: ${Object.keys(change).map((k) => labels[k as (typeof taken)[number]]).join(', ')}`, 'changed')
  }
  if (noTerm) check.notes.push(`Bei ${count(noTerm, 'Adresse', 'Adressen')} steht nur die Nummer einer Zahlungsbedingung. Bitte zuerst die Datei „Zahlungsbedingungen“ einlesen.`)
  return {
    check,
    run() {
      const createdAt = new Date().toISOString()
      // savePartner() rebuilds the chart after each row; with thousands of addresses that takes minutes. The numbers are checked above.
      for (const { address, id, change } of list) {
        if (id) {
          item(db, i.id, 'partner', id, Object.fromEntries(Object.keys(change).map((k) => [k, here.get(address.account)![k as (typeof taken)[number]]])))
          db.update('partners', id, change)
        } else item(db, i.id, 'partner', db.insert('partners', { clientId: client.id, kind: address.kind, account: address.account, createdAt, ...Object.fromEntries(taken.map((k) => [k, address[k] ?? (k === 'country' ? 'DE' : k === 'dunningBlocked' || k === 'paymentBlocked' ? 0 : null)])) }))
      }
      return {}
    },
  }
}
const labels: Record<(typeof taken)[number], string> = { name: 'Name', contact: 'Ansprechpartner', street: 'Straße', zip: 'PLZ', city: 'Ort', country: 'Land', email: 'E-Mail', phone: 'Telefon', vatId: 'USt-IdNr.', taxNumber: 'Steuernummer', iban: 'IBAN', bic: 'BIC', customerNumber: 'Kundennummer', termDays: 'Zahlungsziel', discountDays: 'Skontotage', discountPercent: 'Skonto', dunningBlocked: 'Mahnsperre', paymentBlocked: 'Zahlungssperre', mandateRef: 'Mandat' }

function recurring(db: Db, client: Client, i: ImportRow): Plan {
  const check = empty()
  const chart = getChart(db, client)
  const list: ReturnType<typeof readSeries>[] = []
  datevOf(db, i).rows((cells, line) => {
    const s = readSeries(cells, line, i.options.keys)
    const text = `${formatEuro(s.entry.amount)}, ${s.entry.account} an ${s.entry.contra}`
    if (s.errors.length) return note(check, line, s.start, s.name, s.errors[0]!, 'skipped')
    if (s.unknownKey) return trouble(check, s.unknownKey, `Steuerschlüssel ${s.unknownKey} gibt es hier nicht.`, line, 'key')
    const [account, contra] = [fit(i, client, s.entry.account), fit(i, client, s.entry.contra)]
    for (const [raw, nr] of [[s.entry.account, account], [s.entry.contra, contra]] as const) if (!nr || !(chart.get(nr) || chart.isPersonal(nr))) return trouble(check, raw, `Konto ${raw} gibt es im Kontenplan nicht.`, line, 'account', nr ? nearest(chart, nr)?.nr : undefined)
    list.push({ ...s, entry: { ...s.entry, account: account!, contra: contra! } })
    note(check, line, s.start, s.name, text, 'new')
  })
  return {
    check,
    run(userId) {
      for (const s of list) item(db, i.id, 'recurring', saveRecurring(db, client.id, { name: s.name.slice(0, 80), every: s.every, day: s.day, start: s.start, end: s.end, paused: false, entry: s.entry }, undefined, userId))
      return {}
    },
  }
}

/** Accounts of a foreign list in our numbers. */
function ownNumbers(chart: Chart, client: Client, i: ImportRow, lines: BalanceLine[], check: MasterCheck): BalanceLine[] {
  const length = ledgerLength(lines.map((l) => l.account), client.accountLength)
  return lines.flatMap((l) => {
    const rule = i.options.accounts[l.account]
    const raw = l.account.length < 4 ? l.account.padStart(4, '0') : l.account
    const nr = rule?.map ?? (rule?.like ? raw : fitAccount(raw, length, client.accountLength))
    const known = nr ? (chart.get(nr)?.nr ?? (chart.isPersonal(nr) ? nr : null)) : null
    if (known) return [{ ...l, account: known }]
    if (nr && rule?.like) return [{ ...l, account: nr }]
    if (l.balance === 0 && !l.debit && !l.credit) return []
    trouble(check, l.account, `Konto ${l.account} ${l.name} gibt es im Kontenplan nicht.`.replace('  ', ' '), l.line, 'account', nearest(chart, raw.padEnd(client.accountLength, '0').slice(0, client.accountLength))?.nr)
    return []
  })
}

/** Trial balance: opening balances of a year, turnover of a month, or the figures of the old system for the comparison. */
function balances(db: Db, client: Client, i: ImportRow): Plan {
  const check = empty()
  const chart = getChart(db, client)
  const sheet = sheetOf(db, i)
  const { lines, errors } = csvBalances(sheet, i.options.mapping ?? {})
  for (const e of errors.slice(0, 20)) check.problems.push({ kind: 'row', value: '', message: e, count: 1, amount: 0, lines: [] })
  if (!i.options.mapping || i.options.mapping.account === undefined) trouble(check, 'columns', 'Bitte zuerst die Spalten zuordnen: Konto und Saldo werden gebraucht.', 1, 'file')
  else if (lines.length === 0) trouble(check, 'columns', 'In dieser Zuordnung steht in keiner Zeile ein Konto mit Saldo.', 1, 'file')
  const purpose = i.options.purpose
  const date = i.options.date
  if (!date) trouble(check, 'date', 'Bitte den Stichtag angeben.', 1, 'file')
  const year = date ? fiscalYearAt(db, client.id, date) : null
  if (date && !year) trouble(check, 'date', `Für den ${formatDate(date)} ist kein Wirtschaftsjahr angelegt.`, 1, 'file')
  if (year?.status === 'closed' && purpose !== 'control') trouble(check, 'date', `Das Wirtschaftsjahr ${year.name} ist abgeschlossen.`, 1, 'file')
  const personal = (nr: string) => (chart.isPersonal(nr) ? chart.personalKind(nr) : null)
  const collective = { customer: chart.std(chart.collectiveAccount('customer')), supplier: chart.std(chart.collectiveAccount('supplier')) }
  const reduced = withoutCollective(ownNumbers(chart, client, i, lines, check), personal, collective)
  check.notes.push(...reduced.notes)
  if (reduced.dropped.length) check.notes.push(`${reduced.dropped.join(' und ')} zählt nicht mit, weil die Personenkonten einzeln in der Liste stehen.`)
  // A list of the year itself has the values of the first day in a column of their own; at the end of the year before it is the balance.
  const asOf = i.info.gobd?.to ?? dateIn(i.name)
  const hasOpening = lines.some((l) => l.opening)
  const start = hasOpening && !(asOf && date && asOf < date)
  if (purpose === 'opening' && hasOpening) check.notes.push(`Gebucht wird die Spalte „${start ? 'EB-Wert' : 'Saldo'}“.`)
  if (purpose === 'control' && start && year && !db.value("SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' LIMIT 1", [client.id, year.id])) check.notes.push('Die Liste enthält EB-Werte, und das Wirtschaftsjahr ist noch ohne Eröffnung. Mit der Verwendung „Eröffnungswerte buchen“ kommen sie in die Bücher.')
  const value = (l: BalanceLine) => (purpose === 'opening' ? (start ? (l.opening ?? 0) : l.balance) : purpose === 'turnover' ? (l.debit !== null && l.credit !== null ? l.debit - l.credit : l.balance) : l.balance)
  const isCarry = (nr: string) => chart.get(nr)?.kind === 'carry' || (chart.get(nr)?.kind === 'stat' && purpose !== 'control')
  const rows = reduced.lines.filter((l) => !isCarry(l.account) && (value(l) !== 0 || purpose === 'control'))
  for (const l of rows) note(check, l.line, l.account, chart.get(l.account)?.name || l.name, `${formatEuro(Math.abs(value(l)))} ${value(l) < 0 ? 'Haben' : 'Soll'}`, 'new')
  const difference = sum((purpose === 'control' ? reduced.lines : rows).map(value))
  if (rows.length && difference !== 0) {
    const text = `Soll und Haben gehen nicht auf: Es fehlen ${formatEuro(Math.abs(difference))} im ${difference > 0 ? 'Haben' : 'Soll'}.`
    // Without a balance sheet there is no equity in the list; the rest stays on 9000.
    if (purpose === 'control' || (purpose === 'opening' && client.profitMethod === 'euer')) check.notes.push(text)
    else trouble(check, 'sum', text, 1, 'file')
  }
  return {
    check,
    run(userId) {
      remember(db, client.id, 'balances', signature(sheet.header), i.options.mapping)
      if (purpose === 'control') {
        db.run('DELETE FROM exchangeControls WHERE clientId = ? AND fiscalYearId = ?', [client.id, year!.id])
        item(db, i.id, 'control', db.insert('exchangeControls', { clientId: client.id, fiscalYearId: year!.id, asOf: date, name: i.name, rows: JSON.stringify(rows.map((l) => [l.account, l.name, l.balance])), createdAt: new Date().toISOString(), createdBy: userId }))
        return { purpose, asOf: date }
      }
      for (const [raw, rule] of Object.entries(i.options.accounts)) {
        if (!rule.like || chart.get(raw)) continue
        db.insert('accountOverrides', { clientId: client.id, nr: raw, name: rule.name || lines.find((l) => l.account === raw)?.name || `Konto ${raw}`, basedOn: rule.like, props: '{}' })
        item(db, i.id, 'account', raw)
      }
      forgetChart(db, client.id)
      const opening = purpose === 'opening'
      if (opening && db.value("SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' LIMIT 1", [client.id, year!.id])) throw new AppError(`Für ${year!.name} sind schon EB-Werte gebucht. Bitte diese zuerst löschen.`)
      const persons = rows.filter((l) => personal(l.account))
      for (const l of persons) {
        if (chart.get(l.account)) continue
        const kind = chart.personalKind(l.account)
        item(db, i.id, 'partner', db.insert('partners', { clientId: client.id, kind, account: l.account, name: l.name || `${kind === 'customer' ? 'Debitor' : 'Kreditor'} ${l.account}`, createdAt: new Date().toISOString() }))
      }
      forgetChart(db, client.id)
      const day = opening ? year!.start : date!
      const batchId = openBatch(db, client.id, day, 'import', userId, `Import ${i.id} ${opening ? 'EB-Werte' : 'Summen'}`)
      const entries = rows.map((l): EntryInput => ({
        date: day, amount: Math.abs(value(l)), side: value(l) < 0 ? 'H' : 'S', account: l.account, contra: chart.std(!opening ? '9090' : personal(l.account) === 'customer' ? '9008' : personal(l.account) === 'supplier' ? '9009' : '9000'),
        // The tax is part of the figures already.
        taxKey: getChart(db, client).get(l.account)?.auto ? '40' : null, text: opening ? 'EB-Wert' : `Summen ${date!.slice(5, 7)}/${date!.slice(0, 4)}`, phase: opening ? 'open' : 'run', origin: `import:${i.id}:${l.line}`,
      }))
      post(db, client.id, entries, { batchId, userId })
      return { purpose, booked: entries.length, asOf: day }
    },
  }
}
