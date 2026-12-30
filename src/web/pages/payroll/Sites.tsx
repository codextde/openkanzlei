import { Plus, Trash2 } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Field, Fields, Select, TextInput } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

type Site = Out<'payroll', 'settings'>['settings']['sites'][number]

/** Establishments with a Betriebsnummer of their own; the contributions go out under the one above. */
export function Sites({ list, disabled, onChange }: { list: Site[]; disabled: boolean; onChange: (list: Site[]) => void }) {
  return (
    <div className="mt-4 flex flex-col gap-3">
      {list.map((x, i) => {
        const field = (key: keyof Site, label: string, maxLength: number) => <Field label={label}><TextInput value={x[key]} maxLength={maxLength} disabled={disabled} onChange={(v) => onChange(list.map((o, n) => (n === i ? { ...o, [key]: v } : o)))} /></Field>
        return (
          <div key={i} className="flex flex-col gap-2 border-t border-line pt-3">
            <Fields columns={3}>{field('name', 'Betriebsstätte', 90)}{field('number', 'Ihre Betriebsnummer', 8)}{field('street', 'Straße und Hausnummer', 42)}{field('zip', 'Postleitzahl', 10)}{field('city', 'Ort', 34)}</Fields>
            {!disabled && <div><Button size="sm" look="quiet" icon={Trash2} onClick={() => onChange(list.filter((_, n) => n !== i))}>Betriebsstätte entfernen</Button></div>}
          </div>
        )
      })}
      {list.length > 0 && <p className="text-sm text-muted">Die Beiträge aller Betriebsstätten gehen unter der Betriebsnummer oben an die Kassen (Hauptbetriebsnummer). Wer wo arbeitet, steht beim Mitarbeiter unter Sozialversicherung.</p>}
      {!disabled && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => onChange([...list, { name: '', number: '', street: '', zip: '', city: '' }])}>Betriebsstätte mit eigener Betriebsnummer</Button></div>}
    </div>
  )
}

/** Where a person works and which Unternehmensnummer of the accident insurance counts; only for firms that have several. */
export function PlaceFields({ r, set, disabled }: FormProps) {
  const client = useClient()
  const settings = api.payroll.settings.use({ clientId: client.id }).data
  const sites = settings?.settings.sites ?? []
  const firms = [...new Set((settings?.settings.bg.others ?? []).map((o) => o.firm))].filter((nr) => nr !== settings?.accident.firm)
  if (!sites.length && !firms.length && !r.site && !r.accidentFirm) return null
  const all = (known: { value: string; label: string }[], value: string | null) => [...known, ...(value && !known.some((k) => k.value === value) ? [{ value, label: value }] : [])]
  return (
    <Fields columns={3}>
      {(sites.length > 0 || r.site) && <Field label="Betriebsstätte" hint="Ihre Betriebsnummer steht in den Meldungen"><Select value={r.site ?? ''} disabled={disabled} onChange={(site) => set({ site: site || null })} options={all([{ value: '', label: 'Hauptbetrieb' }, ...sites.map((x) => ({ value: x.number, label: x.name }))], r.site)} /></Field>}
      {(firms.length > 0 || r.accidentFirm) && <Field label="Unternehmensnummer" hint="Bei mehreren Unternehmen in der Unfallversicherung"><Select value={r.accidentFirm ?? ''} disabled={disabled} onChange={(nr) => set({ accidentFirm: nr || null })} options={all([{ value: '', label: settings?.accident.firm || 'Übliche Nummer' }, ...firms.map((nr) => ({ value: nr, label: nr }))], r.accidentFirm)} /></Field>}
    </Fields>
  )
}
