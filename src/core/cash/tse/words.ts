import { countOf, type LogFindings, type Range } from './check.ts'
import type { SignatureState, TseArchive } from './archive.ts'

export interface Remark {
  tone: 'good' | 'plain' | 'warn' | 'bad'
  text: string
}
const n = (value: number) => value.toLocaleString('de-DE')
const several = (count: number, one: string, many: string) => (count === 1 ? one : many)

/** "118, 120 bis 124 und 7 weitere" */
export function listed(ranges: (Range | number)[], most = 6): string {
  const texts = ranges.slice(0, most).map((r) => (typeof r === 'number' ? n(r) : r[0] === r[1] ? n(r[0]) : `${n(r[0])} bis ${n(r[1])}`))
  const rest = countOf(ranges.slice(most).map((r) => (typeof r === 'number' ? [r, r] : r)))
  if (rest) texts.push(`${n(rest)} weitere`)
  return texts.length < 2 ? texts.join('') : `${texts.slice(0, -1).join(', ')} und ${texts.at(-1)}`
}
const clock = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}, ${iso.slice(11)}`

export function signatureWords(s: SignatureState, pending: boolean): Remark[] {
  const remarks: Remark[] = []
  if (s.checked < s.total) remarks.push({ tone: 'plain', text: pending ? `${n(s.checked)} von ${n(s.total)} Signaturen sind geprüft. Der Rest läuft im Hintergrund.` : `Nur ${n(s.checked)} von ${n(s.total)} Signaturen sind geprüft, denn die Originaldatei liegt nicht mehr bei den Belegen.` })
  if (s.wrong.length) remarks.push({ tone: 'bad', text: `${n(s.wrong.length)} von ${n(s.total)} Signaturen ${several(s.wrong.length, 'stimmt', 'stimmen')} nicht: Signaturzähler ${listed(s.wrong)}. ${several(s.wrong.length, 'Diese Nachricht wurde', 'Diese Nachrichten wurden')} nach dem Signieren verändert.` })
  if (s.unknown) remarks.push({ tone: 'warn', text: `${n(s.unknown)} ${several(s.unknown, 'Signatur lässt', 'Signaturen lassen')} sich nicht prüfen, weil der Schlüssel fehlt oder die Nachricht unlesbar ist.` })
  if (s.good === s.total && s.total) remarks.push({ tone: 'good', text: s.total === 1 ? 'Die Signatur stimmt.' : `Alle ${n(s.total)} Signaturen stimmen.` })
  return remarks
}

/** A TSE that sets its clock may go back a little; TR-03153-1 names no limit, one minute is our own. */
const usual = (b: LogFindings['backwards'][number]) => b.updated && b.seconds <= 60

/** What the check of the log found, one sentence each, the good news as well. */
export function logWords(a: Omit<TseArchive, 'transactions'>): Remark[] {
  const { log, chain } = a
  const remarks: Remark[] = a.problems.map((text) => ({ tone: 'bad', text }))
  const add = (tone: Remark['tone'], text: string) => remarks.push({ tone, text })
  const [counters, transactions, back] = [countOf(log.missingCounters), countOf(log.missingTransactions), log.backwards.filter((b) => !usual(b))]
  if (transactions) add('bad', transactions === 1 ? `Transaktion ${listed(log.missingTransactions)} fehlt.` : `${n(transactions)} Transaktionen fehlen: ${listed(log.missingTransactions)}.`)
  else if (log.transactions) add('good', `Keine Transaktion fehlt: ${listed([log.transactions])}.`)
  if (counters) add('bad', `Im Signaturzähler ${several(counters, 'fehlt die Nummer', `fehlen ${n(counters)} Nummern:`)} ${listed(log.missingCounters)}. Entweder ist der Export gefiltert, oder es wurden Nachrichten entfernt.`)
  else if (log.counters) add('good', `Der Signaturzähler läuft ohne Lücke: ${listed([log.counters])}.`)
  if (log.duplicateCounters.length) add('bad', `Der Signaturzähler ${listed(log.duplicateCounters)} kommt mehrfach vor.`)
  if (log.duplicateTransactions.length) add('bad', `Transaktion ${listed(log.duplicateTransactions)} kommt mehrfach vor.`)
  if (log.open.length) add('warn', `${log.open.length === 1 ? 'Eine Transaktion wurde' : `${n(log.open.length)} Transaktionen wurden`} begonnen und nicht beendet: ${listed(log.open)}.`)
  if (log.headless.length) add('bad', `Bei Transaktion ${listed(log.headless)} fehlt der Beginn.`)
  if (back.length) add('bad', `Die Uhr der TSE lief ${back.length === 1 ? 'einmal' : `${n(back.length)}-mal`} rückwärts, zuerst bei Signaturzähler ${n(back[0]!.counter)}: nach ${clock(back[0]!.before)} kam ${clock(back[0]!.after)} (UTC).`)
  if (a.foreign) add('bad', `${n(a.foreign)} ${several(a.foreign, 'Nachricht nennt', 'Nachrichten nennen')} die Seriennummer einer anderen TSE.`)
  if (a.outside) add('bad', `${n(a.outside)} ${several(a.outside, 'Nachricht liegt', 'Nachrichten liegen')} außerhalb der Gültigkeit des Zertifikats.`)
  if (a.unreadable.length) add('warn', `${n(a.unreadable.length)} ${several(a.unreadable.length, 'Datei ist', 'Dateien sind')} keine lesbare Log-Nachricht: ${a.unreadable.slice(0, 3).join(', ')}.`)
  if (chain) {
    const top = chain.certificates.at(-1)!
    for (const text of chain.problems) add('bad', text)
    if (chain.complete) add('plain', `Die Zertifikate sind bis „${top.subject}“ richtig unterschrieben. Ob dieses Wurzelzertifikat echt und keines der Zertifikate gesperrt ist, prüft das Programm nicht. Zum Vergleich mit dem Herausgeber der Fingerabdruck (SHA-256): ${top.fingerprint}`)
    else if (!chain.problems.length) add('warn', `Im Export fehlt das Zertifikat von „${top.issuer}“. Weiter lässt sich die Kette nicht prüfen.`)
  }
  return remarks
}
