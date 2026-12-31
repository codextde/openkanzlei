/**
 * Every function that reads the text of a stranger, against 200 KB of whatever its patterns look for, over and over. A pattern that tries the same thing twice takes minutes here; none may take four seconds, which leaves room for slow machines.
 * Runs in processes of its own (hostile.test.ts), because nothing in the same process could stop it.
 */
import { writeSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { readBmfList } from '../../../src/core/legal/library/bmf.ts'
import { splitBook } from '../../../src/core/legal/library/book.ts'
import { findCitation, findFileNumber, numberAt, withoutCitation } from '../../../src/core/legal/library/citation.ts'
import { commentHeading, splitComments } from '../../../src/core/legal/library/comments.ts'
import { readContents, readLaw } from '../../../src/core/legal/library/law.ts'
import { linesOf, plain } from '../../../src/core/legal/library/markup.ts'
import { readFacts, splitPaper } from '../../../src/core/legal/library/paper.ts'
import { findPeriod } from '../../../src/core/legal/library/period.ts'
import { findLetterDate, findPlace, quotedAt, withoutPlace, type Work } from '../../../src/core/legal/library/place.ts'
import { mayFetch, readRobots } from '../../../src/core/legal/library/robots.ts'
import { readBfhFeed, readRuling } from '../../../src/core/legal/library/ruling.ts'
import { lawName } from '../../../src/core/legal/library/state.ts'
import { decodeHtml, textOfDocx, textOfHtml } from '../../../src/core/legal/library/upload.ts'
import { beginning, compareText } from '../../../src/core/legal/library/versions.ts'
import { readRecord } from '../../../src/core/legal/xjustizRead.ts'
import { withPages } from '../../../src/server/modules/documents/read/book.ts'
import { readers } from './readers.ts'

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
  commentHeading: (s) => commentHeading(s.slice(0, 200), works, ['UStG']), 'splitComments, one line': (s) => splitComments(`§ 1 UStG\n${s}`, works, ['UStG']), 'splitComments, lines': (s) => splitComments(s.replace(/(.{100})/g, '$1\n'), works, ['UStG']),
  splitBook: (s) => splitBook([{ page: '1', text: s }]), 'splitBook, lines': (s) => splitBook([{ page: '', text: `1 A\n2 B\n${s.replace(/(.{100})/g, '$1\n3 ')}` }], 'margin'), withPages, 'withPages, tag': (s) => withPages(`<span class="pagebreak" ${s}>`),
  lawName: (s) => lawName(s, 'NRW'), 'lawName, line': (s) => lawName(`Abgabengesetz (${s.slice(0, 480)}`, 'NRW'), numberAt: (s) => numberAt(s, 'V R 7/24'), 'numberAt, number': (s) => numberAt(s, s.slice(0, 500)),
  readRecord, 'readRecord, tag': (s) => readRecord(`<x:nachrichtenkopf ${s}`), 'readRecord, inside': (s) => readRecord(`<nachrichtenkopf xjustizVersion="4.0.0">${s}</nachrichtenkopf><verfahrensdaten>${s}</verfahrensdaten><schriftgutobjekte>${s}</schriftgutobjekte>`),
  readRobots: (s) => readRobots(s, 'x'), 'readRobots, rule': (s) => mayFetch(readRobots(`User-agent: *\nDisallow: ${s}`, 'x'), `/${s}`), beginning: (s) => beginning([`mWv ${s}`], { state: s, pending: [] }, '2026-01-01'), compareText: (s) => compareText(s, `x${s}y`), 'compareText, changed lines': (s) => compareText(s.replace(/(.{0,300})/g, '$1a a a a a\n'), s.replace(/(.{0,300})/g, '$1b b b b b\n')),
}
const all = { ...functions, ...readers }
const pieces = [
  ' ', '\t', '\n', '\r', '\u2028', '.', '. ', '1', '1.', '1 ', '1.1.2024 ', 'a', 'A', 'A   ', 'aA', 'I', '§ ', '§ 1 ', '<', '<a', '<a ', '<a href="', '<h3><a href="a">', '<p>', '</p>', '<ul>', '<ol class="multilevel"><li>x', '<dl>', '</DL><P>x</P>', '<tr><td>x', '<!--', '<?', '<norm ', '<Content>', '<enbez>', '<standangabe>', '<item><title>a</title>', '<gruende>', '<a name="rd_', '<w:p ', '<w:t>a', '<x:', '<a:dokument>', '<dokument></dokument>', '<terminsdaten><terminszeit>', 'xjustizVersion="',
  '"', '&a', '(', 'A(', ', ', ':', ':1', '#', '*a', 'Nr', 'Abs. 1 ', 'Stand ', 'vom ', 'v. ', 'BMF v. 15.10.2024 ', '15.10.2024 ', 'Rz. ', 'OFD ', 'UStG ', '§ 1 UStG ', 'UStAE ', 'Abschn. ', '1 und ', 'zu § 1 und 1 ', 'Betreff ', '.pdf', 'für ',
  // Tables, letters of the tax office, tills, banks and mail
  ';', ',', '|', "'", '""', '";"', '1;', 'x\n', ';\n', '1;2\n', '-', '_', '=', '=?', '=?a?Q?', '%', '/', '\\', '\\"', '^', '@', '{', '[', '&#1', '&#x1', '&#', '1.1', '1,11 ', '1.234,56 ', '-1 ', '19 % ', '€ ', 'EUR ', 'Zins', 'festgesetzt ', 'Bescheid ', 'Steuer', 'Rechnung ', 'zahlbar ', 'Skonto ', '2 % ', '2026 ', 'Vorauszahlung ', 'zu versteuerndes Einkommen ', 'Erstattung ', 'bank', 'FBA',
  '-----BEGIN X509 CRL-----', '-----BEGIN CERTIFICATE-----', '<Table>', '<Name>', '<VariableColumn>\n', '<row>', '<row></row>', '<c ', '<c r="A1">', '<c/>', '<v>', '<t>', '<t>a</t>', '<si>', '<rPh', '<sheet name="a" r:id="r1"/>', '<Relationship Id="r1"', '<Ntry>', '<ID>', '<![CDATA[', '<!ENTITY ', ':61:', ':86:', '?20', ' ?2', 'SVWZ+', '--x\n', '--x\r\n', 'x: y\n', 'a@b.de, ', '10^', 'DE12 ',
]
const letters = 200_000
const names = Object.keys(all)
/** The repetition alone, and with an end that fits no pattern; the many readers of tables get one of the two for each piece. */
const ends = ['', 'x\u2028a']
const cases = names.flatMap((name) => pieces.flatMap((piece, n) => (name in readers ? [ends[n % 2]!] : ends).map((end) => ({ name, piece, end }))))
const said = (n: number) => `${cases[n]!.name} on ${JSON.stringify(cases[n]!.piece)}${cases[n]!.end && ' and an end'}`

/** The seconds of the processor count, not those of the clock: other tests run at the same time. */
function work(from: number, step: number): void {
  for (let n = from; n < cases.length; n += step) {
    const { name, piece, end } = cases[n]!
    const text = piece.repeat(letters / piece.length) + end
    writeSync(1, `${n}\n`)
    const start = process.cpuUsage()
    try {
      all[name]!(text)
    } catch (cause) {
      // Refusing a text is an answer; running out of stack or memory is none.
      if (cause instanceof RangeError && !/Datei|Text/.test(cause.message)) writeSync(1, `!${said(n)}: ${cause.message}\n`)
    }
    const { user, system } = process.cpuUsage(start)
    if (user + system > 4_000_000) writeSync(1, `!${said(n)}: ${((user + system) / 1e6).toFixed(1)} s\n`)
  }
}
/** Stops a child that hangs, notes the case, and goes on with the next one. */
async function watch(from: number, step: number, slow: string[]): Promise<void> {
  const child = Bun.spawn([process.execPath, import.meta.path, String(from), String(step)], { stdout: 'pipe', stderr: 'inherit' })
  let [at, rest] = [from, '']
  const stop = () => child.kill('SIGKILL')
  let timer = setTimeout(stop, 60_000)
  const decoder = new TextDecoder()
  for await (const chunk of child.stdout) {
    clearTimeout(timer)
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
    rest = lines.pop()!
    for (const line of lines) line[0] === '!' ? slow.push(line.slice(1)) : (at = Number(line))
    timer = setTimeout(stop, 15_000)
  }
  clearTimeout(timer)
  if ((await child.exited) === 0) return
  slow.push(`${said(at)}: did not end`)
  if (at + step < cases.length) await watch(at + step, step, slow)
}

if (process.argv[2]) work(Number(process.argv[2]), Number(process.argv[3]))
else {
  const slow: string[] = []
  const many = availableParallelism()
  await Promise.all(Array.from({ length: many }, (_, n) => watch(n, many, slow)))
  for (const line of slow.sort()) console.log(line)
  console.log(slow.length ? `${slow.length} of ${cases.length} cases are slow` : 'done')
}
