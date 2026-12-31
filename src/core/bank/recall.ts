import { XMLParser } from 'fast-xml-parser'
import { round } from '../money.ts'
import { el, type XmlValue, xml } from '../xml.ts'
import { addBankDays } from './target.ts'

/** recall: a debit that lies at the bank and is not due yet (camt.055). reversal: money that was collected goes back (pain.007). */
export type RecallKind = 'recall' | 'reversal'
/** Codes a German bank takes for direct debits (Anlage 3 DFÜ-Abkommen, chapters 11.2.3 and 11.3.4). */
export const recallReasons = {
  recall: { DUPL: 'Doppelt eingereicht', TECH: 'Technischer Fehler', CUST: 'Anderer Grund' },
  reversal: { AM05: 'Doppelt eingezogen', MS02: 'Anderer Grund' },
} as const
export const reasonOf = (kind: RecallKind, code: string): string | undefined => (recallReasons[kind] as Record<string, string>)[code]

/** Until the due day a debit is recalled, from then on it is collected and only a reversal helps. */
export const recallKind = (due: string, today: string): RecallKind => (due > today ? 'recall' : 'reversal')
/** SEPA Direct Debit Core Rulebook (EPC016-06), 4.3.4: five bank days after the due day. */
export const reversalUntil = (due: string) => addBankDays(due, 5)

type Node = Record<string, any>
/** One batch of a file with direct debits as it went to the bank; a recall has to repeat it exactly. */
export interface SentGroup {
  messageId: string
  groupId: string
  /** Count and sum of the whole batch, as written there. */
  count: string
  sum: string
  date: string
  creditor: { name: string; iban: string; bic: string | null; id: string }
  scheme: string
  sequence: string
  debits: { endToEndId: string; amount: string; mandate: { ref: string; date: string }; name: string; iban: string; bic: string | null }[]
}

const parser = new XMLParser({ parseTagValue: false, isArray: (name) => name === 'PmtInf' || name === 'DrctDbtTxInf' })
const bicOf = (agent: Node | undefined): string | null => agent?.FinInstnId?.BICFI ?? null

export function sentGroups(file: string): SentGroup[] {
  const doc = parser.parse(file).Document?.CstmrDrctDbtInitn as Node | undefined
  return ((doc?.PmtInf ?? []) as Node[]).map((g) => ({
    messageId: doc!.GrpHdr.MsgId, groupId: g.PmtInfId, count: g.NbOfTxs, sum: g.CtrlSum, date: g.ReqdColltnDt,
    creditor: { name: g.Cdtr.Nm, iban: g.CdtrAcct.Id.IBAN, bic: bicOf(g.CdtrAgt), id: g.CdtrSchmeId.Id.PrvtId.Othr.Id }, scheme: g.PmtTpInf.LclInstrm.Cd, sequence: g.PmtTpInf.SeqTp,
    debits: (g.DrctDbtTxInf as Node[]).map((t) => ({ endToEndId: t.PmtId.EndToEndId, amount: t.InstdAmt, mandate: { ref: t.DrctDbtTx.MndtRltdInf.MndtId, date: t.DrctDbtTx.MndtRltdInf.DtOfSgntr }, name: t.Dbtr.Nm, iban: t.DbtrAcct.Id.IBAN, bic: bicOf(t.DbtrAgt) })),
  }))
}

export interface RecallFile {
  messageId: string
  createdAt: string
  reason: string
  group: SentGroup
  /** The debits meant; all of them stand for the whole batch. */
  debits: SentGroup['debits']
}
const iban = (tag: string, number: string) => el(tag, null, el('Id', null, el('IBAN', null, number)))
const agent = (tag: string, bic: string | null) => el(tag, null, el('FinInstnId', null, bic ? el('BICFI', null, bic) : el('Othr', null, el('Id', null, 'NOTPROVIDED'))))
const euro = (tag: string, amount: string) => el(tag, { Ccy: 'EUR' }, amount)
const party = (tag: string, name: string) => el(tag, null, el('Pty', null, el('Nm', null, name)))

/** camt.055.001.05: one message for one batch. */
export function recallXml({ messageId, createdAt, reason, group, debits }: RecallFile): string {
  if (!group.creditor.bic) throw new Error('Beim Bankkonto fehlt der BIC. Ohne ihn nimmt die Bank keinen Rückruf an.')
  const why = el('CxlRsnInf', null, el('Rsn', null, el('Cd', null, reason)))
  const whole = debits.length === group.debits.length
  return xml(el('Document', { xmlns: 'urn:iso:std:iso:20022:tech:xsd:camt.055.001.05' }, el(
    'CstmrPmtCxlReq', null,
    el('Assgnmt', null, el('Id', null, messageId), party('Assgnr', group.creditor.name), el('Assgne', null, agent('Agt', group.creditor.bic)), el('CreDtTm', null, createdAt)),
    el('Undrlyg', null, el(
      'OrgnlPmtInfAndCxl', null,
      el('Case', null, el('Id', null, messageId), el('Cretr', null, el('Pty', null, el('Nm', null, group.creditor.name), el('Id', null, el('OrgId', null, el('Othr', null, el('Id', null, group.creditor.iban))))))),
      el('OrgnlPmtInfId', null, group.groupId), el('OrgnlGrpInf', null, el('OrgnlMsgId', null, group.messageId), el('OrgnlMsgNmId', null, 'pain.008.001.08')), el('NbOfTxs', null, group.count), el('CtrlSum', null, group.sum), el('PmtInfCxl', null, String(whole)),
      whole ? why : debits.map((d): XmlValue => el(
        'TxInf', null, el('OrgnlEndToEndId', null, d.endToEndId), euro('OrgnlInstdAmt', d.amount), el('OrgnlReqdColltnDt', null, group.date), why,
        el('OrgnlTxRef', null, el('MndtRltdInf', null, el('MndtId', null, d.mandate.ref)), el('Dbtr', null, el('Nm', null, d.name)), iban('DbtrAcct', d.iban)),
      )),
    )),
  )))
}

/** pain.007.001.09 (GBIC_5): every debit by itself, as the rules recommend it even for a whole batch. */
export function reversalXml({ messageId, createdAt, reason, group, debits }: RecallFile): string {
  const { creditor } = group
  const sum = debits.reduce((n, d) => n + round(Number(d.amount) * 100), 0)
  return xml(el('Document', { xmlns: 'urn:iso:std:iso:20022:tech:xsd:pain.007.001.09' }, el(
    'CstmrPmtRvsl', null,
    el('GrpHdr', null, el('MsgId', null, messageId), el('CreDtTm', null, createdAt), el('NbOfTxs', null, debits.length), el('CtrlSum', null, (sum / 100).toFixed(2)), el('InitgPty', null, el('Nm', null, creditor.name)), creditor.bic && agent('CdtrAgt', creditor.bic)),
    el('OrgnlGrpInf', null, el('OrgnlMsgId', null, group.messageId), el('OrgnlMsgNmId', null, 'pain.008.001.08')),
    el(
      'OrgnlPmtInfAndRvsl', null,
      el('RvslPmtInfId', null, `${messageId}-1`), el('OrgnlPmtInfId', null, group.groupId),
      ...debits.map((d) => el(
        'TxInf', null,
        el('OrgnlEndToEndId', null, d.endToEndId), euro('OrgnlInstdAmt', d.amount), euro('RvsdInstdAmt', d.amount), el('ChrgBr', null, 'SLEV'), el('RvslRsnInf', null, el('Rsn', null, el('Cd', null, reason))),
        el(
          'OrgnlTxRef', null,
          el('ReqdColltnDt', null, group.date), el('CdtrSchmeId', null, el('Id', null, el('PrvtId', null, el('Othr', null, el('Id', null, creditor.id), el('SchmeNm', null, el('Prtry', null, 'SEPA')))))),
          el('PmtTpInf', null, el('SvcLvl', null, el('Cd', null, 'SEPA')), el('LclInstrm', null, el('Cd', null, group.scheme)), el('SeqTp', null, group.sequence)),
          el('MndtRltdInf', null, el('MndtId', null, d.mandate.ref), el('DtOfSgntr', null, d.mandate.date)),
          party('Dbtr', d.name), iban('DbtrAcct', d.iban), agent('DbtrAgt', d.bic), agent('CdtrAgt', creditor.bic), party('Cdtr', creditor.name), iban('CdtrAcct', creditor.iban),
        ),
      )),
    ),
  )))
}
