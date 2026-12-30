import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Dialog, Form, Money } from '../../kit/index.ts'
import { AssetFields } from './AssetFields.tsx'
import { type AssetDraft, draftOf, emptyAsset } from './draft.ts'
import { type Detail, useBookNames, useMainBook } from './parts.tsx'

/** New card, or changes to one. */
export function AssetForm({ asset, start, onClose, onSaved }: { asset?: Detail['asset']; /** Known values of a new card. */ start?: Partial<AssetDraft>; onClose: () => void; onSaved: (id: number) => void }) {
  const client = useClient()
  const main = useMainBook()
  const bookNames = useBookNames()
  const [draft, setDraft] = useState<AssetDraft>(() => (asset ? draftOf(asset) : { ...emptyAsset(main, today()), ...start }))
  const [problem, setProblem] = useState<string | null>(null)
  const ready = draft.name.trim().length > 1 && draft.account !== '' && draft.cost > 0 && Object.values(draft.plans).every((p) => p?.special?.housing?.area !== 0)
  const preview = api.assets.previewPlan.use(ready ? { clientId: client.id, asset: draft } : false)
  const save = api.assets.save.useMutation({ success: asset ? 'Gespeichert' : 'Anlage angelegt', onSuccess: ({ id }) => onSaved(id), onError: (e) => (setProblem(e.message), true) })
  return (
    <Dialog open size="lg" onClose={onClose} title={asset ? `${asset.number} ${asset.name}` : 'Neue Anlage'} hint={asset || start ? undefined : 'Für Anlagen aus der laufenden Buchführung ist „Erfassen“ schneller: Dort stehen die Käufe schon bereit.'}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="asset" busy={save.isPending}>Speichern</Button></>}>
      <Form id="asset" onSubmit={() => (setProblem(null), save.mutate({ clientId: client.id, id: asset?.id, asset: draft }))}>
        {problem && <div className="mb-4"><Callout tone="bad" title={problem} /></div>}
        <AssetFields value={draft} onChange={setDraft} isNew={!asset} />
        {ready && preview.data && (
          <div className="mt-5 pt-3 border-t border-line grid gap-1 text-sm">
            {preview.data.map((b) => (
              <div key={b.book} className="flex flex-wrap gap-x-6 gap-y-1">
                <span className="w-32 text-muted">{bookNames[b.book]}</span>
                {b.problem ? <span className="text-bad">{b.problem}</span> : b.years.slice(0, 5).map((y) => <span key={y.year}><span className="text-faint">{y.name}</span> <Money cents={y.plan + y.special} /></span>)}
              </div>
            ))}
          </div>
        )}
      </Form>
    </Dialog>
  )
}
