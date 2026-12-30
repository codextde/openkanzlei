import type { Content } from 'pdfmake/interfaces'
import { addMonths, formatDate, today, year } from '../../../core/dates.ts'
import { statutoryLeave } from '../../../core/hr/vacation.ts'
import { daysPerWeek } from '../../../core/hr/days.ts'
import { noticeEnd } from '../../../core/hr/notice.ts'
import { formatEuro } from '../../../core/money.ts'
import { weekHours } from '../../../core/payroll/record.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, renderPdf } from '../../pdf.ts'
import { listAbsences } from './absences.ts'
import { type Person, profileOf } from './people.ts'
import type { Db } from '../../db.ts'

/** Our own wording, meant as a start: a lawyer has to look at it before it is used. */

type Values = Record<string, string | number | boolean | null>
export interface TemplateField {
  key: string
  label: string
  type: 'text' | 'long' | 'date' | 'money' | 'number' | 'choice' | 'yes'
  options?: Record<string, string>
  hint?: string
}
interface Clause {
  title?: string
  text: string[]
}
interface Template {
  title: string
  hint: string
  folder: string
  /** Only valid on paper with a signature by hand. */
  paper: string | null
  fields: TemplateField[]
  preset: (p: Person) => Values
  body: (p: Person, v: Values) => { heading: string; intro?: string[]; clauses: Clause[]; signatures: string[] }
}

const s = (v: Values, key: string) => String(v[key] ?? '').trim()
const n = (v: Values, key: string) => Number(v[key] ?? 0)
const d = (v: Values, key: string) => formatDate(s(v, key))
/** Text the employer typed, ending like a sentence. */
const sentence = (v: Values, key: string) => s(v, key).replace(/([^.!?])$/, '$1.')
const german = (value: number) => value.toLocaleString('de-DE', { maximumFractionDigits: 2 })
const employer = (c: Client) => `${c.name}, ${[c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}`
const address = (p: Person) => [p.name, p.e.street, [p.e.zip, p.e.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')

const grades = {
  '1': { label: 'Sehr gut', work: 'stets zu unserer vollsten Zufriedenheit', conduct: 'stets vorbildlich', effort: 'stets mit außerordentlich großem Einsatz', bye: 'Wir bedauern das Ausscheiden sehr, danken für die stets hervorragende Zusammenarbeit und wünschen beruflich und persönlich weiterhin viel Erfolg und alles Gute.' },
  '2': { label: 'Gut', work: 'stets zu unserer vollen Zufriedenheit', conduct: 'stets einwandfrei', effort: 'stets mit großem Einsatz', bye: 'Wir bedauern das Ausscheiden, danken für die stets gute Zusammenarbeit und wünschen beruflich und persönlich weiterhin viel Erfolg und alles Gute.' },
  '3': { label: 'Befriedigend', work: 'zu unserer vollen Zufriedenheit', conduct: 'einwandfrei', effort: 'mit Einsatz', bye: 'Wir danken für die gute Zusammenarbeit und wünschen für die Zukunft alles Gute.' },
  '4': { label: 'Ausreichend', work: 'zu unserer Zufriedenheit', conduct: 'ohne Beanstandung', effort: 'mit dem erforderlichen Einsatz', bye: 'Wir wünschen für die Zukunft alles Gute.' },
} as const

export const templates: Record<string, Template> = {
  contract: {
    title: 'Arbeitsvertrag', hint: 'Mit allen Angaben, die das Nachweisgesetz verlangt.', folder: 'Vertrag', paper: null,
    fields: [
      { key: 'start', label: 'Beginn', type: 'date' }, { key: 'until', label: 'Befristet bis', type: 'date', hint: 'Leer lassen, wenn unbefristet' },
      { key: 'job', label: 'Tätigkeit', type: 'text' }, { key: 'duties', label: 'Aufgaben', type: 'long' }, { key: 'place', label: 'Arbeitsort', type: 'text' },
      { key: 'hours', label: 'Stunden je Woche', type: 'number' }, { key: 'days', label: 'Arbeitstage je Woche', type: 'number' }, { key: 'pay', label: 'Vergütung', type: 'money' },
      { key: 'payKind', label: 'Vergütung je', type: 'choice', options: { salary: 'Monat', hourly: 'Stunde' } }, { key: 'overtime', label: 'Überstunden', type: 'choice', options: { account: 'Zeitkonto, Ausgleich in Freizeit', pay: 'Auszahlung' } },
      { key: 'leave', label: 'Urlaubstage im Jahr', type: 'number' }, { key: 'probation', label: 'Probezeit in Monaten', type: 'number' }, { key: 'cutoff', label: 'Ausschlussfristen aufnehmen', type: 'yes' }, { key: 'extra', label: 'Besondere Vereinbarungen', type: 'long' },
    ],
    preset: (p) => ({
      start: p.e.start, until: p.e.limitedUntil, job: p.e.jobTitle, duties: '', place: p.client.city, hours: weekHours(p.e), days: daysPerWeek(p.e.week), pay: p.e.salary, payKind: p.e.payKind, overtime: 'account', leave: p.e.vacationDays, probation: 6, cutoff: true, extra: '',
    }),
    body: (p, v) => {
      if (!s(v, 'start') || !s(v, 'job')) throw new AppError('Bitte Beginn und Tätigkeit angeben.', !s(v, 'job') ? 'job' : 'start')
      if (n(v, 'probation') > 6) throw new AppError('Eine Probezeit mit verkürzter Kündigungsfrist dauert höchstens sechs Monate (§ 622 Abs. 3 BGB).', 'probation')
      const minimum = statutoryLeave(n(v, 'days') || 5, year(today()))
      if (n(v, 'leave') < minimum) throw new AppError(`Bei ${german(n(v, 'days'))} Arbeitstagen je Woche sind mindestens ${german(minimum)} Urlaubstage vorgeschrieben (§ 3 BUrlG).`, 'leave')
      const limited = s(v, 'until')
      return {
        heading: limited ? 'Befristeter Arbeitsvertrag' : 'Arbeitsvertrag', intro: [`zwischen ${employer(p.client)} (Arbeitgeber)`, `und ${address(p)} (Arbeitnehmer)`],
        clauses: [
          { title: 'Beginn und Dauer', text: [`Das Arbeitsverhältnis beginnt am ${d(v, 'start')}.`, limited ? `Es ist befristet und endet am ${d(v, 'until')}, ohne dass es einer Kündigung bedarf. Vorher kann es von beiden Seiten ordentlich gekündigt werden.` : 'Es ist auf unbestimmte Zeit geschlossen.', ...(n(v, 'probation') ? [`Die ersten ${german(n(v, 'probation'))} Monate sind Probezeit. In dieser Zeit kann das Arbeitsverhältnis mit einer Frist von zwei Wochen gekündigt werden.`] : [])] },
          { title: 'Tätigkeit und Arbeitsort', text: [`Der Arbeitnehmer wird als ${s(v, 'job')} beschäftigt.${s(v, 'duties') ? ` Zu den Aufgaben gehören: ${s(v, 'duties')}` : ''}`, `Arbeitsort ist ${s(v, 'place') || 'der Betrieb des Arbeitgebers'}. Der Arbeitgeber kann eine andere gleichwertige und zumutbare Tätigkeit zuweisen, die den Kenntnissen des Arbeitnehmers entspricht.`] },
          { title: 'Arbeitszeit', text: [`Die regelmäßige Arbeitszeit beträgt ${german(n(v, 'hours'))} Stunden je Woche, verteilt auf ${german(n(v, 'days'))} Arbeitstage. Ruhepausen und Ruhezeiten richten sich nach dem Arbeitszeitgesetz: mindestens 30 Minuten Pause bei mehr als sechs und 45 Minuten bei mehr als neun Stunden Arbeit sowie elf Stunden Ruhezeit zwischen zwei Arbeitstagen.`, `Der Arbeitgeber darf bei betrieblichem Bedarf Überstunden im gesetzlichen Rahmen anordnen. ${v.overtime === 'pay' ? 'Sie werden mit dem auf eine Stunde entfallenden Teil der Vergütung bezahlt.' : 'Sie werden auf einem Arbeitszeitkonto gutgeschrieben und innerhalb von zwölf Monaten in Freizeit ausgeglichen, sonst ausgezahlt.'}`] },
          { title: 'Vergütung', text: [`Der Arbeitnehmer erhält ${formatEuro(n(v, 'pay'))} brutto je ${v.payKind === 'hourly' ? 'Stunde' : 'Monat'}. Die Vergütung ist am letzten Bankarbeitstag des Monats fällig und wird auf das vom Arbeitnehmer genannte Konto überwiesen.`] },
          { title: 'Urlaub', text: [`Der Urlaub beträgt ${german(n(v, 'leave'))} Arbeitstage im Kalenderjahr. Darin ist der gesetzliche Mindesturlaub von ${german(minimum)} Arbeitstagen enthalten. Der darüber hinausgehende Urlaub wird im Jahr des Ein- und Austritts anteilig gewährt und verfällt, wenn er nicht bis zum 31. März des Folgejahres genommen ist.`] },
          { title: 'Krankheit und Verhinderung', text: ['Der Arbeitnehmer teilt jede Verhinderung und ihre voraussichtliche Dauer unverzüglich mit. Dauert eine Arbeitsunfähigkeit länger als drei Kalendertage, lässt er sie spätestens am darauf folgenden Arbeitstag ärztlich feststellen. Für die Fortzahlung der Vergütung gilt das Entgeltfortzahlungsgesetz.'] },
          { title: 'Verschwiegenheit und Nebentätigkeit', text: ['Der Arbeitnehmer behandelt Betriebs- und Geschäftsgeheimnisse vertraulich, auch nach dem Ende des Arbeitsverhältnisses. Eine Nebentätigkeit zeigt er vorher an. Der Arbeitgeber kann sie untersagen, wenn berechtigte betriebliche Interessen entgegenstehen.'] },
          { title: 'Beendigung', text: ['Für die Kündigung gelten nach der Probezeit die gesetzlichen Fristen. Verlängern sie sich für den Arbeitgeber, gelten die längeren Fristen auch für den Arbeitnehmer. Jede Kündigung muss schriftlich mit eigenhändiger Unterschrift erfolgen, die elektronische Form genügt nicht.', 'Will der Arbeitnehmer geltend machen, dass eine Kündigung unwirksam ist, muss er innerhalb von drei Wochen nach ihrem Zugang Klage beim Arbeitsgericht erheben (§ 4 KSchG).', 'Das Arbeitsverhältnis endet ohne Kündigung mit Ablauf des Monats, in dem der Arbeitnehmer die Regelaltersgrenze der gesetzlichen Rentenversicherung erreicht.'] },
          ...(v.cutoff ? [{ title: 'Ausschlussfristen', text: ['Ansprüche aus dem Arbeitsverhältnis verfallen, wenn sie nicht innerhalb von drei Monaten nach Fälligkeit in Textform geltend gemacht werden. Lehnt die andere Seite ab oder äußert sie sich nicht innerhalb eines Monats, verfallen sie, wenn sie nicht innerhalb von weiteren drei Monaten eingeklagt werden. Das gilt nicht für Ansprüche auf den gesetzlichen Mindestlohn, für Ansprüche, auf die kraft Gesetzes nicht verzichtet werden kann, und nicht bei Vorsatz oder grober Fahrlässigkeit sowie bei Verletzung von Leben, Körper oder Gesundheit.'] }] : []),
          ...(s(v, 'extra') ? [{ title: 'Besondere Vereinbarungen', text: [s(v, 'extra')] }] : []),
          { title: 'Schluss', text: ['Tarifverträge sowie Betriebs- oder Dienstvereinbarungen finden keine Anwendung, soweit sie nicht kraft Gesetzes gelten. Ist eine Bestimmung unwirksam, bleiben die übrigen gültig. Beide Seiten haben eine Ausfertigung erhalten.'] },
        ],
        signatures: ['Arbeitgeber', 'Arbeitnehmer'],
      }
    },
  },
  amendment: {
    title: 'Änderungsvereinbarung', hint: 'Neue Stunden, neue Vergütung oder neue Aufgaben ab einem Tag.', folder: 'Vertrag', paper: null,
    fields: [
      { key: 'from', label: 'Gilt ab', type: 'date' }, { key: 'contractDate', label: 'Vertrag vom', type: 'date' }, { key: 'job', label: 'Neue Tätigkeit', type: 'text', hint: 'Leere Felder bleiben, wie sie sind' }, { key: 'hours', label: 'Neue Stunden je Woche', type: 'number' },
      { key: 'days', label: 'Neue Arbeitstage je Woche', type: 'number' }, { key: 'pay', label: 'Neue Vergütung', type: 'money' }, { key: 'leave', label: 'Neue Urlaubstage', type: 'number' }, { key: 'extra', label: 'Weitere Änderungen', type: 'long' },
    ],
    preset: (p) => ({ from: addMonths(`${today().slice(0, 7)}-01`, 1), contractDate: p.e.start, job: null, hours: null, days: null, pay: null, leave: null, extra: '' }),
    body: (p, v) => {
      const text = [
        s(v, 'job') && `Der Arbeitnehmer wird als ${s(v, 'job')} beschäftigt.`,
        n(v, 'hours') && `Die regelmäßige Arbeitszeit beträgt ${german(n(v, 'hours'))} Stunden je Woche${n(v, 'days') ? `, verteilt auf ${german(n(v, 'days'))} Arbeitstage` : ''}.`,
        n(v, 'pay') && `Die Vergütung beträgt ${formatEuro(n(v, 'pay'))} brutto je ${p.e.payKind === 'hourly' ? 'Stunde' : 'Monat'}.`,
        n(v, 'leave') && `Der Urlaub beträgt ${german(n(v, 'leave'))} Arbeitstage im Kalenderjahr.`,
        s(v, 'extra'),
      ].filter((x): x is string => Boolean(x))
      if (!text.length) throw new AppError('Bitte mindestens eine Änderung angeben.', 'hours')
      return {
        heading: 'Änderung des Arbeitsvertrags', intro: [`zwischen ${employer(p.client)} (Arbeitgeber)`, `und ${address(p)} (Arbeitnehmer)`],
        clauses: [{ title: 'Änderungen', text: [`Der Arbeitsvertrag vom ${d(v, 'contractDate')} wird mit Wirkung ab ${d(v, 'from')} geändert:`, ...text] }, { title: 'Übriger Vertrag', text: ['Alle anderen Vereinbarungen gelten unverändert weiter.'] }], signatures: ['Arbeitgeber', 'Arbeitnehmer'],
      }
    },
  },
  reference: {
    title: 'Arbeitszeugnis', hint: 'Einfaches oder qualifiziertes Zeugnis (§ 109 GewO).', folder: 'Zeugnisse und Schulungen', paper: 'Ein Zeugnis wird auf Papier unterschrieben. Elektronisch geht es nur, wenn der Mitarbeiter einwilligt, und dann mit qualifizierter Signatur.',
    fields: [
      { key: 'kind', label: 'Art', type: 'choice', options: { full: 'Qualifiziert, mit Leistung und Verhalten', simple: 'Einfach, nur Tätigkeit und Dauer', interim: 'Zwischenzeugnis' } }, { key: 'end', label: 'Letzter Tag', type: 'date' }, { key: 'job', label: 'Tätigkeit', type: 'text' }, { key: 'duties', label: 'Aufgaben, eine je Zeile', type: 'long' },
      { key: 'grade', label: 'Leistung', type: 'choice', options: Object.fromEntries(Object.entries(grades).map(([k, g]) => [k, g.label])) }, { key: 'conduct', label: 'Verhalten', type: 'choice', options: Object.fromEntries(Object.entries(grades).map(([k, g]) => [k, g.label])) },
      { key: 'skills', label: 'Fachkenntnisse und Besonderes', type: 'long' }, { key: 'reason', label: 'Grund des Ausscheidens', type: 'choice', options: { own: 'Auf eigenen Wunsch', mutual: 'Im gegenseitigen Einvernehmen', limited: 'Befristung abgelaufen', operational: 'Aus betrieblichen Gründen', none: 'Nicht nennen' } }, { key: 'date', label: 'Ausgestellt am', type: 'date' },
    ],
    preset: (p) => ({ kind: p.e.end ? 'full' : 'interim', end: p.e.end, job: p.e.jobTitle, duties: '', grade: '2', conduct: '2', skills: '', reason: 'own', date: p.e.end ?? today() }),
    body: (p, v) => {
      if (!s(v, 'job')) throw new AppError('Bitte die Tätigkeit angeben.', 'job')
      const interim = v.kind === 'interim'
      if (!interim && !s(v, 'end')) throw new AppError('Bitte den letzten Tag angeben.', 'end')
      const title = p.e.sex === 'w' ? 'Frau' : p.e.sex === 'm' ? 'Herr' : ''
      const who = [title, p.e.lastName].filter(Boolean).join(' ') || p.name
      const work = grades[(s(v, 'grade') || '2') as keyof typeof grades]
      const conduct = grades[(s(v, 'conduct') || '2') as keyof typeof grades]
      const duties = s(v, 'duties').split('\n').map((x) => x.trim()).filter(Boolean)
      const reason = { own: `${who} verlässt uns zum ${d(v, 'end')} auf eigenen Wunsch.`, mutual: `Das Arbeitsverhältnis endet zum ${d(v, 'end')} im gegenseitigen Einvernehmen.`, limited: `Das Arbeitsverhältnis endet zum ${d(v, 'end')} mit Ablauf der Befristung.`, operational: `Das Arbeitsverhältnis endet zum ${d(v, 'end')} aus betrieblichen Gründen.`, none: `Das Arbeitsverhältnis endet zum ${d(v, 'end')}.` }[s(v, 'reason') as 'own'] ?? ''
      return {
        heading: interim ? 'Zwischenzeugnis' : 'Arbeitszeugnis',
        clauses: [
          { text: [`${[title, p.name].filter(Boolean).join(' ')}${p.e.birthDate ? `, geboren am ${formatDate(p.e.birthDate)},` : ''} ${interim ? `ist seit dem ${formatDate(p.e.start)}` : `war vom ${formatDate(p.e.start)} bis zum ${d(v, 'end')}`} in unserem Unternehmen als ${s(v, 'job')} ${interim ? 'beschäftigt' : 'tätig'}.`, ...(duties.length ? [`Zu den Aufgaben ${interim ? 'gehören' : 'gehörten'} insbesondere:\n${duties.map((x) => `•  ${x}`).join('\n')}`] : [])] },
          ...(v.kind === 'simple' ? [] : [
            { text: [...(s(v, 'skills') ? [s(v, 'skills')] : []), `${who} ${interim ? 'erledigt' : 'erledigte'} die übertragenen Aufgaben ${work.effort} und ${work.work}.`] },
            { text: [`Das Verhalten gegenüber Vorgesetzten, Kolleginnen und Kollegen sowie Kundinnen und Kunden ${interim ? 'ist' : 'war'} ${conduct.conduct}.`] },
          ]),
          { text: interim ? [`Dieses Zwischenzeugnis wird auf Wunsch von ${who} ausgestellt.`] : [reason, ...(v.kind === 'simple' ? [] : [work.bye])] },
          { text: [`${p.client.city ?? ''}, ${d(v, 'date')}`] },
        ],
        signatures: [p.client.name],
      }
    },
  },
  warning: {
    title: 'Abmahnung', hint: 'Beschreibt den Vorfall, rügt ihn und nennt die Folgen einer Wiederholung.', folder: 'Abmahnungen', paper: 'Lassen Sie sich den Empfang bestätigen oder übergeben Sie das Schreiben vor Zeugen.',
    fields: [{ key: 'date', label: 'Datum des Schreibens', type: 'date' }, { key: 'happenedOn', label: 'Tag des Vorfalls', type: 'date' }, { key: 'what', label: 'Was genau ist passiert?', type: 'long', hint: 'Ort, Uhrzeit, Beteiligte. Nur ein Vorfall je Abmahnung.' }, { key: 'duty', label: 'Welche Pflicht wurde verletzt?', type: 'long' }, { key: 'expected', label: 'Was erwarten Sie künftig?', type: 'long' }],
    preset: () => ({ date: today(), happenedOn: today(), what: '', duty: '', expected: '' }),
    body: (p, v) => {
      if (s(v, 'what').length < 20) throw new AppError('Bitte den Vorfall genau beschreiben. Ohne Einzelheiten ist eine Abmahnung unwirksam.', 'what')
      if (!s(v, 'duty')) throw new AppError('Bitte angeben, welche Pflicht verletzt wurde.', 'duty')
      return {
        heading: 'Abmahnung', intro: [address(p), `${p.client.city ?? ''}, ${d(v, 'date')}`],
        clauses: [
          { text: [`Guten Tag ${p.name},`, `folgendes Verhalten gibt uns Anlass zu dieser Abmahnung. Am ${d(v, 'happenedOn')}: ${sentence(v, 'what')}`] },
          { text: [`Damit haben Sie gegen Ihre Pflichten aus dem Arbeitsverhältnis verstoßen: ${sentence(v, 'duty')}`] },
          { text: [`Wir fordern Sie auf, sich künftig vertragsgemäß zu verhalten.${s(v, 'expected') ? ` Wir erwarten: ${sentence(v, 'expected')}` : ''}`, 'Wiederholt sich dieses oder ein gleichartiges Verhalten, müssen Sie mit der Kündigung Ihres Arbeitsverhältnisses rechnen.', 'Ein Exemplar dieses Schreibens nehmen wir in Ihre Personalakte. Sie können dazu eine Gegendarstellung abgeben, die wir ebenfalls in die Akte legen.'] },
        ],
        signatures: [p.client.name, 'Erhalten am (Datum, Mitarbeiter)'],
      }
    },
  },
  termination: {
    title: 'Kündigung durch den Arbeitgeber', hint: 'Ordentliche Kündigung mit der gesetzlichen Frist.', folder: 'Vertrag', paper: 'Nur mit eigenhändiger Unterschrift auf Papier wirksam (§ 623 BGB). Gibt es einen Betriebsrat, muss er vorher angehört werden.',
    fields: [{ key: 'date', label: 'Datum des Schreibens', type: 'date' }, { key: 'received', label: 'Übergabe voraussichtlich am', type: 'date' }, { key: 'end', label: 'Ende des Arbeitsverhältnisses', type: 'date', hint: 'Leer lassen: nach der gesetzlichen Frist' }, { key: 'release', label: 'Unter Anrechnung von Urlaub freistellen', type: 'yes' }],
    preset: () => ({ date: today(), received: today(), end: null, release: false }),
    body: (p, v) => {
      const legal = noticeEnd({ start: p.e.start, received: s(v, 'received') || today(), by: 'employer', probationUntil: p.e.probationUntil })
      const end = s(v, 'end') || legal.end
      if (end < legal.end) throw new AppError(`Die gesetzliche Frist ist nicht eingehalten. Frühestes Ende: ${formatDate(legal.end)}. ${legal.rule}.`, 'end')
      return {
        heading: 'Kündigung des Arbeitsverhältnisses', intro: [address(p), `${p.client.city ?? ''}, ${d(v, 'date')}`],
        clauses: [
          { text: [`Guten Tag ${p.name},`, `hiermit kündigen wir das mit Ihnen seit dem ${formatDate(p.e.start)} bestehende Arbeitsverhältnis ordentlich und fristgerecht zum ${formatDate(end)}, hilfsweise zum nächstmöglichen Termin.`] },
          ...(v.release ? [{ text: ['Bis zum Ende des Arbeitsverhältnisses stellen wir Sie unwiderruflich unter Fortzahlung der Vergütung von der Arbeit frei. Resturlaub und Guthaben auf dem Arbeitszeitkonto werden dabei angerechnet.'] }] : []),
          { text: ['Wollen Sie geltend machen, dass die Kündigung unwirksam ist, müssen Sie innerhalb von drei Wochen nach Zugang dieses Schreibens Klage beim Arbeitsgericht erheben (§ 4 KSchG).', 'Bitte melden Sie sich spätestens drei Monate vor dem Ende des Arbeitsverhältnisses bei der Agentur für Arbeit arbeitsuchend. Liegen weniger als drei Monate dazwischen, müssen Sie das innerhalb von drei Tagen nach Erhalt dieses Schreibens tun, sonst droht eine Sperrzeit beim Arbeitslosengeld (§ 38 SGB III).', 'Ihre Arbeitspapiere und ein Zeugnis erhalten Sie zum Ende des Arbeitsverhältnisses.'] },
        ],
        signatures: [p.client.name, 'Erhalten am (Datum, Mitarbeiter)'],
      }
    },
  },
}

/** Reasons to talk to a lawyer before a dismissal. */
export function dismissalWarnings(db: Db, p: Person): string[] {
  const now = today()
  const profile = profileOf(db, p.e.id)
  const list = listAbsences(db, p.client.id, { employeeId: p.e.id, from: addMonths(now, -4), status: ['approved', 'requested'] })
  return [
    (profile.expecting && addMonths(profile.expecting, 4) >= now) || list.some((a) => a.kind === 'maternity') ? 'Kündigungsschutz in der Schwangerschaft und bis vier Monate nach der Entbindung (§ 17 MuSchG).' : '',
    list.some((a) => a.kind === 'parental' && a.end >= now) ? 'Kündigungsschutz rund um die Elternzeit (§ 18 BEEG).' : '',
    p.e.disability && (p.e.disability.degree >= 50 || p.e.disability.equal) ? 'Vor der Kündigung muss das Integrationsamt zustimmen (§ 168 SGB IX).' : '',
    p.e.kind === 'trainee' ? 'Nach der Probezeit können Auszubildende nur aus wichtigem Grund gekündigt werden (§ 22 BBiG).' : '',
    p.e.limitedUntil ? 'Ein befristeter Vertrag kann nur ordentlich gekündigt werden, wenn das vereinbart ist (§ 15 Abs. 4 TzBfG).' : '',
  ].filter(Boolean)
}

export function templatePdf(p: Person, key: string, values: Values, checked: boolean): Promise<Uint8Array> {
  const t = templates[key]
  if (!t) throw new AppError('Diese Vorlage gibt es nicht.', undefined, 404)
  const doc = t.body(p, values)
  const numbered = doc.clauses.some((c) => c.title)
  const mark = checked ? '' : 'Entwurf nach Muster. Vor der Verwendung anwaltlich prüfen lassen.'
  const content: Content[] = [
    { text: p.client.name, bold: true, fontSize: 11, color: ink.accent }, { text: [p.client.street, [p.client.zip, p.client.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), style: 'muted', margin: [0, 0, 0, 28] },
    { text: doc.heading, style: 'title', margin: [0, 0, 0, 12] },
    ...(doc.intro ?? []).map((text): Content => ({ text, margin: [0, 0, 0, 4] })),
    ...(doc.intro ? [{ text: '', margin: [0, 0, 0, 8] } as Content] : []),
    ...doc.clauses.map((c, i): Content => ({ stack: [...(c.title ? [{ text: numbered ? `§ ${i + 1} ${c.title}` : c.title, bold: true, margin: [0, 8, 0, 3] } as Content] : []), ...c.text.map((text): Content => ({ text, margin: [0, 0, 0, 5] }))], unbreakable: c.text.join('').length < 900 })),
    { columns: doc.signatures.map((label): Content => ({ stack: [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.6, lineColor: ink.muted }] }, { text: label, style: 'muted', fontSize: 8, margin: [0, 3, 0, 0] }] })), margin: [0, 48, 0, 0], unbreakable: true } as Content,
  ]
  return renderPdf({
    info: { title: `${doc.heading} ${p.name}` }, pageMargins: [68, 56, 56, 60], defaultStyle: { fontSize: 10, lineHeight: 1.3 }, content,
    footer: (page: number, pages: number) => ({ margin: [68, 18, 56, 0], columns: [{ text: mark, style: 'muted', fontSize: 7.5 }, { text: pages > 1 ? `Seite ${page} von ${pages}` : '', alignment: 'right', style: 'muted', fontSize: 7.5 }] }),
  })
}
