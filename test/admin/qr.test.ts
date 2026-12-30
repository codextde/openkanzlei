import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { qrMatrix, qrSvg } from '../../src/core/qr.ts'

const print = (grid: boolean[][]) => createHash('sha256').update(grid.map((r) => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 16)
const link = 'otpauth://totp/OpenKanzlei:demo%40openkanzlei.example?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=OpenKanzlei'

test('finder and timing patterns, one dark module (ISO/IEC 18004)', () => {
  const grid = qrMatrix(link)
  const size = grid.length
  expect((size - 17) % 4).toBe(0)
  for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]] as const) {
    expect(Array.from({ length: 7 }, (_, i) => Number(grid[y + 3]![x + i])).join('')).toBe('1011101')
    expect(Array.from({ length: 7 }, (_, i) => Number(grid[y + i]![x + 1])).join('')).toBe('1000001')
  }
  for (let i = 8; i < size - 8; i++) expect(grid[6]![i]).toBe(i % 2 === 0)
  expect(grid[size - 8]![8]).toBe(true)
})
test('same picture as the one read back by the decoder of macOS', () => {
  expect([print(qrMatrix('A')), print(qrMatrix(link))]).toEqual(['bc9009ae87ca68f1', '78f85c389847cc86'])
})
test('text that does not fit is refused, the picture has a quiet zone of four', () => {
  expect(() => qrMatrix('x'.repeat(5000))).toThrow()
  expect(qrSvg('A')).toContain('viewBox="0 0 29 29"')
})
