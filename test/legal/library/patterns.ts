/**
 * Every function that reads the text of a stranger, against long repetitions of whatever its patterns look for. A pattern that tries the same thing twice takes minutes here.
 * Runs in a process of its own (hostile.test.ts), because nothing in the same process could stop it. Prints each case before it starts.
 */
import { readBmfList } from '../../../src/core/legal/library/bmf.ts'
import { findCitation, findFileNumber, withoutCitation } from '../../../src/core/legal/library/citation.ts'
import { readContents, readLaw } from '../../../src/core/legal/library/law.ts'
import { linesOf, plain } from '../../../src/core/legal/library/markup.ts'
import { readFacts, splitPaper } from '../../../src/core/legal/library/paper.ts'
import { findPeriod } from '../../../src/core/legal/library/period.ts'
import { findLetterDate, findPlace, quotedAt, withoutPlace, type Work } from '../../../src/core/legal/library/place.ts'
import { mayFetch, readRobots } from '../../../src/core/legal/library/robots.ts'
import { readBfhFeed, readRuling } from '../../../src/core/legal/library/ruling.ts'
import { decodeHtml, textOfDocx, textOfHtml } from '../../../src/core/legal/library/upload.ts'
import { beginning, compareText } from '../../../src/core/legal/library/versions.ts'

const letter: Work = { slug: 'a', abbr: 'BMF v. 15.10.2024', kind: 'letter', issuer: 'BMF', issued: '2024-10-15', fileNumber: 'III C 2 - S 7287/20/10001 :001' }
const decree: Work = { ...letter, slug: 'b', abbr: 'UStAE', kind: 'decree', issued: null, fileNumber: '' }
const law: Work = { ...decree, slug: 'c', abbr: 'UStG', kind: 'federal' }
const spaced: Work = { ...law, slug: 'd', abbr: 'A  B  C  D', kind: 'state' }
const works = [letter, decree, law, spaced]
const head = '<norm><jurabk>X</jurabk>'
const functions: Record<string, (s: string) => unknown> = {
  readBmfList, 'readBmfList, one entry': (s) => readBmfList(`<li class="bmf-list-entry"><h3>${s}`), readContents, readLaw, 'readLaw, head': (s) => readLaw(head + s), 'readLaw, text': (s) => readLaw(`${head}<enbez>§ 1</enbez><text><Content>${s}</Content></text>`), 'readLaw, place': (s) => readLaw(`${head}<enbez>${s}</enbez>`),
  linesOf, plain, readRuling, 'readRuling, text': (s) => readRuling(`<dokument><doknr>STRE202610088</doknr><aktenzeichen>V R 1/24</aktenzeichen><gruende>${s}</gruende></dokument>`), readBfhFeed, decodeHtml, textOfHtml, 'textOfHtml, tag': (s) => textOfHtml(`<body><p ${s}`), textOfDocx,
  'splitPaper, letter': (s) => splitPaper(`1 a\n2 b\n3 ${s}`, 'letter'), 'splitPaper, decree': (s) => splitPaper(s, 'decree'), 'splitPaper, state': (s) => splitPaper(s, 'state'), 'splitPaper, lines': (s) => splitPaper(s.replace(/(.{200})/g, '$1\n'), 'decree'), readFacts, 'readFacts, subject': (s) => readFacts(`Betreff ${s}`),
  findPeriod, findFileNumber, findLetterDate, findCitation: (s) => findCitation(`§ 1 ${s}`, works.map((w) => w.abbr)), withoutCitation: (s) => withoutCitation(s, 'UStG'), findPlace: (s) => findPlace(s, works), withoutPlace: (s) => withoutPlace(s, works),
  'quotedAt, letter': (s) => quotedAt(s, letter, 'Rz. 99'), 'quotedAt, decree': (s) => quotedAt(s, decree, 'Abschn. 15.2a'), 'quotedAt, law': (s) => quotedAt(s, law, '§ 99'), 'quotedAt, name with spaces': (s) => quotedAt(s, spaced, '§ 99'), 'quotedAt, file number': (s) => quotedAt('x', { ...letter, fileNumber: s }, null), 'quotedAt, place': (s) => quotedAt(`§ ${s} UStG`, law, '§ 1(a+)+(a+)+x'),
  readRobots: (s) => readRobots(s, 'x'), 'readRobots, rule': (s) => mayFetch(readRobots(`User-agent: *\nDisallow: ${s}`, 'x'), `/${s}`), beginning: (s) => beginning([`mWv ${s}`], { state: s, pending: [] }, '2026-01-01'), compareText: (s) => compareText(s, `x${s}y`), 'compareText, changed lines': (s) => compareText(s.replace(/(.{0,300})/g, '$1a a a a a\n'), s.replace(/(.{0,300})/g, '$1b b b b b\n')),
}
const pieces = [' ', '\t', '\n', '\u2028', '.', '. ', '1', '1.', '1 ', '1.1.2024 ', 'a', 'A', 'A   ', 'aA', 'I', '§ ', '§ 1 ', '<', '<a', '<a ', '<a href="', '<h3><a href="a">', '<p>', '</p>', '<ul>', '<ol class="multilevel"><li>x', '<dl>', '</DL><P>x</P>', '<tr><td>x', '<!--', '<?', '<norm ', '<Content>', '<enbez>', '<standangabe>', '<item><title>a</title>', '<gruende>', '<a name="rd_', '<w:p ', '<w:t>a', '"', '&a', '(', 'A(', ', ', ':', ':1', '#', '*a', 'Nr', 'Abs. 1 ', 'Stand ', 'vom ', 'v. ', 'BMF v. 15.10.2024 ', '15.10.2024 ', 'Rz. ', 'OFD ', 'UStG ', '§ 1 UStG ', 'UStAE ', 'Abschn. ', '1 und ', 'zu § 1 und 1 ', 'Betreff ', '.pdf', 'für ']
const cases = Object.keys(functions).flatMap((name) => pieces.flatMap((piece) => ['', 'x\u2028a'].map((end) => ({ name, piece, end }))))

for (const { name, piece, end } of cases) {
  const text = piece.repeat(60_000 / piece.length) + end
  console.log(`${name}, ${JSON.stringify(piece)}`)
  const start = performance.now()
  try {
    functions[name]!(text)
  } catch (cause) {
    // Refusing a text is an answer; running out of stack or memory is none.
    if (!(cause instanceof RangeError) || !/Datei|Text/.test(cause.message)) throw cause
  }
  if (performance.now() - start > 1500) throw new Error(`${name} takes ${Math.round(performance.now() - start)} ms for ${JSON.stringify(piece)}`)
}
console.log('done')
