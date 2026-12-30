/** Joins PDFs that our own renderer made (classic cross-reference table, flat page tree) into one file. */
export function mergePdfs(files: Uint8Array[]): Uint8Array {
  const out: Buffer[] = [Buffer.from('%PDF-1.3\n%\xff\xff\xff\xff\n', 'latin1')]
  const offsets: number[] = []
  const pages: number[] = []
  let size = out[0]!.length
  const write = (id: number, body: Buffer) => {
    offsets[id] = size
    const chunk = Buffer.concat([Buffer.from(`${id} 0 obj\n`), body, Buffer.from('\nendobj\n')])
    out.push(chunk)
    size += chunk.length
  }
  const pagesId = 1
  const catalogId = 2
  let next = 3
  for (const file of files) {
    const bytes = Buffer.from(file)
    const text = bytes.toString('latin1')
    const table = text.lastIndexOf('xref', text.lastIndexOf('startxref') - 1)
    const rows = text.slice(table).match(/^\d{10} \d{5} [nf]/gm) ?? []
    const shift = next - 1
    rows.forEach((row, id) => {
      if (!row.endsWith('n')) return
      const start = text.indexOf('obj', Number(row.slice(0, 10))) + 4
      const streamAt = text.slice(start).search(/>>\s*stream\r?\n/)
      const objectEnd = text.indexOf('endobj', start)
      const hasStream = streamAt >= 0 && start + streamAt < objectEnd
      const headEnd = hasStream ? start + streamAt + 2 : objectEnd
      let head = text.slice(start, headEnd).trimEnd()
      if (/\/Type \/(Catalog|Pages)\b/.test(head)) return
      // Strings in brackets stay as they are, references move.
      head = head.replace(/\((?:\\[\s\S]|[^\\()])*\)|(\d+) 0 R\b/g, (all, ref?: string) => (ref ? `${Number(ref) + shift} 0 R` : all))
      if (/\/Type \/Page\b/.test(head)) {
        head = head.replace(/\/Parent \d+ 0 R/, `/Parent ${pagesId} 0 R`)
        pages.push(id + shift)
      }
      const parts = [Buffer.from(head, 'latin1')]
      if (hasStream) {
        const dataAt = text.indexOf('\n', start + streamAt + text.slice(start + streamAt).indexOf('stream')) + 1
        const length = Number(head.match(/\/Length (\d+)/)![1])
        parts.push(Buffer.from('\nstream\n'), bytes.subarray(dataAt, dataAt + length), Buffer.from('\nendstream'))
      }
      write(id + shift, Buffer.concat(parts))
    })
    next += rows.length - 1
  }
  write(pagesId, Buffer.from(`<<\n/Type /Pages\n/Count ${pages.length}\n/Kids [${pages.map((p) => `${p} 0 R`).join(' ')}]\n>>`))
  write(catalogId, Buffer.from(`<<\n/Type /Catalog\n/Pages ${pagesId} 0 R\n>>`))
  const start = size
  const lines = Array.from({ length: next }, (_, id) => (offsets[id] === undefined ? '0000000000 65535 f \n' : `${String(offsets[id]).padStart(10, '0')} 00000 n \n`))
  out.push(Buffer.from(`xref\n0 ${next}\n${lines.join('')}trailer\n<<\n/Size ${next}\n/Root ${catalogId} 0 R\n>>\nstartxref\n${start}\n%%EOF\n`))
  return new Uint8Array(Buffer.concat(out))
}
