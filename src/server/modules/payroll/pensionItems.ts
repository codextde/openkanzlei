import { formatDate } from '../../../core/dates.ts'
import { insurerName, receivingOffice } from '../../../core/payroll/params.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { accountChanges, accountRecord, accountSince, accountSoFar, accountWithdrawal, changeDay, lastChange, pensionRecord } from '../../../core/payroll/pensionRecord.ts'
import { fullName } from '../../../core/payroll/record.ts'
import type { Firm, SvFrame } from '../../../core/payroll/svBuild.ts'
import type { SvSender } from '../../../core/payroll/svRecords.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { openPensionNotices, pensionTitle } from './pensionNotices.ts'
import { payerAt, payrollSettings, svFileSettings } from './settings.ts'
import type { SvItem } from './svFiles.ts'
import { sentRecords, sentValues } from './svSent.ts'

/** The payer's account with each insurer: opened with the first notice, changed with the data of the firm, taken back when nothing was to report. */
function accountItems(db: Db, client: Client, x: SvFrame, o: { firm: Firm; sender: SvSender; id: (...parts: (string | number)[]) => string; payer: string; first: string[]; idle: string[]; wanted: string[] }): SvItem[] {
  if (x.created < accountSince) return []
  const files = svFileSettings(client)
  // Another number of the payer means another account.
  const sent = sentRecords(db, client.id, 'pensionNotices', accountSince).filter((r) => r.about?.what === 'account' && (sentValues(db, r)?.bbnrvu ?? o.payer) === o.payer)
  const back = new Set(sent.flatMap((r) => (r.about!.cancels ? r.about!.of! : [])))
  const of = (insurer: string) => sent.filter((r) => r.about!.key === insurer && !r.about!.cancels)
  const item = (insurer: string, i: Pick<SvItem, 'id' | 'title' | 'gaps' | 'about' | 'record'>): SvItem => ({ ...i, gaps: [...(o.payer ? [] : ['Zahlstellennummer']), ...i.gaps], procedure: 'pensionNotices', receiver: receivingOffice(insurer), who: insurerName(insurer) })
  return [...new Set([...sent.map((r) => r.about!.key!), ...o.first])].flatMap((insurer): SvItem[] => {
    const all = of(insurer)
    const live = all.filter((r) => !back.has(r.id))
    const base = { insurer, payer: o.payer, firm: o.firm, sender: o.sender, post: files.post, mandate: files.mandates.find((m) => m.payer && m.insurer === insurer) ?? null }
    const about = { what: 'account' as const, key: insurer }
    if (!live.length) {
      if (!o.first.includes(insurer) && !o.wanted.includes(insurer)) return []
      const id = o.id('payerAccount', insurer, ...(all.length ? [all.length] : []))
      return [item(insurer, { id, about, title: 'Zahlstellenkonto einrichten', gaps: [], record: accountRecord(x, { id, ...base }) })]
    }
    const read = live.map((r) => ({ r, v: sentValues(db, r) })).filter((s): s is { r: (typeof live)[number]; v: FieldValues } => s.v !== null)
    if (o.idle.includes(insurer)) return read.reverse().map(({ r, v }) => {
      const id = o.id('payerAccount', 'x', r.id)
      return item(insurer, { id, about: { ...about, of: r.id, cancels: true }, title: `${v.gd === '02' ? 'Änderung' : 'Einrichtung'} des Zahlstellenkontos zurückziehen`, gaps: [], record: accountWithdrawal(x, id, v) })
    })
    const before = accountSoFar(read.map(({ v }) => v))
    const id = o.id('payerAccount', insurer, 'change', all.length)
    const parts = accountChanges(accountRecord(x, { id, ...base }), before)
    if (!parts.length) return []
    const from = changeDay(files.payerChange, lastChange(read.map(({ v }) => v), ['DBGD', 'DBKO', 'DBDL']))
    return [item(insurer, { id, about: { ...about, of: live[0]!.id }, title: 'Zahlstellenkonto ändern', gaps: from || parts.every((p) => p === 'DBSL') ? [] : ['Tag, ab dem die neuen Angaben gelten'], record: accountRecord(x, { id, ...base, change: { from, before } }) })]
  })
}

/** Notices about pensions from the firm, with the payer's account where an insurer hears from it for the first time. */
export function pensionItems(db: Db, client: Client, x: SvFrame, o: { firm: Firm; sender: SvSender; id: (...parts: (string | number)[]) => string }): SvItem[] {
  const settings = payrollSettings(client)
  const payer = settings.payerNumber
  const { notices, first, idle } = openPensionNotices(db, client)
  const wanted = notices.filter((n) => (n.notice.reason === '1' || n.notice.reason === '5') && !n.cancels).map((n) => n.notice.insurer)
  return [
    ...accountItems(db, client, x, { ...o, payer, first, idle, wanted }),
    ...notices.map((n): SvItem => {
      const id = o.id(n.number, 'pension', n.key, n.createdAt)
      const answerRef = n.record.pension?.list.find((p) => p.ref === (n.notice.of ?? n.notice.ref))?.answer?.ref ?? null
      return { id, about: { what: 'pension', number: n.number, key: n.key, createdAt: n.createdAt }, procedure: 'pensionNotices', receiver: receivingOffice(n.notice.insurer), who: fullName(n.record), title: `${pensionTitle(n.notice, n.cancels)} zum ${formatDate(n.notice.day)}`, gaps: n.gaps, record: pensionRecord(x, { id, record: n.record, notice: n.notice, payer: payerAt(settings, n.notice.day), answerRef, cancels: n.cancels }) }
    }),
  ]
}
