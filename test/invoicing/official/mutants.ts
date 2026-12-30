/** Breaks a valid invoice in one place at a time. Works on the text of the file, not with the reader under test. */

interface Piece {
  name: string
  /** The whole element, its opening tag and its content. */
  from: number
  to: number
  inner: [number, number]
  leaf: boolean
  parent: string
}

function pieces(xml: string): Piece[] {
  const found: Piece[] = []
  const stack: { name: string; from: number; inner: number; leaf: boolean }[] = []
  for (const m of xml.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g)) {
    if (!m[2]) continue
    const end = m.index + m[0].length
    if (m[1]) {
      const open = stack.pop()!
      found.push({ name: open.name, from: open.from, to: end, inner: [open.inner, m.index], leaf: open.leaf, parent: stack.at(-1)?.name ?? '' })
      continue
    }
    if (stack.length) stack.at(-1)!.leaf = false
    if (m[4]) found.push({ name: m[2], from: m.index, to: end, inner: [end, end], leaf: true, parent: stack.at(-1)?.name ?? '' })
    else stack.push({ name: m[2], from: m.index, inner: end, leaf: true })
  }
  return found.sort((a, b) => a.from - b.from)
}

const cut = (xml: string, from: number, to: number, put = '') => xml.slice(0, from) + put + xml.slice(to)
/** Adds to a decimal as written: "12.5" + 0.01 = "12.51". */
const plus = (text: string, hundredths: bigint): string => {
  const [whole = '0', fraction = ''] = text.trim().replace('-', '').split('.')
  const scale = Math.max(2, fraction.length)
  const value = BigInt((whole || '0') + fraction.padEnd(scale, '0')) * (text.includes('-') ? -1n : 1n) + hundredths * 10n ** BigInt(scale - 2)
  const digits = (value < 0n ? -value : value).toString().padStart(scale + 1, '0')
  return `${value < 0n ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`
}

const isNumber = /^\s*-?\d+(\.\d+)?\s*$/
const local = (name: string) => name.replace(/^.*:/, '')
const isAmount = (name: string) => /(Amount|Percent|Quantity|Numeric)$/.test(name)

interface Mutant {
  what: string
  xml: string
}

/** One change per file. */
export function* mutate(xml: string): Generator<Mutant> {
  const all = pieces(xml)
  for (const piece of all.slice(1)) {
    const name = local(piece.name)
    const where = `${local(piece.parent)}/${name}`
    const own = xml.slice(piece.from, piece.to)
    const text = xml.slice(...piece.inner)
    yield { what: `ohne ${where}`, xml: cut(xml, piece.from, piece.to) }
    yield { what: `doppelt ${where}`, xml: cut(xml, piece.to, piece.to, own) }
    if (!piece.leaf) continue
    const put = (value: string) => cut(xml, ...piece.inner, value)
    if (piece.inner[1] > piece.inner[0]) {
      yield { what: `leer ${where}`, xml: put('') }
      yield { what: `Leerzeichen ${where}`, xml: put(' ') }
      if (isAmount(name) && isNumber.test(text)) {
        for (const [label, by] of [['+0,01', 1n], ['-0,01', -1n], ['+1', 100n], ['-1', -100n], ['+0,02', 2n], ['+0,99', 99n], ['+1000', 100_000n]] as const) yield { what: `${label} ${where}`, xml: put(plus(text, by)) }
        yield { what: `Vorzeichen ${where}`, xml: put(text.includes('-') ? text.replace('-', '') : `-${text.trim()}`) }
        yield { what: `drei Nachkommastellen ${where}`, xml: put(`${plus(text, 0n)}1`) }
        yield { what: `Null angehängt ${where}`, xml: put(`${plus(text, 0n)}0`) }
        yield { what: `0 in ${where}`, xml: put('0') }
        yield { what: `-0.00 in ${where}`, xml: put('-0.00') }
        yield { what: `Komma ${where}`, xml: put(text.replace('.', ',')) }
      } else if (/^\s*\d{4}-?\d{2}-?\d{2}\s*$/.test(text)) {
        const dash = text.includes('-') ? '-' : ''
        for (const day of [`1999${dash}01${dash}01`, `2099${dash}12${dash}31`, `2026${dash}02${dash}30`, '31.12.2026', ...(dash ? ['2026-01-31Z', '2026-01-31+01:00'] : ['202601'])]) yield { what: `Datum ${day} ${where}`, xml: put(day) }
      } else if (/^(true|false)$/.test(text.trim())) {
        yield { what: `umgekehrt ${where}`, xml: put(text.trim() === 'true' ? 'false' : 'true') }
        yield { what: `als Ziffer ${where}`, xml: put(text.trim() === 'true' ? '1' : '0') }
        yield { what: `ja ${where}`, xml: put('ja') }
      } else {
        yield { what: `falscher Code ${where}`, xml: put('ZZ9') }
        yield { what: `mit Leerzeichen ${where}`, xml: put(` ${text} `) }
        if (/Code$|^ID$/.test(name)) for (const code of codesFor(name, piece.parent)) if (code !== text) yield { what: `Code ${code} ${where}`, xml: put(code) }
      }
    }
    for (const m of own.slice(0, piece.inner[0] - piece.from).matchAll(/\s([\w:]+)="([^"]*)"/g)) {
      if (m[1]!.startsWith('xmlns')) continue
      const from = piece.from + m.index
      yield { what: `ohne @${m[1]} ${where}`, xml: cut(xml, from, from + m[0].length) }
      yield { what: `falsches @${m[1]} ${where}`, xml: cut(xml, from, from + m[0].length, ` ${m[1]}="ZZ9"`) }
      yield { what: `leeres @${m[1]} ${where}`, xml: cut(xml, from, from + m[0].length, ` ${m[1]}=""`) }
    }
    yield { what: `fremdes Attribut ${where}`, xml: cut(xml, piece.from + 1 + piece.name.length, piece.from + 1 + piece.name.length, ' schemeName="x"') }
  }
  for (let i = 1; i + 1 < all.length; i++) {
    const [a, b] = [all[i]!, all.slice(i + 1).find((p) => p.from >= all[i]!.to && p.parent === all[i]!.parent)]
    if (b && b.name !== a.name && !xml.slice(a.to, b.from).trim()) yield { what: `vertauscht ${local(a.name)} ${local(b.name)}`, xml: xml.slice(0, a.from) + xml.slice(b.from, b.to) + xml.slice(a.from, a.to) + xml.slice(b.to) }
  }
}

function codesFor(name: string, parent: string): string[] {
  if (name === 'CategoryCode' || (name === 'ID' && /TaxCategory$/.test(parent))) return ['S', 'Z', 'E', 'AE', 'K', 'G', 'O', 'L', 'M', 'B']
  if (name === 'PaymentMeansCode' || (name === 'TypeCode' && /PaymentMeans$/.test(parent))) return ['30', '48', '49', '58', '59', '57', '1']
  if (name === 'TypeCode' && /ReferencedDocument$/.test(parent)) return ['50', '130', '916']
  if (name === 'DocumentTypeCode') return ['50', '130', '916']
  if (/^(InvoiceTypeCode|CreditNoteTypeCode|TypeCode)$/.test(name)) return ['380', '381', '384', '386', '326', '751']
  if (/CurrencyCode$/.test(name)) return ['USD', 'EUR', 'HUF']
  if (/^(IdentificationCode|CountryID)$/.test(name)) return ['IT', 'AT', 'SS', 'AN', 'de']
  return []
}

/** The whole invoice moved to another tax category, consistent and then with one thing wrong. */
export function* recategorise(xml: string): Generator<Mutant> {
  const cii = xml.includes('CrossIndustryInvoice')
  const code = cii ? /(<ram:CategoryCode>)[^<]*(<)/g : /(<cac:(?:Classified)?TaxCategory>\s*<cbc:ID[^>]*>)[^<]*(<)/g
  const rate = cii ? /(<ram:RateApplicablePercent>)[^<]*(<)/g : /(<cbc:Percent>)[^<]*(<)/g
  const tax = cii ? /(<ram:(?:CalculatedAmount|TaxTotalAmount[^>]*)>)[^<]*(<)/g : /(<cbc:TaxAmount [^>]*>)[^<]*(<)/g
  const withReason = (text: string) => (cii ? text.replace(/(<ram:TypeCode>VAT<\/ram:TypeCode>)(\s*<ram:BasisAmount>)/g, '$1<ram:ExemptionReason>Grund</ram:ExemptionReason>$2') : text.replace(/(<cbc:Percent>[^<]*<\/cbc:Percent>)(\s*<cac:TaxScheme>)/g, '$1<cbc:TaxExemptionReason>Grund</cbc:TaxExemptionReason>$2'))
  const noRate = (text: string) => text.replace(cii ? /<ram:RateApplicablePercent>[^<]*<\/ram:RateApplicablePercent>/g : /<cbc:Percent>[^<]*<\/cbc:Percent>/g, '')
  const noVat = (text: string) => (cii ? text.replace(/<ram:SpecifiedTaxRegistration>\s*<ram:ID schemeID="VA">[^<]*<\/ram:ID>\s*<\/ram:SpecifiedTaxRegistration>/g, '') : text.replace(/<cac:PartyTaxScheme>[\s\S]*?<\/cac:PartyTaxScheme>/g, ''))
  for (const category of ['S', 'Z', 'E', 'AE', 'K', 'G', 'O', 'L', 'M', 'B']) {
    for (const percent of ['0', '7', '19.00']) {
      const moved = xml.replace(code, `$1${category}$2`).replace(rate, `$1${percent}$2`)
      const free = percent === '0' ? moved.replace(tax, '$10.00$2') : moved
      const steps: [string, string][] = [['', free], [' mit Grund', withReason(free)], [' ohne Satz', noRate(free)], [' ohne Satz mit Grund', noRate(withReason(free))], [' ohne USt-IdNr.', noVat(withReason(free))], [' ohne Satz und USt-IdNr.', noRate(noVat(withReason(free)))]]
      for (const [label, text] of steps) yield { what: `Kategorie ${category} ${percent} %${label}`, xml: text }
    }
  }
}
