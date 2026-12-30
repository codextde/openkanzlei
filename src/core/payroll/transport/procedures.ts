import type { SvProcedure } from '../svRecords.ts'
import { layoutOf, needsTest } from '../svRecords.ts'
import type { XmlProcedure } from '../svXml.ts'

/** Where a file goes and what its procedure is called on the way: Gemeinsame Grundsätze Technik, Anlage 4, Anlage 13 and Anlage 17, valid from 1 January 2027. */
export const servers = {
  gkv: { name: 'GKV-Kommunikationsserver', number: '19878051', test: 'https://verarbeitung.gkv-kommunikationsserver.de/extra', live: 'https://verarbeitung.gkv-kommunikationsserver.de/extra' },
  dsrv: { name: 'Kommunikationsserver der Rentenversicherung', number: '66667777', test: 'https://agse.eservicet-drv.de/KommServer/ExtraService', live: 'https://agse.eservice-drv.de/KommServer/ExtraService' },
} as const
export type Server = keyof typeof servers

/** The two files for the audit of the pension insurance (euBP, Anlage 4 and Anlage 17). */
export type AuditProcedure = 'auditWages' | 'auditBooks'
type Procedure = SvProcedure | XmlProcedure | AuditProcedure
const codes: Record<Procedure, string> = {
  notices: 'DUA', instant: 'DUA', numberQuery: 'DSV', payerNumberQuery: 'DSV', statement: 'BNA', pensionStatement: 'BNZ', pensionNotices: 'ZAV', refund: 'AAG', benefit: 'EEL', accidentQuery: 'UVS', accidentProof: 'UVL', agency: 'ALG',
  a1: 'A1A', payData: 'ARV', sickNote: 'EAA', shortTime: 'KUG', firm: 'XBD', sva: 'SVA', clearance: 'BUB', schemeNotices: 'DUA', fundNotices: 'DUA', fund: 'UKV', schemePay: 'BEA', membership: 'AZK', children: 'APR', auditWages: 'EBE', auditBooks: 'EBF', agencyOther: 'AXL',
}
const toPension = new Set<Procedure>(['payData', 'instant', 'numberQuery', 'payerNumberQuery', 'children', 'auditWages', 'auditBooks'])
export function wayOf(procedure: Procedure, receiver: string): { code: string; server: Server } {
  const code = codes[procedure]
  const pension = toPension.has(procedure) || (procedure === 'a1' && receiver === servers.dsrv.number)
  return { code, server: pension ? 'dsrv' : 'gkv' }
}

/** Numbers the ITSG gives a program after its test. */
export interface Approval {
  product: string
  modification: string
  /** Number SOKA-BAU gives the program. */
  fund?: string | undefined
}
/** The same file with these numbers in it: at their positions, or in XML at the head of the sender's data and behind the moment of creation of each record. */
export function withApproval(text: string, { product, modification, fund }: Approval): string {
  const pair = (first: string, second: string) => `<${first}>${product}</${first}><${second}>${modification}</${second}>`
  if (text.startsWith('<')) {
    if (text.includes('<Verfahrensmerkmal>UKV<')) return text.replace('<Kommunikationsdaten>', (at) => at + pair('Prod_Id', 'Mod_Id')).replaceAll('<Datengruppe ', fund ? `<Datengruppe software="${fund}" ` : '<Datengruppe ')
    // The query for the insurer uses the long names although its id is spelled like in the other files.
    const long = /<(\w+:)?Abfrage_Mitgliedschaft_KK\b/.test(text)
    return text.replace('<Kommunikationsdaten>', (at) => at + pair('Prod_ID', 'Mod_ID'))
      .replace(/(<((?:\w+:)?)Datum_Erstellung>[^<]*<\/\2Datum_Erstellung>)(?=\s*<\2(Datensatz_I[dD]|Abrechnungsprogramm)>)/g, (at, _whole, prefix: string, next: string) => at + (next === 'Datensatz_ID' && !long ? pair(`${prefix}Prod_ID`, `${prefix}Mod_ID`) : pair(`${prefix}Produkt_Identifier`, `${prefix}Modifikations_Identifier`)))
  }
  const mark = text.slice(4, 9).trim()
  return text.split('\n').map((line) => {
    let at = 0
    for (const f of layoutOf(line.slice(0, 4), mark) ?? []) {
      if (needsTest({ field: f.name.toUpperCase() })) line = line.slice(0, at) + (/^prod/i.test(f.name) ? product : modification).padEnd(f.length).slice(0, f.length) + line.slice(at + f.length)
      at += f.length
    }
    return line
  }).join('\n')
}
