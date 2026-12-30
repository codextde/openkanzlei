import { expect, test } from 'bun:test'
import { bmfList, readBmfList } from '../../../src/core/legal/library/bmf.ts'
import { readFacts, splitPaper } from '../../../src/core/legal/library/paper.ts'
import { mayFetch, readRobots } from '../../../src/core/legal/library/robots.ts'
import { textOfDocx, textOfHtml } from '../../../src/core/legal/library/upload.ts'
import { beginning, changesBetween, compareText, spanText, versionAt } from '../../../src/core/legal/library/versions.ts'
import { bmfPage, bmfRobots } from './samples.ts'

test('a change begins on the day the ministry announced for it, not on the day we saw it', () => {
  const pending = ['Änderung durch Art. 14 G v. 21.12.2026 I Nr. 408 mWv 1.1.2027 noch nicht berücksichtigt', 'Änderung durch Art. 3 G v. 2.12.2026 I Nr. 380 mWv 1.7.2027 noch nicht berücksichtigt']
  const now = { state: 'zuletzt geändert durch Art. 14 G v. 21.12.2026 I Nr. 408', pending: [pending[1]!] }
  expect(beginning(pending, now, '2027-01-05')).toEqual({ from: '2027-01-01', until: '2026-12-31', known: true })
  // Nobody announced it: only the day of our look is sure.
  expect(beginning([], { state: 'zuletzt geändert durch Art. 1 G v. 3.3.2027 I Nr. 9', pending: [] }, '2027-03-10')).toEqual({ from: '2027-03-10', until: '2027-03-09', known: false })
})
test('the version of a day; the nearest later one stands in, marked as not sure', () => {
  const all = [{ validFrom: null, validTo: '2024-12-31' }, { validFrom: '2025-01-01', validTo: '2026-12-31' }, { validFrom: '2027-01-01', validTo: null }]
  const at = (list: typeof all, day: string) => {
    const v = versionAt(list, day)!
    return [v.version.validFrom, v.sure]
  }
  expect(at(all, '2025-06-30')).toEqual(['2025-01-01', true])
  expect(at(all, '2027-01-01')).toEqual(['2027-01-01', true])
  // Since when the oldest one applied nobody knows.
  expect(at(all, '2023-12-31')).toEqual(['2025-01-01', false])
  expect(at(all.slice(2), '2024-12-31')).toEqual(['2027-01-01', false])
  expect(versionAt([], '2024-12-31')).toBeNull()
  expect(spanText({ validFrom: '2026-12-29', validTo: null, known: false })).toBe('mindestens seit 29.12.2026')
  expect(spanText({ validFrom: null, validTo: '2024-12-31', known: true })).toBe('bis 31.12.2024')
})
test('what changed: which paragraphs, and which words in them', () => {
  const norm = (path: string, text: string, title = '') => ({ path, key: `§ ${path}`, title, text })
  expect(changesBetween([norm('18', 'alt'), norm('19', '22 000 Euro'), norm('20', 'fällt weg')], [norm('18', 'alt'), norm('19', '25 000 Euro'), norm('19a', 'neu')]).map((c) => [c.key, c.kind])).toEqual([['§ 19', 'changed'], ['§ 19a', 'new'], ['§ 20', 'gone']])
  // § 19 Abs. 1 Satz 1 UStG until 2024 and from 2025
  const lines = compareText('(1) Der Gesamtumsatz darf 22 000 Euro nicht übersteigen.\n(2) Bleibt.', '(1) Der Gesamtumsatz darf 25 000 Euro nicht übersteigen.\n(2) Bleibt.\n(3) Neu.')
  expect(lines).toEqual([
    { kind: 'changed', pieces: [{ kind: 'same', text: '(1) Der Gesamtumsatz darf ' }, { kind: 'gone', text: '22' }, { kind: 'new', text: '25' }, { kind: 'same', text: ' 000 Euro nicht übersteigen.' }] },
    { kind: 'same', text: '(2) Bleibt.' }, { kind: 'new', text: '(3) Neu.' },
  ])
})

test('robots.txt of the ministry: the list and the letters are open, the feeds are not; a pause of three minutes', () => {
  const robots = readRobots(bmfRobots, 'document-reader')
  expect(robots.delay).toBe(180)
  expect(mayFetch(robots, new URL(bmfList).pathname)).toBe(true)
  expect(mayFetch(robots, '/Content/DE/Downloads/BMF_Schreiben/brief.pdf?__blob=publicationFile')).toBe(true)
  expect(mayFetch(robots, '/SiteGlobals/Functions/RSSFeed/DE/BMF_Schreiben/RSSBMF_Schreiben.xml')).toBe(false)
  // The longest rule counts, allow before disallow (RFC 9309, 2.2.2); a group of our own replaces the one for everybody.
  const own = readRobots('User-agent: *\nDisallow: /\n\nUser-agent: document-reader\nDisallow: /a\nAllow: /a/b$', 'document-reader')
  expect(['/', '/a/x', '/a/b', '/a/bc'].map((p) => mayFetch(own, p))).toEqual([true, false, true, false])
})
test('the list of new letters: date, subject and file; links to other sites are left out', () => {
  expect(readBmfList(bmfPage)).toEqual([{ name: '2026-12-22-reisekosten', date: '2026-12-22', title: 'Steuerliche Behandlung der Reisekosten von Arbeitnehmern', url: 'https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Lohnsteuer/2026-12-22-reisekosten.pdf?__blob=publicationFile&v=2' }])
})

test('a letter is taken apart at its margin numbers, its head says who wrote it and when', () => {
  const letter = ['Bundesministerium der Finanzen, 11016 Berlin', 'DATUM 15. Oktober 2024', 'BETREFF Obligatorische elektronische Rechnung ab dem 1. Januar 2025', 'GZ III C 2 - S 7287-a/23/10001 :007', 'I. Allgemeines ........ 2', '1 Dieses Schreiben gilt', 'ab dem 1. Januar 2025.', '2 Zweite Randnummer.', '16. April 2014 ist ein Datum.', '3 Dritte Randnummer.'].join('\n')
  expect(readFacts(letter)).toEqual({ issuer: 'BMF', title: 'Obligatorische elektronische Rechnung ab dem 1. Januar 2025', fileNumber: 'III C 2 - S 7287-a/23/10001 :007', date: '2024-10-15', stand: null })
  const norms = splitPaper(letter, 'letter')
  expect(norms.map((n) => n.key)).toEqual(['Einleitung', 'Rz. 1', 'Rz. 2', 'Rz. 3'])
  expect(norms[2]!.text).toBe('Zweite Randnummer.\n16. April 2014 ist ein Datum.')
  expect(norms[0]!.text).not.toContain('....')
})
test('a decree by its sections; the table of contents does not count', () => {
  const decree = ['Umsatzsteuer-Anwendungserlass (Stand 13. November 2026)', '4.14.1. Anwendungsbereich', '15.2a. Ordnungsmäßige Rechnung', '4.14.1. Anwendungsbereich', '(1) Heilbehandlungen sind steuerfrei.', '15.2a. Ordnungsmäßige Rechnung', '(1) Die Rechnung muss den Steuerbetrag ausweisen.'].join('\n')
  expect(splitPaper(decree, 'decree').map((n) => [n.key, n.title, n.text])).toEqual([['Einleitung', '', 'Umsatzsteuer-Anwendungserlass (Stand 13. November 2026)'], ['Abschn. 4.14.1', 'Anwendungsbereich', '(1) Heilbehandlungen sind steuerfrei.'], ['Abschn. 15.2a', 'Ordnungsmäßige Rechnung', '(1) Die Rechnung muss den Steuerbetrag ausweisen.']])
  expect(readFacts(decree).stand).toBe('2026-11-13')
  expect(splitPaper('§ 7 Beitragssatz\nEr beträgt 3 Prozent.\n§ 8 Abs. 1 gilt auch hier.\n§ 8 Fälligkeit\nAm 15. Februar.\n§ 9 Satzung\nDie Gemeinde beschließt sie.\n§ 10 Abschreibungen\nWie im HGB.', 'state').map((n) => n.key)).toEqual(['§ 7', '§ 8', '§ 9', '§ 10'])
})
test('HTML and Word: headings, lists and tables survive, scripts and menus do not', () => {
  expect(textOfHtml('<html><head><title>x</title><script>alert(1)</script></head><body><nav>Menü</nav><main><h2>§ 7 Beitragssatz</h2><p>Er betr&auml;gt<br>3&nbsp;Prozent.</p><ol><li>erstens</li><li>zweitens</li></ol><table><tr><td>a</td><td>b</td></tr></table></main></body></html>')).toBe('# § 7 Beitragssatz\nEr beträgt\n3 Prozent.\n\t1. erstens\n\t2. zweitens\na | b')
  expect(textOfDocx('<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>§ 7 Beitragssatz</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Er beträgt </w:t></w:r><w:r><w:t>3 Prozent.</w:t></w:r></w:p></w:body></w:document>')).toContain('Er beträgt 3 Prozent.')
})
