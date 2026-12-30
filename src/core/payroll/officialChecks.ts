import type { Finding } from './checks.ts'
import type { EmployeeRecord } from './record.ts'

export const isOfficialTable = (id: string | undefined): boolean => Boolean(id?.startsWith('beamte-'))

/** What does not fit in the record of a civil servant. */
export function officialFindings(e: EmployeeRecord): Finding[] {
  const list: Finding[] = []
  const hint = (field: Finding['field'], text: string) => void list.push({ level: 'hint', field, text })
  if (e.kind !== 'official') {
    if (isOfficialTable(e.tariff?.table)) list.push({ level: 'stop', field: 'kind', text: 'Die Besoldungstabellen gelten nur für Beamte. Bitte die Art der Beschäftigung prüfen.' })
    return list
  }
  if (e.personGroup) list.push({ level: 'stop', field: 'personGroup', text: 'Beamte sind versicherungsfrei. Bitte die Personengruppe leer lassen.' })
  if (!e.official) hint('official', 'Laufbahn und Familie des Beamten fehlen. Ohne sie rechnet das Programm keine Zuschläge.')
  if (e.official?.health === 'voluntary') {
    if (!e.insurer) hint('insurer', 'Die Krankenkasse fehlt. Die Lohnsteuer rechnet mit dem durchschnittlichen Zusatzbeitrag.')
  } else if (!e.privateHealth) hint('privateHealth', 'Die Beiträge zur privaten Kranken- und Pflegeversicherung fehlen. Ohne sie fällt die Lohnsteuer höher aus (§ 39b Abs. 2 Satz 5 Nr. 3 EStG).')
  if (e.tariff && !isOfficialTable(e.tariff.table) && !e.tariff.table.startsWith('own:')) hint('tariff', 'Diese Tabelle gehört zu einem Tarifvertrag, nicht zu einem Besoldungsgesetz.')
  return list
}
