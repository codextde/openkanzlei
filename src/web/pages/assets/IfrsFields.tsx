import { Plus, X } from 'lucide-react'
import type { Component } from '~/core/assets/depreciation.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { Button, DateInput, Field, MoneyInput, NumberInput, Segmented, TextInput } from '../../kit/index.ts'
import type { AssetDraft, PlanDraft } from './draft.ts'

/** Carrying model and significant parts of an asset under IFRS. */
export function IfrsFields({ plan, asset, onChange }: { plan: PlanDraft; asset: AssetDraft; onChange: (change: Partial<PlanDraft>) => void }) {
  const parts = plan.components ?? []
  const change = (n: number, part: Partial<Component>) => onChange({ components: parts.map((c, i) => (i === n ? { ...c, ...part } : c)) })
  const rest = asset.cost - sum(parts.filter((c) => !c.from).map((c) => c.cost))
  return (
    <div className="grid grid-cols-1 gap-4">
      {asset.type !== 'goodwill' && asset.type !== 'financial' && (
        <Field label="Folgebewertung" hint={plan.model ? 'Neue Zeitwerte erfassen Sie auf der Karte unter „Außerplanmäßig abschreiben oder zuschreiben“ (IAS 16.31). Das Modell gilt für die ganze Gruppe gleichartiger Anlagen (IAS 16.36). Für vermietete Immobilien gilt IAS 40, dort gibt es dieses Modell nicht.' : 'Anschaffungskosten weniger Abschreibung und Wertminderung (IAS 16.30)'}>
          <div><Segmented value={plan.model ?? 'cost'} onChange={(v) => onChange({ model: v === 'cost' ? undefined : 'revaluation' })} label="Folgebewertung" items={[{ value: 'cost', label: 'Anschaffungskosten' }, { value: 'revaluation', label: 'Neubewertung' }]} /></div>
        </Field>
      )}
      {(asset.type === 'movable' || asset.type === 'building') && plan.method.kind !== 'none' && (
        <Field label="Komponenten mit eigener Nutzungsdauer" hint={parts.length ? `Für den Rest von ${formatEuro(rest)} gilt die Methode oben.` : 'Wesentliche Teile werden getrennt abgeschrieben, etwa das Dach oder der Motor (IAS 16.43).'}>
          <div className="grid grid-cols-1 gap-3">
            {parts.map((c, n) => (
              <div key={n} className="grid grid-cols-2 sm:grid-cols-[1fr_120px_70px_112px_112px_36px] gap-2 items-end text-sm text-muted">
                <label className="col-span-2 sm:col-span-1">Teil<TextInput value={c.name} onChange={(name) => change(n, { name })} /></label>
                <label>Kosten<MoneyInput value={c.cost || null} onChange={(v) => change(n, { cost: v ?? 0 })} /></label>
                <label>Jahre<NumberInput min={0.1} value={c.months / 12} onChange={(v) => v && v > 0 && change(n, { months: Math.max(1, Math.round(v * 12)) })} /></label>
                <label>Eingebaut<DateInput placeholder="von Anfang an" value={c.from ?? null} onChange={(from) => change(n, { from: from ?? undefined })} /></label>
                <label>Ersetzt<DateInput value={c.until ?? null} onChange={(until) => change(n, { until: until ?? undefined })} /></label>
                <Button look="quiet" icon={X} aria-label={`${c.name || 'Komponente'} entfernen`} onClick={() => onChange({ components: parts.length > 1 ? parts.filter((_, i) => i !== n) : undefined })} />
              </div>
            ))}
            <div><Button size="sm" icon={Plus} onClick={() => onChange({ components: [...parts, { name: '', cost: 0, months: 120 }], takeover: undefined })}>Komponente hinzufügen</Button></div>
          </div>
        </Field>
      )}
    </div>
  )
}
