import type { Content, TableCell } from 'pdfmake/interfaces'
import { formatDate } from '../../../core/dates.ts'
import { formatCents, round, sum } from '../../../core/money.ts'
import { age, bucketLabels, type Buckets, overdueDays } from '../../../core/opos/aging.ts'
import { baseRateAt, defaultPoints } from '../../../core/opos/interest.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import type { Sheet } from '../../xlsx.ts'
import type { Partner } from '../ledger/service.ts'
import { type Kind, overview, termsOf } from './accounts.ts'
import { firstReminders, itemInterest } from './interest.ts'
import { type Item, items } from './service.ts'

export const kindNames: Record<Kind, string> = { customer: 'Debitoren', supplier: 'Kreditoren' }
export interface ListQuery {
  kind: Kind
  asOf: string
  /** items: every item. balances: one line per account. */
  form: 'items' | 'balances'
}
const titleOf = (q: ListQuery) => (q.form === 'items' ? `OPOS-Liste ${kindNames[q.kind]}` : `Saldenliste ${kindNames[q.kind]}`)
const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })

export function listPdf(db: Db, client: Client, q: ListQuery): Promise<Uint8Array> {
  const rows = overview(db, client.id, q.kind, q.asOf)
  const totals = rows.reduce<Buckets>((t, r) => t.map((v, i) => v + r.buckets[i]!) as Buckets, [0, 0, 0, 0, 0])
  const subtitle = `Offene Posten am ${formatDate(q.asOf)}`
  if (q.form === 'balances') {
    const content: Content = {
      table: {
        headerRows: 1, dontBreakRows: true, widths: [44, '*', 32, ...bucketLabels.map(() => 72), 78],
        body: [
          [th('Konto'), th('Name'), th('Posten', true), ...bucketLabels.map((l) => th(l, true)), th('Saldo', true)],
          ...rows.map((r): TableCell[] => [r.account, r.name, { text: String(r.count), alignment: 'right' }, ...r.buckets.map((b) => moneyCell(b || null)), moneyCell(r.open)]),
          [{ text: 'Summe', colSpan: 2, bold: true }, '', { text: String(sum(rows.map((r) => r.count))), alignment: 'right', bold: true }, ...totals.map((b) => moneyCell(b, { bold: true })), moneyCell(sum(rows.map((r) => r.open)), { bold: true })],
        ],
      },
      layout: plainTable,
    }
    return reportPdf(db, client, { title: titleOf(q), subtitle, content, landscape: true })
  }
  const groups = Map.groupBy(items(db, client.id, q), (i) => i.account)
  const body: TableCell[][] = [[th('Beleg'), th('Datum'), th('Fällig'), th('Tage', true), th('Text'), th('Betrag', true), th('Bezahlt', true), th('Offen', true)]]
  for (const [account, list] of groups) {
    body.push([{ text: `${account}  ${list[0]!.name}`, bold: true, colSpan: 8, margin: [0, 5, 0, 0] }, '', '', '', '', '', '', ''])
    for (const i of list) body.push([i.doc1 ?? '', formatDate(i.date), formatDate(i.dueDate), { text: i.open > 0 && i.dueDate < q.asOf ? String(overdueDays(i.dueDate, q.asOf)) : '', alignment: 'right' }, i.text ?? '', moneyCell(i.amount), moneyCell(i.paid || null), moneyCell(i.open)])
    body.push([{ text: 'Saldo', colSpan: 7, alignment: 'right', style: 'muted' }, '', '', '', '', '', '', moneyCell(sum(list.map((i) => i.open)), { bold: true })])
  }
  const all = [...groups.values()].flat()
  return reportPdf(db, client, {
    title: titleOf(q), subtitle,
    content: [
      { table: { headerRows: 1, dontBreakRows: true, widths: [62, 48, 48, 26, '*', 56, 56, 58], body }, layout: plainTable },
      { table: { widths: [110, 90], body: [...bucketLabels.map((l, i): TableCell[] => [l, moneyCell(age(all, q.asOf)[i])]), [{ text: 'Summe', bold: true }, moneyCell(sum(all.map((i) => i.open)), { bold: true })]] }, layout: plainTable, margin: [0, 16, 0, 0], unbreakable: true },
    ],
  })
}

export function listSheets(db: Db, client: Client, q: ListQuery): Sheet[] {
  const title = [`${titleOf(q)} ${client.name}`, `Stand ${formatDate(q.asOf)}`]
  if (q.form === 'balances') {
    const rows = overview(db, client.id, q.kind, q.asOf)
    return [{
      name: titleOf(q), title, columns: [{ label: 'Konto', width: 10 }, { label: 'Name', width: 36 }, { label: 'Posten', type: 'number', width: 8 }, ...bucketLabels.map((label) => ({ label, type: 'money' as const })), { label: 'Saldo', type: 'money' }],
      rows: [...rows.map((r) => [r.account, r.name, r.count, ...r.buckets, r.open]), ['Summe', '', sum(rows.map((r) => r.count)), ...bucketLabels.map((_, i) => sum(rows.map((r) => r.buckets[i]!))), sum(rows.map((r) => r.open))]], bold: [rows.length],
    }]
  }
  const list = items(db, client.id, q)
  return [{
    name: titleOf(q), title,
    columns: [{ label: 'Konto', width: 10 }, { label: 'Name', width: 32 }, { label: 'Beleg', width: 16 }, { label: 'Datum', type: 'date' }, { label: 'Fällig', type: 'date' }, { label: 'Tage überfällig', type: 'number', width: 14 }, { label: 'Text', width: 32 }, { label: 'Betrag', type: 'money' }, { label: 'Bezahlt', type: 'money' }, { label: 'Offen', type: 'money' }, { label: 'Mahnstufe', type: 'number', width: 11 }],
    rows: [...list.map((i) => [i.account, i.name, i.doc1, i.date, i.dueDate, i.open > 0 ? overdueDays(i.dueDate, q.asOf) : 0, i.text, i.amount, i.paid, i.open, i.dunningLevel]), ['Summe', '', '', null, null, null, '', sum(list.map((i) => i.amount)), sum(list.map((i) => i.paid)), sum(list.map((i) => i.open)), null]], bold: [list.length],
  }]
}

export interface HandoverLine {
  item: Item
  partner: Partner
  consumer: boolean
  interest: number
  interestFrom: string | null
  lastLetter: string | null
}

/** Everything a lawyer or collection agency needs for each claim. */
export function handover(db: Db, client: Client, ids: number[], asOf: string): HandoverLine[] {
  const reminders = firstReminders(db, client.id, asOf)
  const partners = new Map(db.all<Partner>('SELECT * FROM partners WHERE clientId = ?', [client.id]).map((p) => [p.account, p]))
  return items(db, client.id, { kind: 'customer', asOf }).filter((i) => ids.includes(i.id) && i.open > 0).map((item) => {
    const partner = partners.get(item.account)!
    const { consumer } = termsOf(db, partner)
    const interest = itemInterest(db, client, item, consumer, reminders.get(item.id) ?? null, asOf)
    const lastLetter = db.value<string>('SELECT MAX(r.date) FROM opDunningLines l JOIN opDunningLetters t ON t.id = l.letterId JOIN opDunningRuns r ON r.id = t.runId WHERE l.itemId = ? AND r.cancelledAt IS NULL', [item.id])
    return { item, partner, consumer, interest: interest.total, interestFrom: interest.total ? interest.from : null, lastLetter }
  })
}

const csvCell = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@\t])/, "'$1")}"`

export function handoverCsv(lines: HandoverLine[], asOf: string): string {
  const header = ['Debitor', 'Name', 'Ansprechpartner', 'Straße', 'PLZ', 'Ort', 'Land', 'E-Mail', 'Telefon', 'USt-IdNr.', 'Verbraucher', 'Rechnung', 'Rechnungsdatum', 'Fällig am', 'Text', 'Rechnungsbetrag', 'Offen', 'Mahnstufe', 'Letzte Mahnung', 'Verzug seit', 'Zinssatz heute in %', `Zinsen bis ${formatDate(asOf)}`]
  const amount = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')
  const rows = lines.map(({ item: i, partner: p, consumer, interest, interestFrom, lastLetter }) =>
    [...[p.customerNumber ?? p.account, p.name, p.contact, p.street, p.zip, p.city, p.country, p.email, p.phone, p.vatId, consumer ? 'ja' : 'nein', i.doc1, formatDate(i.date), formatDate(i.dueDate), i.text].map(csvCell), amount(i.amount), amount(i.open), i.dunningLevel, csvCell(formatDate(lastLetter)), csvCell(formatDate(interestFrom)), String(round(baseRateAt(asOf) + defaultPoints(consumer), 2)).replace('.', ','), amount(interest)].join(';'),
  )
  return `\ufeff${[header.map(csvCell).join(';'), ...rows].join('\r\n')}\r\n`
}

export function handoverPdf(db: Db, client: Client, lines: HandoverLine[], asOf: string): Promise<Uint8Array> {
  const groups = [...Map.groupBy(lines, (l) => l.partner.account).values()]
  return reportPdf(db, client, {
    title: 'Übergabe an Inkasso oder Rechtsanwalt', subtitle: `${lines.length} ${lines.length === 1 ? 'Forderung' : 'Forderungen'}, Stand ${formatDate(asOf)}`,
    content: [
      { text: [`Gläubiger: ${[client.name, client.street, [client.zip, client.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}`, client.contact ? `\nAnsprechpartner: ${[client.contact, client.phone, client.email].filter(Boolean).join(', ')}` : '', client.iban ? `\nBankverbindung: ${client.iban}` : ''], margin: [0, 0, 0, 10] },
      ...groups.map((group): Content => {
        const p = group[0]!.partner
        return {
          unbreakable: group.length < 12, margin: [0, 0, 0, 14],
          stack: [
            { text: p.name, style: 'h2' },
            { text: [[p.contact, p.street, [p.zip, p.city].filter(Boolean).join(' '), p.country === 'DE' ? '' : p.country].filter(Boolean).join(', '), `\n${[p.email, p.phone, p.vatId && `USt-IdNr. ${p.vatId}`, group[0]!.consumer ? 'Verbraucher' : 'Unternehmen'].filter(Boolean).join('  ·  ')}`], style: 'muted', margin: [0, 0, 0, 5] },
            {
              table: {
                headerRows: 1, widths: ['*', 48, 48, 62, 54, 54, 48, 44],
                body: [
                  [th('Rechnung'), th('Datum'), th('Fällig'), th('Mahnung (Stufe)'), th('Betrag', true), th('Offen', true), th('Verzug seit'), th('Zinsen', true)],
                  ...group.map(({ item: i, interest, interestFrom, lastLetter }): TableCell[] => [i.doc1 ?? i.text ?? '', formatDate(i.date), formatDate(i.dueDate), lastLetter ? `${formatDate(lastLetter)} (${i.dunningLevel})` : 'keine', moneyCell(i.amount), moneyCell(i.open), formatDate(interestFrom), moneyCell(interest || null)]),
                  [{ text: 'Summe', bold: true, colSpan: 5 }, '', '', '', '', moneyCell(sum(group.map((l) => l.item.open)), { bold: true }), '', moneyCell(sum(group.map((l) => l.interest)), { bold: true })],
                ],
              },
              layout: plainTable,
            },
          ],
        }
      }),
      { text: `Gesamt offen: ${formatCents(sum(lines.map((l) => l.item.open)))} €, Zinsen: ${formatCents(sum(lines.map((l) => l.interest)))} €`, bold: true },
    ],
  })
}
