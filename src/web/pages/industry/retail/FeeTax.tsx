import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import type { FeeKind, FeeTax } from '~/core/industry/retail/feeTax.ts'
import { platforms, rowTypes } from '~/core/industry/retail/types.ts'
import { api, documentUrl } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Button, Callout, DateInput, Field, Segmented } from '../../../kit/index.ts'
import type { Detail } from './shared.tsx'

const short: Record<FeeTax, string> = { shown: 'mit deutscher Umsatzsteuer', reverse: 'ohne Steuer (§ 13b UStG)', free: 'steuerfrei' }

/** Asks once for each marketplace which invoice came for its fees, and says afterwards what holds. */
export function FeeTaxCard({ data }: { data: Detail }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const { list, ask, facts, invoice } = data.fees
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState<string | null>(data.start)
  const [taxes, setTaxes] = useState<Record<string, FeeTax>>(() => Object.fromEntries(list.map((f) => [f.kind, invoice && f.options.includes(invoice.tax) && !f.confirmed ? invoice.tax : f.tax])))
  const save = api.industry.retailFeeTax.useMutation({ success: 'Gemerkt', onSuccess: () => setOpen(false) })
  if (list.length === 0) return null
  const name = platforms[data.platform]
  if (!ask && !open) return (
    <p className="text-sm text-muted">
      {list.map((f) => `${rowTypes[f.kind]} ${short[f.tax]}`).join(', ')}. {mayWrite && <Button size="sm" look="quiet" onClick={() => setOpen(true)}>Ändern</Button>}
    </p>
  )
  return (
    <Callout tone={ask ? 'warn' : undefined} title={`Welche Rechnung kam von ${name} für die Gebühren?`}>
      <div className="grid gap-3">
        <span>{facts.map((f) => f.text).join(' ')} Sehen Sie auf der Rechnung nach. Vorsteuer gibt es nur mit einer Rechnung, die sie ausweist (§ 15 Abs. 1 UStG).</span>
        {invoice && <span>Bei den Belegen liegt <a className="text-accent hover:underline" href={documentUrl(client.id, invoice.documentId)} target="_blank" rel="noreferrer">{invoice.name}</a> vom {formatDate(invoice.date)}: {invoice.tax === 'shown' ? 'Umsatzsteuer ist ausgewiesen.' : 'ohne Steuer, mit Hinweis auf § 13b UStG.'}</span>}
        {mayWrite && (
          <>
            {list.map((f) => (
              <div key={f.kind} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="w-36">{rowTypes[f.kind]}</span>
                <Segmented label={rowTypes[f.kind]} value={taxes[f.kind] ?? f.tax} onChange={(tax) => setTaxes({ ...taxes, [f.kind]: tax })} items={f.options.map((o) => ({ value: o, label: o === 'shown' ? 'Mit Umsatzsteuer' : o === 'reverse' ? '§ 13b' : 'Steuerfrei' }))} />
              </div>
            ))}
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Gilt ab" className="w-40"><DateInput value={from} onChange={setFrom} /></Field>
              <Button busy={save.isPending} disabled={!from} onClick={() => save.mutate({ clientId: client.id, platform: data.platform, from: from!, kinds: list.map((f) => ({ kind: f.kind as FeeKind, tax: taxes[f.kind] ?? f.tax })) })}>So übernehmen</Button>
              {!ask && <Button look="quiet" onClick={() => setOpen(false)}>Abbrechen</Button>}
            </div>
          </>
        )}
        <span className="text-sm text-muted">Quelle: {facts.map((f) => `${f.source} (gelesen am ${formatDate(f.checked)})`).join('; ')}</span>
      </div>
    </Callout>
  )
}
