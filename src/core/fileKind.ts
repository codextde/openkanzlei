const magic: [mime: string, test: (b: Uint8Array) => boolean][] = [
  ['application/pdf', (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46],
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
]
/** What a file from a stranger really is, by its first bytes: PDF, JPG or PNG, otherwise null. */
export const sniff = (bytes: Uint8Array): string | null => magic.find(([, test]) => test(bytes))?.[0] ?? null
/** A file name that is safe to store and to show. */
export const cleanName = (name: string): string => name.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(-80) || 'Datei'
