/** The keys of the DEÜV in words, for the certificate an employee gets (§ 28a Abs. 5 SGB IV): what is reported has to be understood. */
const groups: Record<string, string> = {
  '101': 'ohne besondere Merkmale', '102': 'in Ausbildung', '103': 'in Altersteilzeit', '104': 'Hausgewerbe', '105': 'Praktikum', '106': 'beschäftigt neben dem Studium', '107': 'in einer anerkannten Werkstatt für Menschen mit Behinderungen', '108': 'im Vorruhestand', '109': 'Minijob', '110': 'kurzfristig beschäftigt',
  '111': 'in einer Einrichtung der Jugendhilfe', '112': 'mitarbeitender Familienangehöriger in der Landwirtschaft', '113': 'Nebenerwerbslandwirt', '114': 'Landwirt mit einer Beschäftigung bis 26 Wochen', '116': 'mit Ausgleichsgeld in der Landwirtschaft', '117': 'nicht berufsmäßig unständig beschäftigt', '118': 'berufsmäßig unständig beschäftigt',
  '119': 'mit voller Altersrente, frei in der Rentenversicherung', '120': 'mit voller Altersrente, rentenversichert', '121': 'in Ausbildung bis 325 € im Monat', '122': 'in Ausbildung in einer außerbetrieblichen Einrichtung', '123': 'im Freiwilligendienst', '124': 'Heimarbeit ohne Anspruch auf Lohnfortzahlung', '127': 'in einem Inklusionsbetrieb nach einer Werkstatt',
  '140': 'Seeleute', '141': 'Seeleute in Ausbildung', '142': 'Seeleute in Altersteilzeit', '144': 'Seeleute in Ausbildung bis 325 € im Monat', '149': 'Seeleute mit voller Altersrente, frei in der Rentenversicherung', '150': 'Seeleute mit voller Altersrente, rentenversichert', '190': 'nur in der Unfallversicherung',
}
export const personGroupWords = (key: string): string => (groups[key] ? `${key}, ${groups[key]}` : key)

const parts: [name: string, words: Record<string, string>][] = [
  ['Krankenversicherung', { 0: 'kein Beitrag', 1: 'allgemeiner Beitrag', 3: 'ermäßigter Beitrag', 4: 'Beitrag zur landwirtschaftlichen Krankenkasse', 5: 'Arbeitgeberbeitrag zur landwirtschaftlichen Krankenkasse', 6: 'Pauschalbeitrag für Minijobs', 9: 'freiwillig versichert, der Arbeitgeber zahlt ein' }],
  ['Rentenversicherung', { 0: 'kein Beitrag', 1: 'voller Beitrag', 3: 'nur Arbeitgeberanteil', 5: 'Pauschalbeitrag für Minijobs' }],
  ['Arbeitslosenversicherung', { 0: 'kein Beitrag', 1: 'voller Beitrag', 2: 'nur Arbeitgeberanteil' }],
  ['Pflegeversicherung', { 0: 'kein Beitrag', 1: 'voller Beitrag', 2: 'halber Beitrag' }],
]
export const contributionGroupWords = (key: string): string => `${key}: ${parts.map(([name, words], i) => `${name} ${words[key[i] ?? ''] ?? key[i]}`).join(', ')}`

const school = { 1: 'ohne Schulabschluss', 2: 'Haupt- oder Volksschulabschluss', 3: 'mittlere Reife', 4: 'Abitur oder Fachabitur', 9: 'Schulabschluss unbekannt' } as Record<string, string>
const training = { 1: 'ohne Berufsausbildung', 2: 'mit Berufsausbildung', 3: 'Meister, Techniker oder gleichwertig', 4: 'Bachelor', 5: 'Diplom, Magister, Master oder Staatsexamen', 6: 'Promotion', 9: 'Ausbildung unbekannt' } as Record<string, string>
const contract = { 1: 'Vollzeit, unbefristet', 2: 'Teilzeit, unbefristet', 3: 'Vollzeit, befristet', 4: 'Teilzeit, befristet' } as Record<string, string>
/** Occupation as a number, then school, training, whether leased out and the form of the contract. */
export function activityWords(key: string, jobTitle: string | null): string {
  const [s, t, leased, form] = key.slice(5)
  return key.length === 9 ? `${key}: Beruf ${key.slice(0, 5)}${jobTitle ? ` (${jobTitle})` : ''}, ${[school[s!], training[t!], leased === '2' ? 'Leiharbeit' : null, contract[form!]].filter(Boolean).join(', ')}` : key
}
