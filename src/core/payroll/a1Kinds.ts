import { legalForms } from './exceptionKind.ts'
import type { Answers, Question, RequestKind } from './requestKinds.ts'

/** Applications for the A1 certificate (Gemeinsame Grundsätze A1 after §§ 106 and 106a SGB IV; Verfahrensbeschreibungen 2.1 of 15 January 2026). The exception agreement has a file of its own. */

/** Area of the Regulation (EC) 883/2004 and the United Kingdom. */
export const a1Countries: Record<string, string> = Object.fromEntries(
  'AT BE BG HR CY CZ DK EE FI FR GR HU IE IT LV LT LU MT NL PL PT RO SE SI SK ES IS LI NO CH GB'.split(' ').map((c) => [c, new Intl.DisplayNames('de', { type: 'region' }).of(c)!] as const).sort((a, b) => a[1].localeCompare(b[1], 'de')),
)
const withGermany = { DE: 'Deutschland', ...a1Countries }
const sectors = ['Land- und Forstwirtschaft, Fischerei', 'Bergbau, Steine und Erden', 'Verarbeitendes Gewerbe', 'Energieversorgung', 'Wasser, Abwasser, Abfall', 'Baugewerbe', 'Groß- und Einzelhandel', 'Verkehr und Lagerei, ohne Güter auf der Straße', 'Güterbeförderung auf der Straße', 'Gastgewerbe', 'Information und Kommunikation', 'Finanzen und Versicherungen', 'Grundstücke und Wohnungen', 'Freiberuflich, wissenschaftlich, technisch', 'Sonstige wirtschaftliche Dienstleistungen', 'Überlassung von Arbeitskräften', 'Öffentliche Verwaltung', 'Erziehung und Unterricht', 'Gesundheit und Soziales', 'Kunst, Unterhaltung, Erholung', 'Sonstige Dienstleistungen', 'Private Haushalte']
const sectorOptions = Object.fromEntries(sectors.map((s, n) => [String(n + 1), s]))

const yes = (key: string, label: string, when?: Question['when']): Question => ({ key, label, type: 'yes', ...(when ? { when } : {}) })
const text = (key: string, label: string, more: Partial<Question> = {}): Question => ({ key, label, type: 'text', ...more })
const day = (key: string, label: string, more: Partial<Question> = {}): Question => ({ key, label, type: 'date', ...more })
const choice = (key: string, label: string, options: Record<string, string>, more: Partial<Question> = {}): Question => ({ key, label, type: 'choice', options, ...more })

const replaced = (a: Answers) => a.replaces === true
const fixed = (a: Answers) => a.noFixed !== true
const ashore = (a: Answers) => fixed(a) && a.onShip !== true
const abroad = (a: Answers) => a.country !== 'DE'
const agent = (a: Answers) => a.agent === true
export const rows = (a: Answers, key: string): Answers[] => (Array.isArray(a[key]) ? (a[key] as Answers[]) : [])

/** A posting to a ship names it instead of an address. */
export const ship: Question[] = [text('shipName', 'Name des Schiffs', { when: (a) => a.onShip === true }), text('imo', 'IMO-Nummer', { hint: 'IMO und sieben Ziffern', when: (a) => a.onShip === true })]
/** The number as it is sent; null when it is not one. */
export const imoNumber = (a: Answers): string | null => /^IMO\d{7}$/.exec(String(a.imo ?? '').replace(/\s/g, '').toUpperCase())?.[0] ?? null

const legalForm = choice('legalForm', 'Rechtsform', legalForms)
const sector = choice('sector', 'Wirtschaftssektor', sectorOptions)
/** The hint is prescribed for every field of this kind. */
const email = text('email', 'E-Mail des Betriebs', { hint: 'Die Eingabe von persönlichen E-Mail-Adressen ist aus datenschutzrechtlichen Gründen nicht möglich. Es dürfen nur Funktionspostfachadressen übermittelt werden.', optional: true })
const place = (nameNeeded: boolean): Question[] => [
  yes('noFixed', 'Keine feste Einsatzstelle'), text('place', 'Name der Einsatzstelle', { when: fixed, optional: !nameNeeded }), text('street', 'Straße und Hausnummer', { when: fixed, optional: true }), text('zip', 'Postleitzahl', { when: fixed }), text('city', 'Ort', { when: fixed }),
]
const places = (label: string, countries: Record<string, string>, most: number, nameNeeded = true): Question => ({ key: 'places', label, type: 'list', item: 'Einsatzort', most, questions: [choice('country', 'Land', countries), ...place(nameNeeded)] })
const letters: Question[] = [
  text('agentName', 'Bevollmächtigte Stelle', { when: agent }), text('agentStreet', 'Straße und Hausnummer der Stelle', { when: agent, optional: true }), text('agentZip', 'Postleitzahl der Stelle', { when: agent }), text('agentCity', 'Ort der Stelle', { when: agent }), text('agentFile', 'Aktenzeichen dort', { when: agent, optional: true }),
  yes('agent', 'Schriftwechsel mit einer bevollmächtigten Stelle'),
]
const last: Question[] = [day('lastFrom', 'Letzte A1-Bescheinigung von', { optional: true }), day('lastTo', 'Letzte A1-Bescheinigung bis', { when: (a) => Boolean(a.lastFrom) })]
const fundName = text('fundName', 'Name des Versorgungswerks', { hint: 'Nur bei Mitgliedern eines Versorgungswerks', optional: true })
const informed = yes('informed', 'Die Antragstellerin bzw. der Antragsteller bestätigt, dass alle im Antrag genannten weiteren Beteiligten (ggf. betreffende Person, Arbeitgeber) über die Antragstellung und die gemachten Angaben informiert sind.')
const usual = yes('usual', 'Wird die Beschäftigung im angegebenen Zeitraum voraussichtlich an mindestens einem Tag im Monat bzw. an mindestens fünf Tagen im Quartal in den genannten Mitgliedstaaten ausgeübt?')

export const statuses = { official: 'Beamter, Richter oder Soldat', employee: 'Arbeitnehmer im öffentlichen Dienst' } as const
const official = (a: Answers) => a.status === 'official'
const employee = (a: Answers) => a.status === 'employee'
/** Somebody works for a public employer, here or elsewhere. */
export const publicJob = (a: Answers): boolean => a.legalForm === '2' || rows(a, 'employers').some((e) => e.public === true)
const leave = { '1': 'Nicht beurlaubt', '2': 'Beurlaubt ohne dienstliches Interesse', '3': 'Beurlaubt in dienstlichem Interesse' }
const service = (when: (a: Answers) => boolean): Question[] => [
  choice('status', 'Dienstverhältnis', statuses, { when }), choice('leave', 'Beurlaubung', leave, { when: (a) => when(a) && official(a) }),
  yes('active', 'Während des Einsatzes besteht es uneingeschränkt fort', when), yes('insuredBefore', 'Unmittelbar davor galt deutsches Sozialversicherungsrecht', (a) => when(a) && employee(a)),
]

const more = (own: boolean): Question[] => [
  text('phone', 'Telefon'), choice('sector', 'Wirtschaftssektor', sectorOptions),
  choice('legalForm', 'Rechtsform', { '1': legalForms['1'], '3': legalForms['3'] }, { when: (a) => (!own || !abroad(a)) && a.public !== true }), text('formName', 'Bezeichnung der Rechtsform', { hint: 'Höchstens 20 Zeichen', when: (a) => abroad(a) && a.public !== true }),
  day('from', own ? 'Tätig seit' : 'Beschäftigt seit'), day('to', own ? 'Tätig bis' : 'Beschäftigt bis', { optional: true }),
]
const base = [choice('country', 'Land', withGermany), text('name', 'Name'), text('street', 'Straße und Hausnummer', { optional: true }), text('zip', 'Postleitzahl'), text('city', 'Ort')]
const where: Question = { ...places('Einsatzorte dort', withGermany, 35, false), optional: true }
const employers: Question = {
  key: 'employers', label: 'Weitere Arbeitgeber', type: 'list', item: 'Arbeitgeber', most: 19, optional: true,
  questions: [...base, text('companyNumber', 'Betriebsnummer', { when: (a) => !abroad(a) }), ...more(false), yes('public', 'Öffentlicher Arbeitgeber oder Dienstherr'), yes('mini', 'Geringfügige Beschäftigung', (a) => !abroad(a)), yes('marginal', 'Weniger als 5 % der gesamten Arbeitszeit oder des Entgelts'), where],
}
const own: Question = { key: 'own', label: 'Selbstständige Tätigkeiten', type: 'list', item: 'Tätigkeit', most: 20, optional: true, questions: [...base, ...more(true), text('role', 'Aufgabe oder Funktion', { hint: 'Zum Beispiel Inhaber oder Geschäftsführer, bei Anteilen mit ihrer Höhe' }), where] }

export const a1Kinds = {
  a1: {
    code: 'A1', title: 'A1, Entsendung', to: 'Krankenkasse, Rentenversicherung oder Versorgungswerk', period: 'range', label: 'Einsatz im Ausland', about: 'Vor jedem Einsatz in EU, EWR, Schweiz oder Vereinigtem Königreich (§ 106 SGB IV)',
    questions: [
      choice('country', 'Land', a1Countries), text('activity', 'Tätigkeit im Ausland', { hint: 'Tätigkeitsschlüssel, Stellen 1 bis 5' }), yes('noFixed', 'Keine feste Beschäftigungsstelle', (a) => a.onShip !== true), yes('onShip', 'Der Einsatz ist auf einem Schiff', (a) => a.noFixed !== true),
      text('place', 'Name der Beschäftigungsstelle', { when: ashore }), text('street', 'Straße und Hausnummer', { when: ashore, optional: true }), text('zip', 'Postleitzahl', { when: ashore }), text('city', 'Ort', { when: ashore }), ...ship,
      yes('earlier', 'In den letzten zwei Monaten schon dort im Einsatz'), day('earlierFrom', 'Früherer Einsatz von', { when: (a) => a.earlier === true }), day('earlierTo', 'Früherer Einsatz bis', { when: (a) => a.earlier === true }),
      yes('leased', 'Wird dort an ein anderes Unternehmen überlassen'), yes('replaces', 'Löst eine zuvor entsandte Person ab'), text('replacedName', 'Name der abgelösten Person', { when: replaced }), day('replacedBirth', 'Geburtsdatum der abgelösten Person', { when: replaced }),
      choice('replacedSex', 'Geschlecht der abgelösten Person', { W: 'Weiblich', M: 'Männlich', D: 'Divers', X: 'Ohne Angabe' }, { when: replaced, optional: true }),
      day('plannedFrom', 'Ihr Einsatz geplant von', { when: replaced }), day('plannedTo', 'Ihr Einsatz geplant bis', { when: replaced }), day('actualFrom', 'Ihr Einsatz tatsächlich von', { when: replaced }), day('actualTo', 'Ihr Einsatz tatsächlich bis', { when: replaced }),
      choice('reason', 'Grund der Ablösung', { '1': 'Erkrankung', '2': 'Kündigung', '3': 'Betriebsbedingter Wechsel' }, { when: replaced }), yes('insuredBefore', 'Mindestens einen Monat davor deutsches Sozialversicherungsrecht'),
      yes('bound', 'Einstellung, Vertrag, Kündigung, Aufgaben und Lohn liegen allein beim deutschen Betrieb'), yes('turnover', 'Mindestens 25 % des Umsatzes in Deutschland'), yes('staff', 'Mindestens 25 % der Beschäftigten in Deutschland'), legalForm, sector, email,
    ],
  },
  a1Official: {
    code: 'A1', title: 'A1, öffentlicher Dienst', to: 'Krankenkasse, Rentenversicherung oder Versorgungswerk', period: 'range', label: 'Einsatz im Ausland', about: 'Für Beamte und Beschäftigte öffentlicher Arbeitgeber, auch in mehreren Staaten (Art. 11 Abs. 3 Buchst. b VO (EG) Nr. 883/2004)',
    questions: [...service(() => true), places('Einsatzorte', a1Countries, 31), yes('otherWork', 'Arbeitet in dieser Zeit in einem anderen Staat auch für andere oder selbstständig'), email],
  },
  a1Several: {
    code: 'A1', title: 'A1, mehrere Staaten', to: 'GKV-Spitzenverband, DVKA', period: 'range', label: 'Antrag für die Zeit', about: 'Wer für einen Arbeitgeber gewöhnlich in mehreren Staaten arbeitet (Art. 13 VO (EG) Nr. 883/2004, § 106a SGB IV)',
    questions: [day('abroadFrom', 'Arbeitet im Ausland seit'), day('abroadTo', 'Voraussichtlich bis', { hint: 'Leer: ohne festes Ende', optional: true }), places('Einsatzorte', withGermany, 35), usual, yes('share', 'Mindestens 25 % der Arbeitszeit oder des Entgelts in Deutschland'), ...last, legalForm, sector, fundName, email, ...letters, informed],
  },
  a1Global: {
    code: 'A1', title: 'A1, mehrere Arbeitgeber', to: 'GKV-Spitzenverband, DVKA', period: 'range', label: 'Antrag für die Zeit', about: 'Wer gewöhnlich in mehreren Staaten für mehrere Arbeitgeber oder auch selbstständig arbeitet (Art. 13 VO (EG) Nr. 883/2004, § 106a SGB IV)',
    questions: [
      day('abroadFrom', 'Arbeitet für diesen Betrieb im Ausland seit', { optional: true }), day('abroadTo', 'Voraussichtlich bis', { hint: 'Leer: ohne festes Ende', optional: true }), { ...places('Einsatzorte für diesen Betrieb', withGermany, 35, false), optional: true }, employers, own,
      yes('share', 'Mindestens 25 % der gesamten Tätigkeit in Deutschland'), yes('marginal', 'Bei diesem Betrieb weniger als 5 % der gesamten Arbeitszeit oder des Entgelts'), ...service(publicJob),
      yes('benefit', 'Bezieht in dieser Zeit eine Geldleistung der sozialen Sicherheit'), choice('benefitKind', 'Geldleistung', { '1': 'Arbeitslosengeld', '2': 'Elterngeld', '3': 'Krankengeld', '4': 'Andere Leistung der sozialen Sicherheit' }, { when: (a) => a.benefit === true }),
      ...last, legalForm, sector, fundName, email, ...letters, informed,
    ],
  },
  a1Border: {
    code: 'A1', title: 'A1, Grenzgänger', to: 'Krankenkasse, Rentenversicherung oder Versorgungswerk', period: 'range', label: 'Bescheinigung für die Zeit', about: 'Wer im Ausland wohnt und nur in Deutschland arbeitet (Art. 11 Abs. 3 Buchst. a VO (EG) Nr. 883/2004), höchstens 24 Monate',
    questions: [
      text('place', 'Beschäftigungsstelle in Deutschland', { hint: 'Leer: Name und Anschrift des Betriebs', when: fixed, optional: true }), text('street', 'Straße und Hausnummer', { when: (a) => fixed(a) && Boolean(a.place), optional: true }), text('zip', 'Postleitzahl', { when: (a) => fixed(a) && Boolean(a.place) }), text('city', 'Ort', { when: (a) => fixed(a) && Boolean(a.place) }),
      yes('noFixed', 'Keine feste Beschäftigungsstelle'), yes('worksAbroad', 'Arbeitet auch im Ausland'), legalForm, email,
    ],
  },
  a1Crew: {
    code: 'A1', title: 'A1, Flug- und Kabinenbesatzung', to: 'GKV-Spitzenverband, DVKA', period: 'range', label: 'Antrag für die Zeit', about: 'Für Piloten und Kabinenpersonal mit Heimatbasis in Deutschland, ohne Höchstdauer (Art. 11 Abs. 5 VO (EG) Nr. 883/2004, § 106 SGB IV)',
    questions: [
      text('iata', 'IATA-Code der Heimatbasis', { hint: 'Drei Buchstaben, zum Beispiel FRA' }), text('airport', 'Name des Flughafens', { hint: 'Nur in Deutschland. Liegt die Heimatbasis im Ausland, ist die Stelle dort zuständig' }), text('city', 'Ort des Flughafens'), day('assignedFrom', 'Dieser Heimatbasis zugewiesen seit'),
      yes('otherWork', 'Arbeitet in dieser Zeit auch für andere oder selbstständig'), legalForm, sector, fundName, email, ...letters, informed,
    ],
  },
} satisfies Record<string, RequestKind>
export type A1Kind = keyof typeof a1Kinds

const statement = (who: string, his: string, control: string, work: string, paper = 'Bescheinigung A1') =>
  `Mit der Antragstellung erklärt ${who} ausdrücklich, dass alle Angaben den tatsächlichen Verhältnissen entsprechen. Darüber hinaus verpflichtet ${his} sich, die für den jeweiligen Antrag zuständige Stelle umgehend zu informieren, wenn Änderungen in den Verhältnissen bzw. zu den gemachten Angaben eintreten. Soweit z. B. im Zuge einer Kontrolle ${control} festgestellt wird, dass – auch irrtümlich – falsche Angaben gemacht oder Änderungen nicht umgehend mitgeteilt wurden, kann dies – ggf. auch rückwirkend – zu einem Widerruf der ${paper} und damit zur Anwendung der Rechtsvorschriften des Mitgliedstaats, in dem ${work}, führen.`
const inState = 'in einem Mitgliedstaat'
/** What the employer declares with an application. The wording is prescribed, and so is that it has to be confirmed before anything goes out (Verfahrensbeschreibungen, 5.2.12, 5.3.6 and 5.6.5). */
export const a1Declarations: Record<A1Kind | 'exception', string[]> = {
  a1: [statement('der Arbeitgeber', 'er', inState, 'die Beschäftigung tatsächlich ausgeübt wird bzw. wurde')],
  a1Official: [statement('der Arbeitgeber/Dienstherr', 'er', inState, 'die Beschäftigung tatsächlich ausgeübt wird bzw. wurde')],
  a1Several: [statement('der Antragsteller bzw. die Antragstellerin', 'er bzw. sie', 'eines anderen Mitgliedstaates', 'die Beschäftigung tatsächlich ausgeübt wird bzw. wurde')],
  a1Global: [
    'Mit der Antragstellung erklärt der Antragsteller bzw. die Antragstellerin ausdrücklich, dass die folgenden Angaben, ob eine Person beschäftigt, selbstständig, Beamter oder einem Beamten gleichgestellt ist, den jeweiligen nationalen Rechtsvorschriften über soziale Sicherheit des Mitgliedstaats entspricht, in dem die Erwerbstätigkeit ausgeübt wird, vgl. Artikel 1 Buchstaben a, b und d VO (EG) 883/04. Sofern der sozialversicherungsrechtliche Status unklar ist, wenden Sie sich bitte zunächst an den zuständigen Träger des Mitgliedstaats, in dem die Erwerbstätigkeit ausgeübt wird.',
    statement('die Antragstellerin bzw. der Antragsteller', 'sie bzw. er', 'eines anderen Mitgliedstaates', 'die Tätigkeit(en) tatsächlich ausgeübt wird bzw. wurde'),
  ],
  a1Border: [statement('die Antragstellerin bzw. der Antragsteller', 'sie bzw. er', inState, 'die Beschäftigung oder selbstständige Erwerbstätigkeit tatsächlich ausgeübt wird oder wurde', 'A1-Bescheinigung')],
  a1Crew: [
    'Mit der Antragstellung erklärt die Antragstellerin bzw. der Antragsteller ausdrücklich, dass die Angaben, ob die betreffende Person beschäftigt oder selbstständig ist, den jeweiligen nationalen Rechtsvorschriften über soziale Sicherheit des Mitgliedstaats entspricht, in dem die Erwerbstätigkeit ausgeübt wird, vgl. Artikel 1 Buchstaben a, b und d VO (EG) 883/04. Sofern der sozialversicherungsrechtliche Status unklar ist, wenden Sie sich bitte zunächst an den zuständigen Träger des Mitgliedstaats, in dem die Erwerbstätigkeit ausgeübt wird.',
    statement('der Arbeitgeber bzw. die antragstellende Person', 'er bzw. sie', inState, 'die Beschäftigung tatsächlich ausgeübt wird bzw. wurde'),
  ],
  exception: [statement('der Arbeitgeber', 'er', inState, 'die Beschäftigung tatsächlich ausgeübt wird bzw. wurde')],
}
