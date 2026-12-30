/** Limits of the ERVB 2025 (BAnz AT 29.07.2025 B2) for messages to the courts. */
export const filingLimits = { files: 1000, bytes: 200 * 1024 * 1024, name: 90, source: 'Nr. 3 und 6 ERVB 2025, § 5 ERVV' }

/** File name the courts accept: German letters, digits, underscore and minus, a running number in front, at most 90 characters. */
export function filingName(position: number, text: string, extension: string): string {
  const clean = text.normalize('NFC').replace(/[/.,;:\s]+/g, '_').replace(/[^A-Za-zÄÖÜäöüß0-9_-]/g, '').replace(/_+/g, '_').replace(/^[_-]+|[_-]+$/g, '')
  const head = `${String(position).padStart(2, '0')}_`
  const tail = `.${extension.toLowerCase()}`
  return `${head}${(clean || 'Dokument').slice(0, filingLimits.name - head.length - tail.length).replace(/[_-]+$/, '')}${tail}`
}
