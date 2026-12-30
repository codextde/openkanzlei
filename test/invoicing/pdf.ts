/** What a PDF says, page by page. */
export async function pdfPages(bytes: Uint8Array): Promise<string[]> {
  await import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string)
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs' as string)) as typeof import('pdfjs-dist')
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const pages: string[] = []
  for (let n = 1; n <= doc.numPages; n++) pages.push((await (await doc.getPage(n)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ').replace(/\s+/g, ' '))
  return pages
}
