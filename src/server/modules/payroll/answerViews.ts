import { addDays, endOfMonth, formatDate, formatMonth, type IsoDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { confirmationOf, firmErrors } from '../../../core/payroll/firmNotice.ts'
import type { InsurerAnswer } from '../../../core/payroll/jobs.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { measures } from '../../../core/payroll/payProof.ts'
import { type PensionAnswer, pensionAllowances, pensionDuties, pensionOthers } from '../../../core/payroll/pensionKinds.ts'
import { askAgainAfter } from '../../../core/payroll/sickNote.ts'
import type { AuditChange } from '../../../core/payroll/svAnswers.ts'
import { accidentOffices } from '../../../core/payroll/svBuild.ts'
import { textBelow } from '../../../core/payroll/xmlSchema.ts'
import words from '../../../data/lohn/antwortschluessel.json' with { type: 'json' }
import { saveClientSetting } from '../clients/index.ts'
import { saveDocument } from '../files/service.ts'
import { changeAbsence, listAbsences } from '../hr/absences.ts'
import { storeProofData, takenProofData } from './accidentLog.ts'
import { type AnswerContext, type Of, type Option, paperHint, papersOf, span, stays, type View, view } from './answerParts.ts'
import { a1View, clearanceView, insurerQuery, membershipView, officeView } from './applicationViews.ts'
import { childrenView } from './childView.ts'
import { fundView } from './fundView.ts'
import { benefitView } from './benefitViews.ts'
import { payDataView } from './payDataAnswers.ts'
import { sendAgain, yearlyNotice } from './notices.ts'
import { savePensionAnswer } from './pensionNotices.ts'
import { saveInsurerAnswer, saveRequest } from './requests.ts'
import { changeEmployee, type Employee, employee } from './service.ts'
import { svFileSettings, type SvFileSettings } from './settings.ts'
import { claimedAmounts, sentElement } from './svSent.ts'
import { freeRecord, wayBack } from './transport/records.ts'

export type { AnswerContext, Option } from './answerParts.ts'

/** What was noted as handed in opens again after a refusal: as it went out, or for a file that went another way as it is noted. */
function reopen({ db, client, sent, employee, row }: AnswerContext): Option | null {
  if (!sent) return null
  const copy = db.one<{ employeeId: number | null; content: string | null }>('SELECT employeeId, content FROM svSent WHERE clientId = ? AND record = ? ORDER BY id DESC', [client.id, row.reference])
  const back = wayBack(db, client.id, { record: sent.id, about: sent.about, employeeId: copy?.employeeId ?? employee?.id ?? null, content: copy?.content ?? null })
  return back && { key: 'reopen', label: 'Wieder öffnen', run: back }
}
function errorView(c: AnswerContext, d: Of<'error'>): View {
  const list = d.errors.map((e): [string, string] => [e.code ?? 'Fehler', e.text || 'ohne Text'])
  if (!c.sent) return view(d.file ? `Datei Nummer ${d.file} abgelehnt` : 'Datei oder Datensatz abgelehnt', list, d.record.length === 4 || d.record === 'Datei' ? 'Nichts aus dieser Datei ist angekommen. Was sie gemeldet hat, ist wieder offen. Bitte den Fehler beheben und die Datei neu schreiben.' : null)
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
  B01: 'Übernommen wie gemeldet', B02: 'Mit Änderungen übernommen', B03: 'Fehler, bitte prüfen und antworten', B04: 'Bitte die gespeicherten Betriebsdaten prüfen', B05: 'Gespeicherte Wirtschaftsunterklasse', B06: 'Meldung verworfen, eine neuere gilt',
}
function firmView({ db, client, row, sent }: AnswerContext, d: Of<'firm'>): View {
  const own = svFileSettings(client)
  const set = (change: Partial<SvFileSettings>) => () => saveClientSetting(db, client.id, 'svFiles', { ...own, ...change })
  const answers = row.key.replace(/^firm:|#.*$/g, '')
  const asked = ['B03', 'B04'].includes(d.reason)
  const confirmed = d.errors.map((e) => confirmationOf(e.code ?? '')).filter((c) => c !== null)
  const answerable = asked && confirmed.length > 0 && confirmed.length === d.errors.length
  const done = own.firm && ['B01', 'B02'].includes(d.reason)
  const until = asked && `Die Antwort muss bis zum ${formatDate(addDays(d.created, 42))} dort sein.`
  const before = d.reason === 'B03' && sent ? sentElement(db, sent, 'DXBD') : null
  return view('Betriebsdaten bei der Bundesagentur', [['Ergebnis', firmWords[d.reason] ?? d.reason], ['Wirtschaftsunterklasse', d.branch], ...d.errors.map((e): [string, string] => [e.code ?? 'Hinweis', [e.code && firmErrors[e.code], e.text].filter(Boolean).join(': ') || 'ohne Text'])],
    answerable ? `Bitte die Angaben in den Stammdaten und unter „Angaben“ prüfen und berichtigen, dann die Antwort vorbereiten. Sie nennt die Angaben, wie sie dann dort stehen, und bestätigt sie. ${until}` : asked ? `Darauf ist keine Bestätigung vorgesehen. Bitte die Angaben berichtigen und neu melden. ${until}` : done ? 'Die Meldung ist erledigt und kann aus den Angaben heraus.' : null, [
      done ? { key: 'done', label: 'Meldung abschließen', run: set({ firm: null }) } : null,
      answerable && { key: 'answer', label: 'Antwort vorbereiten', run: set({ firm: { reason: 'A06', date: before && textBelow(before, 'Ereignisdatum'), answers, confirmed } }) },
      asked && !answerable && { key: 'renew', label: 'Neue Meldung vorbereiten', run: set({ firm: { reason: 'A01', date: today() } }) },
      d.reason === 'B04' && { key: 'notMine', label: 'Nicht zuständig', run: set({ firm: { reason: 'A04', date: null, answers } }) },
      d.branch && own.branch !== d.branch ? { key: 'branch', label: 'Wirtschaftsunterklasse eintragen', run: set({ branch: d.branch }) } : null,
    ])
}

const insurerWords: Record<string, string> = {
  '01': 'GKV-Monatsmeldung angefordert', '02': 'Beiträge bei mehreren Beschäftigungen', '03': 'Beiträge bei mehreren Beschäftigungen, mit Einmalzahlung', '04': 'Mitgliedschaft', '05': 'Jahresmeldung angefordert', '06': 'Daten des Arbeitgebers angefordert',
  '07': 'Kurzfristige Beschäftigungen',
}
function insurerView(c: AnswerContext, d: Of<'insurer'>): View {
  const { db, client, employee: e, userId } = c
  const title = `${d.withdrawn ? 'Zurückgenommen: ' : ''}${insurerWords[d.reason] ?? `Grund ${d.reason}`}`
  const time: [string, string | null] = ['Zeitraum', span(d.from, d.to) || null]
  if (d.withdrawn) return view(title, [time], 'Die Krankenkasse nimmt ihre frühere Rückmeldung zurück. Bitte prüfen, ob sie schon übernommen wurde.')
  if (d.reason === '01') {
    const known = e && d.from && d.to && db.value('SELECT id FROM payRequests WHERE employeeId = ? AND kind = \'multi\' AND start <= ? AND "end" >= ?', [e.id, d.from, d.to])
    return view(title, [time], known ? 'Die Monatsmeldungen dafür stehen unter Meldungen.' : 'Die Meldung ist mit der nächsten Abrechnung fällig, spätestens nach sechs Wochen (§ 11b DEÜV).', [
      e && d.from && d.to && !known ? { key: 'request', label: 'Monatsmeldung anlegen', run: () => void saveRequest(db, client, { employeeId: e.id, kind: 'multi', start: d.from!, end: d.to!, data: { asked: d.created } }, userId ?? 0) } : null,
    ])
  }
  if (d.pay) {
    const month = d.from?.slice(0, 7) ?? ''
    const list: [string, string | null | false][] = [time, ['SV-Tage aller Beschäftigungen', d.pay.days !== undefined && String(d.pay.days)], ['Kranken- und Pflegeversicherung', formatEuro(d.pay.kv)], ['Rentenversicherung', formatEuro(d.pay.rv)], ['Einmalzahlung, Krankenversicherung', d.reason === '03' && formatEuro(d.pay.onceKv)], ['Einmalzahlung, Rentenversicherung', d.reason === '03' && formatEuro(d.pay.onceRv)]]
    if (!e || !d.from) return view(title, list)
    if (d.to && d.to > endOfMonth(d.from)) return view(title, list, 'Die Rückmeldung nennt mehr als einen Monat. Bitte die Werte unter „Mehrere Beschäftigungen“ je Monat eintragen.')
    const row = db.value<string>('SELECT data FROM payInsurerAnswers WHERE employeeId = ? AND month = ?', [e.id, month])
    const before = row ? (JSON.parse(row) as InsurerAnswer) : null
    const once = d.reason === '03'
    const next: InsurerAnswer = { totalKv: d.pay.kv, totalRv: d.pay.rv, onceKv: once ? d.pay.onceKv : (before?.onceKv ?? null), onceRv: once ? d.pay.onceRv : (before?.onceRv ?? null), otherOnce: before?.otherOnce ?? 0, ...(d.pay.days ? { days: d.pay.days } : {}) }
    const same = before && (Object.keys(next) as (keyof InsurerAnswer)[]).every((k) => before[k] === next[k])
    return view(title, [...list, ['Bisher eingetragen', !same && before && [before.totalKv, before.totalRv].map((n) => (n === null ? 'nichts' : formatEuro(n))).join(' und ')]], same ? stays : null, [
      !same && { key: 'pay', label: `Für ${formatMonth(month)} übernehmen`, run: () => saveInsurerAnswer(db, client.id, e.id, month, next) },
    ])
  }
  if (d.reason === '04') return view(title, [['Mitglied', d.member ? 'Ja' : 'Nein'], ['Ab', d.from && formatDate(d.from)]], d.member ? null : `Die Person ist dort nicht versichert. Tragen Sie beim Mitarbeiter die richtige Krankenkasse ein${e ? `, gültig ab dem ${formatDate(d.from ?? e.start)}` : ''}: Die Anmeldung wird dann hier storniert und bei der richtigen Kasse abgegeben.`, [!d.member && insurerQuery(c, '1')])
  if (d.reason === '05') {
    const known = e && d.year ? yearlyNotice(db, client.id, e.id, d.year) : null
    return view(title, [['Jahr', d.year], ['Hier', known && (known.state === 'open' ? 'noch offen' : `abgegeben am ${formatDate(known.submittedAt)}`)]],
      !known ? 'Für dieses Jahr gibt es hier keine Jahresmeldung. Sie fehlt zu Recht, wenn die Beschäftigung vorher geendet hat oder das Jahr noch nicht abgerechnet ist.' : known.state === 'open' ? 'Die Jahresmeldung liegt unter Meldungen bereit.' : null,
      [known?.state === 'submitted' && { key: 'again', label: 'Noch einmal melden', run: () => sendAgain(db, client.id, known.id) }])
  }
  if (d.reason === '07') return view(title, [['Weitere kurzfristige Beschäftigung in diesem Jahr', d.shortTerm ? 'Ja' : 'Nein']], d.shortTerm ? 'Ihre Tage zählen für die Grenze von drei Monaten oder 70 Arbeitstagen mit (§ 8 Abs. 1 Nr. 2 SGB IV).' : null)
  if (d.reason === '06') return view(title, [], 'Die Kasse will Anschrift, Ansprechpartner und die Wahl zur Umlage U1 für das Arbeitgeberkonto. Die Antwort steht unter „Bereit“, oder unter „Es fehlt noch etwas“, solange eine Angabe fehlt.')
  return view(title, [time])
}

const refundWords = { full: 'Erstattet wie beantragt', part: 'Zum Teil erstattet', none: 'Abgelehnt' }
const granted = (d: Pick<Of<'refund'>, 'parts'>) => d.parts.reduce((n, p) => n + p.granted, 0)
/** `claimed`: our own amount. An insurer may repeat another one as the claim and call it granted in full. */
export const decisionOf = (d: Pick<Of<'refund'>, 'parts'>, claimed = 0): keyof typeof refundWords => (d.parts.every((p) => p.result === 'full') && granted(d) >= claimed ? 'full' : d.parts.every((p) => p.result === 'none') ? 'none' : 'part')
function refundView({ db, sent }: AnswerContext, d: Of<'refund'>): View {
  const asked = d.parts.reduce((n, p) => n + p.asked, 0)
  const claimed = (sent && claimedAmounts(db, [sent]).get(sent.id)) ?? asked
  const result = decisionOf(d, claimed)
  return view(`${d.withdrawn ? 'Zurückgenommen: ' : ''}Erstattung nach dem AAG`, [
    ['Antrag', sent?.title], ['Entscheidung', refundWords[result]], ['Beantragt', formatEuro(claimed)], ['Laut Kasse beantragt', asked !== claimed && formatEuro(asked)], ['Erstattet', formatEuro(granted(d))],
    ...d.parts.flatMap((p): [string, string | null][] => [['Grund', p.why && ((words.refund as Record<string, string>)[p.why] ?? `Schlüssel ${p.why}`)], ['Richtiger Zeitraum', span(p.rightFrom, p.rightTo) || null]]),
  ], result === 'full' || d.withdrawn ? null : 'Ist der Grund richtig, die Fehlzeit oder den Satz berichtigen. Sonst bei der Krankenkasse nachfragen.')
}

const noteWords: Record<string, string> = {
  '1': 'Krankenkasse nicht zuständig oder Person nicht bekannt', '2': 'Arbeitsunfähigkeit', '3': 'Behandlung im Krankenhaus', '4': 'Es liegt noch kein Nachweis vor', '5': 'Rehabilitation oder Vorsorge', '6': 'Sonderfall, bitte bei der Krankenkasse nachfragen',
  '7': 'Die Krankenkasse prüft noch', '8': 'Ein anderer Nachweis liegt vor', '9': 'An eine andere Krankenkasse weitergeleitet',
}
function sickNoteView(c: AnswerContext, d: Of<'sickNote'>): View {
  const { db, client, employee: e, sent, userId } = c
  const asked = d.asked ?? sent?.about?.start ?? null
  const sick = e ? listAbsences(db, client.id, { employeeId: e.id }).filter((a) => a.kind === 'sick' && a.status === 'approved') : []
  const a = asked ? (sick.find((x) => x.start === asked) ?? sick.find((x) => x.start <= asked && x.end >= asked)) : undefined
  const change = (key: string, label: string, input: Parameters<typeof changeAbsence>[3]): Option => ({ key, label, run: () => changeAbsence(db, client, a!.id, input, userId) })
  const here: [string, string | undefined] = ['Hier eingetragen', a && span(a.start, a.end)]
  if (!d.mark) return view('Krankschreibung zurückgenommen', [here], 'Die Krankenkasse nimmt ihren Nachweis zurück. Eine Berichtigung kommt von selbst.', [a?.certificate === 'received' && change('asked', 'Nachweis wieder als offen führen', { certificate: 'asked' })])
  const list: [string, string | null | undefined | false][] = [['Ergebnis', noteWords[d.mark] ?? `Kennzeichen ${d.mark}`], ['Bescheinigt', span(d.from, d.to) && `${span(d.from, d.to)}${d.expected ? ', voraussichtlich' : ''}`], here, ['Festgestellt am', d.found && formatDate(d.found)], ['Arbeitsunfall', d.workAccident && 'Ja'], ['Anderer Unfall', d.otherAccident && 'Ja']]
  const wait = askAgainAfter[d.mark]
  const next = wait && addDays(d.created, wait)
  if (next) return view('Krankschreibung', list, `Das ist eine Zwischennachricht. Kommt nichts mehr, dürfen Sie ab dem ${formatDate(next)} neu abrufen, mit „Erneut anfragen“ bei der gesendeten Datei.`, [sent && c.row.reference && next <= today() ? { key: 'again', label: 'Erneut abrufen', run: () => freeRecord(db, client.id, c.row.reference!) } : null, a?.certificate === 'none' && change('asked', 'Als angefordert vermerken', { certificate: 'asked' })])
  if (!['2', '3', '5', '8'].includes(d.mark)) return view('Krankschreibung', list, d.mark === '1' ? 'Bitte die Krankenkasse beim Mitarbeiter prüfen und dann mit „Erneut anfragen“ bei der gesendeten Datei neu abrufen.' : null, [d.mark === '1' && insurerQuery(c, '2')])
  if (!a) return view('Krankschreibung', list, 'Dazu ist hier keine Krankheit eingetragen.')
  const told = a.certificate === 'received' && a.data.certifiedUntil && a.data.certifiedUntil < a.end ? addDays(a.data.certifiedUntil, 1) : a.start
  const late = d.from && d.from > told ? `Der Nachweis beginnt erst am ${formatDate(d.from)}. Für die Tage davor fehlt er.` : null
  const other = d.to && d.to !== a.end
  const seen = a.certificate === 'received' && (!d.to || (a.data.certifiedUntil ?? a.end) >= d.to)
  const data = d.to ? { data: { certifiedUntil: d.to } } : {}
  return view('Krankschreibung', list, [late, seen && !other && stays].filter(Boolean).join(' ') || null, [
    other ? change('end', `Vermerken, Ende auf ${formatDate(d.to)} ändern`, { certificate: 'received', end: d.to!, ...data }) : null,
    !seen && change('received', other ? 'Nur den Nachweis vermerken' : 'Als vorgelegt vermerken', { certificate: 'received', ...data }),
  ])
}

const pensionWords: Record<string, string> = { '1': 'Beginn', '2': 'Änderung', '3': 'Krankenkasse nicht zuständig', '5': 'Vorabbescheinigung', '6': 'Wechsel der Krankenkasse', '7': 'Ende des Versorgungsbezugs', '8': 'Ende der Mitgliedschaft', '9': 'Tod' }
/** Marks of the DBKZ in the words of the program. */
const duties = { '1': 'none', '2': 'both', '3': 'health', '4': 'aid' } as const
const others = { '1': 'no', '2': 'above', '3': 'below' } as const
const allowances = { '1': 'no', '2': 'yes', '3': 'part' } as const
/** The insurer knows of the death already and gets no notice about it (§ 202 Abs. 1 SGB V). */
function deathView(title: string, list: [string, string | null | undefined | false][], { db, client, userId }: AnswerContext, e: Employee, day: IsoDate): View {
  const { pension } = employee(db, client.id, e.id, day)
  if (e.end && e.end < day) return view(title, list, `Eingetragen ist schon ein Ende am ${formatDate(e.end)}. Bitte prüfen, ob es stimmt.`)
  if (e.end === day && e.endReason === 'death') return view(title, list, pension?.deathReported ? stays : 'Der Tod ist schon eingetragen. Ist das Ende noch nicht gemeldet, braucht es keine Meldung: beim Mitarbeiter „Die Krankenkasse hat den Tod selbst gemeldet“ einschalten.')
  return view(title, list, 'Beiträge fallen nur bis zu diesem Tag an. Eine Meldung zum Ende entsteht nicht.', [pension && { key: 'death', label: `Tod am ${formatDate(day)} eintragen`, run: () => changeEmployee(db, client.id, e.id, { end: day, endReason: 'death', pension: { ...pension, deathReported: true } }, { validFrom: day, note: 'Tod, von der Krankenkasse gemeldet', userId }) }])
}
function pensionView(c: AnswerContext, d: Of<'pension'>): View {
  const { db, client, employee: e, userId } = c
  const title = `${d.withdrawn ? 'Zurückgenommen: ' : ''}Betriebsrente, ${pensionWords[d.reason] ?? `Grund ${d.reason}`}`
  const day = d.changed ?? d.from
  // As it is on the day the answer speaks of; it may have changed since.
  const part = e && (day ? employee(db, client.id, e.id, day) : e).pension?.list.find((p) => p.ref === d.pension)
  const duty = duties[(d.duty ?? '') as '1']
  const answer: PensionAnswer | null = duty ? { duty, max: d.max, multiple: others[(d.multiple ?? '1') as '1'] ?? 'no', allowance: allowances[(d.allowance ?? '1') as '1'] ?? 'no', allowanceAmount: d.allowanceAmount, changes: d.changes, ref: d.ref, fromFile: true } : null
  const list: [string, string | null | undefined | false][] = [
    ['Aktenzeichen', d.pension], ['Ab', day && formatDate(day)], ['Ende', d.to && formatDate(d.to)], ['Beiträge abführen', answer && pensionDuties[answer.duty]], ['Mehrere Bezüge', answer && d.multiple && pensionOthers[answer.multiple]],
    ['Höchstens beitragspflichtig', d.max !== null && formatEuro(d.max)], ['Freibetrag', answer && d.allowance && `${pensionAllowances[answer.allowance]}${answer.allowance === 'part' ? `, ${formatEuro(d.allowanceAmount)}` : ''}`], ['Neue Krankenkasse', d.nextInsurer && insurerName(d.nextInsurer)],
  ]
  if (d.reason === '9' && d.to && !d.withdrawn && e) return deathView(title, list, c, e, d.to)
  if (d.withdrawn || !answer || !day) return view(title, list, d.withdrawn && d.reason === '9' ? 'Ist der Tod schon eingetragen, bitte das Ende beim Mitarbeiter wieder herausnehmen.' : d.reason === '3' ? 'Bitte die Krankenkasse beim Mitarbeiter prüfen und neu melden.' : d.reason === '6' ? 'Bitte die neue Krankenkasse beim Mitarbeiter eintragen.' : null, [d.reason === '3' && !d.withdrawn && insurerQuery(c, '1')])
  if (!e || !part) return view(title, list, 'Diese Betriebsrente ist hier nicht eingetragen.')
  const plain = (a: PensionAnswer | null) => JSON.stringify(a && { ...a, fromFile: undefined })
  const same = plain(part.answer) === plain({ ...part.answer, ...answer })
  return view(title, list, same ? stays : null, [!same && { key: 'answer', label: `Ab ${formatDate(day)} übernehmen`, run: () => savePensionAnswer(db, client, { employeeId: e.id, ref: d.pension, from: day, answer }, userId) }])
}

function accidentView({ db, client }: AnswerContext, d: Of<'accident'>): View {
  const list: [string, string | null | false][] = [
    ['Unfallversicherung', accidentOffices[d.office] ?? d.office], ['Unternehmensnummer', d.firm], ['Zuständig', d.ended && `beendet${d.until ? ` am ${formatDate(d.until)}` : ''}`], ['Beitrag nach', measures[d.measure]],
    ...d.classes.map((c): [string, string] => [`Gefahrtarifstelle ${c.nr}`, c.name]), ['Laufende Nummer', String(d.number)],
  ]
  const title = `Stammdaten der Unfallversicherung ${d.year}`
  const taken = takenProofData(db, client, d)
  if (taken === null) return view(title, list, 'Diese Unternehmensnummer ist hier nicht eingetragen. Bitte unter Meldungen, Reiter „Dateien“, oder in den Lohneinstellungen vergleichen.')
  return view(title, list, taken ? stays : 'Der Lohnnachweis des Jahres nimmt dann genau diese Tarifstellen.', [!taken && { key: 'accident', label: 'Übernehmen', run: () => storeProofData(db, client, d) }])
}

const auditHints: Record<string, string> = {
  50: 'Es gibt noch keinen Prüftermin. Nach 30 Tagen löscht die Rentenversicherung die Daten. Bitte beim zuletzt zuständigen Prüfdienst melden.',
  70: 'Die Meldungen dieser Personen berichtigt, wer sie abgegeben hat. Volle Eurobeträge genügen, der Vorschlag nennt den genauen Betrag.', 80: 'Das Prüfergebnis holen Sie mit den nächsten Antworten ab.',
  90: 'Die Daten sind bei der Rentenversicherung gelöscht. Eine neue Sendung ist möglich.', 95: 'Die Daten sind bei der Rentenversicherung gelöscht. Eine neue Sendung ist möglich, sobald es einen Prüftermin gibt.',
}
/** What the registrations would have to say after the audit: each one with all differences found in it. */
function proposals(changes: AuditChange[]): [string, string][] {
  const same = (c: AuditChange) => (c.old ? `${c.who} ${c.old.from} ${c.old.to} ${c.old.reason}` : `${c.who} ${c.from} ${c.to} new`)
  return [...Map.groupBy(changes.filter((c) => c.group), same).values()].map((list): [string, string] => {
    const [first, old] = [list[0]!, list[0]!.old]
    const sum = list.reduce((n, c) => n + c.amount, 0)
    const own = (c: { group?: string | undefined; insurer?: string | undefined }) => `Beitragsgruppen ${c.group}, ${insurerName(c.insurer ?? '')}`
    return [`Vorschlag für ${first.who}`, old
      ? `Meldung mit Grund ${old.reason} für ${span(old.from, old.to)} über ${formatEuro(old.pay)} stornieren, neu melden mit ${formatEuro(old.pay + sum)}${own(first) === own(old) ? '' : `, ${own(first)} statt ${own(old)}`}.`
      : `Es gab keine Meldung. Neu melden für ${span(first.from, first.to)} mit ${formatEuro(sum)}, ${own(first)}.`]
  })
}
function auditView({ db, client, row, sent, userId }: AnswerContext, d: Of<'audit'>): View {
  const what = `Betriebsprüfung, ${d.books ? 'Buchführung' : 'Lohn'}`
  const file: [string, string | null | undefined] = ['Datei', [sent?.title, d.file && `Nummer ${d.file}`].filter(Boolean).join(', ') || null]
  if (d.result === 'accepted') return view(`${what}: angenommen`, [file])
  if (d.result === 'rejected') return view(`${what}: abgelehnt`, [file, ...d.errors.map((e): [string, string] => [e.code ?? 'Fehler', e.text || 'ohne Text'])], 'Bitte den Fehler beheben und die Datei unter „Betriebsprüfung“ neu schreiben. Die Seite sagt, ob vorher eine Stornierung nötig ist.')
  if (d.result === 'status') return view(what, [file, ['Stand', `${d.text} (${d.code})`], ...d.changes.map((c): [string, string] => [c.who, `${span(c.from, c.to)}: ${formatEuro(c.amount)}`]), ...proposals(d.changes)], auditHints[(d.code ?? '').slice(1).replace('71', '70').replace(/^9[12]$/, '90')] ?? null)
  return view(`${what}: Prüfergebnis`, [], d.paper !== null ? null : paperHint[row.state], [
    d.paper !== null ? {
      key: 'paper', label: 'Bei den Unterlagen ablegen',
      // It names people and their pay: for those who see wages.
      run: () => papersOf(db, row.id).forEach((bytes) => void saveDocument(db, { clientId: client.id, name: 'Ergebnis der Betriebsprüfung.pdf', mime: 'application/pdf', bytes, kind: 'payroll', status: 'filed', title: 'Ergebnis der Betriebsprüfung', date: d.created, source: 'sv', userId: userId ?? 0 })),
    } : null,
  ])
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
    case 'office': return officeView(c, data)
    case 'payData': return payDataView(c, data)
    case 'clearance': return clearanceView(c, data)
    case 'membership': return membershipView(c, data)
    case 'children': return childrenView(c, data)
    case 'fund': return fundView(c, data)
    case 'pension': return pensionView(c, data)
    case 'accident': return accidentView(c, data)
    case 'audit': return auditView(c, data)
  }
}
