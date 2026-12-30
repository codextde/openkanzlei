/** QR code (ISO/IEC 18004), byte mode, error correction M, versions 1 to 20: enough for links, 2FA secrets and GiroCode. */

const eccPerBlock = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26]
const blockCount = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16]

const alignCount = (version: number) => (version === 1 ? 0 : Math.floor(version / 7) + 2)
function codewords(version: number): number {
  const n = alignCount(version)
  const modules = (16 * version + 128) * version + 64 - (version >= 2 ? (25 * n - 10) * n - 55 : 0) - (version >= 7 ? 36 : 0)
  return Math.floor(modules / 8)
}
const dataCodewords = (version: number) => codewords(version) - eccPerBlock[version]! * blockCount[version]!

/** Product in GF(2^8) with the polynomial 0x11d. */
function multiply(x: number, y: number): number {
  let z = 0
  for (let i = 7; i >= 0; i--) z = ((z << 1) ^ ((z >>> 7) * 0x11d)) ^ (((y >>> i) & 1) * x)
  return z
}

function errorCorrection(data: number[], degree: number): number[] {
  const divisor: number[] = Array.from({ length: degree }, (_, i) => (i === degree - 1 ? 1 : 0))
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) divisor[j] = multiply(divisor[j]!, root) ^ (divisor[j + 1] ?? 0)
    root = multiply(root, 2)
  }
  const rest = new Array<number>(degree).fill(0)
  for (const byte of data) {
    const factor = byte ^ rest.shift()!
    rest.push(0)
    divisor.forEach((d, i) => (rest[i]! ^= multiply(d, factor)))
  }
  return rest
}

function encode(bytes: Uint8Array, version: number): number[] {
  const bits: number[] = []
  const add = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }
  add(4, 4)
  add(bytes.length, version < 10 ? 8 : 16)
  for (const b of bytes) add(b, 8)
  const capacity = dataCodewords(version) * 8
  add(0, Math.min(4, capacity - bits.length))
  while (bits.length % 8) bits.push(0)
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) add(pad, 8)
  const data = Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((n, b) => (n << 1) | b, 0))

  const blocks = blockCount[version]!
  const degree = eccPerBlock[version]!
  const total = codewords(version)
  const shortBlocks = blocks - (total % blocks)
  const shortLength = Math.floor(total / blocks) - degree
  const parts: { data: number[]; ecc: number[] }[] = []
  for (let i = 0, at = 0; i < blocks; i++) {
    const part = data.slice(at, (at += shortLength + (i < shortBlocks ? 0 : 1)))
    parts.push({ data: part, ecc: errorCorrection(part, degree) })
  }
  const result: number[] = []
  for (let i = 0; i <= shortLength; i++) for (const p of parts) if (i < p.data.length) result.push(p.data[i]!)
  for (let i = 0; i < degree; i++) for (const p of parts) result.push(p.ecc[i]!)
  return result
}

const masks: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0, (_, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

/** Rows of dark (true) and light modules, without the quiet zone. */
export function qrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text)
  let version = 1
  while (version <= 20 && 4 + (version < 10 ? 8 : 16) + bytes.length * 8 > dataCodewords(version) * 8) version++
  if (version > 20) throw new Error('Text is too long for a QR code')
  const size = version * 4 + 17
  const grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    grid[y]![x] = dark
    fixed[y]![x] = true
  }

  for (let i = 0; i < size; i++) (set(6, i, i % 2 === 0), set(i, 6, i % 2 === 0))
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const)
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) set(cx + dx, cy + dy, ![2, 4].includes(Math.max(Math.abs(dx), Math.abs(dy))))
  const n = alignCount(version)
  const step = n > 1 ? Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2 : 0
  const centres = n ? [6, ...Array.from({ length: n - 1 }, (_, i) => size - 7 - (n - 2 - i) * step)] : []
  centres.forEach((cy, i) => centres.forEach((cx, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) return
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
  }))
  if (version >= 7) {
    let rest = version
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25)
    const bits = (version << 12) | rest
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1
      const a = size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      set(a, b, dark)
      set(b, a, dark)
    }
  }
  const drawFormat = (mask: number) => {
    let rest = mask
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537)
    const bits = ((mask << 10) | rest) ^ 0x5412
    const bit = (i: number) => ((bits >>> i) & 1) === 1
    for (let i = 0; i <= 5; i++) set(8, i, bit(i))
    set(8, 7, bit(6))
    set(8, 8, bit(7))
    set(7, 8, bit(8))
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i))
    set(8, size - 8, true)
  }
  drawFormat(0)

  const words = encode(bytes, version)
  let index = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j
      const y = ((right + 1) & 2) === 0 ? size - 1 - v : v
      if (fixed[y]![x] || index >= words.length * 8) continue
      grid[y]![x] = ((words[index >>> 3]! >>> (7 - (index & 7))) & 1) === 1
      index++
    }
  }
  const apply = (mask: number) => grid.forEach((row, y) => row.forEach((_, x) => !fixed[y]![x] && masks[mask]!(x, y) && (row[x] = !row[x])))
  let best = { mask: 0, score: Infinity }
  for (let mask = 0; mask < 8; mask++) {
    apply(mask)
    drawFormat(mask)
    const score = penalty(grid)
    if (score < best.score) best = { mask, score }
    apply(mask)
  }
  apply(best.mask)
  drawFormat(best.mask)
  return grid
}

function penalty(grid: boolean[][]): number {
  const size = grid.length
  let score = 0
  for (const lines of [grid, grid.map((_, x) => grid.map((row) => row[x]!))]) {
    for (const line of lines) {
      const text = line.map(Number).join('')
      for (const run of text.match(/0+|1+/g)!) if (run.length >= 5) score += run.length - 2
      for (let i = 0; i <= size - 11; i++) if (['10111010000', '00001011101'].includes(text.slice(i, i + 11))) score += 40
    }
  }
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) if (grid[y]![x] === grid[y]![x + 1] && grid[y]![x] === grid[y + 1]![x] && grid[y]![x] === grid[y + 1]![x + 1]) score += 3
  const dark = grid.flat().filter(Boolean).length
  return score + Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10
}

/** The code as SVG with its quiet zone, dark on white in both themes so that every camera reads it. */
export function qrSvg(text: string): string {
  const grid = qrMatrix(text)
  const size = grid.length + 8
  const path = grid.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : []))).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="#000" d="${path}"/></svg>`
}
