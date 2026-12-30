import { strFromU8, unzipSync } from 'fflate'

const plain = (xml: string) => xml.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e.toLowerCase()] ?? String.fromCodePoint(e[1] === 'x' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1))))
/** All text runs of a cell, without the phonetic hints Excel may add. */
const texts = (xml: string) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => plain(m[1]!)).join('')
const column = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

const largest = 60_000_000

/** The cells of the first sheet as text, for lists people keep in Excel. Null when the file is no workbook. */
export function readXlsx(bytes: Uint8Array): string[][] | null {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return null
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, { filter: (f) => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(f.name) && f.originalSize < largest })
  } catch {
    return null
  }
  const read = (name: string) => (files[name] ? strFromU8(files[name]) : '')
  const first = /<sheet\s[^>]*r:id="([^"]+)"/.exec(read('xl/workbook.xml'))?.[1]
  const link = [...read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${first}"`))
  const target = link && /Target="([^"]+)"/.exec(link)?.[1]?.replace(/^\/?(xl\/)?/, 'xl/')
  const sheet = read(target ?? 'xl/worksheets/sheet1.xml')
  if (!sheet) return null
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]!))
  return [...sheet.matchAll(/<row[\s>][\s\S]*?<\/row>/g)].map(([row]) => {
    const cells: string[] = []
    for (const [, attrs, inside = ''] of row.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const at = column(/r="([A-Z]+\d+)"/.exec(attrs!)?.[1] ?? '')
      const type = /t="(\w+)"/.exec(attrs!)?.[1]
      const value = /<v>([\s\S]*?)<\/v>/.exec(inside)?.[1] ?? ''
      cells[at < 0 ? cells.length : at] = type === 's' ? (shared[Number(value)] ?? '') : type === 'inlineStr' ? texts(inside) : type === 'b' ? (value === '1' ? 'ja' : 'nein') : plain(value)
    }
    return Array.from(cells, (c) => c ?? '')
  })
}
