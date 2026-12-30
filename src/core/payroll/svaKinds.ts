import { ship } from './a1Kinds.ts'
import { contracts, legalForms } from './exceptionKind.ts'
import type { Answers, Question, RequestKind } from './requestKinds.ts'

/** Applications for work in a state with an agreement on social security (§ 106c SGB IV; Gemeinsame Grundsätze SVA of 15 January 2026, Verfahrensbeschreibung 5.2 and 5.4 of 24 July 2026). Every agreement asks questions of its own. */

export interface Treaty {
  /** Name in the records. */
  element: string
  /** Months without work there that end a series, years to name, months between two that count as one (5.2.7.1.2.1). */
  earlier: [months: number, years: number, pause: number] | { years: number }
  /** How much is asked about people who are new in the firm: `home` adds where they live, `full` the law that held before. */
  recent?: 'home' | 'full'
  /** Additional questions about the firm. */
  firm?: readonly ('field' | 'turnover' | 'staff' | 'office')[]
  /** A second contract abroad, for a visa only, does no harm. */
  noVisa?: true
  /** Crews and carriers answer little else. */
  carrier?: string | Record<string, string>
  /** Which answers of `carrier` mean a ship under the flag of the state. */
  ship?: string
  /** So do public servants; `mission`: only people at an embassy. */
  service?: 'public' | 'mission'
  /** Asks people at an embassy where they lived before. */
  lived?: true
  /** The address there, the number of the foreign insurance. */
  address?: true
  number?: { element: string; label: string }
  /** Prolongs a posting by an application of its own (5.4). */
  extends?: 'total' | 'plain'
  /** Voluntary insurance the application for an exception keeps open. */
  voluntary?: 'pension' | 'none'
}
const transport = 'Der Betrieb ist ein Transportunternehmen'
export const treaties: Record<string, Treaty> = {
  AL: { element: 'Sva_Albanien', earlier: { years: 3 }, recent: 'full', firm: ['field', 'turnover', 'staff', 'office'] },
  AU: { element: 'Sva_Australien', earlier: [2, 5, 2], recent: 'home', firm: ['field', 'turnover'] },
  BA: { element: 'Sva_Bosnien_Und_Herzegowina', earlier: [2, 5, 2], carrier: transport },
  BR: { element: 'Sva_Brasilien', earlier: [6, 3, 6], recent: 'home', firm: ['field', 'turnover', 'staff'] },
  CA: { element: 'Sva_Kanada_Quebec', earlier: [2, 6, 2] },
  CH: { element: 'Sva_Schweiz_Drittstaatsangehoerige', earlier: [2, 3, 2], carrier: 'Der Betrieb ist ein Transport- oder Luftverkehrsunternehmen' },
  CL: { element: 'Sva_Chile', earlier: [2, 4, 2], service: 'public', number: { element: 'Versicherungsnummer_Chile', label: 'Chilenische Versicherungsnummer' }, extends: 'total' },
  CN: { element: 'Sva_China', earlier: [2, 5, 2], address: true },
  IL: { element: 'Sva_Israel', earlier: [2, 5, 2], carrier: 'Der Einsatz ist auf einem Seeschiff unter israelischer Flagge', ship: 'true', service: 'public', voluntary: 'pension' },
  IN: { element: 'Sva_Indien', earlier: [6, 5, 6], recent: 'home', firm: ['field', 'turnover', 'office'], noVisa: true, extends: 'plain' },
  JP: { element: 'Sva_Japan', earlier: [2, 6, 2], number: { element: 'Grundrentennummer_Japan', label: 'Japanische Grundrentennummer' }, extends: 'total' },
  KR: { element: 'Sva_Korea', earlier: [2, 3, 2], address: true, extends: 'total' },
  MA: { element: 'Sva_Marokko', earlier: [2, 4, 2], address: true, extends: 'total' },
  MD: { element: 'Sva_Moldau', earlier: { years: 3 }, recent: 'full', firm: ['field', 'turnover', 'staff', 'office'] },
  ME: { element: 'Sva_Montenegro', earlier: [2, 5, 2], carrier: transport, service: 'mission' },
  MK: { element: 'Sva_Nordmazedonien', earlier: [2, 3, 2], service: 'mission' },
  PH: { element: 'Sva_Philippinen', earlier: { years: 5 }, recent: 'home', firm: ['field', 'turnover', 'staff'], noVisa: true, voluntary: 'none' },
  RS: { element: 'Sva_Serbien', earlier: [2, 5, 2], carrier: { '1': transport, '2': 'Der Einsatz ist auf einem Seeschiff unter serbischer Flagge', '3': 'Nichts davon' }, ship: '2', service: 'mission' },
  TN: { element: 'Sva_Tunesien', earlier: [2, 2, 2], extends: 'plain', voluntary: 'pension' },
  TR: { element: 'Sva_Tuerkei', earlier: [2, 5, 2], carrier: { '1': transport, '2': 'Der Betrieb ist ein Luftverkehrsunternehmen', '3': 'Der Einsatz ist auf einem Seeschiff unter türkischer Flagge', '4': 'Nichts davon' }, ship: '3', service: 'public' },
  US: { element: 'Sva_Usa', earlier: [12, 6, 12], carrier: 'Gehört zur Besatzung eines Seeschiffs oder Luftfahrzeugs', service: 'public', lived: true, number: { element: 'Sozialversicherungsnummer_Usa', label: 'US-Sozialversicherungsnummer' }, voluntary: 'pension' },
  UY: { element: 'Sva_Uruguay', earlier: { years: 3 }, recent: 'home', firm: ['field', 'turnover', 'staff'], noVisa: true, number: { element: 'Identifikationsnummer_Bps', label: 'Nummer des Betriebs bei der Banco de Previsión Social' } },
  XK: { element: 'Sva_Kosovo', earlier: [2, 5, 2], carrier: transport },
}
/** The agreement with Quebec stands beside the one with Canada. */
const quebec: Treaty = { element: 'Sva_Quebec', earlier: [6, 6, 6], recent: 'home', firm: ['field', 'turnover'], service: 'public', lived: true }
export const treatyOf = (a: Answers): Treaty | null => (a.country === 'CA' && a.quebec === true ? quebec : (treaties[String(a.country ?? '')] ?? null))
export const treatyStates: Record<string, string> = Object.fromEntries(Object.keys(treaties).map((c) => [c, new Intl.DisplayNames('de', { type: 'region' }).of(c)!] as const).sort((a, b) => a[1].localeCompare(b[1], 'de')))

/** What `carrier` is answered with, as the records say it. */
const carried = (a: Answers): string => (typeof treatyOf(a)?.carrier === 'object' ? String(a.transport ?? '') : String(a.carrier === true))
export const onFlagShip = (a: Answers): boolean => treatyOf(a)?.ship === carried(a) || (a.country === 'CN' && a.seaShip === true)
/** Crews, carriers and people in public service: the agreement asks nothing else. */
export const isCarrier = (a: Answers): boolean => {
  const c = treatyOf(a)?.carrier
  return typeof c === 'object' ? a.transport !== null && a.transport !== undefined && a.transport !== Object.keys(c).at(-1) : c !== undefined && a.carrier === true
}
const inService = (a: Answers): boolean => (treatyOf(a)?.service === 'public' ? ['1', '2', '3'].includes(String(a.service)) : treatyOf(a)?.service === 'mission' && a.mission === true)
export const inDetail = (a: Answers): boolean => treatyOf(a) !== null && !isCarrier(a) && !(inService(a) && a.german === true)

const yes = (key: string, label: string, when?: Question['when']): Question => ({ key, label, type: 'yes', ...(when ? { when } : {}) })
const text = (key: string, label: string, more: Partial<Question> = {}): Question => ({ key, label, type: 'text', ...more })
const day = (key: string, label: string, more: Partial<Question> = {}): Question => ({ key, label, type: 'date', ...more })
const choice = (key: string, label: string, options: Record<string, string>, more: Partial<Question> = {}): Question => ({ key, label, type: 'choice', options, ...more })
const has = (test: (t: Treaty) => unknown) => (a: Answers) => { const t = treatyOf(a); return t !== null && Boolean(test(t)) }
const both = (...tests: ((a: Answers) => boolean)[]) => (a: Answers) => tests.every((t) => t(a))
const is = (key: string, value: Answers[string] = true) => (a: Answers) => a[key] === value

const stays = (extra: Question[] = []): Question[] => [day('from', 'Von'), day('to', 'Bis'), text('place', 'Name des Unternehmens dort'), text('city', 'Ort'), ...extra]
/** The same question in the words of each agreement: only one of them is ever asked. */
const perTreaty = (make: (code: string, t: Treaty) => Question | null): Question[] =>
  [...Object.entries(treaties), ['QC', quebec] as const].flatMap(([code, t]) => {
    const q = make(code, t)
    return q ? [{ ...q, when: both((a) => (code === 'QC' ? a.country === 'CA' && a.quebec === true : a.country === code && !(code === 'CA' && a.quebec === true)), q.when ?? (() => true)) }] : []
  })
/** What decides whether a stay is a posting (Verfahrensbeschreibung 5.2.7). */
const detail = (when: (a: Answers) => boolean): Question[] => [
  choice('limit', 'Warum der Einsatz befristet ist', { '1': 'Durch den Entsendevertrag', '2': 'Durch die Art der Arbeit, zum Beispiel ein Projekt oder eine Montage', '3': 'Er ist nicht im Voraus befristet' }, { when }),
  ...perTreaty((_, t) => (Array.isArray(t.earlier) ? yes('before', `War in den letzten ${t.earlier[0]} Monaten schon dort entsandt`, when) : null)),
  ...perTreaty((_, t) => (Array.isArray(t.earlier) ? { key: 'earlier', label: `Einsätze dort in den letzten ${t.earlier[1]} Jahren`, hint: `Ohne die vor einer Pause von ${t.earlier[2]} Monaten`, type: 'list', item: 'Einsatz', most: 11, questions: stays(), when: both(when, is('before')) } : null)),
  choice('before12', 'Entsendung dorthin in den letzten zwölf Monaten', { '1': 'Keine', '2': 'Für diesen Betrieb', '3': 'Für einen anderen Betrieb' }, { when: both(when, has((t) => !Array.isArray(t.earlier))) }),
  ...perTreaty((_, t) => (Array.isArray(t.earlier) ? null : { key: 'earlier', label: `Einsätze dort in den letzten ${t.earlier.years} Jahren`, hint: 'Ohne die vor einer Pause von zwölf Monaten', type: 'list', item: 'Einsatz', most: 11, questions: stays(), when: both(when, is('before12', '2')) })),
  yes('lately', 'Hat in den zwei Monaten davor für diesen Betrieb in Deutschland gearbeitet', both(when, has((t) => !Array.isArray(t.earlier)), is('before12', '3'))),
  yes('group', 'Der Einsatz ist bei einem verbundenen Unternehmen', when), yes('value', 'Der wirtschaftliche Wert der Arbeit kommt nur dem deutschen Betrieb zugute', both(when, is('group'))), yes('charged', 'Das andere Unternehmen trägt die Lohnkosten ganz oder überwiegend', both(when, is('group'))),
  yes('local', 'Es gibt einen weiteren Arbeitsvertrag mit dem Unternehmen dort', when),
]
const visa = (when: (a: Answers) => boolean): Question[] => [yes('localPay', 'Aus diesem Vertrag besteht dort ein Anspruch auf Entgelt', both(when, is('local'), has((t) => !t.noVisa))), yes('visaOnly', 'Der Vertrag dient nur dazu, ein Arbeitsvisum zu bekommen', both(when, is('local'), has((t) => !t.noVisa)))]
const recent = (when: (a: Answers) => boolean, home: (a: Answers) => boolean): Question[] => [
  yes('recent', 'Ist zu Beginn noch keine zwei Monate im Betrieb', when),
  choice('work', 'Arbeit vor dem Einsatz', { '1': 'Der Schwerpunkt liegt in Deutschland, der Einsatz unterbricht nur', '2': 'Nur eingearbeitet, um den Einsatz vorzubereiten' }, { when: both(when, is('recent')) }),
  yes('goesOn', 'Arbeitet danach im deutschen Betrieb weiter', both(when, is('recent'))), yes('home', 'Hatte bei der Einstellung den gewöhnlichen Aufenthalt in Deutschland', both(when, is('recent'), home)),
  yes('lawBefore', 'Davor galt mindestens zwei Monate deutsches Sozialversicherungsrecht', both(when, is('recent'), has((t) => t.recent === 'full'))),
]
const firmFacts = { field: 'Arbeitet dort im selben Tätigkeitsbereich wie der deutsche Betrieb', turnover: 'Mindestens 25 % des Umsatzes in Deutschland', staff: 'Mindestens 25 % der Beschäftigten in Deutschland', office: 'In Deutschland arbeitet nur internes Verwaltungspersonal' } as const
const firmQuestions = (when: (a: Answers) => boolean): Question[] => (Object.keys(firmFacts) as (keyof typeof firmFacts)[]).map((k) => yes(k, firmFacts[k], both(when, has((t) => t.firm?.includes(k)))))
/** Whether the work belongs to the firm here. */
const bound: Question[] = [
  yes('included', 'Bleibt in den deutschen Betrieb eingegliedert und an seine Weisungen gebunden'),
  choice('claim', 'Entgelt während des Einsatzes', { '1': 'Nur vom deutschen Betrieb, er trägt die Kosten ganz oder überwiegend', '2': 'Nur vom deutschen Betrieb, er trägt die Kosten aber nicht überwiegend', '3': 'Nicht nur vom deutschen Betrieb' }),
]
const outlook: Question[] = [yes('insuredBefore', 'Unmittelbar davor galt deutsches Sozialversicherungsrecht'), yes('noReturn', 'Es gibt Anhaltspunkte, dass die Person danach nicht nach Deutschland zurückkehrt')]

const fixed = (a: Answers) => a.noFixed !== true && a.onShip !== true
const site: Question[] = [
  yes('noFixed', 'Mehrere oder keine feste Beschäftigungsstelle dort', (a) => a.onShip !== true), yes('onShip', 'Der Einsatz ist auf einem Schiff', (a) => a.noFixed !== true), text('place', 'Name der Beschäftigungsstelle', { when: fixed }), text('street', 'Straße und Hausnummer', { when: fixed, optional: true }), text('zip', 'Postleitzahl', { when: fixed }), text('city', 'Ort', { when: fixed }),
  ...ship,
]
const agent = is('agent')
const last: Question[] = [
  yes('leased', 'Wird dabei an ein anderes Unternehmen überlassen'), yes('leasing', 'Der Betrieb überlässt gewerbsmäßig Personal', is('leased')), yes('permit', 'Die Erlaubnis nach dem AÜG liegt vor', is('leased')),
  choice('legalForm', 'Rechtsform', legalForms), text('email', 'E-Mail des Betriebs', { hint: 'Die Eingabe von persönlichen E-Mail-Adressen ist aus datenschutzrechtlichen Gründen nicht möglich. Es dürfen nur Funktionspostfachadressen übermittelt werden.', optional: true }),
  yes('agent', 'Schriftwechsel mit einer bevollmächtigten Stelle'), text('agentName', 'Bevollmächtigte Stelle', { when: agent }), text('agentStreet', 'Straße und Hausnummer der Stelle', { when: agent, optional: true }), text('agentZip', 'Postleitzahl der Stelle', { when: agent }), text('agentCity', 'Ort der Stelle', { when: agent }), text('agentFile', 'Aktenzeichen dort', { when: agent, optional: true }),
]
const there: Question[] = [
  text('homeStreet', 'Anschrift der Person dort, Straße und Hausnummer', { when: has((t) => t.address), optional: true }), text('homeZip', 'Postleitzahl dort', { when: has((t) => t.address), optional: true }), text('homeCity', 'Ort dort', { when: has((t) => t.address), optional: true }),
  ...perTreaty((_, t) => (t.number ? text('foreignNumber', t.number.label, { hint: 'Wenn sie bekannt ist', optional: true }) : null)),
]
const area = [choice('country', 'Land', treatyStates), yes('quebec', 'Der Einsatz ist in der Provinz Québec', is('country', 'CA')), choice('region', 'Gebiet', { '1': 'Föderation oder Brčko-Distrikt', '2': 'Republika Srpska' }, { when: is('country', 'BA') })]
const replacing: Question[] = [yes('replaces', 'Löst eine andere entsandte Person ab', both(is('country', 'AL'), inDetail)), day('actualFrom', 'Ihr Einsatz tatsächlich von', { when: both(is('country', 'AL'), is('replaces')) }), day('actualTo', 'Ihr Einsatz tatsächlich bis', { when: both(is('country', 'AL'), is('replaces')) })]

const extending = (a: Answers) => a.extension === true && Boolean(treatyOf(a)?.extends)
const agreement = (a: Answers) => !extending(a)
const lasting = (a: Answers) => agreement(a) || treatyOf(a)?.extends === 'total'
const twoContracts = (a: Answers) => agreement(a) && (a.contract === '3' || a.contract === '4')

export const svaKinds = {
  sva: {
    code: 'SVA', title: 'SVA, Entsendung', to: 'Krankenkasse oder GKV-Spitzenverband, DVKA', period: 'range', label: 'Beginn des Entsendungszeitraums', until: 'Voraussichtliches Ende des Entsendungszeitraums', about: 'Vor jedem Einsatz in einem Staat mit Sozialversicherungsabkommen, zum Beispiel USA, China oder Türkei (§ 106c SGB IV)',
    questions: [
      ...area, ...perTreaty((_, t) => (typeof t.carrier === 'string' ? yes('carrier', t.carrier) : t.carrier ? choice('transport', 'Transport, Luft- und Schiffsverkehr', t.carrier) : null)),
      yes('harbour', 'Arbeitet nur in einem deutschen Hafen am Laden, Löschen oder Ausbessern des Schiffs', both(is('country', 'TR'), onFlagShip)), yes('seaShip', 'Der Einsatz ist auf einem Seeschiff unter chinesischer Flagge', is('country', 'CN')),
      yes('shipHome', 'Hat dabei den gewöhnlichen Aufenthalt in Deutschland', both(onFlagShip, (a) => a.harbour !== true)), yes('shipOwner', 'Das Schiff gehört dem Betrieb', both(onFlagShip, (a) => a.harbour !== true && a.shipHome === true && a.country !== 'CN')),
      ...([['owner', 'Reederei'], ['ownerStreet', 'Straße und Hausnummer der Reederei'], ['ownerZip', 'Postleitzahl der Reederei'], ['ownerCity', 'Ort der Reederei']] as const).map(([key, label]) => text(key, label, { when: both(is('country', 'CN'), is('seaShip'), is('shipHome')), optional: key === 'ownerStreet' })),
      choice('service', 'Dienstverhältnis', { '1': 'Beamter im öffentlichen Dienst', '2': 'Beschäftigt im öffentlichen Dienst', '3': 'Beschäftigt bei Bediensteten einer deutschen Auslandsvertretung', '4': 'Nichts davon' }, { when: both(has((t) => t.service === 'public'), (a) => !isCarrier(a)) }),
      yes('mission', 'Arbeitet für eine deutsche Botschaft, ein Konsulat oder deren Bedienstete', both(has((t) => t.service === 'mission'), (a) => !isCarrier(a))),
      yes('german', 'Hat die deutsche Staatsangehörigkeit', both(inService, (a) => !isCarrier(a))), yes('lived', 'Hatte vorher den gewöhnlichen Aufenthalt in diesem Staat', both(has((t) => t.lived), is('service', '3'), (a) => !isCarrier(a))),
      ...bound, ...outlook, ...detail(inDetail), ...visa(inDetail), ...recent(inDetail, has((t) => t.recent)), ...replacing, ...firmQuestions(inDetail), ...site, ...there, ...last,
    ],
  },
  svaException: {
    code: 'SVA', title: 'SVA, Ausnahmevereinbarung', to: 'GKV-Spitzenverband, DVKA', period: 'range', label: 'Beginn des Antragszeitraums', until: 'Ende des Antragszeitraums', about: 'Wenn eine Entsendung nach dem Abkommen nicht reicht, oder um sie zu verlängern (§ 106c SGB IV)',
    questions: [
      ...area, yes('extension', 'Nur eine laufende Entsendung verlängern', has((t) => t.extends)), text('activity', 'Tätigkeit im Ausland', { hint: 'Tätigkeitsschlüssel, Stellen 1 bis 5', when: agreement }),
      yes('included', bound[0]!.label), { ...bound[1]!, when: extending }, ...outlook.map((q) => ({ ...q, when: extending })), ...detail(extending), recent(agreement, () => false)[0]!, ...recent(extending, () => true).filter((q) => q.key !== 'lawBefore'), ...firmQuestions(both(extending, is('country', 'IN'))),
      choice('contract', 'Arbeitsvertrag', contracts, { when: agreement }), day('contractEnd', 'Vertrag endet am', { when: both(agreement, is('contract', '5')) }), yes('reports', 'Es bestehen weiter Berichtspflichten gegenüber dem deutschen Betrieb', twoContracts), yes('pension', 'Der deutsche Betrieb führt die betriebliche Altersversorgung fort', twoContracts), yes('counts', 'Die Zeit im Ausland zählt als Beschäftigungszeit', twoContracts),
      yes('group', 'Der Einsatz ist bei einem verbundenen Unternehmen', agreement), yes('value', 'Der wirtschaftliche Wert der Arbeit kommt nur dem deutschen Betrieb zugute', agreement),
      choice('charging', 'Lohnkosten', { '3': 'Trägt der deutsche Betrieb in Gänze', '2': 'Trägt der deutsche Betrieb überwiegend oder zum Teil', '1': 'Trägt der deutsche Betrieb weder ganz noch überwiegend' }, { when: agreement }),
      yes('duties', 'Der deutsche Betrieb erfüllt weiter die Melde- und Beitragspflichten', agreement), yes('insured2', 'Mindestens zwei Monate davor galt deutsches Sozialversicherungsrecht', agreement),
      yes('total', 'Insgesamt länger als fünf Jahre in diesem Staat', lasting), text('over5', 'Warum deutsches Recht auch nach fünf Jahren weiter gelten soll', { when: both(lasting, is('total')) }), text('reason', 'Besondere Umstände', { when: agreement, optional: true }),
      { key: 'stays', label: 'Einsätze dort in den letzten fünf Jahren', type: 'list', item: 'Einsatz', most: 11, optional: true, when: agreement, questions: stays([yes('germanLaw', 'Dabei galt deutsches Recht')]) },
      yes('replaces', 'Löst eine andere entsandte Person ab', both(is('country', 'AL'), agreement)), day('actualFrom', 'Ihr Einsatz tatsächlich von', { when: both(is('country', 'AL'), is('replaces')) }), day('actualTo', 'Ihr Einsatz tatsächlich bis', { when: both(is('country', 'AL'), is('replaces')) }),
      ...(['turnover', 'staff', 'office'] as const).map((k) => yes(k, firmFacts[k], agreement)), text('telework', 'Telearbeit an der Arbeitszeit in Prozent', { optional: true, when: fixed }), ...site, ...there,
      yes('consent', 'Der Mitarbeiter hat bestätigt, dass das deutsche Recht in seinem Interesse ist, und den Arbeitgeber zum Empfang der Mitteilungen bevollmächtigt'),
      yes('voluntaryPension', 'Vorsorglich Versicherungspflicht auf Antrag in der Rentenversicherung', has((t) => t.voluntary !== 'none')), yes('voluntaryJobless', 'Vorsorglich Versicherungspflicht auf Antrag in der Arbeitslosenversicherung', has((t) => !t.voluntary)), ...last,
    ],
  },
} satisfies Record<string, RequestKind>
export type SvaKind = keyof typeof svaKinds
export { extending }

/** Prescribed wording; the employer has to confirm it before anything goes out (Verfahrensbeschreibung 5.2.10 and 5.4.7). */
export const svaDeclaration = [
  'Wir erklären ausdrücklich, dass alle Angaben den tatsächlichen Verhältnissen entsprechen. Uns ist bekannt, dass sowohl in Deutschland als auch im Beschäftigungsstaat von den zuständigen Stellen Kontrollen durchgeführt werden können und - auch irrtümlich - falsche Angaben zum Widerruf der beantragten Bescheinigung und versicherungsrechtliche Konsequenzen in Deutschland und im Beschäftigungsstaat zur Folge haben können. Dies gilt auch für zurückliegende Zeiträume.',
  'Wir verpflichten uns, die zuständige Stelle umgehend zu informieren, wenn eine wesentliche Änderung (z. B. Beendigung oder Verlängerung der Entsendung) eintritt.',
  'Uns ist bekannt, dass wir auch während der Tätigkeit im anderen Staat zumindest hinsichtlich der vom Sozialversicherungsabkommen umfassten Sozialversicherungszweige die Melde- und Beitragspflichten zur Sozialversicherung zu erfüllen haben, wenn die deutschen Rechtsvorschriften gelten, und dass mit diesem Antrag ausschließlich eine Bescheinigung über das nach dem jeweiligen Abkommen anwendbare Recht beantragt wird.',
]
