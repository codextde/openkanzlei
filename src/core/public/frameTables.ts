import { isDate } from '../dates.ts'
import type { Sheet } from '../xlsx.ts'
import { type FormLine, type FramePart, formNames, marks, type OwnFrame } from './frame.ts'
import { type Field, fieldOf, frameFields } from './frameFields.ts'

/** The workbook of a chart: one sheet per part, the same columns whether it is the template or comes back filled. */
const kinds: Record<Exclude<FormLine['form'], 'assets' | 'liabilities'>, Record<string, string>> = {
  result: { in: 'Ertrag', out: 'Aufwand', sum: 'Summe' }, notes: { in: 'Ertrag', out: 'Aufwand', sum: 'Summe' }, internal: { in: 'Ertrag', out: 'Aufwand', sum: 'Summe' }, finance: { in: 'Einzahlung', out: 'Auszahlung', sum: 'Summe' },
}
const fieldSheet = (name: string, part: Field['part'], f: OwnFrame): Sheet => ({
  name, columns: [{ label: 'Schlüssel', width: 26 }, { label: 'Bedeutung', width: 62 }, { label: 'Wert', width: 70 }, { label: 'Hinweis', width: 70 }],
  rows: frameFields.filter((x) => x.part === part).map((x) => [x.key, `${x.group}: ${x.label}`, f.values[x.key] ?? '', [x.need && 'Pflicht', x.choices && `Möglich: ${Object.values(x.choices).join(' oder ')}`, x.hint].filter(Boolean).join('. ')]),
})
export function frameSheets(f: OwnFrame): Sheet[] {
  return [
    { name: 'Konten', columns: [{ label: 'Konto', width: 12 }, { label: 'Bezeichnung', width: 80 }, { label: 'Merkmal', width: 14 }], rows: f.accounts.map((a) => [a.nr, a.name, a.mark ?? '']) },
    { name: 'Produkte', columns: [{ label: 'Produktbereich', width: 16 }, { label: 'Produktgruppe', width: 16 }, { label: 'Bezeichnung', width: 80 }], rows: f.products.map((p) => [p.area, p.nr, p.name]), bold: f.products.flatMap((p, i) => (p.nr ? [] : [i])) },
    {
      name: 'Formulare', columns: [{ label: 'Formular', width: 14 }, { label: 'Nummer', width: 12 }, { label: 'Bezeichnung', width: 70 }, { label: 'Art', width: 14 }, { label: 'Konten', width: 40 }, { label: 'Summe aus', width: 40 }],
      rows: f.forms.map((r) => [formNames[r.form], r.nr, r.label, r.form === 'assets' || r.form === 'liabilities' ? '' : (kinds[r.form][r.kind] ?? ''), r.accounts.join(', '), r.of.join(', ')]), bold: f.forms.flatMap((r, i) => (r.kind === 'sum' ? [i] : [])),
    },
    fieldSheet('Zuordnung', 'keys', f), fieldSheet('Wortlaut', 'texts', f),
  ]
}

const word = (cell: string) => cell.trim().toLowerCase().replace(/[.\s_-]+/g, '')
const heads = {
  account: ['konto', 'kontonummer', 'kontonr', 'ktonr', 'kto', 'sachkonto', 'sachkontonummer', 'sachkontonr', 'sachkontennummer', 'nummer', 'nr'],
  name: ['bezeichnung', 'kontobezeichnung', 'kontenbezeichnung', 'sachkontobezeichnung', 'name', 'kontoname', 'beschriftung', 'text', 'benennung', 'langtext', 'produktbezeichnung', 'produktname'],
  area: ['produktbereich', 'bereich'], group: ['produktgruppe', 'produktgruppennummer', 'produkt', 'produktnummer', 'produktnr'], mark: ['merkmal'],
  key: ['schlüssel'], value: ['wert'], form: ['formular'], number: ['nummer', 'nr', 'zeile', 'posten'], kind: ['art'], accounts: ['konten', 'kontengruppen'], of: ['summeaus', 'summe'],
}
const formOf = new Map(Object.entries(formNames).map(([k, v]) => [word(v), k as FormLine['form']]))
const kindOf = (cell: string): FormLine['kind'] | null => (/^(ertrag|einzahlung)$/i.test(cell) ? 'in' : /^(aufwand|auszahlung)$/i.test(cell) ? 'out' : /^summe$/i.test(cell) ? 'sum' : cell === '' ? '' : null)
const list = (cell: string) => cell.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean)

export interface FrameFile {
  parts: Partial<Pick<OwnFrame, 'accounts' | 'products' | 'forms'>> & { values?: Record<string, string> }
  loaded: FramePart[]
  /** What the reader left out or joined, for the page. */
  notes: string[]
  errors: string[]
}
/** Reads whatever parts a file has: our workbook, one sheet of it as CSV, or the list of accounts of another program. */
export function readFrame(tables: { name: string; rows: string[][] }[]): FrameFile {
  const out: FrameFile = { parts: {}, loaded: [], notes: [], errors: [] }
  for (const { name, rows } of tables) {
    const find = (row: string[], names: string[]) => row.findIndex((c) => names.includes(word(c)))
    const head = rows.slice(0, 40).findIndex((r) => (find(r, heads.key) >= 0 && find(r, heads.value) >= 0) || (find(r, heads.name) >= 0 && (find(r, heads.account) >= 0 || find(r, heads.group) >= 0 || find(r, heads.area) >= 0 || find(r, heads.form) >= 0)))
    if (head < 0) {
      if (rows.some((r) => r.some((c) => c.trim()))) out.notes.push(`${name ? `Blatt „${name}“` : 'Die Datei'}: Keine Überschriften gefunden, zum Beispiel Konto und Bezeichnung.`)
      continue
    }
    const columns = rows[head]!
    const places = new Map(Object.values(heads).map((names) => [names, find(columns, names)]))
    const cell = (row: string[], names: string[]) => (row[places.get(names) ?? -1] ?? '').trim()
    const body = rows.slice(head + 1).map((row, i) => ({ row, line: head + i + 2 })).filter(({ row }) => row.some((c) => c.trim()))
    const has = (names: string[]) => find(columns, names) >= 0
    const add = (part: FramePart) => void (out.loaded.includes(part) || out.loaded.push(part))
    if (has(heads.key)) {
      const values = (out.parts.values ??= {})
      for (const { row, line } of body) {
        const key = cell(row, heads.key)
        const field = fieldOf.get(key)
        if (!field) {
          out.errors.push(`${name}, Zeile ${line}: Den Schlüssel „${key}“ kennt das Programm nicht.`)
          continue
        }
        // A date typed in Excel arrives as the number of its day.
        const typed = cell(row, heads.value)
        values[key] = field.type === 'date' && /^\d{5}$/.test(typed) ? new Date(Date.UTC(1899, 11, 30) + Number(typed) * 86_400_000).toISOString().slice(0, 10) : typed
        if (field.type === 'date' && isDate(values[key]!)) values[key] = values[key]!.split('-').reverse().join('.')
        add(field.part)
      }
    } else if (has(heads.form)) {
      add('forms')
      out.parts.forms = [...(out.parts.forms ?? []), ...body.flatMap(({ row, line }): FormLine[] => {
        const form = formOf.get(word(cell(row, heads.form)))
        const [nr, label, kind] = [cell(row, heads.number), cell(row, heads.name), kindOf(cell(row, heads.kind))]
        const wrong = !form ? `Formular „${cell(row, heads.form)}“ gibt es nicht, möglich sind ${Object.values(formNames).join(', ')}` : !nr ? 'Die Nummer fehlt' : kind === null || (!kind && form !== 'assets' && form !== 'liabilities') ? 'In der Spalte Art steht Ertrag, Aufwand, Einzahlung, Auszahlung oder Summe' : null
        if (wrong) return out.errors.push(`Formulare, Zeile ${line}: ${wrong}.`), []
        return [{ form: form!, nr, label: label || nr, kind: form === 'assets' || form === 'liabilities' ? '' : kind!, accounts: list(cell(row, heads.accounts)), of: list(cell(row, heads.of)) }]
      })]
    } else if (has(heads.area) || (has(heads.group) && !has(['konto', 'sachkonto']))) {
      add('products')
      out.parts.products = readProducts(body.map(({ row }) => ({ area: cell(row, heads.area), nr: cell(row, heads.group), name: cell(row, heads.name) })), out)
    } else {
      const products = /produkt/i.test(name)
      const found = body.map(({ row }) => ({ nr: cell(row, heads.account), name: cell(row, heads.name), mark: cell(row, heads.mark) }))
      if (products) add('products'), (out.parts.products = readProducts(found.map((x) => ({ area: '', ...x })), out))
      else add('accounts'), (out.parts.accounts = readAccounts(found, out))
    }
  }
  return out
}

/** Four digits is what the municipal charts have; shorter numbers are headings, longer ones the sub-accounts of a program. */
function readAccounts(rows: { nr: string; name: string; mark: string }[], out: FrameFile): OwnFrame['accounts'] {
  const found = new Map<string, { nr: string; name: string; mark?: string; length: number }>()
  const lengths = new Map<number, number>()
  let zeros = false
  let joined = 0
  let headings = 0
  for (const { nr: typed, name, mark } of rows) {
    const nr = /^\d+/.exec(typed.replace(/[\s.]/g, ''))?.[0] ?? ''
    if (!nr || !name) continue
    lengths.set(nr.length, (lengths.get(nr.length) ?? 0) + 1)
    zeros ||= nr.startsWith('0')
    if (nr.length < 4) {
      headings++
      continue
    }
    const four = nr.slice(0, 4)
    const before = found.get(four)
    if (nr.length > 4) joined++
    // The name of the account itself, else of its first sub-account.
    if (before && before.length <= nr.length) continue
    found.set(four, { nr: four, name: name.slice(0, 1000), length: nr.length, ...(Object.values(marks).includes(mark as never) ? { mark } : {}) })
  }
  const list = [...found.values()].sort((a, b) => a.nr.localeCompare(b.nr)).map(({ length: _, ...a }) => a)
  if (headings) out.notes.push(`Konten: ${headings} Zeilen mit weniger als vier Stellen sind Überschriften und bleiben draußen.`)
  if (joined) out.notes.push(`Konten: ${joined} Unterkonten mit mehr als vier Stellen sind zu ihren vierstelligen Konten zusammengefasst.`)
  // 011100 comes back from Excel as 11100 and would pass for account 1110.
  const usual = Math.max(0, ...[...lengths].filter(([, n]) => n === Math.max(...lengths.values())).map(([length]) => length))
  if (list.length && !zeros && [...lengths.keys()].some((length) => length < usual)) out.notes.push('Konten: Kein Konto beginnt mit 0, und einige Nummern sind kürzer als die übrigen. Hat Excel die führenden Nullen entfernt, stehen diese Konten jetzt unter falschen Nummern. Formatieren Sie die Spalte dann als Text und laden Sie die Datei noch einmal.')
  if (!list.length) out.errors.push('Konten: In der Datei steht kein vierstelliges Konto.')
  return list
}
/** Our sheet names the area in its own column; other lists give areas two digits and groups three or more. */
function readProducts(rows: { area: string; nr: string; name: string }[], out: FrameFile): OwnFrame['products'] {
  const list: OwnFrame['products'] = []
  for (const { area, nr, name } of rows) {
    if (!name || (!area && !nr)) continue
    if (area && !nr) list.push({ area, nr: '', name })
    else if (!area && /^\d{1,2}$/.test(nr)) list.push({ area: nr.padStart(2, '0'), nr: '', name })
    else if (/^(\d{3}|\d\d\.\d\d)$/.test(nr)) list.push({ area: area || nr.slice(0, 2), nr, name })
  }
  const areas = new Set(list.filter((p) => !p.nr).map((p) => p.area))
  const lost = [...new Set(list.filter((p) => !areas.has(p.area)).map((p) => p.area))]
  if (lost.length) out.notes.push(`Produkte: Der Name der Produktbereiche ${lost.slice(0, 8).join(', ')} fehlt.`)
  const all = [...lost.map((area) => ({ area, nr: '', name: `Produktbereich ${area}` })), ...list]
  if (!all.some((p) => p.nr)) out.errors.push('Produkte: In der Datei steht keine Produktgruppe mit drei Ziffern.')
  return all.sort((a, b) => a.area.localeCompare(b.area) || a.nr.localeCompare(b.nr))
}
