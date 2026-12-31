import type { Content, TableCell } from 'pdfmake/interfaces'
import { addDays } from '../../../core/dates.ts'
import { formatIban } from '../../../core/checks.ts'
import { buildCii } from '../../../core/einvoice/cii.ts'
import { embedZugferd } from '../../../core/einvoice/pdfa.ts'
import { foreignRate, isBill, salesKinds } from '../../../core/einvoice/sales.ts'
import { unitShort } from '../../../core/einvoice/units.ts'
import { cleanIban } from '../../../core/einvoice/ids.ts'
import { percentOf } from '../../../core/money.ts'
import { type Db, json } from '../../db.ts'
import type { Client } from '../../module.ts'
import { ink, renderPdf } from '../../pdf.ts'
import { readBytes } from '../files/service.ts'
import { getPartner, sellerOf, type SalesDoc, statements, titleOf, toEuro, toInvoice, totalsOf } from './docs.ts'
import { amountText, dateText, labels, money, numberText, priceText } from './labels.ts'
import { fill, type InvoicingSettings, textFor } from './settings.ts'
import { sheetPages, sheetPdf, workOnDoc } from './timeSheet.ts'

const mm = 72 / 25.4
const side = { left: 25 * mm, right: 20 * mm }
const noLines = { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 1, paddingBottom: () => 1 }

/** Columns below the page: own text, or what the law and customers want to see. */
function footer(client: Client, s: InvoicingSettings, language: 'de' | 'en'): string[] {
  if (s.footer.some((f) => f.trim())) return s.footer.filter((f) => f.trim())
  const t = labels[language]
  return [
    [client.name, client.street, [client.zip, client.city].filter(Boolean).join(' ')],
    [client.phone, client.email, client.registerNumber && `${client.registerCourt ? `${t.register} ${client.registerCourt}, ` : ''}${client.registerNumber.replace(' ', '\u00a0')}`],
    [client.iban && `${t.bank}: ${client.bankName ?? ''}`, client.iban && formatIban(client.iban), client.bic],
    [client.taxNumber && `${t.taxNumber} ${client.taxNumber}`, client.vatId && `USt-IdNr. ${client.vatId}`],
  ].map((c) => c.filter(Boolean).join('\n')).filter(Boolean)
}

/** GiroCode after the EPC guideline 069-12. */
export function giroCode(o: { name: string; iban: string; bic?: string | null; cents: number; text: string }): string {
  return ['BCD', '002', '1', 'SCT', o.bic ?? '', o.name.slice(0, 70), cleanIban(o.iban), `EUR${(o.cents / 100).toFixed(2)}`, '', '', o.text.slice(0, 140)].join('\n')
}

export interface RenderOptions {
  number: string | null
  settings: InvoicingSettings
  draft?: boolean
}

export async function salesPdf(db: Db, client: Client, doc: SalesDoc, o: RenderOptions): Promise<Uint8Array> {
  const { settings: s } = o
  const lang = doc.language
  const t = labels[lang]
  const from = sellerOf(client)
  const totals = totalsOf(doc)
  const source = doc.sourceId ? db.one<{ number: string | null; date: string }>('SELECT number, date FROM salesDocs WHERE id = ? AND clientId = ?', [doc.sourceId, client.id]) : null
  const partner = doc.partnerId ? getPartner(db, client.id, doc.partnerId) : null
  const number = o.number ?? t.draft
  const title = `${titleOf(doc)} ${number}`
  const day = (iso: string) => dateText(iso, lang)
  const cash = (cents: number) => money(cents, lang, doc.currency)
  const deliverTo = doc.kind === 'delivery' && doc.partnerId ? json<{ name?: string; street?: string; zip?: string; city?: string }>(db.value<string>('SELECT delivery FROM salesCustomers WHERE partnerId = ?', [doc.partnerId]), {}) : {}
  const values = { Nummer: number, Datum: day(doc.date), Bezug: source?.number ? `${source.number} ${t.of} ${day(source.date)}` : '', Firma: client.name, Kunde: doc.buyer.name, Betrag: cash(totals.due), Faellig: doc.dueDate ? day(doc.dueDate) : '' }
  const priced = doc.kind !== 'delivery'

  const facts: [string, string | null | undefined][] = [
    [t.number, number], [t.date, day(doc.date)], [doc.kind === 'purchase' ? t.supplier : t.customer, partner?.customerNumber || partner?.account],
    [t.preceding, (doc.kind === 'credit' || doc.kind === 'cancel') && source?.number ? source.number : null],
    [t.delivered, doc.deliveryDate && day(doc.deliveryDate)], [t.period, doc.periodStart && doc.periodEnd ? `${day(doc.periodStart)} – ${day(doc.periodEnd)}` : null],
    [t.valid, doc.kind === 'quote' && doc.validUntil ? day(doc.validUntil) : null], [t.due, isBill(doc.kind) && doc.dueDate && doc.kind !== 'credit' && doc.kind !== 'cancel' ? day(doc.dueDate) : null],
    [t.reference, doc.buyerReference], [t.order, doc.orderNumber], [t.contract, doc.contractNumber], [t.vatId, doc.taxCase === 'domestic' ? null : doc.buyer.vatId], [t.contact, client.contact],
  ]

  const rates = new Set(doc.lines.filter((l) => l.type === 'item').map((l) => l.rate)).size > 1 && (doc.taxCase === 'domestic' || foreignRate(doc.taxCase))
  const right = (text: string, more: object = {}): TableCell => ({ text, alignment: 'right', noWrap: true, ...more })
  const head = [t.position, ...(s.articleNumbers ? [t.article] : []), t.name, t.quantity, ...(priced ? [t.price, ...(rates ? [t.tax] : []), t.total] : [])]
  let item = 0
  const body: TableCell[][] = doc.lines.map((l) => {
    if (l.type === 'text') return [{ colSpan: head.length, stack: [{ text: l.name, bold: true }, ...(l.details ? [{ text: l.details, color: ink.muted }] : [])], margin: [0, 5, 0, 1] }, ...Array<TableCell>(head.length - 1).fill('')]
    const sums = totals.lines[item++]!
    return [
      { text: String(item), color: ink.muted }, ...(s.articleNumbers ? [{ text: l.articleNumber ?? '' }] : []),
      { stack: [{ text: l.name }, ...(l.details ? [{ text: l.details, color: ink.muted, fontSize: 8.5 }] : []), ...(l.discountPercent && priced ? [{ text: `${numberText(l.discountPercent, lang)} % ${t.discount}`, color: ink.muted, fontSize: 8.5 }] : [])] },
      right(`${numberText(l.quantity, lang)} ${lang === 'de' ? unitShort(l.unit) : l.unit === 'H87' ? 'pcs' : l.unit === 'HUR' ? 'hrs' : l.unit === 'LS' ? 'flat' : unitShort(l.unit)}`),
      ...(priced ? [right(priceText(l.unitPrice, lang)), ...(rates ? [right(`${numberText(l.rate, lang)} %`)] : []), right(amountText(sums.shown, lang))] : []),
    ]
  })
  const table: Content = {
    table: { headerRows: 1, dontBreakRows: true, widths: ['auto', ...(s.articleNumbers ? ['auto'] : []), '*', 'auto', ...(priced ? ['auto', ...(rates ? ['auto'] : []), 'auto'] : [])], body: [head.map((h, i) => ({ text: h, fontSize: 8, color: ink.muted, alignment: i > (s.articleNumbers ? 2 : 1) ? 'right' : 'left', noWrap: true })), ...body] },
    layout: { hLineWidth: (i: number, node: { table: { body: unknown[] } }) => (i === 0 ? 0 : i === 1 || i === node.table.body.length ? 0.8 : 0.4), vLineWidth: () => 0, hLineColor: (i: number) => (i === 1 ? s.color : ink.line), paddingLeft: (i: number) => (i === 0 ? 0 : 6), paddingRight: (i: number, node: { table: { body: unknown[][] } }) => (i === node.table.body[0]!.length - 1 ? 0 : 6), paddingTop: () => 4, paddingBottom: () => 4 },
    margin: [0, 8, 0, 0],
  } as Content

  const sums: [string, string, boolean?][] = []
  if (priced) {
    if (totals.adjustments.length) {
      const shown = totals.lines.reduce((n, l) => n + l.shown, 0)
      sums.push([t.subtotal, cash(shown)], [totals.adjustments[0]!.label.replace('Rabatt', lang === 'de' ? 'Rabatt' : 'Discount'), cash(totals.adjustments.reduce((n, a) => n + a.shown, 0))])
    }
    const taxed = totals.taxes.filter((x) => x.kind === 'S')
    const total = doc.kind === 'credit' ? t.credit : t.gross
    if (doc.grossPrices) {
      sums.push([total, cash(totals.gross), true])
      for (const x of taxed) sums.push([`${t.included} ${numberText(x.rate, lang)} % ${t.tax} ${t.taxOn} ${amountText(x.basis, lang)}`, cash(x.amount)])
    } else {
      if (taxed.length) sums.push([t.net, cash(totals.net)])
      for (const x of taxed) sums.push([`${numberText(x.rate, lang)} % ${t.tax}${totals.taxes.length > 1 ? ` ${t.taxOn} ${amountText(x.basis, lang)}` : ''}`, cash(x.amount)])
      sums.push([total, cash(totals.gross), true])
    }
    for (const a of doc.advances) {
      const parts = a.taxes.map((x) => `${amountText(x.basis, lang)} + ${amountText(x.amount, lang)} ${t.tax}`).join(', ')
      sums.push([`${t.less} ${a.number} ${t.of} ${day(a.date)} (${parts})`, cash(-a.gross)])
    }
    if (doc.advances.length) sums.push([t.left, cash(totals.due), true])
  }

  const closing: string[] = []
  if (doc.currency !== 'EUR' && doc.fxRate && totals.tax && isBill(doc.kind)) closing.push(fill(t.euro, { betrag: money(toEuro(totals.tax, doc.fxRate), lang), kurs: doc.fxRate.toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 5 }), waehrung: doc.currency }))
  closing.push(...statements(db, doc))
  const payable = ['invoice', 'advance', 'final'].includes(doc.kind) && totals.due > 0
  if (payable) {
    if (doc.paymentMeans === 'transfer') closing.push(doc.dueDate && doc.dueDate > doc.date ? fill(t.pay, { betrag: cash(totals.due), datum: day(doc.dueDate) }) : fill(t.payNow, { betrag: cash(totals.due) }))
    if (doc.paymentMeans === 'debit') closing.push(fill(t.debit, { betrag: cash(totals.due), datum: day(doc.dueDate ?? doc.date), iban: partner?.iban ? `${partner.iban.slice(0, 4)} … ${partner.iban.slice(-4)}` : '', mandat: partner?.mandateRef ?? '', glaeubiger: client.creditorId ?? '' }))
    if (doc.paymentMeans === 'cash' || doc.paymentMeans === 'card' || doc.paymentMeans === 'online') closing.push(t[doc.paymentMeans])
    if (doc.skontoDays && doc.skontoPercent) closing.push(fill(t.skonto, { datum: day(addDays(doc.date, doc.skontoDays)), prozent: numberText(doc.skontoPercent, lang), betrag: cash(totals.due - percentOf(totals.due, doc.skontoPercent)) }))
  }
  const intro = fill(doc.intro ?? textFor(s, doc.kind, 'intro', lang), values)
  const outro = fill(doc.closing ?? textFor(s, doc.kind, 'closing', lang), values)
  const qr = payable && s.giroCode && doc.paymentMeans === 'transfer' && client.iban && doc.currency === 'EUR'

  const logo = s.logo ? `data:${s.logo.mime};base64,${Buffer.from(readBytes(db, s.logo.sha)).toString('base64')}` : null
  const logoCell: Content = logo ? { image: logo, fit: [70 * mm, s.logoHeight * mm], alignment: s.logoPosition } : { text: '' }
  const nameCell: Content = s.showName ? { text: client.name, fontSize: 14, bold: true, color: s.color, alignment: logo && s.logoPosition === 'left' ? 'right' : 'left', margin: [0, 3, 0, 0] } : { text: '' }
  const bottom = footer(client, s, lang)
  const work = sheetWork(db, doc)

  return renderPdf({
    pageMargins: [side.left, 27 * mm, side.right, 32 * mm],
    info: { title, author: client.name },
    header: (page: number) => (page === 1 ? '' : { margin: [side.left, 14 * mm, side.right, 0], text: title, color: ink.muted }),
    footer: (page: number, pages: number) => ({
      margin: [side.left, 5 * mm, side.right, 0],
      stack: [
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 165 * mm, y2: 0, lineWidth: 0.6, lineColor: s.color }], margin: [0, 0, 0, 5] },
        { columns: bottom.map((text) => ({ text, fontSize: 7, color: ink.muted })), columnGap: 10 },
        { text: pages > 1 ? `${t.page} ${page} / ${pages}` : '', fontSize: 7, color: ink.muted, alignment: 'right', margin: [0, 3, 0, 0] },
      ],
    }),
    ...(o.draft ? { watermark: { text: t.draft, color: '#888888', opacity: 0.12, bold: true } } : {}),
    content: [
      // Not in the header: a logo higher than the page margin would silently disappear there.
      { absolutePosition: { x: side.left, y: 12 * mm }, columns: s.logoPosition === 'left' ? [logoCell, nameCell] : [nameCell, logoCell] },
      { absolutePosition: { x: side.left, y: 50 * mm }, text: [from.name, from.street, [from.zip, from.city].filter(Boolean).join(' ')].filter(Boolean).join(' · '), fontSize: 6.5, color: ink.muted },
      { absolutePosition: { x: side.left, y: 55 * mm }, stack: [doc.buyer.name, doc.buyer.contact, doc.buyer.extra, doc.buyer.street, [doc.buyer.zip, doc.buyer.city].filter(Boolean).join(' '), doc.buyer.country && doc.buyer.country !== 'DE' ? new Intl.DisplayNames(lang, { type: 'region' }).of(doc.buyer.country) : ''].filter(Boolean).map((text) => ({ text: String(text), fontSize: 10 })) },
      { absolutePosition: { x: 122 * mm, y: 50 * mm }, table: { widths: [30 * mm, 38 * mm], body: facts.filter(([, v]) => v).map(([k, v]) => [{ text: k, color: ink.muted }, { text: v! }]) }, layout: noLines },
      { text: title, bold: true, fontSize: 13, color: s.color, margin: [0, 74 * mm, 0, 6] },
      ...(intro ? [{ text: intro, margin: [0, 0, 0, 2] } as Content] : []),
      ...(deliverTo.name || deliverTo.street ? [{ text: `${t.deliverTo}: ${[deliverTo.name, deliverTo.street, [deliverTo.zip, deliverTo.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}`, margin: [0, 2, 0, 0] } as Content] : []),
      table,
      ...(sums.length ? [{ unbreakable: true, margin: [0, 6, 0, 0], columns: [{ width: '*', text: '' }, { width: doc.advances.length ? 118 * mm : 88 * mm, table: { widths: ['*', 'auto'], body: sums.map(([k, v, bold]) => [{ text: k, bold, color: bold ? ink.text : ink.muted, fontSize: bold ? 10.5 : 9 }, right(v, { bold, fontSize: bold ? 10.5 : 9 })]) }, layout: { ...noLines, paddingTop: () => 2, paddingBottom: () => 2, paddingLeft: (i: number) => (i ? 10 : 0) } }] } as Content] : []),
      { unbreakable: true, margin: [0, 12, 0, 0], columns: [
        { width: '*', stack: [...closing.map((text) => ({ text, margin: [0, 0, 0, 4] })), ...(outro ? [{ text: outro, margin: [0, 4, 0, 0] }] : [])] },
        ...(qr ? [{ width: 30 * mm, stack: [{ qr: giroCode({ name: client.name, iban: client.iban!, bic: client.bic, cents: totals.due, text: number }), fit: 26 * mm, eccLevel: 'M' }, { text: t.scan, fontSize: 6.5, color: ink.muted, margin: [0, 2, 0, 0] }], margin: [8, 0, 0, 0] }] : []),
      ] } as Content,
      ...(work ? sheetPages(work, { title: `${t.toInvoice} ${title} ${t.of} ${day(doc.date)}`, color: s.color, language: lang }) : []),
    ],
  })
}
/** What the time sheet of an invoice lists; nothing when there is none. */
function sheetWork(db: Db, doc: SalesDoc) {
  const work = doc.timeSheet && doc.kind === 'invoice' ? workOnDoc(db, doc.id) : null
  return work && work.times.length + work.expenses.length > 0 ? work : null
}

export interface Files {
  pdf: Uint8Array
  /** Only for XRechnung: the invoice itself, the PDF is its picture. */
  xml: string | null
}
export async function salesFiles(db: Db, client: Client, doc: SalesDoc, o: RenderOptions & { number: string }): Promise<Files> {
  const pdf = await salesPdf(db, client, doc, o)
  if (!isBill(doc.kind) || doc.format === 'pdf') return { pdf, xml: null }
  const work = doc.format === 'xrechnung' ? sheetWork(db, doc) : null
  const name = labels[doc.language].timeSheet
  const attachments = work ? [{ id: name, name: `${name} ${o.number}`, file: `${name}.pdf`, mime: 'application/pdf', data: Buffer.from(await sheetPdf(client, work, { title: `${labels[doc.language].toInvoice} ${titleOf(doc)} ${o.number}`, language: doc.language })).toString('base64') }] : []
  const xml = buildCii({ ...toInvoice(db, client, doc, o.number), attachments }, doc.format)
  return { pdf: embedZugferd(pdf, xml), xml: doc.format === 'xrechnung' ? xml : null }
}
export const fileName = (doc: Pick<SalesDoc, 'kind' | 'number'>): string => `${salesKinds[doc.kind].title} ${doc.number ?? 'Entwurf'}`.replace(/[\\/:*?"<>|]/g, '-')
