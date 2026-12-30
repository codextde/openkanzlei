import { escapeXml } from '../../../core/xml.ts'

export interface DemoLine {
  date: string
  amount: number
  name?: string
  iban?: string
  text?: string
  type?: string
  /** Geschäftsvorfallcode. */
  code?: string
  endToEndId?: string
  batchId?: string
  /** Sent in another currency. */
  fx?: { currency: string; amount: number }
  /** Reason code of a payment that came back. */
  returned?: string
  /** Charge of the bank inside the amount of a returned debit. */
  fee?: number
}
export interface DemoStatement {
  iban: string
  bic?: string | null
  owner: string
  currency?: string
  number: number
  from: string
  to: string
  opening: number
  lines: DemoLine[]
}

const t = (tag: string, text: string | undefined | null) => (text ? `<${tag}>${escapeXml(text)}</${tag}>` : '')
const amount = (cents: number, currency: string) => `<Amt Ccy="${currency}">${(Math.abs(cents) / 100).toFixed(2)}</Amt>`
const balance = (code: string, money: string, date: string) => `<Bal><Tp><CdOrPrtry><Cd>${code}</Cd></CdOrPrtry></Tp>${money}<Dt><Dt>${date}</Dt></Dt></Bal>`

/** camt.053.001.08 as a bank writes it; for the demo and for tests. */
export function camtStatement(s: DemoStatement): string {
  const currency = s.currency ?? 'EUR'
  const money = (cents: number) => `${amount(cents, currency)}<CdtDbtInd>${cents < 0 ? 'DBIT' : 'CRDT'}</CdtDbtInd>`
  const entries = s.lines.map((l, i) => {
    const incoming = l.amount > 0
    // A returned debit keeps its roles: the customer is still the debtor.
    const other = incoming || l.returned ? 'Dbtr' : 'Cdtr'
    const sent = l.fx ?? (l.fee ? { currency, amount: Math.abs(l.amount) - l.fee } : null)
    const parties = l.name || l.iban ? `<RltdPties>${l.name ? `<${other}><Pty>${t('Nm', l.name)}</Pty></${other}>` : ''}${l.iban ? `<${other}Acct><Id>${t('IBAN', l.iban)}</Id></${other}Acct>` : ''}</RltdPties>` : ''
    const batch = l.batchId ? `<Btch>${t('PmtInfId', l.batchId)}</Btch>` : ''
    return (
      `<Ntry>${money(l.amount)}<Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>${l.date}</Dt></BookgDt><ValDt><Dt>${l.date}</Dt></ValDt><AcctSvcrRef>${s.to.replaceAll('-', '')}${String(i + 1).padStart(6, '0')}</AcctSvcrRef>` +
      `<BkTxCd><Prtry><Cd>${l.returned ? 'NRTI+109' : `NTRF+${l.code ?? (incoming ? '166' : '116')}`}+9310</Cd><Issr>DK</Issr></Prtry></BkTxCd>` +
      `<NtryDtls>${batch}<TxDtls><Refs>${t('EndToEndId', l.endToEndId ?? 'NOTPROVIDED')}</Refs>${sent ? `<AmtDtls><InstdAmt>${amount(sent.amount, sent.currency)}</InstdAmt><TxAmt>${amount(l.amount, currency)}</TxAmt></AmtDtls>` : ''}${parties}${l.text ? `<RmtInf>${t('Ustrd', l.text)}</RmtInf>` : ''}${l.returned ? `<RtrInf><Rsn><Cd>${l.returned}</Cd></Rsn></RtrInf>` : ''}</TxDtls></NtryDtls>${t('AddtlNtryInf', l.type ?? (incoming ? 'Überweisungsgutschrift' : 'Überweisungsauftrag'))}</Ntry>`
    )
  })
  const closing = s.lines.reduce((n, l) => n + l.amount, s.opening)
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><GrpHdr><MsgId>${s.to}-${s.number}</MsgId><CreDtTm>${s.to}T20:00:00+01:00</CreDtTm></GrpHdr>` +
    `<Stmt><Id>${s.number}</Id><ElctrncSeqNb>${s.number}</ElctrncSeqNb><LglSeqNb>${s.number}</LglSeqNb><CreDtTm>${s.to}T20:00:00+01:00</CreDtTm><FrToDt><FrDtTm>${s.from}T00:00:00+01:00</FrDtTm><ToDtTm>${s.to}T23:59:59+01:00</ToDtTm></FrToDt>` +
    `<Acct><Id>${t('IBAN', s.iban)}</Id><Ccy>${currency}</Ccy><Ownr>${t('Nm', s.owner)}</Ownr>${s.bic ? `<Svcr><FinInstnId>${t('BICFI', s.bic)}</FinInstnId></Svcr>` : ''}</Acct>${balance('OPBD', money(s.opening), s.from)}${balance('CLBD', money(closing), s.to)}${entries.join('')}</Stmt></BkToCstmrStmt></Document>`
  )
}
