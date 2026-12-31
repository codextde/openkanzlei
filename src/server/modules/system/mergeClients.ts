import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { admin, AppError, type Client } from '../../module.ts'
import { type FiscalYear, settingsOf } from '../clients/index.ts'
import { forgetChart } from '../ledger/chart.ts'
import { nextPartnerAccount, type Partner } from '../ledger/service.ts'
import type { MarginSettings } from '../margin/goodsTax.ts'
import { givenNumbers, joinedMethod, settleJoined } from '../margin/merge.ts'
import { feeSettings } from '../practice/feeData.ts'
import { logDeadline } from '../practice/service.ts'
import { originsOf } from './importOrigin.ts'
import { columns as rules } from './importRules.ts'
import { type Cell, type Column, columnsOf, isJson, type Row, targetOf, translate } from './importRows.ts'
import { isAccount, locked, lockedRows, masterLabels, named, once, prepared, staying, united } from './mergeRules.ts'
import { clientTables, withoutLocks } from './scope.ts'
import { confirmPerson } from './security.ts'

export interface MergeResult {
  from: { id: number; number: number; name: string }
  into: { id: number; number: number; name: string }
  /** Why it is not possible. Empty: it is. */
  refused: string[]
  /** Rows that move, by table. */
  moved: Record<string, number>
  years: { name: string; entries: number; both: boolean }[]
  partners: { same: string[]; renumbered: { name: string; from: string; to: string }[] }
  /** Both have an account with this number, but call it differently. */
  accounts: { nr: string; kept: string; gone: string }[]
  /** Both had it; the one of the client that stays counts. */
  dropped: { label: string; n: number }[]
  /** Empty fields of the client that stays, filled from the other one. */
  filled: { label: string; value: string }[]
  settings: string[]
  /** People who can see the client that stays from now on. */
  access: string[]
  hints: string[]
}

class Rehearsed extends Error {}
class Refused extends Error {}
const quoted = (name: string) => `"${name}"`
const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n.toLocaleString('de-DE')} ${many}`)
const plainName = (name: string) => name.toLowerCase().replace(/[^\p{L}\d]/gu, '')

/**
 * Moves everything of one client to another and archives what is left. Rows keep their numbers; only those that point to the dissolved client,
 * to a united year or partner, or to a renumbered account change. A rehearsal does all of it and rolls back.
 */
export async function mergeClients(db: Db, o: { from: number; into: number; userId: number; rehearse: boolean }): Promise<MergeResult> {
  const tables = await clientTables(db)
  const source = getClient(db, o.from)
  const target = getClient(db, o.into)
  const brief = ({ id, number, name }: Client) => ({ id, number, name })
  const result: MergeResult = { from: brief(source), into: brief(target), refused: [], moved: {}, years: [], partners: { same: [], renumbered: [] }, accounts: [], dropped: [], filled: [], settings: [], access: [], hints: [] }
  const refuse = (reason: string) => void (result.refused.includes(reason) || result.refused.push(reason))
  try {
    db.tx(() => {
      run()
      if (o.rehearse) throw new Rehearsed()
    })
    for (const id of [source.id, target.id]) forgetChart(db, id)
  } catch (error) {
    for (const id of [source.id, target.id]) forgetChart(db, id)
    if (!(error instanceof Rehearsed || error instanceof Refused)) throw error
    if (error instanceof Refused && !o.rehearse) throw new AppError(`Zusammenführen geht nicht. ${result.refused.join(' ')}`)
  }
  return result

  function run(): void {
    db.raw.run('PRAGMA defer_foreign_keys = ON')
    const ids = new Map<string, Map<number, number>>([['clients', new Map([[source.id, target.id]])]])
    const accounts = new Map<string, string>()
    const numbers = new Map<string, string>()
    const find = (table: string, id: number) => ids.get(table)?.get(id) ?? id
    const map = (table: string, from: number, to: number) => void (ids.get(table) ?? ids.set(table, new Map()).get(table)!).set(from, to)
    // Everything is read before anything moves: afterwards the rows can no longer be told apart.
    const all = ordered(tables.filter((t) => !staying.has(t.table))).map(({ table, where }) => {
      const info = columnsOf(db, table)
      const keys = db.all<{ name: string }>('SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk', [table]).map((c) => c.name)
      return { table, info, keys, rows: db.all<Row>(`SELECT * FROM ${quoted(table)} WHERE ${where}`, { clientId: source.id }) }
    })
    const rows = (table: string) => all.find((t) => t.table === table)?.rows ?? []
    const insiders = new Set(db.all<{ userId: number }>('SELECT userId FROM clientAccess WHERE clientId = ?', [target.id]).map((a) => a.userId))

    obstacles(rows)
    joinYears()
    joinPartners()
    joinNumbers()
    if (result.refused.length) throw new Refused()
    const before = balances([source.id, target.id])
    const goods = 'margin' in settingsOf(source) ? joinedMethod(db, source, target).settings : null

    const gone: { table: string; keys: string[]; row: Row }[] = []
    const lost = new Map<string, Set<Cell>>()
    const moved: { table: string; info: Column[]; keys: string[]; row: Row }[] = []
    withoutLocks(db, lockedRows, 'UPDATE', () => {
      for (const { table, info, keys, rows: list } of all) for (const row of list) {
        // What hangs on something only prepared goes with it.
        if (info.some((c) => c.parent && lost.get(c.parent)?.has(row[c.name]!))) {
          drop(table, keys, row, null)
          continue
        }
        const next = changed(table, info, row)
        const twin = (once[table] && existing(table, once[table], next)) || update(table, keys, row, next)
        if (!twin) {
          moved.push({ table, info, keys, row: next })
          // Rows without a client of their own hang on another one, which is counted.
          if (info.some((c) => c.name === 'clientId')) result.moved[table] = (result.moved[table] ?? 0) + 1
        } else if (decide(table, row, next, twin)) drop(table, keys, row, twin)
      }
      if (result.refused.length) throw new Refused()
      // Some rows moved before it was clear that something they name is united.
      for (const { table, info, keys, row } of moved) update(table, keys, row, changed(table, info, row))
    })
    for (const { table, keys, row } of gone) db.run(`DELETE FROM ${quoted(table)} WHERE ${keys.map((k) => `${quoted(k)} IS $${k}`).join(' AND ')}`, Object.fromEntries(keys.map((k) => [k, row[k]!])))
    otherClients(find)
    // Groups of the same name have become one; whoever has other rights than it keeps them alone.
    db.run('UPDATE clientAccess SET groupId = NULL WHERE clientId = $id AND EXISTS (SELECT 1 FROM peopleGroups g WHERE g.id = clientAccess.groupId AND (g.perms <> clientAccess.perms OR g.approve <> clientAccess.approve))', { id: target.id })
    result.access = db.all<{ id: number; name: string }>('SELECT u.id, u.name FROM clientAccess a JOIN users u ON u.id = a.userId WHERE a.clientId = ? ORDER BY u.name', [target.id]).filter((u) => !insiders.has(u.id)).map((u) => u.name)
    finish(before, goods)

    function changed(table: string, info: Column[], row: Row): Row {
      const peek = (t: string, id: unknown, column: string) => db.value<Cell>(`SELECT ${quoted(column)} FROM ${quoted(t)} WHERE id = ?`, [id as number])
      const next = translate(table, info, { row, find, peek, unknown: (text) => text })
      // Only in another installation an opening starts as a draft without an address.
      if (table === 'hrOpenings') Object.assign(next, { token: row.token, publishedAt: row.publishedAt })
      if (accounts.size) for (const c of info) {
        const value = next[c.name]
        if (typeof value !== 'string') continue
        if (isAccount(c.name) || (table === 'exchangeSent' && c.name === 'key' && row.entity === 'partner')) next[c.name] = accounts.get(value) ?? value
        else if (table === 'entries' && c.name === 'origin') next[c.name] = value.replace(/^(carry:\d+:)(\d+)$/, (_, start, nr) => start + (accounts.get(nr) ?? nr))
        else if (isJson(value)) next[c.name] = accountsIn(value, accounts)
      }
      if (table in givenNumbers) next.number = numbers.get(String(row.number)) ?? next.number!
      else if (numbers.size && typeof next.text === 'string' && (table === 'stockMoves' || String(row.origin).startsWith('margin:'))) next.text = next.text.replace(/\b(DB|RV)-\d{4}-\d+\b/g, (nr) => numbers.get(nr) ?? nr)
      return next
    }

    /** Writes what is different. Returns the other row when the database says that there is one already. */
    function update(table: string, keys: string[], row: Row, next: Row): Row | null {
      const names = Object.keys(next).filter((k) => next[k] !== row[k])
      if (names.length === 0) return null
      try {
        db.run(`UPDATE ${quoted(table)} SET ${names.map((k) => `${quoted(k)} = $${k}`).join(', ')} WHERE ${keys.map((k) => `${quoted(k)} IS $old_${k}`).join(' AND ')}`, { ...Object.fromEntries(names.map((k) => [k, next[k]!])), ...Object.fromEntries(keys.map((k) => [`old_${k}`, row[k]!])) })
        return null
      } catch (error) {
        const hit = error instanceof Error ? /^UNIQUE constraint failed: (.+)$/.exec(error.message) : null
        const twin = hit && existing(table, hit[1]!.split(', ').map((c) => c.split('.')[1]!), next)
        if (!twin) throw error
        return { ...twin, '': hit[1]!.replace(/\w+\./g, '') }
      }
    }
    function existing(table: string, by: string[], next: Row): Row | null {
      if (by.some((c) => next[c] === null)) return null
      return db.one<Row>(`SELECT * FROM ${quoted(table)} WHERE ${by.map((c) => `${quoted(c)} = $${c}`).join(' AND ')} ORDER BY 1 DESC LIMIT 1`, Object.fromEntries(by.map((c) => [c, next[c]!])))
    }

    /** Whether the row of the dissolved client goes in favour of the other one. */
    function decide(table: string, row: Row, next: Row, twin: Row): boolean {
      if (table === 'deadlines') {
        if (row.status === 'open') {
          db.update('deadlines', row.id as number, { status: 'void' })
          logDeadline(db, row.id as number, 'struck', o.userId, `Steht schon beim Mandanten ${target.number}, mit dem dieser zusammengeführt ist.`)
        }
        map(table, row.id as number, twin.id as number)
        count('Berechnete Fristen')
        return false
      }
      if (table === 'numberCounters') db.run('UPDATE numberCounters SET next = MAX(next, ?) WHERE clientId = ? AND circle = ? AND year = ?', [row.next!, target.id, row.circle!, row.year!])
      else if (table === 'accountOverrides') {
        if (row.name !== twin.name) result.accounts.push({ nr: String(row.nr), kept: String(twin.name), gone: String(row.name) })
      } else if (table === 'bankAccounts' && row.iban !== twin.iban) return clash(table, `${row.account}, aber mit verschiedenen IBAN`)
      else if (table === 'taxReturns' && row.data === '{}' && row.status === 'open') return true
      else if (!(table in united || table in prepared)) {
        const by = String(twin['']).split(', ')
        const year = by.includes('fiscalYearId') ? db.value<string>('SELECT name FROM fiscalYears WHERE id = ?', [next.fiscalYearId!]) : null
        return clash(table, [...by.filter((c) => !columnsOf(db, table).some((x) => x.name === c && targetOf(table, x))).map((c) => next[c]), year].filter((v) => v !== null && v !== '').join(' '))
      }
      if (!['accountOverrides', 'numberCounters', 'partners'].includes(table)) count(united[table] ?? prepared[table]!)
      return true
    }
    function clash(table: string, what: string): false {
      refuse(`Beide haben ${named[table] ?? `in „${table}“ den Eintrag`} ${what}. Bitte zuerst bei einem der beiden ändern oder löschen.`)
      return false
    }
    function count(label: string): void {
      const known = result.dropped.find((d) => d.label === label)
      if (known) known.n++
      else result.dropped.push({ label, n: 1 })
    }
    function drop(table: string, keys: string[], row: Row, twin: Row | null): void {
      gone.push({ table, keys, row })
      if (typeof row.id !== 'number') return
      if (twin && !(table in prepared)) map(table, row.id, twin.id as number)
      else (lost.get(table) ?? lost.set(table, new Set()).get(table)!).add(row.id)
    }

    /** The same year becomes one. A year that only the dissolved client has is created; its own stays behind empty. */
    function joinYears(): void {
      const theirs = db.all<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? ORDER BY start', [target.id])
      for (const y of db.all<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? ORDER BY start', [source.id])) {
        const entries = db.value<number>('SELECT COUNT(*) FROM entries WHERE fiscalYearId = ?', [y.id])!
        const twin = theirs.find((t) => (entries ? t.start === y.start && t.end === y.end : t.start <= y.end && t.end >= y.start))
        const over = theirs.find((t) => t.start <= y.end && t.end >= y.start)
        if (!twin && over) {
          refuse(`Die Wirtschaftsjahre passen nicht zusammen: ${formatDate(y.start)} bis ${formatDate(y.end)} überschneidet sich mit ${formatDate(over.start)} bis ${formatDate(over.end)}.`)
          continue
        }
        if (twin?.status === 'closed' && entries) refuse(`Das Wirtschaftsjahr ${twin.name} ist bei ${target.name} schon abgeschlossen, und ${source.name} hat darin Buchungen.`)
        const { id: _, ...values } = y
        map('fiscalYears', y.id, twin?.id ?? db.insert('fiscalYears', { ...(values as unknown as Row), clientId: target.id }))
        if (entries || !twin) result.years.push({ name: y.name, entries, both: Boolean(twin) })
      }
    }

    /** Both start with number 1: what the program numbered itself gets the next number that is free at both. */
    function joinNumbers(): void {
      for (const [table, given] of Object.entries(givenNumbers)) {
        const theirs = new Set(db.all<{ number: string }>(`SELECT number FROM ${quoted(table)} WHERE clientId = ?`, [target.id]).map((r) => r.number))
        const mine = rows(table).map((r) => String(r.number)).sort()
        const last = new Map<string, number>()
        for (const nr of [...theirs, ...mine].filter((n) => given.test(n))) last.set(nr.slice(0, 8), Math.max(last.get(nr.slice(0, 8)) ?? 0, Number(nr.slice(8))))
        for (const nr of mine.filter((n) => theirs.has(n) && given.test(n))) {
          const next = last.get(nr.slice(0, 8))! + 1
          last.set(nr.slice(0, 8), next)
          numbers.set(nr, `${nr.slice(0, 8)}${String(next).padStart(nr.length - 8, '0')}`)
        }
      }
      if (numbers.size) result.hints.push(`Neue Nummern, weil beide dieselbe hatten: ${[...numbers].slice(0, 5).map(([a, b]) => `${a} wird ${b}`).join(', ')}${numbers.size > 5 ? ` und ${numbers.size - 5} weitere` : ''}.`)
    }

    /** Same number and same name: one partner. Same number, another name: the partner of the dissolved client gets the next free number. */
    function joinPartners(): void {
      const next = new Map<string, number>()
      const theirs = new Map(db.all<Partner>('SELECT * FROM partners WHERE clientId = ?', [target.id]).map((p) => [p.account, p]))
      const mine = rows('partners') as unknown as Partner[]
      const used = db.all<{ account: string }>("SELECT DISTINCT account FROM postings WHERE clientId = ? AND length(account) = ? AND account NOT IN (SELECT account FROM partners WHERE clientId = ?)", [source.id, source.accountLength + 1, source.id]).filter((a) => theirs.has(a.account))
      if (used.length) refuse(`Bei ${source.name} ist auf ${used.map((a) => a.account).join(', ')} gebucht, ohne dass es dort einen Geschäftspartner gibt; bei ${target.name} gehört die Nummer jemandem. Bitte zuerst den Geschäftspartner anlegen.`)
      for (const p of mine) {
        const twin = theirs.get(p.account)
        if (!twin) continue
        if (twin.kind === p.kind && (plainName(twin.name) === plainName(p.name) || (p.vatId && p.vatId === twin.vatId))) {
          result.partners.same.push(`${p.account} ${twin.name}`)
          const missing = Object.entries(p).filter(([k, v]) => v !== null && twin[k as keyof Partner] === null)
          if (missing.length) db.update('partners', twin.id, Object.fromEntries(missing))
          continue
        }
        const free = next.get(p.kind) ?? Math.max(Number(nextPartnerAccount(db, target, p.kind)), Number(nextPartnerAccount(db, source, p.kind)))
        next.set(p.kind, free + 1)
        accounts.set(p.account, String(free))
        result.partners.renumbered.push({ name: p.name, from: p.account, to: String(free) })
      }
      const names = new Map([...theirs.values()].map((p) => [`${p.kind} ${plainName(p.name)}`, p]))
      const twice = mine.filter((p) => names.has(`${p.kind} ${plainName(p.name)}`) && names.get(`${p.kind} ${plainName(p.name)}`)!.account !== p.account)
      if (twice.length) result.hints.push(`Danach doppelt, weil sie verschiedene Nummern haben: ${twice.slice(0, 5).map((p) => `${p.name} (${names.get(`${p.kind} ${plainName(p.name)}`)!.account} und ${p.account})`).join(', ')}${twice.length > 5 ? ` und ${twice.length - 5} weitere` : ''}.`)
    }
  }

  function obstacles(rows: (table: string) => Row[]): void {
    if (source.id === target.id) refuse('Bitte zwei verschiedene Mandanten wählen.')
    if (target.archived) refuse(`${target.name} ist archiviert. Bitte zuerst wieder aufnehmen.`)
    if (feeSettings(db).ownClientId === source.id) refuse('Das sind die eigenen Bücher der Kanzlei. Sie können nur bestehen bleiben.')
    const found = locked.flatMap((l) => {
      const n = db.value<number>(`SELECT COUNT(*) FROM ${quoted(l.table)} WHERE clientId = $clientId AND (${l.where})`, { clientId: source.id })!
      return n ? [plural(n, l.one, l.many)] : []
    })
    if (found.length) refuse(`${source.name} hat ${found.length > 1 ? `${found.slice(0, -1).join(', ')} und ${found.at(-1)}` : found[0]}. Das ist festgeschrieben und bleibt bei diesem Mandanten.`)
    if (rows('hrDrives').length && (originsOf(db, source.id).length || originsOf(db, target.id).length)) refuse('Zu einem Fahrtenbuch, das aus einer anderen Installation kommt, lässt sich kein zweites legen.')
    const uses = rows('entries').length || rows('partners').length || rows('accountOverrides').length
    if (uses && (source.chart !== target.chart || source.accountLength !== target.accountLength)) refuse(`Die Kontenpläne passen nicht zusammen: ${source.chart.toUpperCase()} mit ${source.accountLength} Stellen und ${target.chart.toUpperCase()} mit ${target.accountLength} Stellen.`)
    if (rows('entries').length && (source.vatMethod !== target.vatMethod || source.profitMethod !== target.profitMethod)) refuse('Die beiden versteuern oder ermitteln ihren Gewinn verschieden (Soll oder Ist, Bilanz oder Einnahmenüberschussrechnung). Die Buchungen passen deshalb nicht zusammen.')
    const method = joinedMethod(db, source, target)
    if (method.refused) refuse(method.refused)
    else if (method.both) result.hints.push(`Beide rechnen mit der Gesamtdifferenz (§ 25a Abs. 4 UStG). Danach ist es eine: Was das in einem schon gemeldeten Monat ändert, bucht das Programm heute.`)
    const twice = db.value<number>('SELECT COUNT(*) FROM bankTransactions a WHERE clientId = $from AND EXISTS (SELECT 1 FROM bankTransactions b WHERE b.clientId = $into AND b.hash = a.hash)', { from: source.id, into: target.id })!
    if (twice) refuse(`${plural(twice, 'Ein Bankumsatz steht', 'Bankumsätze stehen')} bei beiden. Bitte den Kontoauszug zuerst bei einem der beiden löschen.`)
    const booked = db.value<number>(
      'SELECT COUNT(*) FROM entries a WHERE clientId = $from AND EXISTS (SELECT 1 FROM entries b WHERE b.clientId = $into AND b.date = a.date AND b.amount = a.amount AND b.account = a.account AND b.contra = a.contra AND b.doc1 IS a.doc1)', { from: source.id, into: target.id })!
    if (booked) result.hints.push(`${plural(booked, 'Eine Buchung gibt', 'Buchungen gibt')} es bei beiden mit gleichem Tag, Betrag, Konto und Beleg. Bitte danach prüfen, was doppelt ist.`)
    const files = db.value<number>('SELECT COUNT(*) FROM documents a WHERE clientId = $from AND deletedAt IS NULL AND EXISTS (SELECT 1 FROM documents b WHERE b.clientId = $into AND b.sha = a.sha AND b.deletedAt IS NULL)', { from: source.id, into: target.id })!
    if (files) result.hints.push(`${plural(files, 'Ein Dokument liegt', 'Dokumente liegen')} bei beiden. Danach ${files === 1 ? 'steht es' : 'stehen sie'} doppelt in der Ablage.`)
    const sent = db.all<{ period: string }>("SELECT DISTINCT v.period FROM vatReturns v JOIN entries e ON e.clientId = $from AND substr(e.date, 1, 7) = v.period WHERE v.clientId = $into AND v.status = 'filed' AND v.kind = 'ustva' ORDER BY 1", { from: source.id, into: target.id })
    if (sent.length) result.hints.push(`Für ${sent.map((s) => s.period).join(', ')} ist bei ${target.name} die Umsatzsteuer schon gemeldet. Mit den Buchungen, die dazukommen, ist eine berichtigte Meldung nötig.`)
  }

  /** Other clients that name the dissolved one, e.g. as the holder of a share or as a relative. */
  function otherClients(find: (table: string, id: number) => number): void {
    for (const { table } of tables) {
      if (staying.has(table)) continue
      const info = columnsOf(db, table)
      for (const c of info) if (c.name !== 'clientId' && targetOf(table, c) === 'clients') db.run(`UPDATE ${quoted(table)} SET ${quoted(c.name)} = ? WHERE ${quoted(c.name)} = ?`, [target.id, source.id])
      const inside = Object.entries(rules).filter(([place, rule]) => rule === 'clients' && place.startsWith(`${table}.`) && place.includes(':')).map(([place]) => /\.(\w+):(\w+)/.exec(place)!)
      for (const [, column, key] of inside) for (const row of db.all<Row>(`SELECT * FROM ${quoted(table)} WHERE ${quoted(column!)} LIKE ?`, [`%"${key}":${source.id}%`])) {
        const next = translate(table, info, { row, find, peek: () => null, unknown: (text) => text })
        if (next[column!] !== row[column!]) db.run(`UPDATE ${quoted(table)} SET ${quoted(column!)} = ? WHERE id = ?`, [next[column!]!, row.id!])
      }
    }
  }

  function finish(before: Map<string, number>, goods: MarginSettings | null): void {
    // Requests nobody has answered yet name the dissolved client and cannot be changed.
    const open = db.run("UPDATE approvals SET status = 'withdrawn' WHERE clientId = ? AND status = 'open'", [source.id]).changes
    if (open) result.hints.push(`${plural(open, 'Eine offene Freigabe-Anfrage wird', 'offene Freigabe-Anfragen werden')} zurückgezogen. Bitte neu anfordern.`)

    const theirs = settingsOf(source)
    const settings = { ...settingsOf(target), ...(goods && { margin: goods }) }
    result.settings = Object.keys(theirs).filter((k) => !(k in settings))
    for (const [key, label] of Object.entries(masterLabels)) {
      const value = source[key as keyof Client]
      if (value && !target[key as keyof Client]) result.filled.push({ label, value: String(value) })
    }
    const missing = Object.fromEntries(Object.keys(masterLabels).filter((k) => source[k as keyof Client] && !target[k as keyof Client]).map((k) => [k, source[k as keyof Client] as Cell]))
    const day = formatDate(today())
    db.update('clients', target.id, { ...missing, notes: [target.notes, source.notes && `Aus Mandant ${source.number}, zusammengeführt am ${day}:\n${source.notes}`].filter(Boolean).join('\n\n') || null, settings: JSON.stringify({ ...Object.fromEntries(result.settings.map((k) => [k, theirs[k]])), ...settings }) })
    db.update('clients', source.id, { archived: 1, until: source.until ?? today(), notes: [`Am ${day} mit Mandant ${target.number} ${target.name} zusammengeführt.`, source.notes].filter(Boolean).join('\n\n') })

    for (const { table, where } of tables) {
      if (!staying.has(table) && table !== 'deadlines' && db.value(`SELECT 1 FROM ${quoted(table)} WHERE ${where} LIMIT 1`, { clientId: source.id })) throw new Error(`Beim Zusammenführen ist in ${table} etwas übrig geblieben.`)
      const [broken] = db.all<{ parent: string }>(`PRAGMA foreign_key_check(${quoted(table)})`)
      if (broken) throw new Error(`Beim Zusammenführen führt in ${table} ein Verweis auf ${broken.parent} ins Leere.`)
    }
    const after = balances([target.id])
    if (JSON.stringify([...before].sort()) !== JSON.stringify([...after].sort())) throw new Error('Beim Zusammenführen stimmen die Summen der Konten nicht mehr.')
    settleJoined(db, getClient(db, target.id), o.userId)
    const data = { from: result.from, into: result.into, moved: result.moved, partners: result.partners, accounts: result.accounts, dropped: result.dropped }
    for (const id of [source.id, target.id]) writeAudit(db, o.userId, id, 'merge', 'client', id, data)
  }

  /** Debit minus credit by year and account; a renumbered partner counts under the new number. */
  function balances(clients: number[]): Map<string, number> {
    const sums = new Map<string, number>()
    const renamed = new Map(result.partners.renumbered.map((r) => [r.from, r.to]))
    for (const r of db.all<{ clientId: number; start: string; account: string; sum: number }>(`SELECT p.clientId, f.start, p.account, SUM(p.debit - p.credit) AS sum FROM postings p JOIN fiscalYears f ON f.id = p.fiscalYearId WHERE p.clientId IN (${clients.map(() => '?').join(',')}) GROUP BY 1, 2, 3`, clients)) {
      const key = `${r.start} ${r.clientId === source.id ? (renamed.get(r.account) ?? r.account) : r.account}`
      sums.set(key, (sums.get(key) ?? 0) + r.sum)
    }
    return sums
  }

  /** Parents before the rows that hang on them. */
  function ordered(list: typeof tables): typeof tables {
    const names = new Map(list.map((t) => [t.table, t]))
    const done = new Set<string>()
    const sorted: typeof tables = []
    const visit = (t: (typeof tables)[number]) => {
      if (done.has(t.table)) return
      done.add(t.table)
      for (const c of columnsOf(db, t.table)) if (c.parent && names.has(c.parent)) visit(names.get(c.parent)!)
      sorted.push(t)
    }
    list.forEach(visit)
    return sorted
  }
}

function accountsIn(text: string, accounts: Map<string, string>): string {
  let changed = false
  const next = JSON.parse(text, (key, value) => {
    const to = typeof value === 'string' && isAccount(key) ? accounts.get(value) : undefined
    if (to) changed = true
    return to ?? value
  }) as unknown
  return changed ? JSON.stringify(next) : text
}

const zPair = { from: z.number().int().positive(), into: z.number().int().positive() }
export const mergeApi = {
  /** What a merge would do, from a merge that is rolled back. */
  mergePreview: admin(zPair, async (c, i) => mergeClients(c.db, { ...i, userId: c.user.id, rehearse: true })),
  /** Asks for the password: this cannot be undone. */
  mergeClients: admin({ ...zPair, password: z.string() }, async (c, i) => {
    await confirmPerson(c, { password: i.password })
    const { from, into } = await mergeClients(c.db, { from: i.from, into: i.into, userId: c.user.id, rehearse: false })
    return { from, into }
  }),
}
