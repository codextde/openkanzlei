import { addDays, today } from '../../../core/dates.ts'
import { normPath } from '../../../core/legal/library/law.ts'
import { readFacts, splitPaper } from '../../../core/legal/library/paper.ts'
import examples from '../../../data/recht/beispiele.json'
import type { Db } from '../../db.ts'
import { demoClient } from '../../demo.ts'
import { addLaw } from './library.ts'
import { saveVersion } from './libraryVersions.ts'

/** A short ordinance in two versions, a letter of the ministry, notices of newer ones, and what the firm wrote about them. */
export function demoLibrary(db: Db, userId: number | null): void {
  const now = new Date().toISOString()
  const { svev, letter, notices } = examples
  const { before } = svev
  const law = addLaw(db, 'svev', svev.title, userId)
  const add = (lawId: number, v: Pick<Parameters<typeof saveVersion>[2], 'norms' | 'validFrom' | 'validTo' | 'state' | 'source'>) => saveVersion(db, lawId, { ...v, known: true, userId })
  add(law, { norms: svev.norms.map((n) => (n.key === before.path ? { ...n, text: before.replace.reduce((t, [a, b]) => t.replace(a!, b!), n.text) } : n)), validFrom: before.validFrom, validTo: before.validTo, state: before.state, source: 'file' })
  add(law, { norms: svev.norms, validFrom: '2026-01-01', validTo: null, state: svev.state, source: 'site' })
  db.update('laws', law, { abbr: svev.abbr, issued: svev.issued, state: svev.state, loadedAt: now, checkedAt: now })

  const { stand: _, date, ...facts } = readFacts(letter.text)
  const paper = db.insert('laws', { ...facts, slug: 'bmf-e-rechnung-2024', kind: 'letter', abbr: 'BMF v. 15.10.2024', issued: date, url: letter.url, loadedAt: now, checkedAt: now, addedAt: now, addedBy: userId })
  add(paper, { norms: splitPaper(letter.text, 'letter'), validFrom: date, validTo: null, state: '', source: 'link' })
  for (const n of notices) db.insert('laws', { slug: `bmf-${normPath(n.name)}`.slice(0, 80), kind: 'letter', abbr: `BMF v. ${n.date.split('-').reverse().join('.')}`, title: n.title, issuer: 'BMF', issued: n.date, url: n.url, addedAt: now })

  const note = (client: Parameters<typeof demoClient>[1], day: number, subject: string, text: string) => db.insert('clientNotes', { clientId: demoClient(db, client).id, date: addDays(today(), day), kind: 'call', subject, text, createdAt: now, createdBy: userId })
  note('brandt', -9, 'E-Rechnungen empfangen', 'Frage, ob ein eigenes Postfach nötig ist. Nach BMF v. 15.10.2024, Rz. 40 reicht ein gewöhnliches E-Mail-Postfach. Die Ausgangsrechnungen stellt die Tischlerei bis zum Ende der Übergangsfrist um (Rz. 63).')
  note('linde', -16, 'Mahlzeiten der Aushilfen', 'Die Mitarbeiter essen mittags im Café. Ansatz mit dem Sachbezugswert nach § 2 Abs. 1 SvEV, die Werte ändern sich zum Jahreswechsel.')
  if (userId) for (const [lawId, path] of [[law, '2'], [paper, '']] as const) db.insert('lawWatches', { userId, lawId, path, createdAt: new Date().toISOString() })
}
