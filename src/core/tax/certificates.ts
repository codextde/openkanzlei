import type { IsoDate } from '../dates.ts'
import { type Cents, parseCents } from '../money.ts'
import { letterText, type Row, rowsOf } from './notices/rows.ts'

/** What employers, insurers and others report to the tax office and the client can print in Mein ELSTER ("Bescheinigungen verwalten"). */
export const certificates = {
  wage: 'Lohnsteuerbescheinigung', pension: 'Rentenbezugsmitteilung', health: 'Kranken- und Pflegeversicherung', basic: 'Basisrente', riester: 'Riester-Vertrag',
  replacement: 'Lohnersatzleistung', capital: 'Freigestellte Kapitalerträge', savings: 'Vermögenswirksame Leistungen',
} as const
export type CertificateKind = keyof typeof certificates
/** A group and a field of the income tax return, see forms/est*.ts. */
export interface CertificateValue {
  group: string
  field: string
  value: Cents | string | boolean
  /** The rows it was read from. */
  text: string
}
export interface Certificate {
  kind: CertificateKind
  year: number | null
  taxId: string | null
  firstName: string | null
  lastName: string | null
  /** Employer, insurer, pension office. */
  issuer: string | null
  values: CertificateValue[]
  /** Rows with an amount that has no field of its own. */
  unclear: string[]
}

const titles: [CertificateKind, RegExp][] = [
  ['wage', /^(Ausdruck der )?((elektronischen?|besonderen?) )*Lohnsteuerbescheinigung/i],
  ['pension', /^Renten(bezug|leistung)|^Leibrente/i],
  ['basic', /^(Beiträge (zu|für) (einer |einen )?)?(Basisrente|Rürup)/i],
  ['riester', /^(Beiträge (zu|für) (einem |einen )?)?(Riester|Altersvorsorge)/i],
  ['health', /^(Beiträge (zur|für die) )?(gesetzliche |private |Basis-?)?Kranken(-|versicherung)/i],
  ['replacement', /^(Lohnersatz|Entgeltersatz|Einkommensersatz|Leistungen mit Progressionsvorbehalt|Elterngeld|Arbeitslosengeld|Krankengeld|Mutterschaftsgeld)/i],
  ['capital', /^(Freigestellte |Freistellung.* )?(Kapitalerträge|Freistellungsauftr)/i],
  ['savings', /^Vermögens(bildung|wirksame)/i],
]
const beneficiary = /^(Identifikationsnummer|Arbeitnehmer|Versicher(te|ungsnehmer)|Leistungsempf|Empfänger|Gläubiger|Steuerpflichtig|Vertragsinhaber|Vorname|Person)/i
const issuers = 'Arbeitgebers?|Mitteilungspflichtigen?(?: Stelle)?|Versicherers?|Versicherungsunternehmens?|Krankenkasse|Rentenversicherungsträgers?|Versorgungswerks?|Anbieters?|Kreditinstituts?|Auszahlenden? Stelle|Zahlstelle|Leistungsträgers?'
const issuerNamed = new RegExp(`^(?:Name )?(?:de[sr] )?(?:${issuers})(?::\\s*|\\s+)(?!Name\\b)(\\S.*)$`, 'i')
const issuerBlock = new RegExp(`^(?:Anschrift und Steuernummer )?(?:de[sr] )?(?:${issuers}):?$`, 'i')

type Rule = [words: RegExp, target: `${string}.${string}` | null, sign?: -1]
const wage: Rule[] = [
  [/zusch[uü]ss\S*.*(kranken|pflege)|Verpflegung|Haushaltsführung|Kindergeld|Vorsorgepauschale|Sterbegeld|Doppelbesteuerung|Auslandstätigkeit|Aktivrente|Versorgungsbezüge für mehrere/i, null],
  [/Bemessungsgrundlage.*Versorgung/i, 'civil.base'], [/Freibetrag/i, null], [/Versorgungsbezüge/i, 'civil.amount'],
  [/Kirchensteuer/i, 'job.church'], [/Solidarit/i, 'job.soli'], [/Lohnsteuer/i, 'job.wageTax'],
  [/Progressionsvorbehalt|Kurzarbeitergeld.*Mutterschaft/i, 'job.benefits'], [/Kurzarbeitergeld/i, null], [/Entschädigung|mehrere Kalenderjahre/i, 'job.extraordinary'],
  [/Entfernungspauschale|Wohnung und/i, 'job.travelFree'], [/Bruttoarbeitslohn/i, 'job.gross'],
  [/Arbeitgeber.*(Renten|Versorgungsei)/i, 'job.pensionEmployer'], [/Arbeitnehmer.*(Renten|Versorgungsei)/i, 'job.pensionOwn'],
  [/Kranken/i, 'job.health'], [/Pflege/i, 'job.care'], [/Arbeitslosen/i, 'job.unemployment'],
]
const insurance: Rule[] = [
  [/(erstatt|zusch[uü]ss|bonus|prämie).*pflege|pflege.*(erstatt|zusch[uü]ss)/i, 'insurance.care', -1], [/erstatt|zusch[uü]ss|bonus|prämie/i, 'insurance.health', -1],
  [/Wahlleistung|Zusatz|nicht.*Basis/i, 'insurance.extra'], [/Pflege/i, 'insurance.care'], [/Kranken/i, 'insurance.health'],
]
const rules: Record<CertificateKind, Rule[]> = {
  wage, health: insurance,
  pension: [...insurance, [/Nachzahlung|Kapitalabfindung|Einmal/i, null], [/Anpassung|Erhöhung/i, 'pension.adjusted'], [/steuerfrei/i, 'pension.taxFree'], [/^(davon|darin)/i, null], [/Rente|Leistung|Betrag|Bezüge/i, 'pension.amount']],
  basic: [[/erstatt/i, 'insurance.basic', -1], [/Beitr/i, 'insurance.basic']],
  riester: [[/Zulage/i, 'riester.allowance'], [/Beitr|Tilgung/i, 'riester.contribution']],
  replacement: [[/Eltern/i, 'replacement.parental'], [/Arbeitslos/i, 'replacement.unemployment'], [/Kranken|Mutterschaft|Verletzten|Übergangs/i, 'replacement.sick'], [/Leistung|Betrag|geld/i, 'replacement.other']],
  capital: [[/erteilt|^Höhe des Freistell|Volumen/i, null], [/freigestellt|Freistellung|Kapitalertr|Pauschbetrag|Zinsen|Dividende/i, 'bank.allowance']],
  savings: [],
}
const pensionKinds: [string, RegExp][] = [['full', /Altersvorsorgevertr|Riester|Pensions(kasse|fonds)|Direktversicherung|betrieblich/i], ['statutory', /gesetzlich|Rentenversicherung|berufsständisch|Versorgungswerk|Basisrente|Alterskasse/i], ['private', /privat|Lebensversicherung|Ertragsanteil/i]]

/** A line that goes on in the next one. */
const unfinished = /([,;–-]|(^|\s)(z\.|und|oder|für|zur?|zum|der|die|des|an|von|bei))$/i

/** The amount at the end of a row; the printed form keeps euros and cents in two columns. */
function amountOf(row: Row): { label: string; amount: Cents } | null {
  const amount = row.amounts.at(-1)
  if (amount !== undefined) return { label: row.text.replace(/\s*[-−–+]?\d[\d.,]*,\d{2}-?(\s*(€|EUR|Euro))?\s*$/i, ''), amount }
  const [euros = '', cents = ''] = row.cells.slice(-2)
  return row.cells.length > 2 && /^-?\d{1,3}(\.?\d{3})*$/.test(euros) && /^\d\d$/.test(cents) ? { label: row.cells.slice(0, -2).join(' '), amount: parseCents(`${euros},${cents}`)! } : null
}
const isTitle = (rows: Row[], i: number): CertificateKind | null => {
  const row = rows[i]!
  if (row.amounts.length || row.text.length > 90 || row.text.includes(':')) return null
  const kind = titles.find(([, r]) => r.test(row.text))?.[0]
  if (!kind || kind === 'wage') return kind ?? null
  // Inside a certificate such words head a block; a certificate of its own goes on to say whose it is.
  for (const next of rows.slice(i + 1, i + 9)) {
    if (next.amounts.length) return null
    if (beneficiary.test(next.text) || issuerBlock.test(next.text) || issuerNamed.test(next.text)) return kind
  }
  return null
}

const yearIn = (text: string): number | null => Number(text.match(/(?:Beschäftigungsjahr|Veranlagungszeitraum|Kalenderjahr|Beitragsjahr|Meldejahr|Leistungsjahr|bescheinigung(?: für)?)(?: das)?(?: Kalenderjahr| Jahr)?:?\s+(20\d\d)(?!\d)/i)?.[1]) || null
const taxIdIn = (text: string): string | null => text.match(/(?<![\d/.])\d{2}\s?\d{3}\s?\d{3}\s?\d{3}(?![\d/])/)?.[0].replace(/\s/g, '') ?? null

/** Finds the certificates in the text of a PDF or a scan. Only rows whose words are known give a value. */
export function readCertificates(text: string): Certificate[] {
  // On the printed form the person stands left of the numbered rows.
  const rows = rowsOf(letterText(text).replace(/(\S)[^\S\n]{2,}(?=\d{1,2}[a-c]?\.\s+\D)/g, '$1\n'))
  const starts = rows.flatMap((_, i) => (isTitle(rows, i) ? [i] : []))
  const top = rows.slice(0, starts[0] ?? 0).map((r) => r.text).join('\n')
  return starts
    .map((start, n) => read(isTitle(rows, start)!, rows.slice(start, starts[n + 1]), top))
    .filter((c) => c.values.length || c.unclear.length)
}

function read(kind: CertificateKind, rows: Row[], top: string): Certificate {
  const all = rows.map((r) => r.text).join('\n')
  const found = new Map<string, CertificateValue>()
  const unclear: string[] = []
  const put = (group: string, field: string, value: CertificateValue['value'], text: string) => void (found.has(`${group}.${field}`) || found.set(`${group}.${field}`, { group, field, value, text }))
  const add = (target: string, amount: Cents, text: string) => {
    const [group = '', field = ''] = target.split('.')
    const old = found.get(target)
    found.set(target, { group, field, value: Number(old?.value ?? 0) + amount, text: old ? `${old.text}; ${text}` : text })
  }
  const amount = (target: string) => Number(found.get(target)?.value ?? 0)
  const result: Certificate = { kind, year: yearIn(all) ?? yearIn(top), taxId: taxIdIn(all.slice(Math.max(0, all.search(/Identifikationsnummer/i)))) ?? taxIdIn(top), firstName: null, lastName: null, issuer: null, values: [], unclear }
  let block: 'issuer' | 'person' = 'person'
  /** The words a row without an amount leaves to the ones below: "22. Arbeitgeberanteil", then "a)" and "b)". */
  let stem = ''
  const goesOn = (text: string) => stem !== '' && (/^[a-z(]/.test(text) || unfinished.test(stem))
  /** What the amounts of a wage replacement are. */
  let about = ''
  /** Parts of the gross wage that have fields of their own. */
  let within = 0
  const ruleFor = (words: string) => rules[kind].find(([r]) => r.test(kind === 'replacement' ? `${about} ${words}` : words))
  const targetOf = (words: string) => ruleFor(words)?.[1]
  /** Fields with a row that could not be read: what the other rows give is only a part. */
  const broken = new Set<string>()
  /** Mein ELSTER prints only rows with an amount, the form on paper numbers all of them. */
  const lost = (i: number) => {
    const [text, next] = [rows[i]!.text, rows[i + 1]]
    return /^(?:Beiträge|Zuschuss|\S*erstattung|Bruttoarbeitslohn|Einbehalten|Darin|Arbeit(?:nehmer|geber)(?:anteil|beiträge)|Rentenbetrag)/i.test(text) && !rows[i]!.amounts.length && !unfinished.test(text) && Boolean(targetOf(text)) && !(next && /^[a-z(]/.test(next.text)) && (i > 0 || kind === 'wage') && !isTitle(rows, i)
  }
  for (const [i, row] of rows.entries()) {
    const { text } = row
    // Two amounts in one row, a damaged number, whole euros or an amount without its words: only the paper says what counts.
    const bare = !/\p{L}{2}/u.test(text.replace(/EUR|Euro/g, ''))
    // What is left when days, years and tax numbers are out.
    const number = /(?:^|[\s?])\d(?:[\d. ]*\d)?\s*(?:€|EUR|Euro)?$/.test(text.replace(/\d{1,2}\.\s?\d{1,2}\.\s?\d{4}$|(?<!\d)(?:19|20)\d\d$|\d{2}\s?\d{3}\s?\d{3}\s?\d{3}$/, ''))
    if (row.spoiled || new Set(row.amounts).size > 1 || (bare && (number || row.amounts.length)) || (!amountOf(row) && number && targetOf(text)) || lost(i)) {
      unclear.push(text)
      const target = targetOf(bare ? stem : goesOn(text) ? `${stem} ${text}` : text)
      if (target) broken.add(target)
      continue
    }
    const value = amountOf(row)
    if (!value) {
      if (issuerBlock.test(text)) {
        block = 'issuer'
        // The printed form gives the address right below.
        const next = rows.slice(i + 1).find((r) => !/^\d{1,2}[a-c]?\.\s/.test(r.text))?.text
        if (/^Anschrift/i.test(text) && next && !/:|\d{5}|^(?:Seite|Bitte)\b/.test(next)) result.issuer ??= next
        continue
      }
      if (beneficiary.test(text)) block = 'person'
      const named = text.match(issuerNamed)?.[1] ?? (block === 'issuer' ? text.match(/^Name:?\s+(?!de[sr]\s)(\S.*)$/i)?.[1] : null)
      if (named) result.issuer ??= named
      else if (block === 'person') {
        result.firstName ??= text.match(/^Vorname:?\s+(\S.*)$/i)?.[1] ?? null
        result.lastName ??= text.match(/^(?:Nach|Familien)?name:?\s+(\S.*)$/i)?.[1] ?? null
        const born = /^Geburts(datum|tag)/i.test(text) && row.dates[0]
        if (born) put('person', 'birthDate', born, text)
      }
      if (/^Kirchensteuermerkmal|^Konfession/i.test(text)) {
        const religion = /evangel|\bev\b|\blt\b/i.test(text) ? 'ev' : /röm|\brk\b/i.test(text) ? 'rk' : /kein|--/.test(text) ? 'none' : null
        if (religion) put('person', 'religion', religion, text)
      }
      const start = text.match(/Versorgungsbeginn.*\b((?:19|20)\d\d)$/i)?.[1]
      if (start) put('civil', 'startYear', Number(start), text)
      if (kind === 'pension' && /Beginn/i.test(text) && row.dates[0]) put('pension', 'start', row.dates[0] satisfies IsoDate, text)
      if (kind === 'pension' && /^(Rechtsgrund|Art der|Leistungsart|Rentenart)/i.test(text)) {
        const type = pensionKinds.find(([, r]) => r.test(text))?.[0]
        if (type) put('pension', 'kind', type, text)
      }
      if (kind === 'replacement' && (i === 0 || /^(Art|Bezeichnung) /i.test(text))) about += ` ${text}`
      stem = goesOn(text) ? `${stem} ${text}` : text
      continue
    }
    const part = value.label.match(/^(.*?)\s*(?=\ba\)\s)/)?.[1]
    const label = goesOn(value.label) ? `${stem} ${value.label}` : value.label
    stem = part ?? (/^[b-c]\)/.test(value.label) ? stem : '')
    if (!value.amount) continue
    // The amount may stand beside the first line of a long label.
    const below = rows[i + 1]
    const wrapped = label && !ruleFor(label) && below && !amountOf(below) ? ruleFor(`${label} ${below.text}`) : undefined
    const [, target, sign = 1] = wrapped ?? ruleFor(label) ?? []
    const words = `${label}${text.slice(value.label.length)}${wrapped ? ` ${below!.text}` : ''}`
    if (!target) {
      unclear.push(words)
      continue
    }
    add(target, value.amount * sign, words)
    // Taxed at the full rate it is part of the gross wage (since 2025 always); at the reduced rate it is printed beside it.
    if (target === 'job.extraordinary' && (/enthalten|nicht ermäßigt/i.test(words) || !/ermäßigt/i.test(words))) within += value.amount
    if (/mit (Anspruch auf )?Krankengeld/i.test(words)) put('insurance', 'sickPay', true, words)
  }
  if (kind === 'pension' && result.issuer && !found.has('pension.kind') && /Rentenversicherung|Versorgungswerk/i.test(result.issuer)) put('pension', 'kind', 'statutory', result.issuer)
  // Whether the wage or its tax belong to a job or a pension shows only with both amounts.
  if (broken.has('civil.amount') || (broken.has('job.gross') && (found.has('civil.amount') || found.has('job.extraordinary')))) for (const key of found.keys()) if (/^(job|civil)\./.test(key)) broken.add(key)
  if (broken.has('job.extraordinary')) broken.add('job.gross')
  for (const key of broken) {
    const part = found.get(key)
    if (part) unclear.push(part.text)
    found.delete(key)
  }
  if (kind === 'wage') settleWage()
  result.values = [...found.values()].filter((v) => v.value !== 0)
  return result

  /** Gross wage without the pension of a former employer and without special pay; a certificate about such a pension only has no job. */
  function settleWage() {
    const gross = found.get('job.gross')
    const civil = amount('civil.amount')
    if (!gross) return
    gross.value = amount('job.gross') - civil - within
    if (!civil || gross.value > 0 || amount('job.extraordinary')) return
    for (const [from, to] of [['wageTax', 'civil.wageTax'], ['soli', 'civil.soli'], ['church', 'civil.church'], ['health', 'insurance.health'], ['care', 'insurance.care']] as const) {
      const old = found.get(`job.${from}`)
      if (old) add(to, Number(old.value), old.text)
    }
    for (const key of [...found.keys()]) if (key.startsWith('job.')) found.delete(key)
  }
}
