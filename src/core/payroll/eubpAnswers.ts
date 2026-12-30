import { type IsoDate, isDate } from '../dates.ts'
import type { AnswerError, AnswerFile, AuditChange, SvAnswer } from './svAnswers.ts'

/** What the pension insurance sends back on files for the audit (euBP): Anlage 4, version 1.6.0, and Anlage 5, chapters 7 and 8, of the Grundsätze from 1 January 2025. */

/** `who` in our file: the head of the sender's own record DSKO, and the number of the file. */
export const auditReference = (mark: string, stamp: string, number: number): string => `${mark} ${stamp} ${number}`

const day = (raw: string): IsoDate | null => {
  const iso = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
  return isDate(iso) ? iso : null
}
const nobody = { number: null, svNumber: null, firstName: null, lastName: null, birthDate: null }

export function readAudit(lines: string[], file: AnswerFile, errorsOf: (line: string) => { errors: AnswerError[]; rest: string }): AnswerFile {
  const at = (line: string, from: number, to: number) => line.slice(from - 1, to).trim()
  const created = day(at(lines[0]!, 40, 47))
  const answer = (a: Pick<SvAnswer, 'key' | 'reference' | 'company'> & { created?: IsoDate | null; data: Omit<Extract<SvAnswer['data'], { kind: 'audit' }>, 'kind' | 'paper'> }) =>
    void file.answers.push({ sender: file.sender, person: nobody, mark: null, ...a, created: a.created ?? created, data: { kind: 'audit', paper: null, ...a.data } })

  const head = lines.find((l) => /^VOSZAGBP[LF]/.test(l))
  const contact = lines.find((l) => l.startsWith('DSKO'))
  if (head && contact) {
    const reference = auditReference(at(head, 5, 9), at(contact, 42, 61), Number(at(head, 48, 53)))
    const errors = lines.flatMap((line) => {
      const found = errorsOf(line).errors
      const who = /^DS(AN|LA)/.test(line) ? at(line, 161, 180) : ''
      return who ? found.map((e) => ({ ...e, text: `Personalnummer ${who}: ${e.text}` })) : found
    })
    // The only one that is good news.
    const wrong = errors.filter((e) => e.code !== 'NCSZH10')
    if (errors.length) answer({ key: `audit:${reference}:${wrong.length ? 'rejected' : 'accepted'}`, reference, company: null, data: { books: at(head, 5, 9) === 'AGBPF', result: wrong.length ? 'rejected' : 'accepted', file: Number(at(head, 48, 53)), code: null, text: '', errors: wrong, changes: [] } })
  }
  for (const line of lines.filter((l) => l.startsWith('DSSM'))) {
    if (at(line, 40, 41) !== '05') throw new Error('Die Rentenversicherung antwortet in einer anderen Fassung als 1.6.0. Diese Datei liest das Programm noch nicht.')
    const code = at(line, 140, 142)
    answer({
      key: `audit:${at(line, 42, 58)}:${at(line, 61, 66)}:${code}`, reference: null, company: at(line, 75, 89) || null, created: day(at(line, 42, 49)),
      data: { books: code.startsWith('F'), result: 'status', file: Number(at(line, 61, 66)) || null, code, text: at(line, 143, 292), errors: [], changes: lines.flatMap((l, i) => (l.startsWith('DSGM') ? changesOf(l, lines[i + 1] ?? '') : [])) },
    })
  }
  if (!file.answers.length) throw new Error('Diese Datei der Rentenversicherung enthält nichts, was das Programm kennt.')
  return file
}

const signed = (sign: string | undefined, digits: string) => Number(`${sign === '-' ? '-' : ''}${digits}`) || 0
const blocks = (line: string, count: number, size: number) => Array.from({ length: Number(line.slice(count, count + 3)) || 0 }, (_, i) => line.slice(count + 3 + i * size, count + 3 + (i + 1) * size)).filter((p) => p.length === size)
/** Differences in pay the audit has found (DSGM), 57 characters for each period. The registrations they concern stand in the record behind it (DSUM), 130 for each. */
function changesOf(line: string, next: string): AuditChange[] {
  const who = [line.slice(267, 297), line.slice(207, 237)].map((s) => s.trim()).filter(Boolean).join(' ') || `Personalnummer ${line.slice(175, 195).trim()}`
  const known = next.startsWith('DSUM') ? blocks(next, 185, 130).map((p) => ({ from: day(p.slice(52, 60)), to: day(p.slice(60, 68)), pay: signed(p[68], p.slice(69, 79)), group: p.slice(90, 94), insurer: p.slice(94, 109).trim(), reason: p.slice(112, 114) })) : []
  return blocks(line, 305, 57).map((p) => {
    const [from, to] = [day(p.slice(0, 8)), day(p.slice(8, 16))]
    const old = known.find((o) => o.from && o.to && from && to && o.from <= to && o.to >= from)
    return { who, from, to, amount: signed(p[35], p.slice(36, 46)), group: p.slice(16, 20), insurer: p.slice(20, 35).trim(), ...(old ? { old } : {}) }
  })
}
