import { type ProofSource, proofQuery, proofRecord } from '../../../core/payroll/payProof.ts'
import type { SvFrame } from '../../../core/payroll/svBuild.ts'
import { proofReceiver } from '../../../core/payroll/svRulesProof.ts'
import { formatDate } from '../../../core/dates.ts'
import data from '../../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { accidentProof } from './accidentProof.ts'
import { lastLocked } from './run.ts'
import { employees } from './service.ts'
import { payrollSettings, svFileSettings } from './settings.ts'
import type { SvItem } from './svFiles.ts'

/** In December the query for the classes of the year, in January and February the pay proof of the year before (due on 16 February). */
export function proofItems(db: Db, client: Client, month: string, x: SvFrame, id: (kind: string, year: number) => string): SvItem[] {
  const over = /-0[12]$/.test(month)
  if (!over && !month.endsWith('-12')) return []
  const year = Number(month.slice(0, 4)) - (over ? 1 : 0)
  const { accident } = svFileSettings(client)
  // The agricultural insurance has no part in this procedure (Anlage 8).
  if (data.accidentFarm.includes(accident.office)) return []
  const proof = accidentProof(db, client, year)
  if (!proof.people.length) return []
  const { pin } = payrollSettings(client).bg
  const base: Omit<ProofSource, 'id'> = { year, accident: { office: accident.office, firm: accident.firm, pin }, process: id('process', year) }
  const gaps = [!accident.office && 'Betriebsnummer der Unfallversicherung', !accident.firm && 'Unternehmensnummer', !pin && 'PIN für den Lohnnachweis (Lohneinstellungen)'].filter((g) => typeof g === 'string')
  const item = { receiver: proofReceiver, who: client.name }
  const asked = id('query', year)
  const written = db.value<number>("SELECT COUNT(*) FROM payFiles WHERE clientId = ? AND procedure = 'accidentQuery' AND content LIKE ?", [client.id, `%${asked}%`])
  const items: SvItem[] = []
  if (!over || !written) items.push({ ...item, id: asked, about: { what: 'accident', key: 'query', month: String(year) }, procedure: 'accidentQuery', title: `Stammdaten für ${year}`, gaps, record: proofQuery(x, { ...base, id: asked }) })
  const paid = (lastLocked(db, client.id) ?? '') >= `${year}-12` || !employees(db, client.id, { date: `${year}-12-31` }).length
  if (!over || !paid) return items
  const own = id('proof', year)
  const nobody = proof.people.filter((p) => !p.nr).map((p) => `Gefahrtarifstelle von ${p.name}`)
  const people = proof.people.length
  return [...items, {
    ...item, id: own, about: { what: 'accident', key: 'proof', month: String(year) }, procedure: 'accidentProof', title: `Lohnnachweis ${year}, ${formatDate(proof.from)} bis ${formatDate(proof.to)}`,
    gaps: [...gaps, ...nobody, ...(proof.needsCap ? [`Höchstjahresarbeitsverdienst ${year}`] : [])], record: proofRecord(x, { ...base, id: own, from: proof.from, to: proof.to, people, rows: proof.rows }),
  }]
}
