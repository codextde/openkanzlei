import data from '../../data/taxkeys.json' with { type: 'json' }
import { chartVatCode, type VatCode } from '../vat/codes.ts'

export interface TaxKey {
  key: string
  label: string
  code: VatCode | null
  /** Not a key other programs know. */
  own?: true
}

/** Cases without a common key get one of ours, so that they can be typed at all; exports translate them by account. */
const own: TaxKey[] = [
  { key: '41', label: 'Erwerb aus der EU 19 %, ohne Vorsteuerabzug', code: 'IGE19NV', own: true },
  { key: '43', label: 'Erwerb aus der EU 7 %, ohne Vorsteuerabzug', code: 'IGE7NV', own: true },
  { key: '44', label: '§ 13b Leistung aus der EU 19 %, ohne Vorsteuerabzug', code: 'RC13BEU19NV', own: true },
  { key: '45', label: '§ 13b Leistung aus der EU 7 %, ohne Vorsteuerabzug', code: 'RC13BEU7NV', own: true },
  { key: '42', label: 'Dreiecksgeschäft, erster Abnehmer', code: 'DREI', own: true },
  { key: '46', label: 'Umsatz, für den der Empfänger die Steuer schuldet (§ 13b)', code: 'RC13BAUS', own: true },
  { key: '47', label: 'Sonstige Leistung an EU-Unternehmer (§ 18b)', code: 'EUS', own: true },
  { key: '48', label: 'Steuerfrei ohne Vorsteuerabzug', code: 'SF', own: true },
  { key: '49', label: 'Nicht steuerbar im Inland', code: 'NSTB', own: true },
  { key: '51', label: 'Ware aus einem Drittland an Privatkunden in der EU, One-Stop-Shop Import (IOSS)', code: 'IOSS', own: true },
  { key: '52', label: 'Leistung an Privatkunden in der EU, One-Stop-Shop Nicht-EU-Regelung', code: 'OSSN', own: true },
]

/** Booking keys as German tax firms type them, plus our own. */
export const taxKeys: TaxKey[] = [
  ...(data as { key: string | null; label: string; code: string | null }[]).flatMap((k) => {
    if (!k.key || k.key === '20' || k.key === '80') return []
    const code = chartVatCode(k.code ?? undefined, undefined) ?? null
    return code || k.key === '40' ? [{ key: k.key, label: k.label, code }] : []
  }),
  ...own,
]

const byKey = new Map(taxKeys.map((k) => [k.key, k]))
const byCode = new Map([...taxKeys].reverse().flatMap((k) => (k.code ? [[k.code, k.key] as const] : [])))

export const keyForCode = (code: VatCode): string | null => byCode.get(code) ?? null

export interface ParsedKey {
  code: VatCode | null
  suppressAuto: boolean
  reversal: boolean
}

/** Two digits: the first one corrects (2 = Generalumkehr, 4 = no automatic, 8 = both), the second is the tax. */
export function parseTaxKey(raw: string | null | undefined): ParsedKey | null {
  const key = (raw ?? '').trim().replace(/^0+/, '')
  if (!key) return { code: null, suppressAuto: false, reversal: false }
  if (key === '40') return { code: null, suppressAuto: true, reversal: false }
  const direct = byKey.get(key)
  if (direct) return { code: direct.code, suppressAuto: false, reversal: false }
  if (/^[28]\d$/.test(key)) {
    const rest = key[1] === '0' ? null : byKey.get(key[1]!)
    if (key[1] !== '0' && !rest) return null
    return { code: rest?.code ?? null, suppressAuto: key[0] === '8', reversal: true }
  }
  return null
}
