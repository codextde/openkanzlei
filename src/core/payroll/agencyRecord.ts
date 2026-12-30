import { splitStreet } from '../bank/sepa.ts'
import type { EmployeeRecord } from './record.ts'
import type { DataRecord, FieldValues } from './recordFormat.ts'
import { type Firm, homeBlock, nameBlock, type SvFrame } from './svBuild.ts'
import { nameLines, recordVersions, stamp } from './svRecords.ts'

/** Betriebsnummer of the Bundesagentur in the BEA procedure. */
export const agencyReceiver = '76665732'
export interface AgencySource {
  kind: 'DSAB' | 'DSNE'
  id: string
  record: EmployeeRecord
  number: number
  /** Blocks and AVBEG from requestAgency.ts. */
  blocks: FieldValues
  contact: { name: string; phone: string; email: string }
  firm: Firm
}
/** Arbeitsbescheinigung or Nebeneinkommensbescheinigung. */
export function agencyRecord(x: SvFrame, s: AgencySource): DataRecord {
  const { street, number } = splitStreet(s.firm.street ?? '')
  const [name1ag, name2ag, name3ag] = nameLines(s.firm.name)
  return { name: s.kind, values: {
    vernr: recordVersions[s.kind], vf: 'ALG', absn: x.sender, ed: stamp(x.created), vsnr: s.record.svNumber, bbnrvu: x.company, azvu: String(s.number), bbnras: x.sender === x.company ? null : x.sender, dsid: s.id, ...s.blocks,
    DBNA: [nameBlock(s.record)], DBAN: [homeBlock(s.record)],
    DBAG: [{ name1ag, name2ag, name3ag, agldkz: 'D', agplz: s.firm.zip, agort: s.firm.city, agstr: street, aghausnr: number, agape: s.contact.name, agtele: s.contact.phone, agemaile: s.contact.email }],
  } }
}
