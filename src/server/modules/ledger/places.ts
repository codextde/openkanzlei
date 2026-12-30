import bwa from '../../../data/bwa.json' with { type: 'json' }
import eur from '../../../data/eur.json' with { type: 'json' }
import hgb from '../../../data/hgb.json' with { type: 'json' }
import { kindNames } from '../../../core/ledger/chartTable.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import { places } from './accounts.ts'

interface Position { id: string; label: string; children?: Position[] }
const walk = (list: Position[], path: string[]): { value: string; label: string }[] => list.flatMap((p) => [{ value: p.id, label: [...path, p.label].join(', ') }, ...walk(p.children ?? [], [...path, p.label])])
const { aktiva, passiva, guvGkv } = hgb as unknown as Record<'aktiva' | 'passiva' | 'guvGkv', Position[]>
const known = (list: { value: string; label: string }[], allowed: Set<string>) => list.filter((p) => allowed.has(p.value))
const single = [...places.hgb]

/** Everything an account can be told to do, with the words people see. */
export const placeLists = {
  kind: Object.entries(kindNames).map(([value, label]) => ({ value, label: label as string })),
  auto: (Object.keys(vatRules) as VatCode[]).map((value) => ({ value: value as string, label: vatRules[value].label })),
  hgb: known([...walk(aktiva, ['Aktiva']), ...walk(passiva, ['Passiva']), ...walk(guvGkv, ['GuV'])], new Set(single)),
  bwa: known((bwa as { id: string; label: string }[]).map((r) => ({ value: r.id, label: r.label })), places.bwa),
  eur: known((eur as { id: string; label: string; section?: string }[]).map((r) => ({ value: r.id, label: r.section ? `${r.section}: ${r.label}` : r.label })), places.eur),
}
