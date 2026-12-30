import { z } from 'zod'
import { formatIban } from '../../../core/checks.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { moneyState } from '../../../core/legal/money.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { admin, AppError, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { h2, keep, small, table } from '../advisory/printKit.ts'
import { bookTransaction, getTransaction } from '../bank/booking.ts'
import { inOffice } from '../practice/rights.ts'
import { desk, matterOf, mustBeOn, openMatter } from './base.ts'
import { insertMoney } from './money.ts'
import { moneyEntries, type MoneyRow } from './moneyData.ts'
import { connectTrust, mustSeeTrust, postMoney, trustCheck } from './trust.ts'

export interface TrustLine {
  id: number
  date: string
  amount: number
  name: string | null
  text: string
  /** Matters this line belongs to. */
  matters: string | null
  booked: number
}
const zPart = z.object({ matterId: zId, amount: zCents.refine((n) => n !== 0, 'Betrag fehlt'), party: z.string().trim().min(2, 'Name fehlt').max(160), purpose: z.string().trim().min(2, 'Zweck fehlt').max(200), moneyId: zId.nullable().default(null), claimId: zId.nullable().default(null) })

export const trustApi = {
  connectTrust: admin({}, (c) => {
    mustBeOn(c.db)
    const id = connectTrust(c.db)
    c.audit('connectTrust', 'legalSettings', null, { id })
    return { id }
  }),
  trustLines: desk('read', { state: z.enum(['open', 'all']).default('open') }, (c, i) => {
    const { bank } = mustSeeTrust(c)
    return c.db.all<TrustLine>(
      `SELECT t.id, t.date, t.amount, t.name, t.text, EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = t.id) AS booked,
         (SELECT GROUP_CONCAT(DISTINCT m.number) FROM bankLinks l JOIN legalMoneyBooks b ON b.entryId = l.entryId JOIN legalMoney x ON x.id = b.moneyId JOIN legalMatters m ON m.id = x.matterId WHERE l.transactionId = t.id) AS matters
       FROM bankTransactions t WHERE t.bankAccountId = $bank AND t.ignored = 0 AND ($state = 'all' OR booked = 0) ORDER BY t.date DESC, t.id DESC LIMIT 2000`, { bank: bank.id, state: i.state })
  }),
  /** Entries of the files that wait for their bank line, for the choice next to it. */
  trustWaiting: desk('read', {}, (c) => {
    mustSeeTrust(c)
    return c.db.all<MoneyRow & { number: string; title: string }>(
      `SELECT x.*, m.number, m.title FROM legalMoney x JOIN legalMatters m ON m.id = x.matterId WHERE NOT EXISTS (SELECT 1 FROM legalMoneyBooks b JOIN bankLinks l ON l.entryId = b.entryId WHERE b.moneyId = x.id)
       AND x.cancels IS NULL AND NOT EXISTS (SELECT 1 FROM legalMoney y WHERE y.cancels = x.id) ORDER BY x.date DESC LIMIT 500`)
  }),
  /** One bank line to one or more matters: takes the entry of the file or makes a new one, and books it. */
  assignTrust: desk('write', { transactionId: zId, parts: z.array(zPart).min(1, 'Bitte eine Akte wählen').max(50) }, (c, i) => {
    const books = mustSeeTrust(c, 'write')
    const { db } = c
    return db.tx(() => {
      const tx = getTransaction(db, books.own.id, i.transactionId)
      if (tx.bankAccountId !== books.bank.id) throw new AppError('Dieser Umsatz liegt nicht auf dem Anderkonto.')
      if (sum(i.parts.map((p) => p.amount)) !== tx.amount) throw new AppError(`Die Aufteilung ergibt ${formatEuro(sum(i.parts.map((p) => p.amount)))}, der Umsatz ist ${formatEuro(tx.amount)}.`, 'amount')
      const entryIds = i.parts.map((p) => {
        const matter = openMatter(c, p.matterId)
        const direction = p.amount > 0 ? 'in' : 'out'
        let row = p.moneyId ? db.one<MoneyRow>('SELECT * FROM legalMoney WHERE id = ?', [p.moneyId]) : null
        if (p.moneyId && (!row || row.matterId !== matter.id || row.direction !== direction || row.amount !== Math.abs(p.amount))) throw new AppError('Diese Eintragung in der Akte passt nicht zu dem Umsatz.')
        row ??= insertMoney(c, matter, { date: tx.date, direction, amount: Math.abs(p.amount), party: p.party, purpose: p.purpose, claimId: p.claimId ?? undefined })
        return postMoney(db, books, row, matter.number, c.user.id)
      })
      bookTransaction(db, books.own, { id: tx.id, lines: [], entryIds }, c.user.id)
      c.audit('assignTrust', 'bankTransaction', tx.id, { parts: i.parts })
      return true
    })
  }),
  trustCheck: desk('read', { date: zDate }, (c, i) => trustCheck(c.db, mustSeeTrust(c), i.date)),
  /** Posts what the files have and the books do not. */
  postTrust: desk('write', {}, (c) => {
    const books = mustSeeTrust(c, 'write')
    const { unposted } = trustCheck(c.db, books, today())
    const failed: string[] = []
    for (const row of unposted) {
      try {
        c.db.tx(() => postMoney(c.db, books, row, row.number, c.user.id))
      } catch (e) {
        if (!(e instanceof AppError)) throw e
        failed.push(`${row.number}, ${formatDate(row.date)}: ${e.message}`)
      }
    }
    return { posted: unposted.length - failed.length, failed }
  }),
}

export const trustRoutes = {
  /** All client money on one day with the reconciliation, to be signed and kept. */
  'GET /legal/trust/pdf': async (c: RouteCtx) => {
    inOffice(c, 'read')
    mustBeOn(c.db)
    const date = zDate.catch(today()).parse(c.url.searchParams.get('date'))
    const books = mustSeeTrust(c)
    const check = trustCheck(c.db, books, date)
    const rows = check.matters.filter((m) => m.file !== 0 || m.ledger !== 0).map((m) => {
      const state = moneyState(moneyEntries(c.db, matterOf(c, m.matterId, 'read').id), date)
      return [m.number, m.title, formatDate(state.since) || '', state.days || null, m.file, m.ledger, m.file - m.ledger]
    }) as (string | number | null)[][]
    const difference = check.bank === null ? null : check.bank - check.files
    const bytes = await reportPdf(c.db, books.own, {
      title: 'Fremdgeld nach Akten', subtitle: `Stand ${formatDate(date)}, Anderkonto ${books.bank.iban ? formatIban(books.bank.iban) : books.bank.name}`,
      content: keep([
        table(['Akte', 'Sache', 'Seit', 'Tage', 'Laut Akte', 'Laut Büchern', 'Unterschied'], [...rows.map((r) => r.map((x, n) => (n === 3 ? (x === null ? '' : String(x)) : x))), ['Zusammen', '', '', '', check.files, sum(check.matters.map((m) => m.ledger)), check.files - sum(check.matters.map((m) => m.ledger))]], { bold: [rows.length], widths: ['auto', '*', 'auto', 'auto', 'auto', 'auto', 'auto'] }),
        h2('Abstimmung'),
        table(['', 'Betrag in €'], [['Kontostand laut Bank', check.bank], [`Konto ${books.bank.account} Anderkonto`, check.ledger], [`Konto ${books.contra} Fremdgeld`, check.liability], ['Summe der Akten', check.files], ['Unterschied Bank zu Akten', difference]], { bold: [4] }),
        ...(check.openLines ? [small(`Noch nicht zugeordnete Umsätze des Anderkontos: ${check.openLines}.`)] : []), ...(check.unposted.length ? [small(`Noch nicht gebuchte Eintragungen aus Akten: ${check.unposted.length}.`)] : []),
        small('Fremdes Geld ist unverzüglich weiterzuleiten oder auf einem Anderkonto zu verwalten (§ 43a Abs. 7 BRAO, § 4 BORA).'),
        { text: 'Geprüft am ______________________   Unterschrift ______________________________', margin: [0, 28, 0, 0] },
      ]),
    })
    return fileResponse(bytes, `Fremdgeld nach Akten ${date}.pdf`, 'application/pdf', true)
  },
}
