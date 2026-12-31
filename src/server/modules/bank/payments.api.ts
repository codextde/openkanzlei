import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { type Abroad, isAbroad } from '../../../core/bank/abroad.ts'
import { currencies } from '../../../core/einvoice/rules/code-lists.ts'
import { bankOf } from '../../../core/bank/iban.ts'
import { giroCode } from '../../../core/bank/sepa.ts'
import { formatCents, sum } from '../../../core/money.ts'
import { qrSvg } from '../../../core/qr.ts'
import { letterPdf, plainTable } from '../../pdf.ts'
import { isChief } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type ClientCtx, type Ctx, client, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { saveClientSetting } from '../clients/index.ts'
import { getDocument, readDocument } from '../files/service.ts'
import { type Partner, savePartner } from '../ledger/service.ts'
import { approvers } from '../portal/service.ts'
import { formatIban } from '../../../core/checks.ts'
import { approve, checkPayments, getPayments, isWage, mandateProblem, mandates, payee, paymentSql, paymentText, type PaymentRow, suggestions, toPayment } from './payments.ts'
import { listPdf, requestRelease, withdrawReleases } from './releases.ts'
import { cancelRun, earliest, exportPayments, getRun, reopenPayments, type RunRow, runTitle } from './runs.ts'
import { recallsOf } from './recalls.ts'
import { noteReject } from './returns.ts'
import { accountOf, insertPayment, type PaymentItem, refuseAbroad } from './service.ts'
import { bankSettings } from './settings.ts'

type Stored = Parameters<typeof toPayment>[0]
/** Without the right for payroll only the sum of the wages is shown: what they pay is not read, so a broken one is not named either. */
const paymentFor = (payroll: boolean) => (r: Stored) => toPayment(payroll || !isWage(r) ? r : { ...r, items: '[]' })
const paymentsOf = (db: Db, clientId: number, runId: number, payroll: boolean) => readRows('Zahlung', db.all<Stored>(`${paymentSql} WHERE p.runId = ? AND p.clientId = ? ORDER BY p.id`, [runId, clientId]), paymentFor(payroll))

const purposes = ['supplier', 'salary', 'tax', 'social', 'customer', 'other'] as const
const shorten = (max: number) => z.string().trim().max(max)

const zPlace = (max: number) => z.string().trim().max(max)
const zCountry = z.string().regex(/^([A-Z]{2})?$/)
const zAbroad = z.object({ charges: z.enum(['SHA', 'OUR', 'BEN']), street: zPlace(70), zip: zPlace(16), city: zPlace(35), country: zCountry, bank: z.object({ name: zPlace(70), city: zPlace(35), country: zCountry }).nullable() })
const zCurrency = z.enum(currencies.split(' '), 'Diese Währung gibt es nicht.')

/** Where the last payment to a partner went abroad: its account is written down nowhere else. */
function abroadBefore(db: Db, clientId: number, partner: Partner): { iban: string; bic: string | null; abroad: Abroad } {
  const [last] = readRows('Zahlung', db.all<Stored>("SELECT * FROM bankPayments WHERE clientId = ? AND partnerId = ? AND abroad IS NOT NULL AND iban <> '' ORDER BY id DESC LIMIT 1", [clientId, partner.id]), toPayment)
  const own = { street: partner.street ?? '', zip: partner.zip ?? '', city: partner.city ?? '', country: partner.country ?? '' }
  if (partner.iban) return { iban: partner.iban, bic: partner.bic, abroad: { charges: last?.abroad?.charges ?? 'SHA', ...own, bank: null } }
  return last ? { iban: last.iban, bic: last.bic, abroad: { ...last.abroad!, ...(own.city && own.country ? own : {}) } } : { iban: '', bic: partner.bic, abroad: { charges: 'SHA', ...own, bank: null } }
}

const partnerOf = (db: Db, clientId: number, id: number) => {
  const row = db.one<Partner>('SELECT * FROM partners WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Adresse gibt es nicht.')
  return row
}
const editable = (list: PaymentRow[]) => {
  const fixed = list.find((p) => p.status === 'exported' || p.status === 'paid')
  if (fixed) throw new AppError(`${payee(fixed)}: Die Zahlung steckt schon in einer Datei für die Bank.`)
  return list
}
/** Wages are only for people who may see payroll. */
const mayTouch = (c: ClientCtx, list: Parameters<typeof isWage>[0][]) => {
  if (list.some(isWage) && !c.can('lohn:read')) throw new AppError('Darunter sind Lohnzahlungen. Dafür fehlt Ihnen das Recht für Lohn.', undefined, 403)
}
const chosen = (c: ClientCtx, ids: number[]) => {
  const list = getPayments(c.db, c.clientId, ids)
  mayTouch(c, list)
  return list
}
/** What somebody without that right may see of a run or a list. */
const split = <T extends PaymentRow>(list: T[], mayRead: boolean) => {
  const wages = mayRead ? [] : list.filter(isWage)
  return { rows: mayRead ? list : list.filter((p) => !isWage(p)), wages, hidden: wages.length ? { count: wages.length, amount: sum(wages.map((p) => p.amount)) } : null }
}
/** Files with wages are payroll documents. */
const readable = (c: Ctx, run: Pick<RunRow, 'clientId' | 'documentId'>) => c.can('lohn:read', run.clientId) || c.db.value("SELECT 1 FROM documents WHERE id = ? AND kind = 'payroll'", [run.documentId]) === null

export const paymentsApi = {
  settings: client('bank:read', {}, (c) => ({ ...bankSettings(c.client), mayDropFourEyes: isChief(c.user), creditorId: c.client.creditorId, canRelease: approvers(c.db, c.clientId, 'bank').length > 0, earliest: { transfer: earliest('transfer'), debit: earliest('debit') } })),
  saveSettings: client('bank:commit', { fourEyes: z.boolean(), booking: z.enum(['statement', 'transit']), collective: z.boolean() }, (c, i) => {
    if (!i.fourEyes && bankSettings(c.client).fourEyes && !isChief(c.user)) throw new AppError('Vier Augen ausschalten kann nur die Kanzleileitung.', 'fourEyes', 403)
    saveClientSetting(c.db, c.clientId, 'bank', i)
    c.audit('setting', 'client', c.clientId, { bank: i })
    return true
  }),

  suggestions: client('bank:read', { kind: z.enum(['supplier', 'customer']), date: zDate, next: zDate }, (c, i) => suggestions(c.db, c.clientId, i.kind, i.date, i.next)),
  /** Puts chosen open items on the payment list, one payment per partner and currency or per invoice. Invoices in another currency are paid in it: their amounts and discounts here are too. */
  payItems: client('bank:write', { kind: z.enum(['supplier', 'customer']), date: zDate, perPartner: z.boolean(), items: z.array(z.object({ entryId: zId, amount: zCents, discount: zCents.nonnegative() })).min(1).max(2000) }, (c, i) => {
    const offered = new Map(suggestions(c.db, c.clientId, i.kind, i.date, i.date).map((s) => [s.entryId, s]))
    const chosen = i.items.map((item) => {
      const s = offered.get(item.entryId)
      if (!s) throw new AppError('Einer der Posten ist inzwischen ausgeglichen.')
      if (s.fx && i.kind === 'customer') throw new AppError(`${s.name}: ${s.doc1 ?? 'Der Posten'} lautet auf ${s.fx.currency}. Lastschriften gehen nur in Euro.`)
      if (s.pending) throw new AppError(`${s.name}: ${s.doc1 ?? 'Der Posten'} steht schon auf der Zahlungsliste.`)
      const open = s.fx?.open ?? s.open
      if (Math.sign(item.amount) !== Math.sign(open) || Math.abs(item.amount) + item.discount > Math.abs(open)) throw new AppError(`${s.name}: Mehr als offen lässt sich nicht zahlen.`)
      return { ...item, s }
    })
    const groups = Map.groupBy(chosen, (x) => (i.perPartner ? `${x.s.account}:${x.s.fx?.currency ?? 'EUR'}` : `${x.entryId}`))
    const ids = [...groups.values()].map((list) => {
      const { s } = list[0]!
      const partner = partnerOf(c.db, c.clientId, s.partnerId!)
      const amount = sum(list.map((x) => x.amount))
      if (amount <= 0) throw new AppError(`${partner.name}: Die Gutschriften sind höher als die Rechnungen.`)
      const currency = s.fx?.currency ?? 'EUR'
      if (!partner.iban && !s.fx) throw new AppError(`${partner.name}: In den Stammdaten fehlt die IBAN.`)
      const share = (x: (typeof list)[number], part: number) => (x.s.fx ? Math.round((x.s.open * part) / x.s.fx.open) : part)
      const items = list.map<PaymentItem>((x) => {
        const discount = share(x, x.discount)
        return { entryId: x.entryId, amount: share(x, x.amount + Math.sign(x.amount) * x.discount) - Math.sign(x.amount) * discount, discount, doc1: x.s.doc1, ...(x.s.fx && { fx: x.amount }) }
      })
      const common = { purpose: i.kind, name: partner.name, amount, text: paymentText(list.map((x) => ({ ...x, doc1: x.s.doc1 })), partner.customerNumber), date: i.date, partnerId: partner.id, items }
      if (i.kind === 'supplier' && isAbroad(currency, partner.iban ?? '')) return insertPayment(c.db, c.clientId, { kind: 'transfer', ...common, currency, ...abroadBefore(c.db, c.clientId, partner) }, c.user.id)
      return insertPayment(c.db, c.clientId, { kind: i.kind === 'supplier' ? 'transfer' : 'debit', ...common, iban: partner.iban!, bic: partner.bic }, c.user.id)
    })
    c.audit('create', 'bankPayment', ids[0] ?? null, { ids })
    return { ids }
  }),

  payments: client('bank:read', { state: z.enum(['list', 'done']).default('list') }, (c, i) => {
    const payroll = c.can('lohn:read')
    const rows = readRows('Zahlung', c.db.all<Stored & { byName: string | null; approvedName: string | null }>(
        `SELECT x.*, u.name AS byName, v.name AS approvedName FROM (${paymentSql} WHERE p.clientId = ? AND ${i.state === 'list' ? "p.status IN ('open','approved')" : "p.status = 'exported'"}) x
         LEFT JOIN users u ON u.id = x.createdBy LEFT JOIN users v ON v.id = x.approvedBy ORDER BY x.date ${i.state === 'list' ? '' : 'DESC'}, x.id LIMIT 2000`,
        [c.clientId],
      ), (r) => ({ ...paymentFor(payroll)(r), byName: r.byName, approvedName: r.approvedName }))
    const seen = split(rows, payroll)
    const checks = i.state === 'list' ? checkPayments(c.db, c.clientId, seen.rows) : new Map()
    const groups = Map.groupBy(seen.wages, (p) => `${p.date}|${p.status}`)
    return {
      rows: seen.rows.map(({ approvedHash: _, ...r }) => ({ ...r, checks: (checks.get(r.id) ?? []) as { level: 'block' | 'warn'; text: string }[], bankName: bankOf(r.iban)?.name ?? null })),
      wages: [...groups.values()].map((list) => ({ ids: list.map((p) => p.id), count: list.length, amount: sum(list.map((p) => p.amount)), date: list[0]!.date, status: list[0]!.status })),
    }
  }),
  savePayment: client(
    'bank:write',
    { id: zId.optional(), kind: z.enum(['transfer', 'debit']), purpose: z.enum(purposes), name: shorten(70).min(1, 'Name fehlt'), iban: shorten(42), bic: shorten(11).nullable().optional(), amount: zCents.positive('Betrag fehlt'), text: shorten(140), date: zDate, partnerId: zId.nullable().optional(), account: z.string().regex(/^\d{4,9}$/).nullable().optional(), currency: zCurrency.default('EUR'), abroad: zAbroad.nullable().default(null) },
    (c, { id, ...p }) => {
      mayTouch(c, [p])
      if (!id) {
        const made = insertPayment(c.db, c.clientId, p, c.user.id)
        c.audit('create', 'bankPayment', made, p)
        return { id: made }
      }
      const [before] = editable(chosen(c, [id]))
      if (p.partnerId) partnerOf(c.db, c.clientId, p.partnerId)
      refuseAbroad(p)
      // Another amount no longer matches the invoices one by one, and an invoice is paid in its own currency.
      const [only, ...more] = before!.currency === p.currency ? before!.items : []
      const items = before!.amount === p.amount && before!.currency === p.currency ? before!.items : only && more.length === 0 ? [only.fx ? { ...only, amount: Math.round((only.amount * p.amount) / only.fx), fx: p.amount, discount: 0 } : { ...only, amount: p.amount, discount: 0 }] : []
      withdrawReleases(c.db, c.clientId, [before!])
      c.db.update('bankPayments', id, { ...p, iban: accountOf(p), bic: p.bic?.toUpperCase() || bankOf(p.iban)?.bic || null, abroad: p.abroad && JSON.stringify(p.abroad), items: JSON.stringify(items), status: 'open', createdBy: c.user.id })
      c.db.run('UPDATE bankPayments SET approvedAt = NULL, approvedBy = NULL, approvedHash = NULL, releaseRef = NULL, note = NULL, fourEyes = MAX(fourEyes, ?) WHERE id = ?', [bankSettings(c.client).fourEyes, id])
      c.audit('update', 'bankPayment', id, { before, after: p })
      return { id }
    },
  ),
  removePayments: client('bank:write', { ids: z.array(zId).min(1).max(2000) }, (c, i) => {
    const list = editable(chosen(c, i.ids))
    withdrawReleases(c.db, c.clientId, list)
    for (const p of list) {
      c.db.remove('bankPayments', p.id)
      c.audit('delete', 'bankPayment', p.id, p)
    }
    return { count: i.ids.length }
  }),
  approve: client('bank:commit', { ids: z.array(zId).min(1).max(2000) }, (c, i) => {
    chosen(c, i.ids)
    const count = approve(c.db, c.client, i.ids, c.user.id)
    c.audit('approve', 'bankPayment', i.ids[0]!, { ids: i.ids })
    return { count }
  }),
  unapprove: client('bank:write', { ids: z.array(zId).min(1).max(2000) }, (c, i) => {
    const list = editable(chosen(c, i.ids))
    withdrawReleases(c.db, c.clientId, list)
    for (const p of list) c.db.run("UPDATE bankPayments SET status = 'open', approvedAt = NULL, approvedBy = NULL, approvedHash = NULL, releaseRef = NULL, note = NULL WHERE id = ?", [p.id])
    return true
  }),
  /** Asks the client to release the list; their answer approves the payments. */
  requestRelease: client('bank:write', { ids: z.array(zId).min(1).max(2000) }, async (c, i) => {
    chosen(c, i.ids)
    const count = await requestRelease(c.db, c.client, i.ids, c.user.id)
    c.audit('request', 'bankPayment', i.ids[0]!, { ids: i.ids })
    return { count }
  }),

  exportPayments: client('bank:commit', { ids: z.array(zId).min(1).max(5000), bankAccountId: zId }, (c, i) => {
    const runs = exportPayments(c.db, c.client, i.ids, i.bankAccountId, c.user.id)
    c.audit('export', 'bankRun', runs[0]!, { runs, payments: i.ids })
    return { runs: runs.map((id) => getRun(c.db, c.clientId, id)).map((run) => ({ ...run, readable: readable(c, run) })) }
  }),
  runs: client('bank:read', {}, (c) =>
    c.db.all<RunRow & { account: string; paid: number; byName: string | null }>(
      `SELECT r.*, a.name AS account, u.name AS byName, (SELECT COUNT(*) FROM (${paymentSql} WHERE p.runId = r.id) x WHERE x.status = 'paid') AS paid
       FROM bankRuns r JOIN bankAccounts a ON a.id = r.bankAccountId LEFT JOIN users u ON u.id = r.createdBy WHERE r.clientId = ? ORDER BY r.id DESC LIMIT 500`,
      [c.clientId],
    ).map((run) => ({ ...run, readable: readable(c, run) })),
  ),
  run: client('bank:read', { id: zId }, (c, i) => {
    const seen = split(paymentsOf(c.db, c.clientId, i.id, c.can('lohn:read')), c.can('lohn:read'))
    return { run: getRun(c.db, c.clientId, i.id), payments: seen.rows, wages: seen.hidden, recalls: recallsOf(c.db, c.clientId, i.id, c.user.id) }
  }),
  cancelRun: client('bank:commit', { id: zId, note: shorten(200).default('Datei zurückgenommen') }, (c, i) => {
    cancelRun(c.db, c.clientId, i.id, i.note, c.user.id)
    c.audit('cancel', 'bankRun', i.id, { note: i.note })
    return true
  }),
  reopen: client('bank:commit', { ids: z.array(zId).min(1), note: shorten(200).default('Von der Bank nicht ausgeführt') }, (c, i) => {
    const sent = chosen(c, i.ids).filter((p) => p.status === 'exported')
    reopenPayments(c.db, c.clientId, i.ids, i.note, c.user.id)
    for (const p of sent) noteReject(c.db, p, null)
    c.audit('reopen', 'bankPayment', i.ids[0]!, i)
    return true
  }),

  /** QR code that banking apps read; also without saving the payment. */
  giroCode: client('bank:read', { name: shorten(70).min(1), iban: shorten(42), amount: zCents.positive().max(99_999_999_999), text: shorten(140) }, (_, i) => ({ svg: qrSvg(giroCode({ ...i, iban: i.iban.replace(/\s/g, '').toUpperCase(), bic: bankOf(i.iban)?.bic })) })),

  mandates: client('bank:read', {}, (c) => mandates(c.db, c.clientId).map((m) => ({ ...m, problem: mandateProblem(m, today()) }))),
  saveMandate: client('bank:write', { partnerId: zId, iban: shorten(42), ref: shorten(35).regex(/^[A-Za-z0-9+?/:().,' -]+$/, 'Nur Buchstaben ohne Umlaute, Ziffern und + ? / - : ( ) .'), date: zDate.nullable(), scheme: z.enum(['CORE', 'B2B']), once: z.boolean() }, (c, i) => {
    const partner = partnerOf(c.db, c.clientId, i.partnerId)
    if (partner.kind !== 'customer') throw new AppError('Lastschriften gehen nur mit einem Debitor.')
    savePartner(c.db, c.client, { kind: 'customer', name: partner.name, iban: i.iban.replace(/\s/g, '').toUpperCase(), bic: bankOf(i.iban)?.bic ?? partner.bic, mandateRef: i.ref, mandateDate: i.date }, partner.id)
    c.db.run('INSERT INTO bankMandates (partnerId, clientId, scheme, once) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET scheme = excluded.scheme, once = excluded.once', [partner.id, c.clientId, i.scheme, i.once])
    c.audit('save', 'mandate', partner.id, i)
    return true
  }),
  removeMandate: client('bank:write', { partnerId: zId }, (c, i) => {
    const partner = partnerOf(c.db, c.clientId, i.partnerId)
    savePartner(c.db, c.client, { kind: partner.kind, name: partner.name, mandateRef: null, mandateDate: null }, partner.id)
    c.db.run('DELETE FROM bankMandates WHERE partnerId = ?', [partner.id])
    c.audit('delete', 'mandate', partner.id, { ref: partner.mandateRef })
    return true
  }),
}

const pdf = (bytes: Uint8Array, name: string) => fileResponse(bytes, name, 'application/pdf', true)

export const paymentRoutes = {
  /** Begleitzettel: what is in the file, for the desk or for signing. */
  'GET /bank/:clientId/runs/:id/list': async (c: RouteCtx) => {
    const client = c.requireClient(Number(c.params.clientId), 'bank:read')
    const run = getRun(c.db, client.id, Number(c.params.id))
    const seen = split(paymentsOf(c.db, client.id, run.id, c.can('lohn:read', client.id)), c.can('lohn:read', client.id))
    return pdf(await listPdf(c.db, client, runTitle(run), seen.rows, `Datei ${run.messageId}, ${run.count} Zahlungen`, seen.hidden), `${run.messageId}.pdf`)
  },
  /** The file itself. Whoever may see the payments may load it, also without the right for documents. */
  'GET /bank/:clientId/runs/:id/file': (c: RouteCtx) => {
    const client = c.requireClient(Number(c.params.clientId), 'bank:read')
    const run = getRun(c.db, client.id, Number(c.params.id))
    if (!readable(c, run)) throw new AppError('Die Datei enthält Löhne. Dafür fehlt Ihnen das Recht für Lohn.', undefined, 403)
    const doc = getDocument(c.db, client.id, run.documentId!)
    return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, false)
  },
  /** SEPA mandate to sign, wording of the European Payments Council. */
  'GET /bank/:clientId/mandates/:partnerId/form': async (c: RouteCtx) => {
    const client = c.requireClient(Number(c.params.clientId), 'bank:read')
    const partner = partnerOf(c.db, client.id, Number(c.params.partnerId))
    const m = mandates(c.db, client.id).find((x) => x.partnerId === partner.id)
    if (!m) throw new AppError('Für diesen Debitor ist kein Mandat angelegt.')
    const b2b = m.scheme === 'B2B'
    const field = (label: string, value: string) => ({ margin: [0, 10, 0, 0] as [number, number, number, number], stack: [{ text: value || ' ', margin: [0, 0, 0, 2] as [number, number, number, number] }, { canvas: [{ type: 'line' as const, x1: 0, y1: 0, x2: 460, y2: 0, lineWidth: 0.5 }] }, { text: label, fontSize: 7.5, color: '#62646b' }] })
    const bytes = await letterPdf(c.db, {
      from: client, to: partner, subject: b2b ? 'SEPA-Firmenlastschrift-Mandat' : 'SEPA-Basislastschrift-Mandat',
      facts: [['Gläubiger-ID', client.creditorId ?? ''], ['Mandat', m.ref ?? '']],
      content: [
        { text: `Ich ermächtige (wir ermächtigen) ${client.name}, ${m.once ? 'eine einmalige Zahlung' : 'Zahlungen'} von meinem (unserem) Konto mittels Lastschrift einzuziehen. Zugleich weise ich mein (weisen wir unser) Kreditinstitut an, die von ${client.name} auf mein (unser) Konto ${m.once ? 'gezogene Lastschrift' : 'gezogenen Lastschriften'} einzulösen.` },
        { margin: [0, 8, 0, 6], text: b2b ? 'Hinweis: Dieses Mandat dient nur dem Einzug von Lastschriften, die auf Konten von Unternehmen gezogen sind. Nach der Einlösung kann keine Erstattung verlangt werden. Bis zur Fälligkeit kann das Kreditinstitut angewiesen werden, die Lastschrift nicht einzulösen. Bitte bestätigen Sie das Mandat Ihrer Bank.' : 'Hinweis: Innerhalb von acht Wochen, beginnend mit dem Belastungsdatum, kann die Erstattung des belasteten Betrages verlangt werden. Es gelten dabei die mit dem Kreditinstitut vereinbarten Bedingungen.' },
        field('Name (Kontoinhaber)', partner.name), field('Straße und Hausnummer, Postleitzahl und Ort', [partner.street, [partner.zip, partner.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')), field('IBAN', partner.iban ? formatIban(partner.iban) : ''), field('Datum, Ort und Unterschrift', ''),
      ],
    })
    return pdf(bytes, `Mandat ${m.ref}.pdf`)
  },
  /** Pre-notification of one direct debit, due 14 days ahead unless agreed otherwise. */
  'GET /bank/:clientId/payments/:id/notice': async (c: RouteCtx) => {
    const client = c.requireClient(Number(c.params.clientId), 'bank:read')
    const [p] = getPayments(c.db, client.id, [Number(c.params.id)])
    if (p!.kind !== 'debit' || !p!.partnerId) throw new AppError('Eine Vorabankündigung gibt es nur für Lastschriften.')
    const partner = partnerOf(c.db, client.id, p!.partnerId)
    const m = mandates(c.db, client.id).find((x) => x.partnerId === partner.id)
    const bytes = await letterPdf(c.db, {
      from: client, to: partner, subject: 'Ankündigung einer SEPA-Lastschrift', facts: [['Gläubiger-ID', client.creditorId ?? ''], ['Mandat', m?.ref ?? '']],
      content: [
        { text: `Guten Tag,\n\nwir ziehen den folgenden Betrag mit einer SEPA-${m?.scheme === 'B2B' ? 'Firmenlastschrift' : 'Basislastschrift'} von Ihrem Konto ein:`, margin: [0, 0, 0, 8] },
        { table: { widths: [120, '*'], body: [['Betrag', `${formatCents(p!.amount)} €`], ['Fällig am', formatDate(p!.date)], ['Konto', formatIban(p!.iban)], ['Verwendungszweck', p!.text]] }, layout: plainTable },
        { text: `Bitte sorgen Sie für ausreichende Deckung.\n\nMit freundlichen Grüßen\n${client.name}`, margin: [0, 10, 0, 0] },
      ],
    })
    return pdf(bytes, `Vorabankündigung ${partner.name}.pdf`)
  },
}
