import { XMLParser } from 'fast-xml-parser'
import { localDay } from '../dates.ts'
import { round } from '../money.ts'
import { type Part, reference, type Statement, StatementError, type StatementLine } from './statement.ts'

type Node = { [key: string]: any }

const lists = new Set(['Stmt', 'Rpt', 'Ntfctn', 'Bal', 'Ntry', 'NtryDtls', 'TxDtls', 'Ustrd', 'Strd', 'Rcrd'])
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false, trimValues: true, isArray: (name) => lists.has(name) })

const text = (node: any): string | null => {
  const value = node !== null && typeof node === 'object' ? node['#text'] : node
  return value === undefined || value === null || value === '' ? null : String(value)
}
const cents = (node: any): number => {
  const value = text(node)
  if (value === null || !/^\d+(\.\d+)?$/.test(value)) throw new StatementError('In der Datei steht ein Betrag, der sich nicht lesen lässt.')
  return round(Number(value) * 100)
}
const day = (node: Node | undefined): string | null => localDay(text(node?.Dt) ?? text(node?.DtTm)) ?? null
const sign = (node: Node) => (text(node.CdtDbtInd) === 'DBIT' ? -1 : 1)
const signed = (node: Node) => sign(node) * cents(node.Amt)
/** Version 02 puts the name into the party, version 08 one level deeper. */
const party = (node: Node | undefined): Node | undefined => node?.Pty ?? node
const ibanOf = (account: Node | undefined): string | null => text(account?.Id?.IBAN)?.replace(/\s/g, '') ?? null
const bicOf = (agent: Node | undefined): string | null => text(agent?.FinInstnId?.BICFI) ?? text(agent?.FinInstnId?.BIC)
const nodes = (value: any): Node[] => (Array.isArray(value) ? value.filter((v) => typeof v === 'object') : [])

interface Details extends Part {
  bic: string | null
  mandateRef: string | null
  creditorId: string | null
  batchId: string | null
  fee: number
  returned: boolean
  reason: string | null
  fxCurrency: string | null
  fxAmount: number | null
}

/** The amount in the currency of the order, when the account has another one. */
function original(node: Node | undefined, currency: string): Pick<Details, 'fxCurrency' | 'fxAmount'> {
  const hit = [node?.InstdAmt?.Amt, node?.TxAmt?.Amt, node?.CntrValAmt?.Amt].find((a) => a?.['@Ccy'] && a['@Ccy'] !== currency)
  return hit ? { fxCurrency: hit['@Ccy'], fxAmount: cents(hit) } : { fxCurrency: null, fxAmount: null }
}

function details(tx: Node, incoming: boolean, own: string | null, fallback: number, currency: string): Details {
  const { RltdPties: parties, RltdAgts: agents, Refs: refs, RmtInf: remittance } = tx
  const sides = [
    { who: party(parties?.Dbtr), last: party(parties?.UltmtDbtr), account: parties?.DbtrAcct, agent: agents?.DbtrAgt },
    { who: party(parties?.Cdtr), last: party(parties?.UltmtCdtr), account: parties?.CdtrAcct, agent: agents?.CdtrAgt },
  ]
  if (!incoming) sides.reverse()
  const returned = Boolean(tx.RtrInf)
  const usable = (s: (typeof sides)[number]) => (text(s.who?.Nm) !== null || ibanOf(s.account) !== null) && (own === null || ibanOf(s.account) !== own)
  // A returned debit names us as the creditor although the money leaves; the other one is meant.
  const other = returned && ibanOf(sides[0]!.account) === null && usable(sides[1]!) ? sides[1]! : (sides.find(usable) ?? sides[0]!)
  const structured = nodes(remittance?.Strd).map((s) => text(s.CdtrRefInf?.Ref) ?? text(s.RfrdDocInf?.Nb)).filter(Boolean)
  const lines = [...(remittance?.Ustrd ?? []).map(text), ...structured].filter(Boolean)
  const amount = tx.Amt ?? tx.AmtDtls?.TxAmt?.Amt
  const gross = amount === undefined ? fallback : cents(amount)
  const instructed = tx.AmtDtls?.InstdAmt?.Amt
  const fx = original(tx.AmtDtls, currency)
  const creditor = parties?.Cdtr && party(parties.Cdtr)
  return {
    amount: gross,
    name: text(other.who?.Nm) ?? text(other.last?.Nm),
    iban: ibanOf(other.account),
    bic: bicOf(other.agent),
    text: lines.join(' '),
    endToEndId: reference(text(refs?.EndToEndId)),
    mandateRef: reference(text(refs?.MndtId)),
    creditorId: incoming ? null : text(creditor?.Id?.PrvtId?.Othr?.Id) ?? text(creditor?.Id?.OrgId?.Othr?.Id),
    batchId: null,
    fee: returned && !incoming && instructed !== undefined && !fx.fxCurrency ? Math.max(0, gross - cents(instructed)) : 0,
    returned,
    reason: text(tx.RtrInf?.Rsn?.Cd) ?? text(tx.RtrInf?.Rsn?.Prtry),
    ...fx,
  }
}

/** The DK writes "NTRF+166" or "NRTI+109++906"; the three digits are the Geschäftsvorfallcode. */
const codeOf = (entry: Node) => text(entry.BkTxCd?.Prtry?.Cd)?.match(/(?:^|\+)(\d{3})(?:\+|$)/)?.[1] ?? null

function line(entry: Node, own: string | null, account: string | null): StatementLine | null {
  const status = text(entry.Sts?.Cd) ?? text(entry.Sts)
  if (status === 'PDNG' || status === 'INFO') return null
  const amount = signed(entry)
  const incoming = amount > 0
  const groups = nodes(entry.NtryDtls)
  const currency = account ?? text(entry.Amt?.['@Ccy']) ?? 'EUR'
  const all = groups.flatMap((g) => nodes(g.TxDtls)).map((tx) => details(tx, incoming, own, Math.abs(amount), currency))
  const batch = groups.map((g) => text(g.Btch?.PmtInfId) ?? text(g.Btch?.MsgId)).find(Boolean) ?? null
  const single = all.length === 1 ? all[0]! : null
  const date = day(entry.BookgDt) ?? day(entry.ValDt)
  if (!date) throw new StatementError('Bei einem Umsatz fehlt das Buchungsdatum.')
  const more = text(entry.AddtlNtryInf)
  const fx = single?.fxCurrency ? single : original(entry.AmtDtls, currency)
  const parts = all.length > 1 && all.reduce((n, d) => n + d.amount, 0) === Math.abs(amount) ? all : []
  return {
    date,
    valueDate: day(entry.ValDt) ?? date,
    amount,
    name: single?.name ?? null,
    iban: single?.iban ?? null,
    bic: single?.bic ?? null,
    text: single?.text || (parts.length ? `Sammler mit ${parts.length} Zahlungen` : (more ?? '')),
    type: more,
    code: codeOf(entry),
    endToEndId: single?.endToEndId ?? null,
    mandateRef: single?.mandateRef ?? null,
    creditorId: single?.creditorId ?? null,
    bankRef: reference(text(entry.AcctSvcrRef)),
    batchId: batch,
    fee: single?.fee ?? 0,
    returned: all.some((d) => d.returned),
    reason: all.find((d) => d.reason)?.reason ?? null,
    fxCurrency: fx.fxCurrency,
    fxAmount: fx.fxAmount,
    parts: parts.map((d) => ({ amount: incoming ? d.amount : -d.amount, name: d.name, iban: d.iban, text: d.text, endToEndId: d.endToEndId })),
  }
}

/** Reads camt.052, .053 and .054 in every version the banks send. One file can hold several accounts and days. */
export function parseCamt(xml: string): Statement[] {
  let root: Node
  try {
    root = parser.parse(xml.replace(/^\uFEFF/, '')) as Node
  } catch {
    throw new StatementError('Die XML-Datei ist beschädigt.')
  }
  const document = root.Document ?? root
  const kinds = [
    ['camt.053', document.BkToCstmrStmt?.Stmt],
    ['camt.052', document.BkToCstmrAcctRpt?.Rpt],
    ['camt.054', document.BkToCstmrDbtCdtNtfctn?.Ntfctn],
  ] as const
  const found = kinds.find(([, list]) => list)
  if (!found) throw new StatementError('Das ist kein Kontoauszug im CAMT-Format.')
  const [format, list] = found
  return nodes(list).map((stmt) => {
    const iban = ibanOf(stmt.Acct)
    const balance = (...codes: string[]) => {
      const hit = codes.map((c) => nodes(stmt.Bal).find((b) => text(b.Tp?.CdOrPrtry?.Cd) === c)).find(Boolean)
      return hit ? { amount: signed(hit), date: day(hit.Dt) } : null
    }
    const opening = balance('OPBD', 'PRCD')
    const closing = balance('CLBD')
    const entries = nodes(stmt.Ntry)
    const lines = entries.map((e) => line(e, iban, text(stmt.Acct?.Ccy))).filter((l): l is StatementLine => l !== null)
    const dates = lines.map((l) => l.date).sort()
    return {
      format,
      iban,
      bic: bicOf(stmt.Acct?.Svcr),
      account: iban ? null : text(stmt.Acct?.Id?.Othr?.Id),
      currency: text(stmt.Acct?.Ccy) ?? text(entries[0]?.Amt?.['@Ccy']) ?? 'EUR',
      number: text(stmt.LglSeqNb) ?? text(stmt.ElctrncSeqNb),
      from: day({ Dt: stmt.FrToDt?.FrDtTm }) ?? dates[0] ?? closing?.date ?? null,
      to: closing?.date ?? day({ Dt: stmt.FrToDt?.ToDtTm }) ?? dates.at(-1) ?? null,
      opening: opening?.amount ?? null,
      closing: closing?.amount ?? null,
      lines,
      pending: entries.length - lines.length,
    }
  })
}
