import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { version as program } from '../../../../package.json'
import { addMonths, formatDate, today } from '../../../core/dates.ts'
import { zipFiles } from '../../../core/exchange/zip.ts'
import { personOf } from '../../../core/legal/forms/fields.ts'
import { recordName, standardOn } from '../../../core/legal/xjustiz.ts'
import { type Change, centralCourtName, centralCourts, changes, type CourtAnswer, courtFile, type FileKind, fileKinds, genders, type Identity, identityProblems, legalForms, readAnswer, registerKinds, validNumber } from '../../../core/public/centralCourt.ts'
import { formatReference } from '../../../core/public/reference.ts'
import { AppError, zDate, zId } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { body, type Books, nameOf, requireOfficer, requirePartner, stored } from './base.ts'
import { type Disclosure, requireDisclosure, requireEntryDue } from './disclosures.ts'
import { grounds } from './disclosureLetters.ts'
import { lawFor } from './enforcement.ts'
import { p } from './seizureLetters.ts'

const text = (most = 120) => z.string().trim().max(most).default('')
export const zIdentity = z.object({
  person: z.boolean(), firstName: text(), lastName: text(), birthName: text(), birthDate: zDate.nullable().default(null), birthPlace: text(), gender: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]).default(0), trade: text(300),
  street: text(), house: text(20), zip: text(10), city: text(), legalForm: text(10), seat: text(), registerCourt: text(10), registerKind: text(5), registerNr: text(40), guarded: z.boolean().default(false),
})
interface FileRow {
  id: number
  disclosureId: number
  kind: FileKind
  change: Change | null
  /** Id of our message; the answer names it. */
  key: string
  at: string
  xml: string
  /** `dropped`: never sent, says the town. Should an answer come all the same, it counts. */
  state: 'ready' | 'dropped' | CourtAnswer['state']
  number: string | null
  answer: string | null
  answeredOn: string | null
}
const paperName = 'vermoegensverzeichnis.pdf'
/** Berlin time without a zone, as the courts ask for it. */
const now = (): string => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Berlin' }).replace(' ', 'T')
const filesOf = (b: Books, disclosureId: number): FileRow[] => b.db.all<FileRow>('SELECT * FROM publicCourtFiles WHERE clientId = ? AND disclosureId = ? ORDER BY id', [b.clientId, disclosureId])
/** Number the court gave to what is entered there now. */
const numberOf = (files: FileRow[], kind: FileKind): string | null => {
  const last = files.filter((f) => f.kind === kind && f.state === 'entered').at(-1)
  return last && last.change !== 'remove' && last.change !== 'removeWrong' ? last.number : null
}
function identityOf(b: Books, d: Disclosure): Identity {
  const known = stored(zIdentity.nullable(), d.identity, null)
  if (known) return known
  const partner = requirePartner(b, d.partnerId)
  const { kind, name, firstName, street, houseNumber, zip, city } = personOf(partner)
  const person = kind !== 'company'
  return zIdentity.parse({ person, lastName: person ? name : partner.name, firstName, street, house: houseNumber.replace(/\s+/g, ' '), zip, city, seat: person ? '' : city })
}

const zMake = { id: zId, kind: z.enum(Object.keys(fileKinds) as [FileKind]), change: z.enum(Object.keys(changes) as [Change]).nullable().default(null), number: z.string().trim().max(20).default(''), identity: zIdentity }
export function makeCourtFile(b: Books, i: z.output<z.ZodObject<typeof zMake>>): number {
  const d = requireDisclosure(b, i.id)
  const court = centralCourts[b.client.state ?? ''] ?? centralCourts[b.profile.state]
  if (!court) throw new AppError('Bitte tragen Sie in den Stammdaten der Gemeinde das Bundesland ein. Davon hängt das zentrale Vollstreckungsgericht ab.')
  if (d.office) throw new AppError('Diese Auskunft hat der Gerichtsvollzieher abgenommen. Er übermittelt sie auch.')
  if (i.kind === 'assets' && d.result !== 'given') throw new AppError('Ein Vermögensverzeichnis gibt es erst, wenn die Auskunft abgegeben ist.')
  if (i.kind === 'entry') {
    if (!d.entryOn) throw new AppError('Bitte ordnen Sie zuerst die Eintragung an.')
    if (!i.change) {
      if (d.entryEndedOn) throw new AppError('Die Anordnung ist aufgehoben.')
      requireEntryDue(b, d, today())
    }
  }
  const files = filesOf(b, d.id)
  const known = numberOf(files, i.kind)
  if (!i.change && known) throw new AppError(`Das Gericht führt das schon unter ${known}. Schicken Sie eine Korrektur oder eine Löschung.`, 'change')
  // Two new files would enter the debtor twice.
  const waiting = files.find((f) => f.kind === i.kind && !f.change && (f.state === 'ready' || f.state === 'held'))
  if (!i.change && waiting) throw new AppError(waiting.state === 'held' ? `Das Gericht hat die Datei vom ${formatDate(waiting.at.slice(0, 10))} zurückgestellt und entscheidet noch darüber.` : `Zur Datei vom ${formatDate(waiting.at.slice(0, 10))} fehlt noch die Antwort des Gerichts. Bitte lesen Sie sie ein. Haben Sie die Datei nicht gesendet, dann verwerfen Sie sie zuerst.`, 'change')
  const number = i.change ? i.number.toUpperCase().replace(/\s/g, '') || known : null
  if (i.change && !validNumber(number ?? '')) throw new AppError('Zu einer Korrektur oder Löschung gehört die Verfahrensnummer des Gerichts, zum Beispiel R2602R und 11 Ziffern.', 'number')
  const problems = identityProblems(i.identity)
  if (problems.length) throw new AppError(`Das Gericht weist die Datei sonst zurück. Es fehlen: ${problems.join(', ')}.`, 'identity')
  const [key, at] = [crypto.randomUUID(), now()]
  const xml = courtFile({
    kind: i.kind, version: standardOn(at.slice(0, 10)), id: key, at, court, sender: { name: b.client.name, place: b.client.city ?? '' }, ref: `${formatReference(d.reference)}/${d.nr}`, number, change: i.change, day: i.kind === 'assets' ? d.heldOn! : d.entryOn!, reason: d.entryReason,
    paper: paperName, again: d.again !== null, debtor: i.identity, program: { name: 'OpenKanzlei', version: program },
  })
  return b.db.tx(() => {
    b.db.update('publicDisclosures', d.id, { identity: JSON.stringify(i.identity) })
    return b.db.insert('publicCourtFiles', { clientId: b.clientId, disclosureId: d.id, kind: i.kind, change: i.change, key, at, xml, number, createdBy: b.userId })
  })
}

/** The list itself as an electronic document (§ 3 VermVV): who, what, and that it was read out or shown before the oath. */
export function assetsPdf(b: Books, d: Disclosure): Promise<Uint8Array> {
  const i = identityOf(b, d)
  const rows: [string, string][] = [
    ...(i.person
      ? [['Name', [i.firstName, i.lastName].filter(Boolean).join(' ')], ...(i.birthName ? [['Geburtsname', i.birthName]] : []), ['Geboren', [i.birthDate && formatDate(i.birthDate), i.birthPlace].filter(Boolean).join(' in ')], ...(i.trade ? [['Firma', i.trade]] : [])]
      : [['Name', i.lastName], ['Rechtsform', legalForms[i.legalForm as keyof typeof legalForms] ?? ''], ['Sitz', i.seat], ...(i.registerNr ? [['Register', `${registerKinds[i.registerKind as keyof typeof registerKinds] ?? i.registerKind} ${i.registerNr}`]] : [])]) as [string, string][],
    ['Anschrift', `${i.street} ${i.house}, ${i.zip} ${i.city}`], ['Abgenommen von', [b.client.name, b.client.city].filter(Boolean).join(', ')], ['Aktenzeichen', `${formatReference(d.reference)}/${d.nr}`], ['Versichert am', formatDate(d.heldOn!)],
  ]
  return reportPdf(b.db, b.client, { title: 'Vermögensverzeichnis', outside: true, subtitle: `Auskunft vom ${formatDate(d.heldOn!)}`, content: [
    { layout: 'noBorders', margin: [0, 0, 0, 12], table: { widths: [120, '*'], body: rows.map(([label, value]) => [{ text: label, style: 'muted' }, value]) } },
    ...(d.again ? [p(`Neue Auskunft vor Ablauf von zwei Jahren, weil sich die Verhältnisse wesentlich geändert haben: ${d.again}`)] : []),
    { text: 'Angaben zum Vermögen', style: 'h2' }, p(d.assets ?? ''),
    { text: 'Versicherung', style: 'h2' },
    p(`Die Angaben wurden vor der Versicherung vorgelesen oder zur Durchsicht am Bildschirm gezeigt. Die Person hat am ${formatDate(d.heldOn!)} an Eides statt versichert, dass sie sie nach bestem Wissen und Gewissen richtig und vollständig gemacht hat. Über die Bedeutung der Versicherung und die Strafbarkeit falscher Angaben wurde sie vorher belehrt.`),
    p(`Aufgenommen für ${b.client.name}: ${nameOf(b.db, b.userId)}`, 14), grounds(lawFor(b, 'disclose'), '§ 3 der Vermögensverzeichnisverordnung'),
  ] as Content[] })
}
/** What goes to the central court: the message, and with a list of assets its PDF. */
export async function courtZip(b: Books, id: number): Promise<{ name: string; bytes: Uint8Array }> {
  requireOfficer(b, 'cash')
  const f = b.db.one<FileRow>('SELECT * FROM publicCourtFiles WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!f) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
  const d = requireDisclosure(b, f.disclosureId)
  if (f.kind === 'assets' && f.state === 'entered' && today() > addMonths(f.answeredOn!, 3)) throw new AppError(`Das Verzeichnis ist seit dem ${formatDate(f.answeredOn!)} hinterlegt. Drei Monate danach darf es bei Ihnen nicht mehr als Datei liegen (§ 5 Abs. 2 der Vermögensverzeichnisverordnung).`)
  return { name: `${fileKinds[f.kind].split(' ')[0]} ${d.nr} ${f.at.slice(0, 10)}.zip`, bytes: zipFiles({ [recordName]: new TextEncoder().encode(f.xml), ...(f.kind === 'assets' && { [paperName]: await assetsPdf(b, d) }) }) }
}

export const courtFilesApi = {
  courtFiles: body('bank:read', { id: zId }, (c, i) => {
    const d = requireDisclosure(c, i.id)
    const files = filesOf(c, d.id)
    return {
      identity: identityOf(c, d), court: centralCourtName(c.client.state ?? '') ?? centralCourtName(c.profile.state), kinds: { assets: d.result === 'given' && !d.office, entry: d.entryOn !== null && !d.office }, numbers: { assets: numberOf(files, 'assets'), entry: numberOf(files, 'entry') },
      files: files.map(({ xml: _, ...f }) => f).reverse(), genders, legalForms, registerKinds,
    }
  }),
  makeCourtFile: body('bank:write', zMake, (c, i) => {
    requireOfficer(c, 'cash')
    const id = makeCourtFile(c, i)
    c.audit('create', 'publicCourtFile', id, { ...i, identity: undefined })
    return { id }
  }),
  dropCourtFile: body('bank:write', { id: zId }, (c, i) => {
    requireOfficer(c, 'cash')
    if (!c.db.run("UPDATE publicCourtFiles SET state = 'dropped' WHERE id = ? AND clientId = ? AND state IN ('ready','held')", [i.id, c.clientId]).changes) throw new AppError('Diese Datei hat das Gericht schon bearbeitet.')
    c.audit('drop', 'publicCourtFile', i.id)
    return true
  }),
  /** Reads what the court sent back and finds the file it answers. */
  readCourtAnswer: body('bank:write', { xml: z.string().max(2_000_000) }, (c, i) => {
    requireOfficer(c, 'cash')
    let a: CourtAnswer
    try {
      a = readAnswer(i.xml)
    } catch (e) {
      throw new AppError((e as Error).message, 'xml')
    }
    const f = c.db.one<FileRow>('SELECT * FROM publicCourtFiles WHERE key = ? AND clientId = ?', [a.answers, c.clientId])
    if (!f) throw new AppError('Diese Antwort gehört zu keiner Datei dieser Gemeinde.', 'xml')
    if (a.kind && a.kind !== f.kind) throw new AppError('Die Antwort passt nicht zur Art der Datei.', 'xml')
    const day = a.at ?? today()
    c.db.tx(() => {
      c.db.update('publicCourtFiles', f.id, { state: a.state, number: a.number || f.number, answer: [a.code, a.text].filter(Boolean).join(' '), answeredOn: day })
      if (a.state !== 'entered' || f.change) return
      if (f.kind === 'assets') c.db.run('UPDATE publicDisclosures SET depositedOn = ? WHERE id = ? AND depositedOn IS NULL', [day, f.disclosureId])
      else c.db.run('UPDATE publicDisclosures SET entrySentOn = ? WHERE id = ? AND entrySentOn IS NULL', [f.at.slice(0, 10), f.disclosureId])
    })
    c.audit('answer', 'publicCourtFile', f.id, { state: a.state, code: a.code })
    return { state: a.state, number: a.number, text: a.text, kind: f.kind }
  }),
}
