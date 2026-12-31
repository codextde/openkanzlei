import { z } from 'zod'
import { isIban, isVatId } from '../../../core/checks.ts'
import type { MatchRule } from '../../../core/bank/match.ts'
import { nameKey } from '../../../core/bank/names.ts'
import { plain } from '../../../core/bank/statement.ts'
import { cleanIban, cleanVatId } from '../../../core/einvoice/ids.ts'
import { parseTaxKey } from '../../../core/ledger/taxkeys.ts'
import { type Account, standardNr } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { isChief, visibleClients } from '../../access.ts'
import { AppError, type Client, client, type ClientCtx, type Ctx, zId } from '../../module.ts'
import { getChart, standardChart } from '../ledger/chart.ts'

/** A rule for many clients of one chart. It knows neither the client it came from nor how often anybody booked so. */
interface FirmRule {
  id: number
  chart: 'skr03' | 'skr04'
  /** Null: made by somebody without a site, for all of them. */
  siteId: number | null
  /** Only for the clients in this group; null for all. */
  groupId: number | null
  iban: string | null
  vatId: string | null
  text: string | null
  direction: 'in' | 'out' | null
  /** Four digits of SKR03 or SKR04. */
  account: string
  taxKey: string | null
  bookingText: string | null
  active: number
}

const forClient = `SELECT r.* FROM bankFirmRules r WHERE r.chart = $chart AND (r.siteId IS NULL OR r.siteId = (SELECT siteId FROM clients WHERE id = $id)) AND (r.groupId IS NULL OR EXISTS (SELECT 1 FROM clientGroupMembers m WHERE m.groupId = r.groupId AND m.clientId = $id))`
/** Clients a rule reaches; without `chart` all members of the group. */
const reached = (db: Db, r: Pick<FirmRule, 'siteId' | 'groupId'> & { chart?: string }) =>
  db.all<{ id: number; name: string }>('SELECT id, name FROM clients WHERE ($chart IS NULL OR chart = $chart) AND ($site IS NULL OR siteId = $site) AND ($group IS NULL OR id IN (SELECT clientId FROM clientGroupMembers WHERE groupId = $group))', { chart: r.chart ?? null, site: r.siteId, group: r.groupId })
/** A rule works at every client it reaches, so it takes the right for the bank at each of them; one for all also reaches those that come tomorrow. */
function mayTouch(c: Ctx, r: Pick<FirmRule, 'chart' | 'siteId' | 'groupId'>): boolean {
  if (r.groupId === null && !isChief(c.user) && !c.user.allClients) return false
  const mine = new Set(visibleClients(c.db, c.user, 'bank:write'))
  return reached(c.db, r).every((x) => mine.has(x.id))
}
const tooFar = 'Diese Regel gilt auch für Mandanten, für die Ihnen das Recht an der Bank fehlt. Ändern kann sie nur, wer bei allen davon buchen darf.'

const rulesFor = (db: Db, { id, chart }: Client) => db.all<FirmRule>(`${forClient} ORDER BY r.id`, { id, chart })

/** The account a client has for a standard number, unless it uses that number for something else. */
function meant(db: Db, owner: Client, standard: string): Account | null {
  const chart = getChart(db, owner)
  const account = chart.get(chart.std(standard))
  if (!account || standardNr(account) !== standard) return null
  const own = db.one<{ basedOn: string | null }>('SELECT basedOn FROM accountOverrides WHERE clientId = ? AND nr = ? AND hidden = 0', [owner.id, account.nr])
  return !own || own.basedOn === standard || own.basedOn === account.nr ? account : null
}

/** For the bank: rules whose account this client has too. */
export function firmMatches(db: Db, owner: Client): MatchRule[] {
  return rulesFor(db, owner).flatMap((r) => {
    const account = r.active ? meant(db, owner, r.account) : null
    return account ? [{ id: r.id, iban: r.iban, name: null, text: r.text, direction: r.direction, minAmount: null, maxAmount: null, account: account.nr, taxKey: r.taxKey, bookingText: r.bookingText, cost1: null, cost2: null, source: 'user' as const, hits: 0 }] : []
  })
}

/** For incoming invoices: the account for a supplier by its VAT id or IBAN. */
export function firmAccount(db: Db, owner: Client, supplier: { vatId: string | null | undefined; iban: string | null | undefined }): string | null {
  const vatId = supplier.vatId ? cleanVatId(supplier.vatId) : null
  const iban = supplier.iban ? cleanIban(supplier.iban) : null
  if (!vatId && !iban) return null
  const hit = rulesFor(db, owner).find((r) => r.active && r.direction !== 'in' && ((vatId && r.vatId === vatId) || (iban && r.iban === iban)))
  return (hit && meant(db, owner, hit.account)?.nr) ?? null
}

const forStaff = (c: ClientCtx) => {
  if (c.user.kind !== 'staff') throw new AppError('Regeln für mehrere Mandanten macht nur, wer zur Kanzlei gehört.', undefined, 403)
}
const load = (c: ClientCtx, id: number): FirmRule => {
  const row = rulesFor(c.db, c.client).find((r) => r.id === id)
  if (!row) throw new AppError('Diese Regel gibt es nicht.')
  if (c.user.siteId !== null && row.siteId !== c.user.siteId) throw new AppError('Diese Regel gilt für die ganze Kanzlei. Ändern kann sie nur, wer für alle Standorte arbeitet.', undefined, 403)
  if (!mayTouch(c, row)) throw new AppError(tooFar, undefined, 403)
  return row
}

/** The number in the standard chart, when the account means the same at every client. */
function shared(c: ClientCtx, nr: string): string {
  const chart = getChart(c.db, c.client)
  const account: Account | undefined = chart.get(nr)
  if (!account) throw new AppError(`Konto ${nr} gibt es nicht.`, 'account')
  if (account.partnerId) throw new AppError(`Konto ${nr} ist ein Debitor oder Kreditor dieses Mandanten. Bitte das Sachkonto nehmen.`, 'account')
  if (account.bank || account.cash) throw new AppError(`Konto ${nr} ist ein Bankkonto oder eine Kasse. Das hat jeder Mandant für sich.`, 'account')
  const standard = standardNr(account)
  if (!standardChart(c.client.chart).some((a) => a.nr === standard) || meant(c.db, c.client, standard)?.nr !== account.nr) throw new AppError(`Konto ${nr} gibt es nur bei diesem Mandanten. Bitte ein Konto aus dem ${c.client.chart.toUpperCase()} nehmen.`, 'account')
  return standard
}

/** Only groups whose clients one may all work on: the name of a group can name one of them. */
function groupsOf(c: Ctx): { id: number; name: string }[] {
  const mine = new Set(visibleClients(c.db, c.user, 'bank:write'))
  return c.db.all<{ id: number; name: string }>('SELECT id, name FROM clientGroups WHERE siteId IS NULL OR $site IS NULL OR siteId = $site ORDER BY name', { site: c.user.siteId }).filter((g) => {
    const members = reached(c.db, { siteId: null, groupId: g.id })
    return members.length > 0 && members.every((m) => mine.has(m.id))
  })
}

/** Words of a name without the legal form, as they can stand in a text. */
const squeezed = (name: string) => nameKey(name).replaceAll(' ', '')
/** What is written here is read at every client the rule reaches. */
function refusePrivate(c: ClientCtx, text: string, rule: Pick<FirmRule, 'chart' | 'siteId' | 'groupId'>, field: string): void {
  const own = squeezed(c.client.name)
  const words = ` ${text.split(/[^\p{L}\p{N}]+/u).map(plain).join(' ')} `
  const named = (name: string) => nameKey(name).includes(' ') && words.includes(` ${nameKey(name)} `)
  if ((own.length >= 4 && plain(text).includes(own)) || named(c.client.name) || reached(c.db, rule).some((x) => named(x.name))) throw new AppError('Darin steht der Name eines Mandanten. Er darf bei anderen nicht erscheinen. Bitte die IBAN nehmen.', field)
  if (/\d{4}/.test(text.replace(/[\s./-]/g, ''))) throw new AppError('Darin steht eine Nummer, die eine Kundennummer dieses Mandanten sein kann. Bitte ohne sie, sonst sehen sie alle.', field)
}

const short = (max: number) => z.string().trim().max(max).nullable().default(null)
export const firmRulesApi = {
  /** Rules of the firm that hold for this client. */
  firmRules: client('bank:read', {}, (c) => {
    if (c.user.kind !== 'staff') return []
    const groups = new Map(groupsOf(c).map((g) => [g.id, g.name]))
    return rulesFor(c.db, c.client).map(({ id, iban, vatId, text, direction, account, taxKey, bookingText, groupId, active, ...r }) => ({
      id, iban, vatId, text, direction, account, taxKey, bookingText, groupId, active: Boolean(active), accountName: meant(c.db, c.client, account)?.name ?? null,
      group: groupId === null ? null : (groups.get(groupId) ?? null), mayChange: (c.user.siteId === null || r.siteId === c.user.siteId) && mayTouch(c, { ...r, groupId }),
    }))
  }),
  /** Groups of clients a rule can hold for. */
  firmRuleGroups: client('bank:write', {}, (c) => (forStaff(c), groupsOf(c))),
  /** What the master data know about the owner of an account. */
  firmRuleDraft: client('bank:read', { iban: short(42) }, (c, i) => {
    const iban = i.iban ? cleanIban(i.iban) : null
    return { iban, vatId: (iban && c.db.value<string>("SELECT vatId FROM partners WHERE clientId = ? AND kind = 'supplier' AND REPLACE(iban, ' ', '') = ? AND vatId IS NOT NULL", [c.clientId, iban])) || null }
  }),
  saveFirmRule: client(
    'bank:write',
    { id: zId.optional(), iban: short(42), vatId: short(20), text: short(60), direction: z.enum(['in', 'out']).nullable().default(null), account: z.string().regex(/^\d{4,9}$/, 'Gegenkonto fehlt'), taxKey: short(4), bookingText: short(60), groupId: zId.nullable().default(null), active: z.boolean().default(true) },
    (c, { id, ...i }) => {
      forStaff(c)
      const before = id ? load(c, id) : null
      const row = { iban: i.iban ? cleanIban(i.iban) : null, vatId: i.vatId ? cleanVatId(i.vatId) : null, text: i.text || null, direction: i.direction, account: shared(c, i.account), taxKey: i.taxKey || null, bookingText: i.bookingText || null, groupId: i.groupId, active: i.active }
      if (!row.iban && !row.vatId && !row.text) throw new AppError('Die Regel braucht eine IBAN, eine USt-IdNr. oder einen Text, an dem sie den Umsatz erkennt.', 'iban')
      if (row.iban && !isIban(row.iban)) throw new AppError('Die IBAN stimmt nicht. Bitte die Ziffern vergleichen.', 'iban')
      if (row.iban && c.db.value('SELECT 1 FROM bankAccounts WHERE clientId = ? AND iban = ?', [c.clientId, row.iban])) throw new AppError('Das ist ein eigenes Konto des Mandanten.', 'iban')
      if (row.vatId && !isVatId(row.vatId)) throw new AppError('So ist keine USt-IdNr. aufgebaut.', 'vatId')
      if (row.text && plain(row.text).length < 4) throw new AppError('Der Text braucht mindestens vier Zeichen, sonst passt er auf zu vieles.', 'text')
      if (row.groupId && !groupsOf(c).some((g) => g.id === row.groupId)) throw new AppError('Diese Gruppe gibt es nicht.', 'groupId')
      const reach = { chart: c.client.chart, siteId: before ? before.siteId : c.user.siteId, groupId: row.groupId }
      if (!mayTouch(c, reach)) throw new AppError(tooFar, 'groupId', 403)
      for (const field of ['text', 'bookingText'] as const) if (row[field]) refusePrivate(c, row[field], reach, field)
      if (row.taxKey && !parseTaxKey(row.taxKey)) throw new AppError(`Den Steuerschlüssel ${row.taxKey} gibt es nicht.`, 'taxKey')
      if (before) c.db.update('bankFirmRules', before.id, row)
      const saved = before?.id ?? c.db.insert('bankFirmRules', { ...row, chart: c.client.chart, siteId: c.user.siteId, createdAt: new Date().toISOString(), createdBy: c.user.id })
      c.audit('save', 'bankFirmRule', saved, row)
      return { id: saved }
    },
  ),
  removeFirmRule: client('bank:write', { id: zId }, (c, i) => {
    forStaff(c)
    const row = load(c, i.id)
    c.db.remove('bankFirmRules', row.id)
    c.audit('delete', 'bankFirmRule', row.id, { account: row.account })
    return true
  }),
}
