import { addDays, formatDate } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { ownPay } from '../../../core/payroll/jobs.ts'
import { monthDays } from '../../../core/payroll/month.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { weekHours } from '../../../core/payroll/record.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { asked, payTypes, requestKind, type RequestKindName } from '../../../core/payroll/requestKinds.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import type { XmlFields } from '../../../core/payroll/xmlSchema.ts'
import { inBranch, type SvYear, svParams } from '../../../core/payroll/sv.ts'
import { referenceMonths, referenceNet } from './maternity.ts'
import { a1Sheet } from './requestA1.ts'
import { sideIncome, workCertificate } from './requestAgency.ts'
import { childSick, companion, earlierIllnesses, illnessTable, injury, rehabilitation, sickPay } from './requestBenefits.ts'
import { decimals as hours, hundredths, jobEnd, monthOf } from './requestPay.ts'
import { type Fields, monthTables, monthsOf, type Part, type RequestSheet, type SheetInput, type SheetTable, yes } from './requestParts.ts'
import { exceptionSheet } from './requestException.ts'
import { copayData, parentalData } from './requestPayData.ts'
import { payrollSettings } from './settings.ts'

const euro = formatEuro

function maternityPay(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const payType = String(i.answers.payType ?? '')
  const last3 = referenceMonths(i.person, i.absences, i.start).map((m): [string, Slip] => [m, i.person.known.get(m)!.slip])
  const net = last3.map(([m]) => referenceNet(i.person, m, i.start).net)
  const limit = payType === '2' ? 390_00 : 403_00
  const above = net.length > 0 && net.every((n) => n > limit)
  const day = addDays(i.start, -1)
  const off = i.absences.find((x) => x.start <= day && x.end >= day && x.kind !== 'vacation' && x.kind !== 'special' && x.kind !== 'training')
  const missing = !off ? '00 keine' : off.kind === 'sick' ? (monthDays(e, monthOf(day), i.absences).states.sickPay ? '02 Entgeltersatzleistung' : '00 keine') : off.kind === 'unpaid' ? '01 unbezahlter Urlaub' : off.kind === 'unexcused' ? '03 unentschuldigt' : off.kind === 'parental' ? '04 Elternzeit' : off.kind === 'childSick' ? '02 Entgeltersatzleistung' : '99 sonstige'
  const ending = e.end && e.end <= addDays(i.start, 150) ? jobEnd(e, i.answers.endGiven ? String(i.answers.endGiven) : null) : null
  const jobs = i.person.record(monthOf(i.start)).otherJobs
  const hourly = payType === '1'
  const states = last3.map(([m]) => monthDays(i.person.record(m), m, i.absences).states)
  const away = (n: number, kinds: ('unexcused' | 'unpaid' | 'childSick' | 'sickPay' | 'parental')[]) => kinds.reduce((sum, k) => sum + (states[n]![k]?.[hourly ? 'hours' : 'workdays'] ?? 0), 0)
  const months = last3.map(([, s], n) => {
    const worked = (test: (nr: string) => boolean) => s.lines.reduce((sum, l) => (l.kind === 'earning' && l.unit === 'hour' && l.percent === 100 && test(l.nr) ? sum + (l.quantity ?? 0) : sum), 0)
    return { from: s.days.from, to: s.days.to, hours: worked(() => true), extra: worked((nr) => nr === '1100'), missed: away(n, ['unexcused']), excused: away(n, ['unpaid', 'childSick', 'sickPay', 'parental']), net: net[n]! }
  })
  const row = (label: string, cell: (m: (typeof months)[number]) => string) => [label, ...months.map(cell)]
  const name = hourly ? 'Stunden' : 'Arbeitstage'
  const detailed = months.length > 0 && (!above || jobs || ending !== null)
  const table: SheetTable = {
    title: 'Letzte drei Kalendermonate', columns: ['', ...months.map((_, n) => `Monat ${n + 1}`)],
    rows: [
      row('Beginn', (m) => formatDate(m.from)), row('Ende', (m) => formatDate(m.to)),
      ...(hourly ? [row('Bezahlte Stunden', (m) => hours(m.hours)), row('Davon Mehrarbeit', (m) => hours(m.extra))] : []),
      row(`Unbezahlte ${name}, unentschuldigt`, (m) => hours(m.missed)), row(`Unbezahlte ${name}, entschuldigt`, (m) => hours(m.excused)),
      row('Netto', (m) => euro(m.net)),
    ],
  }
  const unit = hourly ? 'std' : 'tage'
  const count = (n: number) => (hourly ? hundredths(n) : Math.ceil(n))
  const record: FieldValues = {
    'schutzfr-beginn': i.start, 'bv-beginn': e.start, letzttag: day, ...(ending ? { 'ende-bv-am': ending.values['ende-bv-am'], 'ende-bv-zum': ending.values['ende-bv-zum'], 'bv-gekuend': ending.values.grundbeend } : {}),
    fehlzeit: Number(missing.slice(0, 2)), 'ae-ueber': above ? 'J' : 'N', entgart: payType, ...(!above || jobs ? { 'az-woech': hundredths(weekHours(e)) } : {}),
    ...Object.assign({}, ...(detailed ? months : []).map((m, k) => {
      const n = k + 1
      return { [`beginn-${n}`]: m.from, [`ende-${n}`]: m.to, ...(hourly ? { [`bezaz-${n}`]: hundredths(m.hours), [`mastd-${n}`]: hundredths(m.extra) } : {}), [`az-unent-${unit}-${n}`]: count(m.missed), [`az-entsch-${unit}-${n}`]: count(m.excused), [`netto-${n}`]: m.net }
    })),
  }
  return {
    until: 'Zu Beginn der Schutzfrist',
    fields: [
      ['Beginn der Schutzfrist', formatDate(i.start)], ['Beginn der Beschäftigung', formatDate(e.start)], ['Letzter Tag mit Entgelt vor der Entbindung', formatDate(day)], ...(ending?.fields ?? []),
      ['Fehlzeit am Tag vor der Schutzfrist', missing], [`Netto in drei Monaten regelmäßig über ${limit / 100} €`, net.length > 0 && yes(above)], ['Entgeltart', payType && `${payType} ${payTypes[payType as keyof typeof payTypes]}`],
      ['Wöchentliche Arbeitszeit', (!above || jobs) && `${hours(weekHours(e))} Stunden`],
    ],
    tables: detailed ? [table] : [], record: { DBMU: [record], rueckmeldung: 'N' },
    gaps: [...(last3.length ? [] : ['Abgerechneter Monat vor der Schutzfrist']), ...(ending?.gap ? [ending.gap] : [])],
    warnings: [e.contributionGroup[0] === '0' || e.privateHealth ? 'Ohne gesetzliche Krankenkasse zahlt das Bundesamt für Soziale Sicherung das Mutterschaftsgeld auf Antrag der Mitarbeiterin.' : '', last3.length > 0 && last3.length < 3 ? 'Es sind weniger als drei Monate abgerechnet.' : ''].filter(Boolean),
  }
}

function priorSick(i: SheetInput): Part {
  const list = earlierIllnesses(i, i.start)
  return {
    until: 'Vor dem Ende der sechs Wochen',
    fields: [['Grund der Anforderung', '1 Arbeitsunfähigkeit wegen Krankheit'], ['Beginn der aktuellen Arbeitsunfähigkeit', formatDate(i.start)], ['Zu prüfende frühere Krankheiten', list.length || null]],
    tables: illnessTable(list), record: { DBVO: [{ grundav: 1, 'au-ab-ag': i.start, list: list.map((x) => ({ 'beginn-au': x.start, 'ende-au': x.end })) }], rueckmeldung: 'N' },
    gaps: list.length ? [] : ['Eine frühere Krankheit in den letzten zwölf Monaten'],
  }
}

function severalJobs(i: SheetInput): Part {
  const { months, gaps } = monthsOf(i)
  const own = new Map(months.map((m) => {
    const year = Number(m.slice(0, 4))
    const slips = [...i.person.known].filter(([x]) => x.startsWith(`${year}-`) && x <= m).sort(([x], [y]) => x.localeCompare(y)).map(([, k]) => k.slip)
    return [m, ownPay(slips, i.person.year(year, '0000'), svParams(year as SvYear))] as const
  }))
  const branches = [['Krankenversicherung', 0, 'kv'], ['Pflegeversicherung', 3, 'pv'], ['Rentenversicherung', 1, 'rvAlv'], ['Arbeitslosenversicherung', 2, 'alv']] as const
  const row = (part: 'regular' | 'once') => branches.map(([name, at, key]): [string, (m: string) => string] => [`${part === 'once' ? 'Einmalig' : 'Laufend'}, ${name}`, (m) => (/[1-4]/.test(i.person.record(m).contributionGroup[at]!) ? euro(inBranch(own.get(m)![part], key)) : 'keine Pflicht')])
  return {
    until: i.answers.asked ? `Abgeben bis ${formatDate(addDays(String(i.answers.asked), 42))}, möglichst mit der nächsten Abrechnung` : 'Mit der nächsten Abrechnung',
    fields: [['Angefordert am', i.answers.asked && formatDate(String(i.answers.asked))]],
    tables: monthTables(months, [['SV-Tage', (m) => String(i.person.known.get(m)!.slip.days.sv)], ...row('regular'), ...row('once')]), gaps,
  }
}

const builders: Record<RequestKindName, (i: SheetInput) => Part> = {
  sick: sickPay, childSick, companion, injury, childInjury: childSick, rehab: rehabilitation, retraining: rehabilitation, retrainingAccident: rehabilitation, retrainingAgency: rehabilitation,
  maternity: maternityPay, prior: priorSick, multi: severalJobs, parental: parentalData, copay: copayData, work: workCertificate, sideIncome, exception: exceptionSheet, a1: a1Sheet,
}
/** What the data record of a certificate says: blocks of a record with positions, or elements of an XML record. */
export function requestRecord(i: SheetInput): { blocks: FieldValues | null; xml: XmlFields | null } {
  const { record = null, xml = null } = builders[i.kind](i)
  return { blocks: record, xml }
}

export function requestSheet(i: SheetInput): RequestSheet {
  const e = i.person.record(monthOf(i.start))
  const s = payrollSettings(i.client)
  const kind = requestKind(i.kind)
  const own = builders[i.kind](i)
  const head: Fields = [
    ['Meldung', /^[A-Z]/.test(kind.code) ? kind.title : `${kind.code} ${kind.title}`], ['Betriebsnummer des Arbeitgebers', s.companyNumber], ['Name des Arbeitgebers', i.client.name], ['Krankenkasse', e.insurer && `${insurerName(e.insurer)} (${e.insurer})`],
    ['Personalnummer', i.number], ['Versicherungsnummer', e.svNumber], ['Name', e.lastName], ['Vorname', e.firstName], ['Geburtsdatum', e.birthDate && formatDate(e.birthDate)],
  ]
  const open = asked(i.kind, i.answers).filter((q) => !q.optional && q.type !== 'yes' && (i.answers[q.key] === undefined || i.answers[q.key] === null || i.answers[q.key] === '')).map((q) => q.label)
  return {
    until: own.until ?? '', tables: own.tables ?? [], warnings: own.warnings ?? [],
    fields: [...head, ...own.fields].filter((f): f is [string, string | number] => f[1] !== null && f[1] !== undefined && f[1] !== false && f[1] !== '').map(([k, v]) => [k, String(v)]),
    gaps: [...(s.companyNumber ? [] : ['Betriebsnummer des Arbeitgebers']), ...open, ...(own.gaps ?? [])],
  }
}
