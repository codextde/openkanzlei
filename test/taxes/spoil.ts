/** What scans, columns and page breaks do to a letter. Every reading of the result has to be right or to ask. */
export interface Spoiled {
  name: string
  text: string
  /** The letter still says everything, only a row or an amount of it looks different. False: something is gone without a trace. */
  complete: boolean
}
const amount = /(?<![\d.,/])-?\d{1,3}(?:(?:\.\d{3})*,\d{2}(?!\d)|(?:\.\d{3})+(?![\d.,]))/g

const digits: [string, (a: string) => string][] = [
  ['O for 0', (a) => a.replace('0', 'O')], ['l for 1', (a) => a.replace('1', 'l')], ['S for 5', (a) => a.replace('5', 'S')], ['B for 8', (a) => a.replace('8', 'B')], ['Z for 2', (a) => a.replace('2', 'Z')], ['? for a digit', (a) => a.replace(/\d(?=,|$)/, '?')],
  ['a gap for the point', (a) => a.replace('.', ' ')], ['a gap in the decimals', (a) => a.replace(',', ', ')], ['a point for the comma', (a) => a.replace(',', '.')], ['a comma for the point', (a) => a.replace('.', ',')],
  ['a decimal lost', (a) => a.slice(0, -1)], ['the comma lost', (a) => a.replace(',', '')], ['the amount lost', () => ''],
]
export function spoil(text: string): Spoiled[] {
  const result: Spoiled[] = []
  const add = (name: string, changed: string, complete = true) => changed !== text && void result.push({ name, text: changed, complete })
  for (const m of text.matchAll(amount)) for (const [name, change] of digits) add(`${name}: ${m[0]}`, text.slice(0, m.index) + change(m[0]) + text.slice(m.index + m[0].length), name !== 'the amount lost')
  const lines = text.split('\n')
  const at = (n: number, ...into: string[]) => [...lines.slice(0, n), ...into, ...lines.slice(n + 1)].join('\n')
  for (const [n, line] of lines.entries()) {
    add(`row lost: ${line}`, at(n), false)
    add(`page break before: ${line}`, at(n, 'Bitte beachten Sie die Rückseite', 'Seite 1 von 2', 'Musterstadt  Steuernummer 12/345/67890  Seite 2 von 2', line))
    const cells = line.split(/ {2,}/)
    if (cells.length < 2) continue
    for (let k = 1; k < cells.length; k++) add(`line break after ${cells[k - 1]}: ${line}`, at(n, cells.slice(0, k).join('  '), cells.slice(k).join('  ')))
    add(`single spaces: ${line}`, at(n, cells.join(' ')))
  }
  add('single spaces', text.replace(/ {2,}/g, ' '))
  add('dots between', text.replace(/ {2,}(?=-?\d)/g, ' ........ '))
  add('wide columns', text.replace(/ {2,}/g, '                    '))
  add('empty lines', text.replaceAll('\n', '\n\n'))
  return result
}
