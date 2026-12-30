import { addDays, endOfMonth, formatDate, formatMonth, type IsoDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { InsurerAnswer } from '../../../core/payroll/jobs.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { type PensionAnswer, pensionAllowances, pensionDuties, pensionOthers } from '../../../core/payroll/pensionKinds.ts'
import { requestKinds } from '../../../core/payroll/requestKinds.ts'
import { askAgainAfter } from '../../../core/payroll/sickNote.ts'
import type { AnswerData } from '../../../core/payroll/svAnswers.ts'
import words from '../../../data/lohn/antwortschluessel.json' with { type: 'json' }
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { changeAbsence, listAbsences } from '../hr/absences.ts'
import type { ReadAnswer } from './answers.ts'
import type { Recurring } from './compute.ts'
import { savePensionAnswer } from './pensionNotices.ts'
import { saveInsurerAnswer, saveRequest } from './requests.ts'
import { addEmployeeDocument, changeEmployee, type Employee, employee, recalcFrom } from './service.ts'
import { svFileSettings } from './settings.ts'
import type { SentRecord } from './svSent.ts'

export interface AnswerContext {
  db: Db
  client: Client
  row: ReadAnswer
  employee: Employee | null
  sent: SentRecord | null
  userId: number | null
}
/** Something the user can take over with one click. */
export interface Option {
  key: string
  label: string
  run: () => void
}
interface View {
  title: string
  facts: [string, string][]
  hint: string | null
  options: Option[]
}
type Of<K extends AnswerData['kind']> = Extract<AnswerData, { kind: K }> & { created: IsoDate }
const span = (from: IsoDate | null, to: IsoDate | null) => [from && formatDate(from), to && formatDate(to)].filter(Boolean).join(' bis ')
const facts = (list: [string, string | null | undefined | false][]): [string, string][] => list.filter((f): f is [string, string] => Boolean(f[1]))
const view = (title: string, list: [string, string | null | undefined | false][], hint: string | null = null, options: (Option | false | null)[] = []): View => ({ title, facts: facts(list), hint, options: options.filter((o): o is Option => Boolean(o)) })
const stays = 'Das steht schon so im Programm.'

/** Notices, certificates and statements that were noted as handed in are open again after a refusal. */
function reopen({ db, client, sent, employee }: AnswerContext): Option | null {
  const a = sent?.about
  if (!a) return null
  const open = (table: 'payNotices' | 'payPensionNotices' | 'payRequests', where: string, values: (string | number)[]): Option | null => {
    const id = employee && db.value<number>(`SELECT id FROM ${table} WHERE clientId = ? AND employeeId = ? AND state = 'submitted' AND ${where}`, [client.id, employee.id, ...values])
    return id ? { key: 'reopen', label: 'Wieder öffnen', run: () => db.update(table, id, { state: 'open', submittedAt: null, submittedBy: null, ticket: null, ...(table === 'payRequests' ? { sheet: null } : {}) }) } : null
  }
  if (a.what === 'notice') return open('payNotices', 'key = ? AND createdAt = ?', [a.key!, a.createdAt!])
  if (a.what === 'pension') return open('payPensionNotices', 'key = ? AND createdAt = ?', [a.key!, a.createdAt!])
  if (a.what === 'request') return open('payRequests', 'kind = ? AND start = ? AND createdAt = ?', [a.key!, a.start!, a.createdAt!])
  if (a.what !== 'statement') return null
  // A later statement builds on this one.
  const id = db.value<number>('SELECT id FROM payStatements s WHERE clientId = ? AND insurer = ? AND month = ? AND NOT EXISTS (SELECT 1 FROM payStatements l WHERE l.clientId = s.clientId AND l.insurer = s.insurer AND l.month > s.month)', [client.id, a.key!, a.month!])
  return id ? { key: 'reopen', label: 'Wieder öffnen', run: () => db.remove('payStatements', id) } : null
}
function errorView(c: AnswerContext, d: Of<'error'>): View {
  const list = d.errors.map((e): [string, string] => [e.code ?? 'Fehler', e.text || 'ohne Text'])
  if (!c.sent) return view(d.file ? `Datei Nummer ${d.file} abgelehnt` : 'Datei oder Datensatz abgelehnt', list, d.record.length === 4 || d.record === 'Datei' ? 'Was in dieser Datei stand, ist nicht angekommen. Bitte den Fehler beheben und die Datei neu schreiben.' : null)
  const again = reopen(c)
  return view(`Abgelehnt: ${c.sent.title}`, list, again ? 'Als abgegeben vermerkt, aber nicht angekommen. Nach dem Öffnen die Angaben berichtigen, dann geht der Datensatz mit der nächsten Datei hinaus.' : 'Bitte die Angaben berichtigen, dann geht der Datensatz mit der nächsten Datei hinaus.', [again])
}

function numberView({ db, client, employee: e, row, userId }: AnswerContext, d: Of<'number'>): View {
  const nr = row.data.person.svNumber
  if (d.result !== 'unique' || !nr) return view('Versicherungsnummer nicht gefunden', [['Ergebnis', d.result === 'several' ? 'Mehrere Personen passen' : 'Keine Person passt']], 'Bitte den Sozialversicherungsausweis vorlegen lassen. Ohne Nummer vergibt die Rentenversicherung mit der Anmeldung eine neue.')
  if (!e) return view('Versicherungsnummer', [['Nummer', nr]])
  return view('Versicherungsnummer', [['Nummer', nr], ['Bisher', e.svNumber !== nr && e.svNumber]], e.svNumber === nr ? stays : null, [
    e.svNumber !== nr && { key: 'number', label: 'Beim Mitarbeiter eintragen', run: () => changeEmployee(db, client.id, e.id, { svNumber: nr }, { validFrom: e.svNumber && d.created > e.start ? d.created : e.start, userId, note: 'Rückmeldung der Datenstelle der Rentenversicherung' }) },
  ])
}

const firmWords: Record<string, string> = {
  B01: 'Übernommen wie gemeldet', B02: 'Mit Änderungen übernommen', B03: 'Fehler, bitte berichtigen und neu melden', B04: 'Bitte die gespeicherten Betriebsdaten prüfen', B05: 'Neue Wirtschaftsunterklasse', B06: 'Meldung verworfen',
}
function firmView({ db, client }: AnswerContext, d: Of<'firm'>): View {
  const { firm, ...rest } = svFileSettings(client)
  const done = firm && ['B01', 'B02'].includes(d.reason)
  return view('Betriebsdaten bei der Bundesagentur', [['Ergebnis', firmWords[d.reason] ?? d.reason], ['Wirtschaftsunterklasse', d.branch], ...d.errors.map((e): [string, string] => [e.code ?? 'Hinweis', e.text || 'ohne Text'])], done ? 'Die Meldung ist erledigt und kann aus den Angaben heraus.' : null, [
    done ? { key: 'done', label: 'Meldung abschließen', run: () => saveClientSetting(db, client.id, 'svFiles', { ...rest, firm: null }) } : null,
    firm && d.branch && firm.branch !== d.branch ? { key: 'branch', label: 'Wirtschaftsunterklasse eintragen', run: () => saveClientSetting(db, client.id, 'svFiles', { ...rest, firm: { ...firm, branch: d.branch! } }) } : null,
  ])
}

const insurerWords: Record<string, string> = {
  '01': 'GKV-Monatsmeldung angefordert', '02': 'Beiträge bei mehreren Beschäftigungen', '03': 'Beiträge bei mehreren Beschäftigungen, mit Einmalzahlung', '04': 'Mitgliedschaft', '05': 'Jahresmeldung angefordert', '06': 'Daten des Arbeitgebers angefordert',
  '07': 'Kurzfristige Beschäftigungen',
}
function insurerView({ db, client, employee: e, userId }: AnswerContext, d: Of<'insurer'>): View {
  const title = `${d.withdrawn ? 'Zurückgenommen: ' : ''}${insurerWords[d.reason] ?? `Grund ${d.reason}`}`
  const time: [string, string | null] = ['Zeitraum', span(d.from, d.to) || null]
  if (d.withdrawn) return view(title, [time], 'Die Krankenkasse nimmt ihre frühere Rückmeldung zurück. Bitte prüfen, ob sie schon übernommen wurde.')
  if (d.reason === '01') {
    const known = e && d.from && d.to && db.value('SELECT id FROM payRequests WHERE employeeId = ? AND kind = \'multi\' AND start <= ? AND "end" >= ?', [e.id, d.from, d.to])
    return view(title, [time], known ? 'Dafür gibt es schon eine Bescheinigung.' : 'Die Meldung ist mit der nächsten Abrechnung fällig, spätestens nach sechs Wochen (§ 11b DEÜV).', [
      e && d.from && d.to && !known ? { key: 'request', label: 'Monatsmeldung anlegen', run: () => void saveRequest(db, client, { employeeId: e.id, kind: 'multi', start: d.from!, end: d.to!, data: { asked: d.created } }, userId ?? 0) } : null,
    ])
  }
  if (d.pay) {
    const month = d.from?.slice(0, 7) ?? ''
    const list: [string, string | null | false][] = [time, ['Kranken- und Pflegeversicherung', formatEuro(d.pay.kv)], ['Rentenversicherung', formatEuro(d.pay.rv)], ['Einmalzahlung, Krankenversicherung', d.reason === '03' && formatEuro(d.pay.onceKv)], ['Einmalzahlung, Rentenversicherung', d.reason === '03' && formatEuro(d.pay.onceRv)]]
    if (!e || !d.from) return view(title, list)
    if (d.to && d.to > endOfMonth(d.from)) return view(title, list, 'Die Rückmeldung nennt mehr als einen Monat. Bitte die Werte unter „Mehrere Beschäftigungen“ je Monat eintragen.')
    const row = db.value<string>('SELECT data FROM payInsurerAnswers WHERE employeeId = ? AND month = ?', [e.id, month])
    const before = row ? (JSON.parse(row) as InsurerAnswer) : null
    const once = d.reason === '03'
    const next: InsurerAnswer = { totalKv: d.pay.kv, totalRv: d.pay.rv, onceKv: once ? d.pay.onceKv : (before?.onceKv ?? null), onceRv: once ? d.pay.onceRv : (before?.onceRv ?? null), otherOnce: before?.otherOnce ?? 0 }
    const same = before && (Object.keys(next) as (keyof InsurerAnswer)[]).every((k) => before[k] === next[k])
    return view(title, [...list, ['Bisher eingetragen', !same && before && [before.totalKv, before.totalRv].map((n) => (n === null ? 'nichts' : formatEuro(n))).join(' und ')]], same ? stays : null, [
      !same && { key: 'pay', label: `Für ${formatMonth(month)} übernehmen`, run: () => saveInsurerAnswer(db, client.id, e.id, month, next) },
    ])
  }
  if (d.reason === '04') return view(title, [['Mitglied', d.member ? 'Ja' : 'Nein'], ['Ab', d.from && formatDate(d.from)]], d.member ? null : 'Die Person ist dort nicht versichert. Bitte die Krankenkasse beim Mitarbeiter prüfen und neu anmelden.')
  if (d.reason === '05') return view(title, [['Jahr', d.year]], 'Bitte prüfen, ob die Jahresmeldung abgegeben ist.')
  if (d.reason === '07') return view(title, [['Weitere kurzfristige Beschäftigung in diesem Jahr', d.shortTerm ? 'Ja' : 'Nein']], d.shortTerm ? 'Ihre Tage zählen für die Grenze von drei Monaten oder 70 Arbeitstagen mit (§ 8 Abs. 1 Nr. 2 SGB IV).' : null)
  return view(title, [time])
}

const refundWords = { full: 'Erstattet wie beantragt', part: 'Zum Teil erstattet', none: 'Abgelehnt' }
export const decisionOf = (d: Pick<Of<'refund'>, 'parts'>): keyof typeof refundWords => (d.parts.every((p) => p.result === 'full') ? 'full' : d.parts.every((p) => p.result === 'none') ? 'none' : 'part')
function refundView({ sent }: AnswerContext, d: Of<'refund'>): View {
  const [asked, granted] = [d.parts.reduce((n, p) => n + p.asked, 0), d.parts.reduce((n, p) => n + p.granted, 0)]
  const result = decisionOf(d)
  return view(`${d.withdrawn ? 'Zurückgenommen: ' : ''}Erstattung nach dem AAG`, [
    ['Antrag', sent?.title], ['Entscheidung', refundWords[result]], ['Beantragt', formatEuro(asked)], ['Erstattet', formatEuro(granted)],
    ...d.parts.flatMap((p): [string, string | null][] => [['Grund', p.why && ((words.refund as Record<string, string>)[p.why] ?? `Schlüssel ${p.why}`)], ['Richtiger Zeitraum', span(p.rightFrom, p.rightTo) || null]]),
  ], result === 'full' || d.withdrawn ? null : 'Ist der Grund richtig, die Fehlzeit oder den Satz berichtigen. Sonst bei der Krankenkasse nachfragen.')
}

const countsWords: Record<string, string> = { '1': 'anrechenbar', '2': 'nicht anrechenbar', '3': 'wird noch geprüft', '4': 'Nachweis liegt nicht vor', '5': 'teilweise anrechenbar' }
const endWords: Record<string, string> = { '01': 'Kein Anspruch', '02': 'Läuft weiter', '03': 'Beendet', '04': 'Rente wegen voller Erwerbsminderung', '05': 'Höchstdauer erreicht', '06': 'Mutterschaftsgeld verlängert', '99': 'Sonstiger Grund' }
function benefitView({ db, client, employee: e, sent, userId }: AnswerContext, d: Of<'benefit'>): View {
  const about: [string, string | undefined] = ['Zu', sent?.title]
  if (d.earlier) {
    const { list } = d.earlier
    const same = list.filter((l) => l.counts === '1')
    const all = e ? listAbsences(db, client.id, { employeeId: e.id }).filter((a) => a.kind === 'sick' && a.status === 'approved') : []
    const start = sent?.about?.start
    const now = start ? all.find((a) => a.start <= start && a.end >= start) : undefined
    const earlier = all.filter((a) => a !== now && same.some((l) => a.start <= l.to && a.end >= l.from))
    const label = now?.illness ?? earlier.find((a) => a.illness)?.illness ?? (now && `Krankheit seit ${formatDate(earlier[0]?.start ?? now.start)}`)
    const wrong = now && label ? [now, ...earlier].filter((a) => a.illness !== label) : []
    return view('Frühere Krankheiten', [about, ...list.map((l): [string, string] => [span(l.from, l.to), countsWords[l.counts ?? ''] ?? 'ohne Angabe'])],
      !same.length ? 'Nichts ist anzurechnen. Es gelten neue sechs Wochen.' : !earlier.length ? 'Die anrechenbaren Zeiten sind hier nicht eingetragen. Bitte unter Abwesenheiten nachtragen, dann zählen sie für die sechs Wochen mit (§ 3 EFZG).' : wrong.length ? 'Als dieselbe Krankheit zählen die Zeiten für die sechs Wochen zusammen (§ 3 EFZG).' : stays,
      [earlier.length && wrong.length ? { key: 'illness', label: 'Als dieselbe Krankheit führen', run: () => wrong.forEach((a) => changeAbsence(db, client, a.id, { illness: label! }, userId)) } : null])
  }
  if (d.amount) {
    const { from, gross, net } = d.amount
    // The line that holds on the day, or one that begins later in the month.
    const day = e && db.one<Omit<Recurring, 'employeeId'>>("SELECT * FROM payRecurring WHERE employeeId = ? AND nr = '6031' AND start <= ? AND (\"end\" IS NULL OR \"end\" >= ?) ORDER BY start > ?, start DESC", [e.id, endOfMonth(from), from, from])
    const take = () => {
      if (!e || !day) return
      if (day.start < from) {
        db.update('payRecurring', day.id, { end: addDays(from, -1) })
        db.insert('payRecurring', { ...day, id: undefined, rate: gross, start: from })
      } else db.update('payRecurring', day.id, { rate: gross })
      recalcFrom(db, client.id, e.id, day.start < from ? from : day.start, 'Höhe des Krankengelds')
    }
    return view('Höhe der Entgeltersatzleistung', [about, ['Ab', formatDate(from)], ['Brutto am Tag', gross ? formatEuro(gross) : 'keine Leistung'], ['Netto am Tag', net ? formatEuro(net) : null], ['Bisher eingetragen', day && day.rate !== gross && day.rate !== null && formatEuro(day.rate)]],
      day ? (day.rate === gross ? stays : gross ? null : 'Die Krankenkasse zahlt ab diesem Tag nichts. Bitte die Lohnart 6031 beim Mitarbeiter prüfen.') : 'Nur für einen Zuschuss zum Krankengeld nötig. Dafür die Lohnart 6031 beim Mitarbeiter eintragen.',
      [e && day && gross && day.rate !== gross ? { key: 'rate', label: `Beim Zuschuss eintragen, ab ${formatDate(day.start < from ? from : day.start)}`, run: take } : null])
  }
  if (d.end) return view('Ende der Entgeltersatzleistung', [about, ['Beginn', d.end.from && formatDate(d.end.from)], ['Ende', d.end.to ? formatDate(d.end.to) : d.end.told && `voraussichtlich ${formatDate(d.end.told)}`], ['Grund', d.end.why && (endWords[d.end.why] ?? `Schlüssel ${d.end.why}`)]])
  const right = Object.values(requestKinds).find((k) => k.code === d.wrongReason)
  if (d.reason === '66') return view('Falscher Abgabegrund', [about, ['Richtig wäre', d.wrongReason && `${d.wrongReason}${right ? ` ${right.title}` : ''}`]], 'Bitte die Meldung stornieren und mit dem richtigen Grund neu anlegen.')
  if (d.reason === '67') return view('Krankenkasse nicht zuständig', [about], 'Die Person ist dort nicht versichert oder nicht bekannt. Bitte die Krankenkasse beim Mitarbeiter prüfen.')
  if (d.reason === '72') return view('Freigestellte Arbeitstage angefordert', [about], 'Bitte die Bescheinigung für die häusliche Pflege oder Betreuung eines Kindes anlegen.')
  return view('Rückmeldung zurückgenommen', [about, ['Datensatz', d.of]], 'Die Krankenkasse nimmt eine frühere Rückmeldung zurück. Bitte prüfen, ob sie schon übernommen wurde.')
}

const noteWords: Record<string, string> = {
  '1': 'Krankenkasse nicht zuständig oder Person nicht bekannt', '2': 'Arbeitsunfähigkeit', '3': 'Behandlung im Krankenhaus', '4': 'Es liegt noch kein Nachweis vor', '5': 'Rehabilitation oder Vorsorge', '6': 'Sonderfall, bitte bei der Krankenkasse nachfragen',
  '7': 'Die Krankenkasse prüft noch', '8': 'Ein anderer Nachweis liegt vor', '9': 'An eine andere Krankenkasse weitergeleitet',
}
function sickNoteView({ db, client, employee: e, sent, userId }: AnswerContext, d: Of<'sickNote'>): View {
  const asked = d.asked ?? sent?.about?.start ?? null
  const sick = e ? listAbsences(db, client.id, { employeeId: e.id }).filter((a) => a.kind === 'sick' && a.status === 'approved') : []
  const a = asked ? (sick.find((x) => x.start === asked) ?? sick.find((x) => x.start <= asked && x.end >= asked)) : undefined
  const change = (key: string, label: string, input: Parameters<typeof changeAbsence>[3]): Option => ({ key, label, run: () => changeAbsence(db, client, a!.id, input, userId) })
  const here: [string, string | undefined] = ['Hier eingetragen', a && span(a.start, a.end)]
  if (!d.mark) return view('Krankschreibung zurückgenommen', [here], 'Die Krankenkasse nimmt ihren Nachweis zurück. Eine Berichtigung kommt von selbst.', [a?.certificate === 'received' && change('asked', 'Nachweis wieder als offen führen', { certificate: 'asked' })])
  const list: [string, string | null | undefined | false][] = [['Ergebnis', noteWords[d.mark] ?? `Kennzeichen ${d.mark}`], ['Bescheinigt', span(d.from, d.to) && `${span(d.from, d.to)}${d.expected ? ', voraussichtlich' : ''}`], here, ['Festgestellt am', d.found && formatDate(d.found)], ['Arbeitsunfall', d.workAccident && 'Ja'], ['Anderer Unfall', d.otherAccident && 'Ja']]
  const wait = askAgainAfter[d.mark]
  if (wait) return view('Krankschreibung', list, `Das ist eine Zwischennachricht. Kommt nichts mehr, ist ab dem ${formatDate(addDays(d.created, wait))} ein neuer Abruf möglich.`, [a?.certificate === 'none' && change('asked', 'Als angefordert vermerken', { certificate: 'asked' })])
  if (!['2', '3', '5', '8'].includes(d.mark)) return view('Krankschreibung', list, d.mark === '1' ? 'Bitte die Krankenkasse beim Mitarbeiter prüfen.' : null)
  if (!a) return view('Krankschreibung', list, 'Dazu ist hier keine Krankheit eingetragen.')
  const late = d.from && d.from > a.start ? `Der Nachweis beginnt erst am ${formatDate(d.from)}. Für die Tage davor fehlt er.` : null
  const other = d.to && d.to !== a.end
  return view('Krankschreibung', list, [late, a.certificate === 'received' && !other && stays].filter(Boolean).join(' ') || null, [
    other ? change('end', `Vermerken, Ende auf ${formatDate(d.to)} ändern`, { certificate: 'received', end: d.to! }) : null,
    a.certificate !== 'received' && change('received', other ? 'Nur den Nachweis vermerken' : 'Als vorgelegt vermerken', { certificate: 'received' }),
  ])
}

function a1View({ db, client, employee: e, sent, userId }: AnswerContext, d: Of<'a1'>): View {
  const about: [string, string | undefined] = ['Antrag', sent?.title]
  if (d.withdrawn) return view('A1-Entscheidung zurückgenommen', [about], 'Die Stelle nimmt ihre Entscheidung zurück. Eine abgelegte Bescheinigung gilt nicht mehr.')
  if (!d.granted) return view('A1-Antrag abgelehnt', [about, ['Grund', (words.a1 as Record<string, string>)[d.text] ?? `Schlüssel ${d.text}`]], ['10', '12'].includes(d.text) ? 'Nach der Berichtigung ist ein neuer Antrag möglich.' : null)
  const files = d.papers.map((p) => Buffer.from(p, 'base64')).filter((b) => b.subarray(0, 5).toString('latin1') === '%PDF-')
  const from = sent?.about?.start
  return view('A1-Bescheinigung', [about, ['Hinweis', d.text], ['Dokumente', files.length > 0 && String(files.length)]], files.length ? null : 'Die Datei enthält keine Bescheinigung als PDF.', [
    e && files.length ? {
      key: 'papers', label: 'Beim Mitarbeiter ablegen',
      run: () => files.forEach((bytes, i) => void addEmployeeDocument(db, client.id, { employeeId: e.id, folder: 'Bescheinigungen', file: { name: `A1-Bescheinigung${from ? ` ab ${from}` : ''}${files.length > 1 ? ` ${i + 1}` : ''}.pdf`, mime: 'application/pdf', bytes: new Uint8Array(bytes), userId: userId ?? 0 } })),
    } : null,
  ])
}

const pensionWords: Record<string, string> = { '1': 'Beginn', '2': 'Änderung', '3': 'Krankenkasse nicht zuständig', '5': 'Vorabbescheinigung', '6': 'Wechsel der Krankenkasse', '7': 'Ende des Versorgungsbezugs', '8': 'Ende der Mitgliedschaft', '9': 'Tod' }
/** Marks of the DBKZ in the words of the program. */
const duties = { '1': 'none', '2': 'both', '3': 'health', '4': 'aid' } as const
const others = { '1': 'no', '2': 'above', '3': 'below' } as const
const allowances = { '1': 'no', '2': 'yes', '3': 'part' } as const
function pensionView({ db, client, employee: e, userId }: AnswerContext, d: Of<'pension'>): View {
  const title = `${d.withdrawn ? 'Zurückgenommen: ' : ''}Betriebsrente, ${pensionWords[d.reason] ?? `Grund ${d.reason}`}`
  const day = d.changed ?? d.from
  // As it is on the day the answer speaks of; it may have changed since.
  const part = e && (day ? employee(db, client.id, e.id, day) : e).pension?.list.find((p) => p.ref === d.pension)
  const duty = duties[(d.duty ?? '') as '1']
  const answer: PensionAnswer | null = duty ? { duty, max: d.max, multiple: others[(d.multiple ?? '1') as '1'] ?? 'no', allowance: allowances[(d.allowance ?? '1') as '1'] ?? 'no', allowanceAmount: d.allowanceAmount, changes: d.changes, ref: d.ref } : null
  const list: [string, string | null | undefined | false][] = [
    ['Aktenzeichen', d.pension], ['Ab', day && formatDate(day)], ['Ende', d.to && formatDate(d.to)], ['Beiträge abführen', answer && pensionDuties[answer.duty]], ['Mehrere Bezüge', answer && d.multiple && pensionOthers[answer.multiple]],
    ['Höchstens beitragspflichtig', d.max !== null && formatEuro(d.max)], ['Freibetrag', answer && d.allowance && `${pensionAllowances[answer.allowance]}${answer.allowance === 'part' ? `, ${formatEuro(d.allowanceAmount)}` : ''}`], ['Neue Krankenkasse', d.nextInsurer && insurerName(d.nextInsurer)],
  ]
  if (d.withdrawn || !answer || !day) return view(title, list, d.reason === '3' ? 'Bitte die Krankenkasse beim Mitarbeiter prüfen und neu melden.' : d.reason === '6' ? 'Bitte die neue Krankenkasse beim Mitarbeiter eintragen.' : null)
  if (!e || !part) return view(title, list, 'Diese Betriebsrente ist hier nicht eingetragen.')
  const same = JSON.stringify(part.answer) === JSON.stringify({ ...part.answer, ...answer })
  return view(title, list, same ? stays : null, [!same && { key: 'answer', label: `Ab ${formatDate(day)} übernehmen`, run: () => savePensionAnswer(db, client, { employeeId: e.id, ref: d.pension, from: day, answer }, userId) }])
}

/** One answer in words, and what the program would do with it. */
export function viewOf(c: AnswerContext): View {
  const { data } = c.row
  switch (data.kind) {
    case 'error': return errorView(c, data)
    case 'number': return numberView(c, data)
    case 'firm': return firmView(c, data)
    case 'insurer': return insurerView(c, data)
    case 'refund': return refundView(c, data)
    case 'benefit': return benefitView(c, data)
    case 'sickNote': return sickNoteView(c, data)
    case 'a1': return a1View(c, data)
    case 'pension': return pensionView(c, data)
  }
}
