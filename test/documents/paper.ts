import { renderPdf } from '../../src/server/pdf.ts'
import type { World } from '../helpers.ts'

export interface Paper {
  from: string
  street?: string
  city?: string
  vatId?: string
  iban?: string
  to?: string
  number: string
  /** As printed, 12.11.2026. */
  date: string
  items: [string, string][]
  sums: [string, string][]
  notes?: string[]
}
/** An invoice as a small supplier would print it. */
export const paper = (p: Paper): Promise<Uint8Array> =>
  renderPdf({
    content: [
      { text: p.from, fontSize: 15, bold: true },
      { text: `${p.from} · ${p.street ?? 'Lindenweg 4'} · ${p.city ?? '74523 Schwäbisch Hall'}`, fontSize: 7, margin: [0, 40, 0, 4] },
      { text: `${p.to ?? 'Test GmbH'}\nHauptstraße 1\n70173 Stuttgart` },
      { text: 'Rechnung', fontSize: 14, bold: true, margin: [0, 30, 0, 8] },
      { table: { body: [['Rechnungsnummer', p.number], ['Rechnungsdatum', p.date], ['Leistungsdatum', p.date]] }, layout: 'noBorders' },
      { table: { widths: ['*', 80], body: [['Bezeichnung', 'Betrag'], ...p.items, ...p.sums] }, layout: 'lightHorizontalLines', margin: [0, 16, 0, 0] },
      ...(p.notes ?? ['Zahlbar innerhalb von 14 Tagen ohne Abzug.']).map((text) => ({ text, margin: [0, 10, 0, 0] as [number, number, number, number] })),
    ],
    footer: { margin: [48, 0], fontSize: 7, text: `${p.from}, ${p.street ?? 'Lindenweg 4'}, ${p.city ?? '74523 Schwäbisch Hall'} · USt-IdNr. ${p.vatId ?? 'DE136695976'} · IBAN ${p.iban ?? 'DE02 1203 0000 0000 2020 51'}` },
  })

export async function send(w: World, clientId: number, files: { name: string; bytes: Uint8Array }[], fields: Record<string, string> = {}, cookie = w.cookie) {
  const form = new FormData()
  for (const f of files) form.append('file', new File([f.bytes as BlobPart], f.name))
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  const response = await w.fetch(`documents/${clientId}/upload`, { method: 'POST', body: form, headers: { cookie } })
  return { status: response.status, body: (await response.json()) as { taken: { id: number; name: string; known: boolean }[]; refused: { name: string; reason: string }[]; error?: string } }
}
