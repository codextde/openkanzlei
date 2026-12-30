import { addDays, endOfMonth, formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { type Answers, isBenefit, requestKinds, type RequestKindName } from '../../../core/payroll/requestKinds.ts'
import { type AbsenceEntry, addAbsence, changeAbsence, listAbsences } from '../hr/absences.ts'
import { type AnswerContext, type Of, type Option, span, stays, type View, view } from './answerParts.ts'
import { insurerQuery } from './applicationViews.ts'
import type { Recurring } from './compute.ts'
import { correctRequest, requestOf } from './requestChanges.ts'
import { recalcFrom } from './service.ts'

/** Answers of the insurers about Krankengeld and the like (Verfahrensbeschreibung EEL, reasons 61 to 88). */
type Benefit = Of<'benefit'>
const countsWords: Record<string, string> = { '1': 'anrechenbar', '2': 'nicht anrechenbar', '3': 'wird noch geprüft', '4': 'Nachweis liegt nicht vor', '5': 'teilweise anrechenbar' }
const about = ({ sent }: AnswerContext): [string, string | undefined] => ['Zu', sent?.title]
const absencesOf = ({ db, client, employee: e }: AnswerContext, ...kinds: AbsenceEntry['kind'][]) => (e ? listAbsences(db, client.id, { employeeId: e.id }).filter((a) => kinds.includes(a.kind) && a.status === 'approved') : [])

function earlierView(c: AnswerContext, { list }: NonNullable<Benefit['earlier']>): View {
  const { db, client, sent, userId } = c
  const same = list.filter((l) => l.counts === '1')
  const all = absencesOf(c, 'sick')
  const start = sent?.about?.start
  const now = start ? all.find((a) => a.start <= start && a.end >= start) : undefined
  const earlier = all.filter((a) => a !== now && same.some((l) => a.start <= l.to && a.end >= l.from))
  const label = now?.illness ?? earlier.find((a) => a.illness)?.illness ?? (now && `Krankheit seit ${formatDate(earlier[0]?.start ?? now.start)}`)
  const wrong = now && label ? [now, ...earlier].filter((a) => a.illness !== label) : []
  return view('Frühere Krankheiten', [about(c), ...list.map((l): [string, string] => [span(l.from, l.to), countsWords[l.counts ?? ''] ?? 'ohne Angabe'])],
    !same.length ? 'Nichts ist anzurechnen. Es gelten neue sechs Wochen.' : !earlier.length ? 'Die anrechenbaren Zeiten sind hier nicht eingetragen. Bitte unter Abwesenheiten nachtragen, dann zählen sie für die sechs Wochen mit (§ 3 EFZG).' : wrong.length ? 'Als dieselbe Krankheit zählen die Zeiten für die sechs Wochen zusammen (§ 3 EFZG).' : stays,
    [earlier.length && wrong.length ? { key: 'illness', label: 'Als dieselbe Krankheit führen', run: () => wrong.forEach((a) => changeAbsence(db, client, a.id, { illness: label! }, userId)) } : null])
}

/** Benefit of a day, gross for the subsidy (6031), net for the limit of § 23c SGB IV (6032). */
function amountView(c: AnswerContext, { from, gross, net }: NonNullable<Benefit['amount']>): View {
  const { db, client, employee: e, sent, userId } = c
  type Line = Omit<Recurring, 'employeeId'>
  // The line that holds on the day, or one that begins later in the month.
  const line = (nr: string) => (e && db.one<Line>('SELECT * FROM payRecurring WHERE employeeId = ? AND nr = ? AND start <= ? AND ("end" IS NULL OR "end" >= ?) ORDER BY start > ?, start DESC', [e.id, nr, endOfMonth(from), from, from])) || null
  const write = (day: Line, rate: number) => {
    if (day.start < from) {
      db.update('payRecurring', day.id, { end: addDays(from, -1) })
      db.insert('payRecurring', { ...day, id: undefined, rate, start: from })
    } else db.update('payRecurring', day.id, { rate })
  }
  const [subsidy, limit] = [line('6031'), line('6032')]
  const request = requestOf(db, client.id, sent?.about)
  const goesOn = Number((JSON.parse(request?.data ?? '{}') as Answers).during ?? 0) > 50_00
  const told = goesOn && db.value("SELECT 1 FROM payRequests WHERE employeeId = ? AND kind = 'contributable' AND start = ? AND cancels IS NULL", [request!.employeeId, from]) === null
  const netNew = net > 0 && limit?.rate !== net
  const noteNet = () => {
    if (!e || !netNew) return
    if (limit) write(limit, net)
    else db.insert('payRecurring', { employeeId: e.id, clientId: client.id, nr: '6032', rate: net, start: from })
    recalcFrom(db, client.id, e.id, from, 'Höhe des Krankengelds')
  }
  const take = () => {
    if (!e || !subsidy) return
    write(subsidy, gross)
    recalcFrom(db, client.id, e.id, subsidy.start < from ? from : subsidy.start, 'Höhe des Krankengelds')
    noteNet()
  }
  const report = () => {
    noteNet()
    if (!told) return
    const answers = JSON.parse(request!.data) as Answers
    const payer = answers.payer ?? (request!.kind === 'injury' && answers.direct === true ? 'accident' : 'insurer')
    db.insert('payRequests', { clientId: client.id, employeeId: request!.employeeId, kind: 'contributable', start: from, end: request!.end < from ? from : request!.end, data: JSON.stringify({ payer, gross: null, net: null }), createdAt: new Date().toISOString(), createdBy: userId })
  }
  const later = subsidy && subsidy.start >= from ? subsidy.start : from
  return view('Höhe der Entgeltersatzleistung', [about(c), ['Ab', formatDate(from)], ['Brutto am Tag', gross ? formatEuro(gross) : 'keine Leistung'], ['Netto am Tag', net ? formatEuro(net) : null], ['Bisher eingetragen', subsidy && subsidy.rate !== gross && subsidy.rate !== null && formatEuro(subsidy.rate)]],
    told ? 'Zahlt die Firma daneben mehr als das bisherige Netto und mehr als 50 € im Monat, sind Beiträge fällig (§ 23c SGB IV). Das Programm rechnet es mit dem Krankengeld am Tag aus, die Krankenkasse bekommt den beitragspflichtigen Teil gemeldet (Abgabegrund 51), auch wenn er 0 € ist.'
    : subsidy ? (subsidy.rate === gross ? stays : gross ? null : 'Die Krankenkasse zahlt ab diesem Tag nichts. Bitte die Lohnart 6031 beim Mitarbeiter prüfen.')
    : netNew ? 'Nur nötig, wenn die Firma neben der Leistung weiterzahlt, etwa einen Zuschuss, einen Dienstwagen oder vermögenswirksame Leistungen: Mit dem Betrag prüft das Programm die Grenze nach § 23c SGB IV.' : stays,
    [
      e && subsidy && gross && subsidy.rate !== gross ? { key: 'rate', label: `Beim Zuschuss eintragen, ab ${formatDate(later)}`, run: () => (take(), told && report()) } : null,
      e && told && !(subsidy && gross && subsidy.rate !== gross) ? { key: 'report', label: `Eintragen und Meldung 51 anlegen`, run: report } : null,
      e && netNew && !told && !subsidy ? { key: 'net', label: `Krankengeld am Tag eintragen, ab ${formatDate(from)}`, run: noteNet } : null,
    ])
}

const endWords: Record<string, string> = { '01': 'Kein Anspruch, es wird nichts gezahlt', '02': 'Läuft weiter', '03': 'Beendet', '04': 'Rente wegen voller Erwerbsminderung', '05': 'Höchstdauer erreicht', '06': 'Mutterschaftsgeld verlängert', '99': 'Sonstiger Grund' }
/** What the end of a benefit means for the absence: payroll goes by the absence and not by the answer. */
function endView(c: AnswerContext, d: NonNullable<Benefit['end']>): View {
  const { db, client, sent, userId } = c
  const facts: [string, string | null | undefined | false][] = [about(c), ['Beginn', d.from && formatDate(d.from)], ['Ende', d.to ? formatDate(d.to) : d.told && `voraussichtlich ${formatDate(d.told)}`], ['Grund', d.why && (endWords[d.why] ?? `Schlüssel ${d.why}`)]]
  if (d.why === '01') return view('Keine Entgeltersatzleistung', facts, 'Die Kasse zahlt für diese Zeit nichts. Bitte die Fehlzeit prüfen: Ohne Leistung und ohne Lohn endet die Versicherung nach einem Monat (§ 7 Abs. 3 SGB IV).')
  const title = 'Ende der Entgeltersatzleistung'
  const { to } = d
  if (!to || d.why === '02') return view(title, facts, d.told ? 'Das Ende steht noch nicht fest. Die Kasse meldet sich wieder.' : null)
  const kinds: AbsenceEntry['kind'][] = sent?.about?.key === 'maternity' || d.why === '06' ? ['maternity'] : ['sick', 'childSick', 'escort']
  const a = absencesOf(c, ...kinds).filter((x) => x.start <= to && (!d.from || x.end >= addDays(d.from, -1))).at(-1)
  if (!a) return view(title, facts, 'Dazu ist hier keine Fehlzeit eingetragen. Bitte prüfen, der Lohn richtet sich nach der Fehlzeit.')
  if (a.end === to) return view(title, facts, stays)
  if (d.why === '06') return view(title, facts, 'Die Schutzfrist dauert länger. Bitte den Tag der Geburt oder die zwölf Wochen beim Mutterschutz nachtragen, dann stimmt das Ende.')
  const until = `Eingetragen ist die Fehlzeit bis ${formatDate(a.end)}. Der Lohn richtet sich nach ihr, nicht nach dieser Rückmeldung.`
  const shorten = () => changeAbsence(db, client, a.id, { end: to }, userId)
  if (d.why === '05' && a.kind === 'sick' && a.end > to) return view(title, facts, `${until} Nach dem Ende des Krankengelds läuft die Versicherung noch einen Monat weiter.`, [{ key: 'ended', label: `Ab ${formatDate(addDays(to, 1))} als „Krankengeld ausgelaufen“ führen`, run: () => {
    shorten()
    addAbsence(db, client, { employeeId: a.employeeId, kind: 'sickEnded', start: addDays(to, 1), end: a.end }, { userId, by: 'employer' })
  } }])
  return view(title, facts, until, [a.kind !== 'maternity' && { key: 'end', label: `Ende der Fehlzeit auf ${formatDate(to)} ändern`, run: shorten }])
}

/** A certificate with the wrong reason is withdrawn and given once more with the one the insurer names. */
function wrongView(c: AnswerContext, d: Benefit): View {
  const { db, client, sent, userId } = c
  const kind = (Object.keys(requestKinds) as RequestKindName[]).find((k) => isBenefit(k) && requestKinds[k].code === d.wrongReason)
  const row = requestOf(db, client.id, sent?.about)
  const open = row?.state === 'submitted' && db.value('SELECT 1 FROM payRequests WHERE cancels = ? OR follows = ?', [row.id, row.id]) === null
  const option: Option | null = kind && open ? { key: 'right', label: `Stornieren und mit Grund ${d.wrongReason} neu ausstellen`, run: () => void correctRequest(db, client, row.id, userId, { kind }) } : null
  return view('Falscher Abgabegrund', [about(c), ['Richtig wäre', d.wrongReason && `${d.wrongReason}${kind ? ` ${requestKinds[kind].title}` : ''}`]],
    option ? 'Beides steht danach unter „Bescheinigungen“ und geht hinaus, wenn Sie die Datei senden. Fragt der andere Grund nach mehr, fehlt es dort noch.' : row && !open ? 'Die Bescheinigung ist schon storniert oder neu ausgestellt.' : 'Bitte die Bescheinigung stornieren und mit dem richtigen Grund neu ausstellen, bei einer Eingabe im SV-Meldeportal dort.', [option])
}

/** 72: the insurer wants to know how many days somebody was at home with the child. */
function daysView(c: AnswerContext): View {
  const { db, client, row, sent, userId } = c
  const first = requestOf(db, client.id, sent?.about)
  const reference = row.key.replace(/^benefit:|#.*$/g, '')
  const answer = () => void db.insert('payRequests', { clientId: client.id, employeeId: first!.employeeId, kind: 'childDays' satisfies RequestKindName, start: first!.start, end: first!.end, data: JSON.stringify({ days: null, reference }), createdAt: new Date().toISOString(), createdBy: userId })
  return view('Freigestellte Arbeitstage angefordert', [about(c)], first ? 'Die Antwort (Abgabegrund 73) nimmt die Tage aus den Abwesenheiten.' : 'Bitte unter „Bescheinigungen“ mit „Freigestellte Arbeitstage“ antworten.', [first && { key: 'days', label: 'Antwort anlegen', run: answer }])
}

export function benefitView(c: AnswerContext, d: Benefit): View {
  if (d.earlier) return earlierView(c, d.earlier)
  if (d.amount) return amountView(c, d.amount)
  if (d.end) return endView(c, d.end)
  if (d.reason === '66') return wrongView(c, d)
  if (d.reason === '67') return view('Krankenkasse nicht zuständig', [about(c)], 'Die Person ist dort nicht versichert oder nicht bekannt. Bitte die Krankenkasse beim Mitarbeiter prüfen und die Bescheinigung für die richtige neu ausstellen. Storniert wird die erste nicht.', [insurerQuery(c, '1')])
  if (d.reason === '72') return daysView(c)
  return view('Rückmeldung zurückgenommen', [about(c), ['Datensatz', d.of]], 'Die Krankenkasse nimmt eine frühere Rückmeldung zurück. Bitte prüfen, ob sie schon übernommen wurde.')
}
