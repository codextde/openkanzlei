import { formatDate } from '../../../core/dates.ts'
import { type Cents, formatEuro } from '../../../core/money.ts'
import type { Client } from '../../module.ts'
import type { LetterDraft } from '../taxes/letterTexts.ts'
import { type ChargeKind, chargeKinds, grounds, type LetterKind } from './kinds.ts'
import type { Report, ReportLine } from './report.ts'

export interface LetterFacts {
  client: Pick<Client, 'name' | 'taxNumber'>
  kind: ChargeKind
  title: string
  report: Report
  assessed: Cents | null
  assessedOn: string | null
}

const greeting = 'Sehr geehrte Damen und Herren,'
const signature = 'Mit freundlichen Grüßen'
const reference = (c: LetterFacts['client']) => `${c.name}${c.taxNumber ? `, Steuernummer ${c.taxNumber}` : ''}`
const months = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} ${n === 1 ? 'Monat' : 'Monate'}`

function lineText(l: ReportLine): string {
  const time = l.from ? ` vom ${formatDate(l.from)} bis ${formatDate(l.to)}` : ''
  const base = l.base !== null && l.rate !== null ? `, ${l.from ? `${months(l.months ?? 0)} zu ` : ''}${(l.rate / 100).toLocaleString('de-DE')} % von ${formatEuro(l.base)}` : ''
  return `- ${l.text}${time}${base}: ${formatEuro(l.cents)}`
}
/** Our calculation in words, for the reasons of an objection. */
const calculation = (r: Report): string =>
  [...r.facts.map(([k, v]) => `- ${k}: ${v}`), ...r.groups.flatMap((g) => (r.groups.length > 1 ? [`- ${g.title}`] : []).concat(g.lines.map(lineText)))].join('\n')

/** The title may name the tax and the year; the assessment is known by its date. */
const notice = (f: LetterFacts) => `${f.title}${f.assessedOn ? `, Bescheid vom ${formatDate(f.assessedOn)}` : ''}`

/** § 347, § 355, § 357 AO */
function objection(f: LetterFacts): LetterDraft {
  const { amount } = f.report
  const differs = amount !== null && f.assessed !== null && f.assessed > amount
  return {
    subject: `Einspruch: ${notice(f)}\n${reference(f.client)}`,
    body: [
      greeting,
      `im Namen und mit Vollmacht unserer Mandantschaft legen wir gegen die Festsetzung (${notice(f)}) Einspruch ein.`,
      ...(differs
        ? [`Festgesetzt sind ${formatEuro(f.assessed!)}. Nach ${chargeKinds[f.kind].law} ergeben sich ${formatEuro(amount)}. Unsere Berechnung:`, calculation(f.report), `Wir beantragen, den Betrag auf ${formatEuro(amount)} zu ändern.`]
        : ['Eine Begründung reichen wir nach. Bitte teilen Sie uns mit, bis wann Sie sie erwarten.']),
      'Bitte bestätigen Sie den Eingang dieses Schreibens.',
      signature,
    ].join('\n\n'),
  }
}

/** § 218 Abs. 2 AO: the way to dispute that or in which amount late payment charges arose (AEAO zu § 240). */
function settlement(f: LetterFacts): LetterDraft {
  const { amount } = f.report
  return {
    subject: `Antrag auf Abrechnungsbescheid: ${f.title}\n${reference(f.client)}`,
    body: [
      greeting,
      `wir beantragen einen Abrechnungsbescheid nach § 218 Abs. 2 AO über die Säumniszuschläge (${f.title}).`,
      `${f.assessed !== null ? `Angefordert sind ${formatEuro(f.assessed)}. ` : ''}Nach § 240 AO sind ${amount ? formatEuro(amount) : 'keine Säumniszuschläge'} entstanden. Unsere Berechnung:`,
      calculation(f.report),
      'Bitte sehen Sie bis zur Entscheidung von einer Vollstreckung der streitigen Zuschläge ab.',
      signature,
    ].join('\n\n'),
  }
}

/** § 227 AO, § 233a Abs. 8 AO, § 234 Abs. 2 AO */
function remission(f: LetterFacts, ground: string): LetterDraft {
  const g = grounds[ground] ?? grounds.other!
  const charged = f.assessed ?? f.report.amount ?? 0
  const amount = g.half ? Math.floor(charged / 2) : ground === 'voluntary' ? f.report.waived : charged
  return {
    subject: `Antrag auf Erlass: ${notice(f)}\n${reference(f.client)}`,
    body: [
      greeting,
      `wir beantragen, unserer Mandantschaft ${formatEuro(amount)} zu erlassen (${notice(f)}${amount === charged ? '' : `, insgesamt ${formatEuro(charged)}`}).`,
      g.text,
      ...(ground === 'voluntary' ? ['Unsere Berechnung:', calculation(f.report)] : []),
      'Die Nachweise fügen wir bei oder reichen sie auf Anforderung nach. Schon gezahlte Beträge bitten wir zu erstatten.',
      'Bitte sehen Sie bis zur Entscheidung über diesen Antrag von einer Vollstreckung ab.',
      signature,
    ].join('\n\n'),
  }
}

export const draftLetter = (letter: LetterKind, f: LetterFacts, ground: string): LetterDraft => (letter === 'objection' ? objection(f) : letter === 'settlement' ? settlement(f) : remission(f, ground))
