import { endOfMonth, formatMonth, localDay, localTime, today } from '../../../core/dates.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { MINIJOB_CENTER, yearParams } from '../../../core/payroll/params.ts'
import { checkEubp, type EubpFinding, eubpReceiver, type EubpRecord, type EubpValues, writeRecord } from '../../../core/payroll/eubpFormat.ts'
import { personValues, type SlipContext, slipValues } from '../../../core/payroll/eubpWages.ts'
import { monthDays } from '../../../core/payroll/month.ts'
import { creditSteps } from '../../../core/payroll/partialRetirement.ts'
import { type CreditMonth, creditRows, timeCreditState } from '../../../core/payroll/timeCredit.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import { statementSums } from '../../../core/payroll/svBuild.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, type FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { balances, type EntryRow } from '../ledger/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { type Groups, statements, type Stored } from './authorities.ts'
import { nameOf, nextMonth } from './run.ts'
import { absences, changes, type Employee, employees, recordAt } from './service.ts'
import { levyRates, payrollSettings, payTo, ratesFor } from './settings.ts'
import { fundOf } from './tariffMonth.ts'

/** Files for the electronic audit of the pension insurance (euBP, § 28p Abs. 6a SGB IV), Grundsätze from 1 January 2025, version 3.5.0. */

export interface EubpSettings {
  /** Betriebsnummer of the firm that does the payroll; empty: the client sends for itself. */
  sender: string
  contact: { sex: 'M' | 'W'; name: string; phone: string; email: string }
  /** 1: audit announced, 2: change of the program, 3: change of the service provider. */
  reason: 1 | 2 | 3
  /** Questionnaire of the audit; null: not answered, the record is left out. */
  questions: { wageTaxAudit: boolean; family: boolean } | null
  /** Address for the result in electronic form; empty: no consent. */
  resultMail: string
}
export const eubpSettings = (db: Db, client: Client): EubpSettings => {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  return clientSetting(client, 'eubp', { sender: '', contact: { sex: 'W', name: firm.owner ?? '', phone: firm.phone ?? '', email: firm.email ?? '' }, reason: 1, questions: null, resultMail: '' } satisfies EubpSettings as EubpSettings)
}

export interface EubpFile {
  name: string
  text: string
  records: number
  findings: EubpFinding[]
}
/** Numbers of the certificate; only the ITSG gives them out (§ 95b SGB IV). */
const certificateFields = new Set(['PROD-ID', 'MOD-ID'])
export const isCertificate = (f: EubpFinding) => f.record === 'DSKO' && certificateFields.has(f.field)

/** 17 digits of German time, down to the millisecond, which must not be zero. */
const stamp = (at: string | Date): string => `${localTime(at).replace(/\D/g, '')}${String(new Date(at).getMilliseconds() || 1).padStart(3, '0')}`
const split = (text: string, size: number): string[] => [text.slice(0, size), text.slice(size, 2 * size), text.slice(2 * size, 3 * size)]

interface Frame {
  client: Client
  settings: EubpSettings
  own: string
  now: string
  from: string
  to: string
  model: 'AGBPL' | 'AGBPF'
}
/** Records around the content: VOSZ, DSKO, DSST and NCSZ, with one content per file. */
function frame(db: Db, x: Frame, contents: EubpRecord[][]): EubpFile[] {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const sender = x.settings.sender || x.own
  const day = `${x.now.slice(0, 4)}-${x.now.slice(4, 6)}-${x.now.slice(6, 8)}`
  const { contact } = x.settings
  return contents.map((content, i) => {
    const number = i + 1
    const head = { absn: sender, ed: x.now }
    const list: EubpRecord[] = [
      { name: 'VOSZ', values: { vfmm: x.model, absn: sender, ed: day, dtnr: number, naab: firm.name } },
      { name: 'DSKO', values: { ...head, ed: `${x.now.slice(0, 14)}000001`, absner: sender, name1: firm.name.slice(0, 30), name2: firm.name.slice(30, 60), name3: firm.name.slice(60, 90), plz: firm.zip, ort: firm.city, str: firm.street, 'anr-ap': contact.sex, 'name-ap': contact.name, 'tel-ap': contact.phone, 'email-ap': contact.email } },
      { name: 'DSST', values: { ...head, bbnrvu: x.own, bbnras: sender, bbnrms: sender, zrvon: x.from, zrbis: x.to, gddue: x.settings.reason, kennzseko: number === contents.length ? 'J' : 'N', kennzst: 'N', akab: String(x.client.number) } },
      ...content.map((r) => ({ ...r, values: { ...head, ...r.values } })),
    ]
    const text = `${[...list, { name: 'NCSZ' as const, values: { vfmm: x.model, absn: sender, epnr: eubpReceiver, ed: day, dtnr: number, zlsz: list.length - 1 } }].map(writeRecord).join('\r\n')}\r\n`
    return { name: `euBP_${x.model === 'AGBPL' ? 'Lohn' : 'Fibu'}_${x.own || x.client.number}_${x.from.replaceAll('-', '')}_${x.to.replaceAll('-', '')}${contents.length > 1 ? `_${number}` : ''}.txt`, text, records: list.length - 1, findings: checkEubp(text).findings }
  })
}

interface StoredSlip {
  employeeId: number
  month: string
  payMonth: string
  data: string
  replaces: number | null
  lockedAt: string
}
/** The same groups in the blocks for estimated and carried contributions. */
const blockField: Record<string, string> = { '1000': 'kv1', '3000': 'kv3', '0001': 'pv', '0100': 'rv1', ZBP: 'zbp', '0010': 'av1', '0300': 'rv3', '0050': 'inso', '0020': 'av2', U1: 'u1', U2: 'u2', '6000': 'kv6', '0500': 'rv5', St: 'beitr', '9000': 'kvf', PVF: 'pvf', ZBF: 'zbf' }
const block = (groups: Groups, end: string): EubpValues[] => (Object.values(groups).some(Boolean) ? [Object.fromEntries(Object.entries(groups).map(([code, amount]): [string, number] => [`${blockField[code]}${end}`, amount]))] : [])

function statementRecords(db: Db, client: Client, months: string[], mandant: string): { records: EubpRecord[]; open: number } {
  const lists = new Map<string, EubpValues[]>()
  let open = 0
  for (const month of months) for (const s of statements(db, client, month)) {
    if (s.payer || !/^\d{8}$/.test(s.insurer) || (!s.submittedAt && s.total === 0)) continue
    if (!s.submittedAt) open++
    const stored = db.value<string>('SELECT groups FROM payStatements WHERE clientId = ? AND insurer = ? AND month = ?', [client.id, s.insurer, month])
    const parts = stored ? (JSON.parse(stored) as Stored) : { own: {}, carry: {} }
    const { amounts, zws, sum } = statementSums(s.groups)
    const p = yearParams(Number(month.slice(0, 4))).sv.kv
    const extra = s.insurer === MINIJOB_CENTER ? null : (ratesFor({ personGroup: '101', insurer: s.insurer }, month)?.supplement ?? 0)
    lists.set(s.insurer, [...(lists.get(s.insurer) ?? []), {
      keart: 0, keinsbn: 0, zrbeg: `${month}-01`, zrend: endOfMonth(`${month}-01`), ...amounts, zws, sum, dsid: s.ticket,
      beitrsa: extra === null ? 0 : Math.round((p.allgemein + extra) * 100), beitrsh: extra === null ? 0 : Math.round((p.ermaessigt + extra) * 100), kennzuml: '0', stnr: client.taxNumber,
      dbsc: s.estimated && stored ? block(parts.own, 'schaetz') : [], dbrb: block(parts.carry, 'rest'),
    }])
  }
  return { open, records: [...lists].map(([bbnrezu, anbnw]) => ({ name: 'DSBN', values: { mandant, bbnrezu, anbnw } })) }
}

/** One entry for the start of the period and one for every day the data changed since. */
function personHistory(db: Db, client: Client, e: Employee, from: string, to: string, slips: Slip[]): EubpValues[] {
  const list = changes(db, e.id)
  const start = e.start > from ? e.start : from
  const days = [...new Set([start, ...list.map((c) => c.validFrom).filter((d) => d > start && d <= to)])].sort()
  const s = payrollSettings(client)
  const entries = days.map((day) => {
    const e = recordAt(list, day)
    const near = slips.filter((x) => x.month >= day.slice(0, 7))
    return personValues(e, { from: day, changedAt: stamp(list.findLast((c, i) => i === 0 || c.validFrom <= day)!.createdAt), state: client.state, midijob: near[0]?.sv.midijob ?? false, lowPay: near[0]?.sv.lowPay ?? false, fund: fundOf(s.publicPay, day.slice(0, 7))?.name ?? null, accident: s.bg, average: near[0]?.sea?.average ?? null })
  })
  const same = ({ gltab: _, aenddat: __, ...rest }: EubpValues) => JSON.stringify(rest)
  return entries.filter((v, i) => i === 0 || same(v) !== same(entries[i - 1]!))
}

export interface EubpResult {
  files: EubpFile[]
  people: number
  slips: number
  /** What the reader should know beside the breaches of the rules. */
  hints: string[]
}
const PEOPLE_PER_FILE = 500

/** The latest pay slip of every locked month. */
const allSlips = (db: Db, id: number, to: string) => new Map(db.all<{ month: string; data: string }>("SELECT s.month, s.data FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.employeeId = ? AND r.status = 'locked' AND s.payMonth <= ? ORDER BY s.id", [id, to]).map((r) => [r.month, JSON.parse(r.data) as Slip]))

/** Payroll of a period: master data, contribution statements, and every payslip with its corrections. */
export function wagesFiles(db: Db, client: Client, from: string, to: string): EubpResult {
  const s = payrollSettings(client)
  const settings = eubpSettings(db, client)
  if (!s.companyNumber) throw new AppError('Die Betriebsnummer des Mandanten fehlt. Bitte in den Lohneinstellungen eintragen.')
  const rows = db.all<StoredSlip>(
    `SELECT s.employeeId, s.month, s.payMonth, s.data, s.replaces, r.lockedAt FROM payslips s JOIN payRuns r ON r.id = s.runId
     WHERE s.clientId = ? AND r.status = 'locked' AND s.payMonth BETWEEN ? AND ? ORDER BY s.id`, [client.id, from, to])
  if (!rows.length) throw new AppError(`Von ${formatMonth(from)} bis ${formatMonth(to)} ist keine Abrechnung festgeschrieben.`)
  const mandant = s.companyNumber
  const now = stamp(new Date())
  const [first, last] = [`${from}-01`, endOfMonth(`${to}-01`)]
  const byPerson = Map.groupBy(rows, (r) => r.employeeId)
  // Recipients of a company pension only are audited in a procedure of their own (Grundsätze 4.3.7).
  const people = employees(db, client.id, { who: 'all', date: last }).filter((e) => byPerson.has(e.id) && e.kind !== 'companyPension')
  const months: string[] = []
  for (let m = from; m <= to; m = nextMonth(m)) months.push(m)
  const state = (e: { workState: string | null }) => e.workState ?? client.state

  const persons = people.map((e): EubpRecord[] => {
    const list = changes(db, e.id)
    const paid = byPerson.get(e.id)!.map((r) => ({ ...r, slip: JSON.parse(r.data) as Slip }))
    const away = absences(db, client.id, { employeeId: e.id })
    const leave = new Map<string, number>()
    const credits = new Map<string, number>()
    const retired = paid.filter((p) => p.slip.partialRetirement)
    if (retired.length && e.partialRetirement?.model === 'block') {
      const all = allSlips(db, e.id, to)
      for (const step of creditSteps([...all].flatMap(([month, slip]) => (slip.partialRetirement ? [{ month, pay: slip.partialRetirement }] : [])), e.partialRetirement)) credits.set(step.month, step.balance)
    }
    const savings = new Map<string, NonNullable<SlipContext['saved']>>()
    const saved: CreditMonth[] = []
    for (const [m, slip] of e.timeCredit && paid.some((p) => p.slip.timeCredit) ? [...allSlips(db, e.id, to)].sort(([a], [b]) => a.localeCompare(b)) : []) {
      if (!slip.timeCredit) continue
      saved.push({ month: m, pay: slip.timeCredit })
      savings.set(m, { ...timeCreditState(saved, e.timeCredit!.carried), employer: creditRows(saved, e.timeCredit!.carried).at(-1)!.employer })
    }
    const key = { mandant, azvu: String(e.number), vsnr: e.svNumber }
    return [
      { name: 'DSAN', values: { ...key, anstan: personHistory(db, client, e, first, last, paid.map((p) => p.slip)) } },
      {
        name: 'DSLA',
        values: {
          ...key,
          anabrech: paid.map(({ slip, month, payMonth, replaces, lockedAt }) => {
            const record = recordAt(list, endOfMonth(`${month}-01`))
            leave.set(month, slip.days.vacation)
            const rates = ratesFor(slip.person, month)
            return slipValues(slip, {
              payMonth, correction: replaces !== null, calculatedAt: stamp(lockedAt), extraRate: rates?.supplement ?? null, u1Rate: levyRates(s, rates)?.satz ?? null, saxony: state(record) === 'SN', hourly: record.payKind === 'hourly', insurer: slip.person.contributionGroup === '0000' && slip.person.personGroup !== '110' ? null : payTo(slip.person),
              absences: away, unpaidDays: monthDays(record, month, away).unpaidDays, leaveTaken: [...leave].reduce((n, [m, days]) => (m.slice(0, 4) === month.slice(0, 4) && m <= month ? n + days : n), 0), credit: credits.get(month) ?? 0, saved: savings.get(month) ?? null,
            })
          }),
        },
      },
    ]
  })

  const insurers = [...new Set(rows.flatMap((r) => (JSON.parse(r.data) as Slip).sv.lines.some((l) => l.branch === 'u1') ? [payTo((JSON.parse(r.data) as Slip).person)] : []))].filter((nr): nr is string => nr !== null)
  const { records: statementList, open } = statementRecords(db, client, months, mandant)
  const names = split(client.name, 30)
  const taxNumber = elsterTaxNumber(client.taxNumber, client.state)
  const { contact, questions, resultMail } = settings
  const master: EubpRecord[] = [
    ...(resultMail ? [{ name: 'DSZE' as const, values: { 'email-ep': resultMail } }] : []),
    ...(questions ? [{ name: 'DSFB' as const, values: { kennzlstap: questions.wageTaxAudit ? 'J' : 'N', kennzwg: 3, kennzfm: questions.family ? 'J' : 'N', 'name-ap': contact.name, 'tel-ap': contact.phone, 'email-ap': contact.email } }] : []),
    { name: 'DSAG', values: { mandant, anstag: [{ gltab: first, aenddat: now, namebb1: names[0], namebb2: names[1], namebb3: names[2], ldkz: 'D', plz: client.zip, ort: client.city, str: client.street, kennzum: s.u1 ? '2' : '1', kennzui: s.insolvency ? '1' : '0', bufanr: taxNumber?.slice(0, 4), stnr: client.taxNumber }] } },
    ...insurers.map((nr): EubpRecord => ({ name: 'DSEK', values: { mandant, bbnrkk: nr, ansatz: [{ gltab: first, aenddat: now, erstsatz: levyRates(s, ratesFor({ personGroup: nr === MINIJOB_CENTER ? '109' : '101', insurer: nr }, to))?.erstattung ?? 0 }] } })),
    ...statementList,
  ]
  const contents: EubpRecord[][] = []
  for (let i = 0; i < persons.length; i += PEOPLE_PER_FILE) contents.push([...(i === 0 ? master : []), ...persons.slice(i, i + PEOPLE_PER_FILE).flat()])
  if (!contents.length) throw new AppError('In diesem Zeitraum ist nur Betriebsrente abgerechnet. Dafür gibt es eine eigene Prüfung.')
  return {
    files: frame(db, { client, settings, own: mandant, now, from: first, to: last, model: 'AGBPL' }, contents), people: people.length, slips: people.reduce((n, e) => n + byPerson.get(e.id)!.length, 0),
    hints: [
      ...(open ? [`${open === 1 ? 'Ein Beitragsnachweis ist' : `${open} Beitragsnachweise sind`} hier nicht als abgegeben eingetragen. In der Datei stehen die berechneten Beträge.`] : []),
      ...people.filter((e) => !e.svNumber).map((e) => `${nameOf(e)} hat keine Versicherungsnummer.`),
      ...(people.some((e) => e.hazardClass) ? ['Die Betriebsnummer der Berufsgenossenschaft führt OpenKanzlei nicht. Das Feld bleibt leer.'] : []),
    ],
  }
}

/** Books of one fiscal year: every account with a movement except those of customers, account by account (DSKB). */
export function booksFile(db: Db, client: Client, fy: FiscalYear): EubpResult {
  const own = payrollSettings(client).companyNumber
  if (!own) throw new AppError('Die Betriebsnummer des Mandanten fehlt. Bitte in den Lohneinstellungen eintragen.')
  const chart = getChart(db, client)
  const partners = new Map(db.all<{ account: string; name: string }>('SELECT account, name FROM partners WHERE clientId = ?', [client.id]).map((p) => [p.account, p.name]))
  type Row = Pick<EntryRow, 'date' | 'doc1' | 'text' | 'documentId' | 'createdAt'> & { account: string; debit: number; credit: number; vatRole: string | null; vatRate: number | null; main: string; contra: string }
  const rows = Map.groupBy(db.all<Row>(
    `SELECT p.account, p.date, p.debit, p.credit, p.vatRole, e.vatRate, e.account AS main, e.contra, e.doc1, e.text, e.documentId, e.createdAt FROM postings p JOIN entries e ON e.id = p.entryId
     WHERE p.clientId = ? AND p.fiscalYearId = ? AND p.phase <> 'open' AND p.book IN ('all', 'tax') ORDER BY p.date, p.id`, [client.id, fy.id]), (r) => r.account)
  const list = [...balances(db, client.id, fy, { book: 'tax' }).values()].filter((b) => !(chart.isPersonal(b.account) && chart.personalKind(b.account) === 'customer')).sort((a, b) => a.account.localeCompare(b.account))
  if (!list.length) throw new AppError('In diesem Wirtschaftsjahr ist nichts gebucht.')
  const records = list.map((b): EubpRecord => {
    const personal = chart.isPersonal(b.account)
    return {
      name: 'DSKB',
      values: {
        'org-id': own, abschlart: '0', kontoart: personal ? '1' : '0', ktonr: b.account, gltab: fy.start, gltbis: fy.end, ktoname: (personal ? partners.get(b.account) : chart.get(b.account)?.name) ?? b.account,
        vwertsoll: Math.max(0, b.opening), vwerthaben: Math.max(0, -b.opening), soll: b.debit, haben: b.credit,
        anbuch: (rows.get(b.account) ?? []).map((r) => ({
          belegdt: r.date, buchdt: localDay(r.createdAt), gktonr: r.account === r.main ? r.contra : r.main, buchtext: r.text, belegnr: r.doc1, beleg: r.documentId ? '1' : '0', soll: r.debit || null, haben: r.credit || null,
          stsatz: r.vatRate === null ? null : Math.round(r.vatRate * 100), stkz: r.vatRole === null || r.vatRate === null ? null : `${r.vatRole === 'in' ? 'Vorsteuer' : 'Umsatzsteuer'} ${r.vatRate} %`,
        })),
      },
    }
  })
  const files = frame(db, { client, settings: eubpSettings(db, client), own, now: stamp(new Date()), from: fy.start, to: fy.end < today() ? fy.end : today(), model: 'AGBPF' }, [records])
  return { files, people: 0, slips: records.length, hints: fy.status === 'closed' ? [] : ['Das Wirtschaftsjahr ist noch nicht abgeschlossen. Spätere Buchungen fehlen in der Datei.'] }
}
