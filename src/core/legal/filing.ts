/** Limits of the ERVB 2025 (BAnz AT 29.07.2025 B2) for messages to the courts. They allow names of 90 characters; the beA takes 84 and keeps the rest for the names of signatures. */
export const filingLimits = { files: 1000, bytes: 200 * 1024 * 1024, name: 84, source: 'Nr. 3 und 6 ERVB 2025, § 5 ERVV' }

/** File name the courts accept: German letters, digits, underscore and minus, a running number in front. */
export function filingName(position: number, text: string, extension: string): string {
  const clean = text.normalize('NFC').replace(/[/.,;:\s]+/g, '_').replace(/[^A-Za-zÄÖÜäöüß0-9_-]/g, '').replace(/_+/g, '_').replace(/^[_-]+|[_-]+$/g, '')
  const head = `${String(position).padStart(2, '0')}_`
  const tail = `.${extension.toLowerCase()}`
  return `${head}${(clean || 'Dokument').slice(0, filingLimits.name - head.length - tail.length).replace(/[_-]+$/, '')}${tail}`
}

/** What a court would refuse in a PDF, and what only makes its work harder (Nr. 1 ERVB 2025, § 2 ERVV). */
export function filingFaults(check: { broken: boolean; locked: boolean; script: boolean; embedded: string[]; pages: number; scans: number }): { stop: boolean; text: string }[] {
  if (check.broken) return [{ stop: true, text: 'lässt sich nicht als PDF öffnen. Bitte neu speichern.' }]
  if (check.locked) return [{ stop: true, text: 'mit Kennwort oder gesperrten Rechten geschützt. Gerichte können die Datei nicht verarbeiten, bitte ohne Schutz speichern.' }]
  return [
    ...(check.script ? [{ stop: false, text: 'enthält Programmcode (JavaScript), den Gerichte nicht annehmen. Bitte neu als PDF drucken.' }] : []),
    ...(check.embedded.length ? [{ stop: false, text: `enthält eingebettete Dateien (${check.embedded.slice(0, 3).join(', ')}), die Gerichte nicht annehmen. Bitte neu als PDF drucken.` }] : []),
    ...(check.scans ? [{ stop: false, text: check.scans === check.pages ? 'ist nicht durchsuchbar, nur ein Bild ohne Text.' : `${check.scans} von ${check.pages} Seiten sind nicht durchsuchbar, nur Bilder ohne Text.` }] : []),
  ]
}

/** Kind of a document in the list GDS.Dokumentklasse, as its name suggests. */
export function kindFor(title: string, otherwise: string): string {
  const kinds: [RegExp, string][] = [[/urteil/i, '006'], [/beschluss|mahnbescheid|vollstreckungsbescheid/i, '007'], [/gutachten/i, '013'], [/protokoll/i, '010'], [/bescheid/i, '017'], [/klage|antrag|berufung|beschwerde|widerspruch|einspruch|revision/i, '003']]
  return kinds.find(([pattern]) => pattern.test(title))?.[1] ?? otherwise
}
