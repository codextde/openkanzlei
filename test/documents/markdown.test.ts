import { expect, test } from 'bun:test'
import { blocks, inline } from '../../src/core/handbook/markdown.ts'

test('only links into the books become links', () => {
  expect(inline('Siehe [Konto 4930](konto:4930) und **[RE-17](beleg:45)**.')).toEqual([
    { type: 'text', text: 'Siehe ' }, { type: 'link', text: 'Konto 4930', kind: 'konto', target: '4930' }, { type: 'text', text: ' und ' }, { type: 'link', text: 'RE-17', kind: 'beleg', target: '45' }, { type: 'text', text: '.' },
  ])
  for (const foreign of ['[hier](https://example.com)', '![x](https://example.com/?d=1)', '[x](javascript:alert(1))', '[x](konto:../../y)', '<img src=x>']) expect(inline(foreign)).toEqual([{ type: 'text', text: foreign }])
})
test('paragraphs, lists and tables with figures on the right', () => {
  expect(blocks('Kurz.\n\n- eins\n- zwei\n1. drei\n\n| Posten | Betrag |\n|---|---:|\n| Miete | 1.200,00 € |\n| Strom | -3,50 € |\nEnde').map((b) => (b.type === 'list' ? [b.type, b.ordered, b.items.length] : b.type === 'table' ? [b.type, b.right, b.rows.length] : [b.type]))).toEqual([
    ['text'], ['list', false, 2], ['list', true, 1], ['table', [false, true], 2], ['text'],
  ])
})
