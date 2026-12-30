import { addDays, addMonths, endOfMonth, formatDate, formatMonth, type IsoDate } from '../../../core/dates.ts'
import { formatEuro as euro } from '../../../core/money.ts'
import { type AgencyMonth, agencyPay, fewDays, isLong, monthsBack, payPeriods, type PayPeriod, reported } from '../../../core/payroll/agencyPay.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { type Answers, asked } from '../../../core/payroll/requestKinds.ts'
import { absencesOf, answersAsFields, closedMonths, earlierPay, flag, forgottenEnd, gapBlocks, gapTable, hoursTable, latest, payTable, status, table, text, unknownMonths, workHours, workplace } from './agencyParts.ts'
import { hundredths } from './requestAmounts.ts'
import type { Part, SheetInput } from './requestParts.ts'

/** Arbeitsbescheinigung (DSAB), Verfahrensbeschreibung BEA 4.6. */
const otherNames = { 1: 'Übergangsbereich', 2: 'Kurzarbeit', 5: 'Wertguthaben', 6: 'Altersteilzeit' } as const

const pays = (i: SheetInput, last: string): AgencyMonth[] => closedMonths(i, last, (slip, month) => {
  if (!/[12]/.test(i.person.record(month).contributionGroup[2]!) && slip.partialRetirement === undefined) return null
  return agencyPay(slip, slip.lines.some((l) => l.shortTime) ? i.person.slip(month, 0, { full: true }) : null)
})
export const wholeYears = (from: IsoDate, to: IsoDate): number => {
  let n = 0
  while (addMonths(from, 12 * (n + 1)) <= addDays(to, 1)) n += 1
  return n
}

export function workCertificate(i: SheetInput): Part {
  const a = Object.fromEntries(asked('work', i.answers).map((q) => [q.key, i.answers[q.key] ?? null])) as Answers
  const [left, exhausted, released] = [i.start, a.exhausted ? String(a.exhausted) : null, a.releasedFrom ? String(a.releasedFrom) : null]
  const e = i.person.recordOn(left)
  const contractEnd = a.contractEnd ? String(a.contractEnd) : exhausted ? null : left
  // With an agreed paid release the months up to the end of the contract count.
  const end = released && a.agreedRelease === true && contractEnd ? contractEnd : exhausted ? addDays(exhausted, -1) : left
  const month = (exhausted ? left : end).slice(0, 7)
  const last = a.settled === true ? month : addMonths(`${month}-01`, -1).slice(0, 7)
  const start = latest(e.start, i.person.history[0]?.validFrom ?? e.start)

  const gaps = absencesOf(i, e, exhausted, contractEnd)
  const typed = earlierPay(i)
  const all = [...typed, ...payPeriods(pays(i, last), gaps)]
  const list = reported(all, end, a.long === true).filter((p) => p.from <= end)
  const inside = (g: (typeof gaps)[number]) => list.some((p) => g.start <= endOfMonth(p.from) && (g.end ?? '9999-12-31') >= `${p.from.slice(0, 7)}-01`)
  const missed = gaps.filter((g) => (g.end ?? '9999-12-31') >= monthsBack(end, 60) && (inside(g) || isLong(g)))

  const known = status(i, start, end, e.activityKey)
  const work = workHours(i, start, end, 42, true)
  const place = workplace(i, e)
  const cared = (p: PayPeriod): FieldValues => {
    const c = work.cared.find((x) => x.from <= p.to && x.to >= p.from)
    return c ? { mia: 'J', miabeg: latest(c.from, p.from), miaend: c.to < p.to ? c.to : p.to } : { mia: 'N' }
  }

  const years = wholeYears(e.start, contractEnd ?? end)
  const [ended, limited, paid] = [text(a, 'endedBy'), text(a, 'limited') || 'N', a.benefits === 'J' || a.benefits === 'U']
  const given = /[1-5]/.test(ended)
  const day = (key: string) => (a[key] ? String(a[key]) : null)
  const sure = (key: string) => (paid ? text(a, key) || 'N' : 'N')
  const DBKE: FieldValues = {
    avend: contractEnd, bvend: left, avbfr: limited, avletztrl: last.replace('-', ''),
    ...(limited === 'N' ? {} : { avbfschr: flag(a.limitedWritten), avbfursp: day('limitedFirst'), avbfabschl: day('limitedSigned'), vlbav: a.extendedOn ? 'J' : 'N', avbfabvl: day('extendedOn'), bfhg: day('extendedTo'), avbfrl: flag(a.goingOn) }),
    ...(given ? {
      avkueam: day('givenOn'), avkuezvb: flag(a.extra), kf: Number(a.notice ?? 0), kfze: Number(a.noticeUnit ?? 0), kfbz: Number(a.noticeTo ?? 0), ka: flag(a.protected), okgl: flag(a.onlyPaid),
      ...(a.protected === true ? { kau: flag(a.forever), ...(a.forever === true ? { kauaug: flag(a.important) } : {}) } : {}), ...(a.onlyPaid === true ? { okglfg: flag(a.onlyPaidReason) } : {}),
    } : {}),
    ...(ended && ended !== '0' ? { avkuedu: Number(ended) } : {}),
    ...(released ? { avuwfwz: flag(a.agreedRelease), avuwfwzbeg: released } : {}),
    ...(ended === '1' ? { avkuesch: flag(a.written), avkueschukl: text(a, 'lawsuit'), avkuezust: Number(a.delivered ?? 0) } : {}),
    ...(/[135]/.test(ended) ? { avkuebetr: flag(a.offer), avkueal: flag(a.conduct), ...(a.conduct === true ? { avkuealam: flag(a.warned), avamdat: day('warnedOn') } : {}) } : {}),
    ...(/[145]/.test(ended) ? { saw: text(a, 'social'), ...(a.social === 'J' && a.socialAgency ? { sawprsc: text(a, 'socialAgency').slice(0, 3) } : {}) } : {}), ...(/[35]/.test(ended) ? { agkueam: day('wouldBeOn'), agkuezu: day('wouldBeTo') } : {}),
    avenlz: text(a, 'benefits'), avenlzg: a.unsure ? Number(a.unsure) : 0, abf: sure('severance'), bvegen: sure('paidOn'), avenuag: sure('vacationPaid'), avenvl: sure('earlyRetirement'),
    // Less than a year counts as one: the field may not be empty beside a severance pay.
    ...(sure('severance') === 'J' ? { abfhoe: Number(a.severancePay ?? 0), betzu: Math.min(99, Math.max(1, years)), ...(a.offer === true ? { abfmonat: flag(a.halfPay) } : {}), ...(/[2-5]/.test(ended) ? { abfgez: flag(a.anyway) } : {}) } : {}),
    ...(sure('paidOn') === 'J' ? { bvegenb: day('paidOnUntil') } : {}), ...(sure('vacationPaid') === 'J' ? { bvenur: day('vacationUntil') } : {}),
    ...(sure('earlyRetirement') === 'J' ? { avenvgb: day('earlyFrom'), avenvg: Number(a.earlyShare ?? 0) * 100 } : {}),
  }
  const record: FieldValues = {
    avbeg: e.start, DBKE: [DBKE], ...place.blocks, ...known.blocks, DBSA: [{ ...known.blocks.DBSA[0], knapprv: 'N' }],
    DBAZ: work.list.map((x, n) => ({ azwoech: hundredths(x.hours), ...(n ? { azvg: hundredths(work.full), azaegr: x.reason, azaebeg: x.from } : {}) })),
    DBEN: list.map((p) => ({ monatbeg: p.from, monatend: p.to, svbreglf: p.regular, svbrege: p.once, ...(p.other && p.regular + p.once > 0 ? { fibr: p.other.amount, fibgr: p.other.reason } : {}), ...cared(p) })),
    ...gapBlocks(missed),
  }
  const idle = missed.find((g) => g.kind !== 11 && (g.end ?? '9999-12-31') >= left && g.start <= left && ![9, 10].includes(g.kind))
  return {
    until: 'Sofort nach dem Ende der Beschäftigung und der letzten Abrechnung',
    fields: [
      ['Beginn des Arbeitsverhältnisses', formatDate(e.start)], ['Letzter Tag der Beschäftigung', formatDate(left)], ['Ende des Arbeitsverhältnisses', contractEnd ? formatDate(contractEnd) : 'besteht weiter'], ['Letzter abgerechneter Monat', formatMonth(last)],
      ...known.fields, place.field, ...answersAsFields('work', a, ['contractEnd', 'settled', 'long', 'placeCountry', 'placeZip', 'placeCity']), ['Jahre im Betrieb', DBKE.betzu as number | undefined],
    ],
    tables: [
      payTable('Beitragspflichtiges Entgelt in der Arbeitslosenversicherung', ['Laufend', 'Einmalig'], list, (p) => (p.other ? [`${euro(p.other.amount)}, ${otherNames[p.other.reason]}`] : [])),
      ...gapTable(missed, 'Fehlzeiten in fünf Jahren'), ...hoursTable(work.list, work.full),
      ...table('Weniger Entgelt wegen Pflege', ['Ab', 'Bis'], work.cared.map((c) => [formatDate(c.from), formatDate(c.to)])), ...known.tables,
    ],
    record,
    gaps: [
      ...(list.length ? [] : ['Abgerechneter Monat mit Beiträgen zur Arbeitslosenversicherung']), ...(i.person.known.has(last) || !i.person.known.size || last < e.start.slice(0, 7) ? [] : [`Festgeschriebene Abrechnung ${formatMonth(last)}`]), ...(e.activityKey ? [] : ['Tätigkeitsschlüssel']),
      ...(a.benefits === 'U' && [a.severance, a.paidOn, a.vacationPaid, a.earlyRetirement].includes('J') ? ['Leistung mit „Ja“, wenn eine der Zahlungen feststeht'] : []),
      ...unknownMonths(i, monthsBack(end, a.long === true || fewDays(all, end) ? 24 : 12), typed), ...work.gaps, ...place.gaps, ...forgottenEnd(i, left), ...(a.socialAgency && !/^\d{3}(\d{2})?$/.test(text(a, 'socialAgency')) ? ['Nummer der Agentur für Arbeit mit drei oder fünf Ziffern'] : []),
    ],
    warnings: [
      idle ? `Vom ${formatDate(idle.start)} an gab es kein Entgelt. Letzter Tag der Beschäftigung ist dann der ${formatDate(addDays(idle.start, -1))}.` : '',
      list.some((p) => p.split) ? 'In Monaten mit einer Unterbrechung ist das Entgelt nach bezahlten Arbeitstagen aufgeteilt. Bitte prüfen Sie diese Monate.' : '',
      !/[12]/.test(e.contributionGroup[2]!) ? 'Die Beschäftigung war zuletzt frei von Beiträgen zur Arbeitslosenversicherung.' : '',
    ].filter(Boolean),
  }
}
