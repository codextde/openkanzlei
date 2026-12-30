import { formatDate, today } from '../../../../core/dates.ts'
import type { Check } from '../../../../core/industry/types.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { claimOf } from './claims.ts'
import { sites, units, unitSheets } from './sites.ts'
import { stockRows } from './stock.ts'
import { unitTaxes } from './tax.ts'
import { auditDue, trust } from './trust.ts'

const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 3).join(', ')} und ${list.length - 3} weitere` : list.join(', '))

export function checks(db: Db, c: Client, fy: FiscalYear): Check[] {
  const day = today() > fy.end ? fy.end : today()
  const found: Check[] = []
  const add = (id: string, tone: Check['tone'], title: string, text: string, tab: string) => void found.push({ id: `dev-${id}`, tone, title, text, tab })
  const list = unitSheets(db, c, { day })
  const label = (u: (typeof list)[number]) => `${u.nr} (${u.site.split(' ')[0]})`

  const money = trust(db, c, day)
  const over = money.flatMap((s) => s.units.filter((u) => u.excess > 0))
  if (over.length) add('excess', 'bad', 'Mehr Kundengeld als erlaubt', `${formatEuro(sum(over.map((u) => u.excess)))} über den Raten nach § 3 MaBV: ${names(over.map((u) => `${u.unit}, ${u.buyer}`))}. Zahlen Sie das Geld zurück oder verwahren Sie es getrennt (§ 6 MaBV).`, 'kundengelder')
  const bare = money.filter((s) => s.missing > 0)
  if (bare.length) add('escrow', 'bad', 'Kundengeld liegt nicht auf dem Sonderkonto', `${names(bare.map((s) => `${s.site}: ${formatEuro(s.missing)}`))}.`, 'kundengelder')

  const early = list.filter((u) => !u.guaranteed && u.stages.some((s) => ['open', 'partial', 'paid', 'draft'].includes(s.bill.state) && (u.open.length || !s.reachedOn || (s.bill.date !== null && s.reachedOn > s.bill.date))))
  if (early.length) add('early', 'bad', 'Rate zu früh berechnet', `${names(early.map(label))}: Eine Voraussetzung nach § 3 MaBV fehlte bei der Rechnung.`, 'vorhaben')
  const next = list.filter((u) => u.contractOn && !u.open.length && u.final === null && u.stages.some((s) => s.reachedOn && s.bill.state === 'planned'))
  if (next.length) add('next', 'warn', 'Raten können berechnet werden', `Der Bauabschnitt ist fertig: ${names(next.map(label))}.`, 'vorhaben')
  const waiting = list.filter((u) => u.handoverOn && u.handoverOn <= day && (!u.final || ['planned', 'draft'].includes(u.final.state)))
  if (waiting.length) add('final', 'warn', 'Schlussrechnung fehlt', `${names(waiting.map(label))}: übergeben, aber noch ohne Umsatz in den Büchern.`, 'vorhaben')

  const taxes = unitTaxes(db, c).filter((t) => t.correction !== 0 && !t.entryId && t.handoverOn && t.handoverOn <= day)
  if (taxes.length) add('tax', 'bad', 'Vorsteuer nach § 15a UStG berichtigen', `${names(taxes.map((t) => `${t.unit}: ${formatEuro(t.correction)}`))}. Anders verkauft als geplant.`, 'vorsteuer')
  const wrong = unitTaxes(db, c).filter((t) => t.wrong > 0)
  if (wrong.length) add('deducted', 'bad', 'Vorsteuer trotz steuerfreiem Verkauf', `${formatEuro(sum(wrong.map((t) => t.wrong)))} abgezogen, obwohl Sie alles steuerfrei verkaufen wollen (§ 15 Abs. 2 Nr. 1 UStG). Bitte die Voranmeldung des Monats berichtigen.`, 'vorsteuer')

  if (c.profitMethod === 'bilanz') {
    const claims = fy.end < today() ? units(db, c.id).filter((u) => claimOf(db, c, u, fy).amount > 0 && !db.value('SELECT id FROM entries WHERE clientId = ? AND fiscalYearId = ? AND origin = ?', [c.id, fy.id, `dev:claim:${u.id}`])) : []
    if (claims.length) add('claim', 'bad', `Umsatz gehört noch ins Jahr ${fy.name}`, `${names(claims.map((u) => `${u.nr} ${u.name}, ${formatEuro(u.total)}`))}: übergeben, aber erst danach berechnet. Bitte die Bewertung zum Jahresende buchen (§ 252 Abs. 1 Nr. 4 HGB).`, 'bewertung')
    const loss = stockRows(db, c, fy).filter((r) => r.loss > 0)
    if (loss.length) add('loss', 'warn', 'Einheiten mit Verlust', `${names(loss.map((r) => `${r.unit} ${formatEuro(-r.loss)}`))}. Am Jahresende gehört der Verlust in die Bewertung.`, 'bewertung')
  }
  const audit = auditDue(db, c, today())
  if (audit) add('audit', 'warn', 'Prüfungsbericht nach § 16 MaBV', `Der Bericht für ${audit.year} muss bis ${formatDate(audit.until)} bei der Behörde sein.`, 'kundengelder')
  const empty = sites(db, c.id).filter((s) => !list.some((u) => u.siteId === s.id))
  if (empty.length) add('empty', 'warn', 'Bauvorhaben ohne Einheiten', `${names(empty.map((s) => `${s.nr} ${s.name}`))}. Ohne Wohnungen oder Häuser gibt es keinen Ratenplan und keine Bewertung.`, 'vorhaben')
  if (!found.length) add('fine', 'good', 'Alles in Ordnung', 'Raten, Kundengelder und Vorsteuer passen zu den Buchungen.', 'vorhaben')
  return found
}
