import { countOf, type LogFindings, type Range } from './check.ts'
import { signedDay } from './der.ts'
import type { SignatureState, TseArchive } from './archive.ts'
import type { Finding } from './revocation.ts'
import { certificationsIn, certifiedOn, products, type Trust } from './trust.ts'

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
  const { log } = a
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
  return remarks
}

/** Whether the TSE is one of a known authority. */
export function trustWords(trust: Trust): Remark[] {
  const top = trust.chain.certificates.at(-1)!
  if (trust.state === 'broken') return trust.chain.problems.map((text) => ({ tone: 'bad', text }))
  if (trust.state === 'open') return [{ tone: 'warn', text: `Im Export fehlt das Zertifikat von „${top.issuer}“, und das Programm kennt es nicht. Ob die TSE echt ist, bleibt offen.` }]
  if (trust.state === 'genuine') return [{ tone: 'good', text: `Die Zertifikate führen zum Wurzelzertifikat „${top.subject}“ (${trust.root.operator}). ${trust.root.own ? 'Ihre Kanzlei hat es mit der Seite des Betreibers verglichen.' : 'Es ist dasselbe, das der Betreiber veröffentlicht.'}` }]
  if (trust.alike) return [{ tone: 'bad', text: `Das Wurzelzertifikat heißt „${top.subject}“ wie das von ${trust.alike.operator}, ist aber ein anderes. Bitte klären Sie mit dem Hersteller, ob die TSE echt ist.` }]
  return [{ tone: 'warn', text: `Die Zertifikate sind bis „${top.subject}“ richtig unterschrieben. Ob dieses Wurzelzertifikat echt ist, weiß das Programm nicht. Vergleichen Sie den Fingerabdruck mit der Seite des Herstellers.` }]
}

const daysOf = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
/** What the revocation lists said. */
export function revocationWords(results: Finding[] | null): Remark[] {
  if (!results) return [{ tone: 'plain', text: 'Ob ein Zertifikat gesperrt wurde, ist noch nicht geprüft.' }]
  const good = results.filter((r) => r.state === 'good')
  const lists = [...new Set(good.map((r) => daysOf(r.from!)))].sort().join(' und ')
  return [
    ...results.flatMap((r): Remark[] => {
      if (r.state === 'unchecked') return [{ tone: 'warn', text: `Ob „${r.subject}“ gesperrt ist, bleibt offen. ${r.why}` }]
      if (r.state === 'good') return []
      const { date, invalid, reason } = r.entry!
      const what = `Das Zertifikat „${r.subject}“ wurde am ${daysOf(date)} gesperrt${invalid.slice(0, 10) < date.slice(0, 10) ? `, es zählt schon ab ${daysOf(invalid)} nicht mehr` : ''}${reason ? ` (${reason})` : ''}.`
      return [r.after ? { tone: 'bad', text: `${what} ${n(r.after)} ${several(r.after, 'Nachricht ist', 'Nachrichten sind')} danach signiert.` } : { tone: 'plain', text: `${what} Alle Nachrichten in diesem Export sind älter.` }]
    }),
    ...(good.length === results.length ? [{ tone: 'good' as const, text: `Keines der Zertifikate ist gesperrt (${lists.includes(' und ') ? 'Listen' : 'Liste'} vom ${lists}).` }] : []),
  ]
}

/** The certificate of the BSI for this kind of device (§ 5 KassenSichV). The number stands in an unsigned file of the export, so it proves something only beside certificates of a known authority. */
export function certificationWords(a: Pick<TseArchive, 'components' | 'certificate'> & { log: Pick<LogFindings, 'to'> }, genuine: boolean): Remark[] {
  const ids = certificationsIn([a.certificate?.certification ?? null, ...a.components.map((c) => c.certification)])
  const last = signedDay(a.log.to) ?? ''
  return ids.map((id): Remark => {
    const p = products.find((x) => x.id === id)
    if (!p) return { tone: 'plain', text: `Die Zertifizierung ${id} steht nicht in der Liste des BSI vom ${daysOf(certifiedOn)}.` }
    const end = p.ended ?? p.until
    const name = `${p.name} (${p.maker}), Zertifizierung ${id}`
    const signed = a.certificate?.certification
    if (!genuine || (signed && signed !== id)) return { tone: 'plain', text: `Der Export nennt die Zertifizierung ${id}: ${p.name} (${p.maker}), nach der Liste des BSI gültig bis ${daysOf(end)}. ${genuine ? 'Im Zertifikat der TSE steht eine andere Nummer.' : 'Ob sie zu dieser TSE gehört, steht erst fest, wenn das Wurzelzertifikat bekannt ist.'}` }
    return last > end ? { tone: 'warn', text: `${name}: Nach der Liste des BSI galt sie bis ${daysOf(end)}. Signiert wurde bis ${daysOf(last)}. Bitte beim Hersteller nach einer neuen Zertifizierung fragen.` } : { tone: 'good', text: `Das BSI hat diese TSE zertifiziert: ${name}, gültig bis ${daysOf(end)}.` }
  })
}
