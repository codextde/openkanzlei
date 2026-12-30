import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readLaw } from '../../src/core/legal/library/law.ts'
import { readRuling } from '../../src/core/legal/library/ruling.ts'
import type { Client } from '../../src/server/module.ts'
import { addLaw, loadLaw, saveRuling } from '../../src/server/modules/legal/library.ts'
import { saveVersion } from '../../src/server/modules/legal/libraryVersions.ts'
import { addBook } from '../../src/server/modules/legal/books.ts'
import { addComment } from '../../src/server/modules/legal/comments.ts'
import { addPaperFile } from '../../src/server/modules/legal/papers.ts'
import { person } from '../documents/person.ts'
import { testClient, type World, world } from '../helpers.ts'
import { ruling, ustg, zip } from '../legal/library/samples.ts'
import { question, says, startModel, uses } from './model.ts'

const { next, seen, settings, stop } = startModel()
let w: World
let c: Client
beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
  await w.call('assistant.saveSettings', { ...settings, forClients: true })
  await w.call('assistant.setClients', { ids: [c.id], active: true })
})
afterAll(stop)
const names = (n = 0) => (seen[n]!.body.tools ?? []).map((t: { name: string }) => t.name)
const law = ['gesetz_lesen', 'recht_suchen', 'urteil_lesen', 'kommentar_lesen', 'werk_lesen']
const given = (n: number) => seen[n]!.body.messages.at(-1).content[0]
const answerOf = async (r: { chatId: number }) => (await w.call('assistant.chat', { clientId: c.id, id: r.chatId })).messages.at(-1)

test('a firm that has loaded nothing sends no tools for it and promises nothing', async () => {
  next(says('Das weiß ich nicht.'))
  await question(w, c.id, { question: 'Wann ist eine Forderung uneinbringlich?' })
  expect(names().filter((n: string) => law.includes(n))).toEqual([])
  expect(JSON.stringify(seen[0]!.body.system)).not.toContain('gesetz_lesen')
  expect(JSON.stringify(seen[0]!.body.system)).not.toContain('Gesetze und Urteile')
})
test('the answer rests on the wording and links the paragraph and the decision; invented ones lose their link', async () => {
  const id = addLaw(w.db, 'ustg_1980', '', null)
  await loadLaw(w.db, id, async () => ({ status: 200, body: zip('BJNR119530979.xml', ustg()), modified: null }))
  const { id: rulingId } = saveRuling(w.db, readRuling(ruling()), null)
  next(
    uses('recht_suchen', { suche: 'Bemessungsgrundlage geändert', nur: '', stichtag: '' }), uses('gesetz_lesen', { vorschrift: '§ 17 Abs. 2 UStG', stichtag: '' }), uses('urteil_lesen', { aktenzeichen: 'V R 7/24' }), uses('gesetz_lesen', { vorschrift: '§ 286 BGB', stichtag: '' }),
    says(`Die Umsatzsteuer ist zu berichtigen, [§ 17 Abs. 2 UStG](gesetz:ustg_1980/17), so auch [BFH, V R 7/24](urteil:${rulingId}). Dazu [§ 99 UStG](gesetz:ustg_1980/99), [BFH, X R 1/00](urteil:999) und [Portal](https://example.com/x).`),
  )
  const r = await question(w, c.id, { question: 'Der Kunde zahlt nicht mehr. Was ist mit der Umsatzsteuer?' })
  expect(names().filter((n: string) => law.includes(n))).toEqual(law)
  expect(JSON.stringify(seen[0]!.body.system)).toContain('Geladen sind UStG.')
  expect(given(1).content).toContain('[§ 17 UStG](gesetz:ustg_1980/17)')
  // The wording, how old it is, and the link.
  for (const part of ['[§ 17 UStG](gesetz:ustg_1980/17)', 'zuletzt geändert durch Art. 5 G v. 29.6.2026 I Nr. 197. Kopie vom ', '(1) Hat sich die Bemessungsgrundlage']) expect(given(2).content).toContain(part)
  expect(given(3).content).toContain('Leitsatz: Zinsen nach § 233a AO sind keine Strafe.')
  expect(given(4)).toMatchObject({ is_error: true, content: 'BGB hat die Kanzlei nicht geladen. Geladen sind: UStG.' })
  const message = await answerOf(r)
  expect(message.answer).toBe(`Die Umsatzsteuer ist zu berichtigen, [§ 17 Abs. 2 UStG](gesetz:ustg_1980/17), so auch [BFH, V R 7/24](urteil:${rulingId}). Dazu § 99 UStG, BFH, X R 1/00 und Portal.`)
  expect(message.steps).toEqual(['Sucht „Bemessungsgrundlage geändert“ in Gesetzen und Urteilen', 'Liest § 17 Abs. 2 UStG', 'Liest V R 7/24', 'Liest § 286 BGB'])
})
test('a question about an earlier year is answered from the version of that year, or says that there is none', async () => {
  const lawId = w.db.value<number>("SELECT id FROM laws WHERE slug = 'ustg_1980'")!
  saveVersion(w.db, lawId, { norms: readLaw(ustg().replace('25 000', '22 000')).norms, validFrom: '2024-01-01', validTo: '2024-12-31', known: true, state: '', source: 'file', userId: null })
  next(uses('gesetz_lesen', { vorschrift: '§ 19 UStG', stichtag: '2024-12-31' }), uses('gesetz_lesen', { vorschrift: '§ 19 UStG', stichtag: '2019' }), uses('recht_suchen', { suche: 'Kleinunternehmer', nur: 'gesetze', stichtag: '2024-12-31' }), says('2024 waren es 22.000 € nach [§ 19 UStG](gesetz:ustg_1980/19@2024-12-31), siehe [§ 98 UStG](gesetz:ustg_1980/98@2024-12-31).'))
  const r = await question(w, c.id, { question: 'Welche Grenze galt 2024 für Kleinunternehmer?' })
  expect(given(1).content).toContain('[§ 19 UStG](gesetz:ustg_1980/19@2024-12-31)')
  expect(given(1).content).toContain('22 000 Euro')
  expect(given(1).content).toContain('Fassung 01.01.2024 bis 31.12.2024')
  expect(given(1).content).not.toContain('ACHTUNG')
  expect(given(2).content).toContain('ACHTUNG: Für den 31.12.2019 hat die Kanzlei keine Fassung')
  expect(given(3).content).toContain('22 000 Euro')
  const message = await answerOf(r)
  expect(message.answer).toBe('2024 waren es 22.000 € nach [§ 19 UStG](gesetz:ustg_1980/19@2024-12-31), siehe § 98 UStG.')
  expect(message.steps[0]).toBe('Liest § 19 UStG, Fassung 31.12.2024')
})
test('letters of the ministry are read and linked like laws, named as an instruction to the tax offices', async () => {
  const { slug } = await addPaperFile(w.db, { kind: 'letter', abbr: '', title: '', issuer: '', fileNumber: '', issued: null, validFrom: null, validTo: null }, { name: 'brief.txt', bytes: new TextEncoder().encode('Bundesministerium der Finanzen\nDATUM 5. Mai 2025\nBETREFF Aufteilung\n1 Maßgeblich ist der Flächenschlüssel.\n2 Der Umsatzschlüssel kommt nur in Betracht, wenn er genauer ist.\n3 Offene Fälle.') }, null)
  next(uses('gesetz_lesen', { vorschrift: 'BMF v. 5.5.2025, Rz. 2', stichtag: '' }), says(`Nur wenn er genauer ist ([BMF v. 05.05.2025, Rz. 2](gesetz:${slug}/rz-2)).`))
  const r = await question(w, c.id, { question: 'Wann gilt der Umsatzschlüssel?' })
  expect(given(1).content).toContain(`[BMF v. 05.05.2025, Rz. 2](gesetz:${slug}/rz-2)`)
  expect(given(1).content).toContain('Verwaltungsanweisung, BMF')
  expect((await answerOf(r)).answer).toContain(`(gesetz:${slug}/rz-2)`)
})
test('a notice without text is no source for what the court said', async () => {
  const { id } = saveRuling(w.db, { ...readRuling(ruling('STRE202610099', 'X R 9/25')), text: '', headnote: '' }, null)
  next(uses('urteil_lesen', { aktenzeichen: 'X R 9/25' }), says('Dazu liegt nur ein Hinweis vor.'))
  await question(w, c.id, { question: 'Was sagt X R 9/25?' })
  expect(given(1).content).toContain(`(urteil:${id})`)
  expect(given(1).content).toContain('Über den Inhalt lässt sich daraus nichts sagen.')
})
test('own assistants look only where they may, and people of a client get no links into the firm', async () => {
  const recipe = { name: 'Rechtsfrage', description: '', prompt: 'Beantworten Sie: {Frage}. Nennen Sie jede Vorschrift.', fields: [{ label: 'Frage', kind: 'text' as const }], sources: ['law' as const], letter: false, shared: false }
  const { id } = await w.call('assistant.saveRecipe', recipe)
  next(says('Ja.'))
  await question(w, c.id, { recipe: { id, values: { Frage: 'Uneinbringlich?' } } })
  expect(names()).toEqual(law)
  next(says('Ja.'))
  const outside = person(w, 'client', [[c.id, { stammdaten: 'read', rewe: 'read' }]])
  await question(w, c.id, { question: 'Muss ich zahlen?' }, outside.cookie)
  expect(names().filter((n: string) => law.includes(n))).toEqual([])
})
test('a note of the firm is quoted as the opinion of the firm, with name and day', async () => {
  const { id: author } = w.db.one<{ id: number }>("SELECT id FROM users WHERE kind = 'staff' ORDER BY id")!
  const id = addComment(w.db, { place: '§ 17 Abs. 2 UStG', title: 'Uneinbringlich', text: 'Wir gehen nach sechs Monaten von Uneinbringlichkeit aus.', siteId: null }, author, '2026-03-02T10:00:00.000Z')
  next(uses('gesetz_lesen', { vorschrift: '§ 17 UStG', stichtag: '' }), uses('recht_suchen', { suche: 'sechs Monaten', nur: 'kommentar', stichtag: '' }), uses('kommentar_lesen', { nummer: id }), says(`Nach dem [Kanzleikommentar zu § 17 Abs. 2 UStG](kommentar:${id}) nach sechs Monaten, anders [hier](kommentar:999).`))
  const r = await question(w, c.id, { question: 'Wann ist eine Forderung uneinbringlich?' })
  expect(JSON.stringify(seen[0]!.body.system)).toContain('stelle sie nie als Gesetz oder Rechtsprechung dar')
  expect(given(1).content).toContain(`Dazu gibt es eigene Anmerkungen der Kanzlei: [Kanzleikommentar zu § 17 Abs. 2 UStG](kommentar:${id}) Uneinbringlich`)
  expect(given(2).content).toContain('eigene Meinung der Kanzlei')
  expect(given(3).content).toContain('EIGENE MEINUNG DER KANZLEI')
  expect(given(3).content).toContain('02.03.2026), keine Rechtsquelle')
  expect((await answerOf(r)).answer).toBe(`Nach dem [Kanzleikommentar zu § 17 Abs. 2 UStG](kommentar:${id}) nach sechs Monaten, anders hier.`)
})
test('a licensed work reaches the model only when the firm allows it, and then piece by piece', async () => {
  const parts = Array.from({ length: 12 }, (_, n) => ({ page: '', margin: String(n + 1), heading: '§ 17 Änderung', text: `Der Zahlungsverzug im Fall ${n + 1} führt zur Berichtigung.` }))
  const id = await addBook(w.db, { title: 'Musterkommentar', short: 'Muster, UStG', authors: 'Erika Muster', publisher: 'Selbstverlag', edition: '3. Aufl.', note: '', siteId: null, mayAsk: 0, fileName: 'm.txt' }, { by: 'margin', parts }, null)
  const [first, ...others] = w.db.all<{ id: number }>('SELECT id FROM bookParts WHERE bookId = ? ORDER BY position', [id]).map((p) => p.id)
  next(uses('recht_suchen', { suche: 'Zahlungsverzug', nur: '', stichtag: '' }), uses('werk_lesen', { stelle: first }), says('Dazu finde ich nichts.'))
  await question(w, c.id, { question: 'Was ist bei Zahlungsverzug?' })
  expect(JSON.stringify(seen.map((s) => s.body))).not.toContain('führt zur Berichtigung')
  expect(given(2)).toMatchObject({ is_error: true, content: expect.stringContaining('nicht für den Assistenten freigegeben') })
  w.db.update('books', id, { mayAsk: 1 })
  next(uses('recht_suchen', { suche: 'Zahlungsverzug', nur: 'werke', stichtag: '' }), ...[first, ...others].slice(0, 9).map((stelle) => uses('werk_lesen', { stelle })), says(`Zu berichtigen ([Muster, UStG, 3. Aufl., § 17, Rz. 1](werk:${first})).`))
  const r = await question(w, c.id, { question: 'Was ist bei Zahlungsverzug?' })
  expect(JSON.stringify(seen[0]!.body.system)).toContain('Verlagswerke, die du lesen darfst: Muster, UStG, 3. Aufl.')
  expect(given(1).content.split('\n')).toHaveLength(8)
  expect(given(2).content).toContain('in eigenen Worten wiedergeben')
  expect(given(9).content).toContain('Fall 8 führt')
  expect(given(10)).toMatchObject({ is_error: true, content: expect.stringContaining('Mehr als 8 Stellen') })
  expect((await answerOf(r)).answer).toContain(`(werk:${first})`)
})
