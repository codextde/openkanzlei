import { addDays, addMonths, formatDate, type IsoDate } from '../../../core/dates.ts'
import { newClaimNote } from '../../../core/payroll/aag.ts'
import { receivingOffice } from '../../../core/payroll/params.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { claimCancellation, claimRecord, type ClaimSource, type Firm, type SvFrame } from '../../../core/payroll/svBuild.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { Case } from './compute.ts'
import type { LevyClaim } from './levies.ts'
import { claimRows, filedClaims } from './levyRegister.ts'
import { protectionStart, referenceMonths, referenceNet } from './maternity.ts'
import { amounts, plain } from './requestAmounts.ts'
import { absences, type Employee, recordAt } from './service.ts'
import { svFileSettings } from './settings.ts'
import type { SvItem } from './svFiles.ts'
import { sentRecords, sentValues } from './svSent.ts'

type Away = ReturnType<typeof absences>
/** The protection begins six weeks before the expected day (§ 3 Abs. 1 MuSchG). */
function expectedBirth(away: Away, from: IsoDate): IsoDate | null {
  const near = away.filter((a) => a.kind === 'maternity' && a.end >= from).sort((a, b) => a.start.localeCompare(b.start))[0]
  return near ? addDays(protectionStart(away, near.start), 42) : null
}
function protection(person: Case, away: Away, c: LevyClaim) {
  const from = protectionStart(away, c.from)
  let to = c.to
  for (let next = away.find((a) => a.kind === 'maternity' && a.start <= addDays(to, 1) && a.end > to); next; next = away.find((a) => a.kind === 'maternity' && a.start <= addDays(to, 1) && a.end > to)) to = next.end
  const months = referenceMonths(person, away, from).map((m) => referenceNet(person, m, from))
  const mean = (pick: (m: (typeof months)[number]) => number) => (months.length ? Math.round(months.reduce((n, m) => n + pick(m), 0) / months.length) : 0)
  // 13 euros a day come from the insurer (§ 20 Abs. 1 MuSchG).
  return { from, to, gross: mean((m) => m.slip.sv.regular), net: mean((m) => m.net), daily: Math.round(c.refund / Math.max(1, c.days)) + 13_00 }
}

interface Office {
  firm: Firm
  contact: ClaimSource['contact']
  id: (...parts: (string | number)[]) => string
  caseOf: (e: Employee) => Case
  people: Map<number, Employee>
}
/** Refund claims of a month that wait, and claims that are withdrawn whenever that was decided. */
export function levyItems(db: Db, client: Client, month: string, x: SvFrame, o: Office): SvItem[] {
  const { bank } = svFileSettings(client)
  const claims = claimRows(db, client, Number(month.slice(0, 4))).filter((c) => c.month === month && c.state === 'open' && (c.refund > 0 || c.days === 0)).map((c): SvItem => {
    const e = o.people.get(c.employeeId)!
    const person = o.caseOf(e)
    const away = absences(db, client.id, { employeeId: e.id })
    const birth = expectedBirth(away, c.from)
    const note = c.note ?? newClaimNote
    const id = o.id(e.number, 'claim', c.type, month, c.start, ...(c.round ? [c.round] : []))
    const nextMonth = [addMonths(`${month}-01`, 1), x.created].sort().at(-1)!.slice(0, 7)
    return {
      id, about: { what: 'claim', number: e.number, key: c.type, month, start: c.start }, procedure: 'refund', receiver: receivingOffice(c.insurerId), who: fullName(e), title: `${c.reason}, ${formatDate(c.from)} bis ${formatDate(c.to)}`, claim: { employeeId: e.id, month, kind: c.type, start: c.start, note, offHours: c.offHours },
      gaps: [
        ...(c.note === null && c.type !== 'maternity' ? ['Angaben zum Antrag, die gespeicherten sind nicht lesbar'] : []), ...(c.noPeriod ? ['Fehlzeit „Beschäftigungsverbot“, sie nennt Beginn und Ende'] : []),
        ...(c.type !== 'sick' && !birth ? ['Fehlzeit „Mutterschutz“, daraus folgt der Tag der Entbindung'] : []), ...(c.offHours === null ? ['Ausfallstunden durch Kurzarbeit an den Krankheitstagen'] : []), ...(c.type === 'sick' && !c.refund ? ['Ein weiterer Krankheitstag, denn der erste zählt nicht'] : []),
      ],
      record: claimRecord(x, {
        id, record: recordAt(person.history, c.to), number: e.number, insurer: c.insurerId, claim: c, birth, note, contact: o.contact, firm: o.firm,
        monthly: c.type === 'sick' ? amounts({ client, person, number: e.number, kind: 'sick', start: c.from, end: c.to, answers: {}, absences: away }, month, { ...plain, agreed: true, paid: () => true }).gross : 0,
        protection: c.type === 'maternity' ? protection(person, away, c) : null,
        refund: bank.way === 'offset' ? { way: 'offset', month: nextMonth } : bank.way === 'credit' || !bank.iban ? { way: 'credit' } : { way: 'transfer', iban: bank.iban, bic: bank.bic, holder: bank.holder || client.name },
      }),
    }
  })
  const withdrawn = filedClaims(db, client.id).filter((r) => r.state === 'cancelling' && r.record !== null)
  if (!withdrawn.length) return claims
  const sent = new Map(sentRecords(db, client.id, 'refund').map((r) => [r.id, r]))
  return [...withdrawn.map((r): SvItem => {
    const e = o.people.get(r.employeeId)
    const original = sent.get(r.record!)
    const values = original ? sentValues(db, original) : null
    const id = o.id('cancel', r.record!)
    const receiver = receivingOffice(r.claim.insurerId)
    return {
      id, about: { what: 'claim', ...(e ? { number: e.number } : {}), key: r.kind, month: r.month, start: r.start, of: r.record!, cancels: true }, procedure: 'refund', receiver, who: r.claim.name, title: `Stornierung: ${r.claim.reason}, ${formatDate(r.claim.from)} bis ${formatDate(r.claim.to)}`,
      gaps: values ? [] : ['Der Antrag, der storniert wird: Seine Datei ist nicht mehr da. Bitte im SV-Meldeportal stornieren'], record: claimCancellation(x, id, r.record!, values ?? {}, receiver),
    }
  }), ...claims]
}
