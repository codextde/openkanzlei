import { useState } from 'react'
import { type Part, partKeys, partNames, type Trade } from '~/core/industry/developer/plan.ts'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Button, DateInput, Dialog, Form } from '../../../kit/index.ts'
import type { SiteRow } from './shared.tsx'

/** Days on which parts of the building were finished. */
export function ProgressForm({ site: s, onClose }: { site: SiteRow; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [days, setDays] = useState<Partial<Record<Part, string>>>(s.progress)
  const save = api.industry.devSaveProgress.useMutation({ success: 'Baufortschritt gespeichert', onSuccess: () => onClose() })
  return (
    <Dialog
      open title="Baufortschritt" hint={`${s.nr} ${s.name}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="progress" busy={save.isPending}>Speichern</Button></>}
    >
      <p className="text-muted mb-3">Tragen Sie ein, wann ein Abschnitt fertig war. Sind alle Abschnitte einer Rate fertig, können Sie sie berechnen.</p>
      <Form id="progress" onSubmit={() => save.mutate({ clientId, id: s.id, progress: days })}>
        <div className="grid gap-2">
          {partKeys.filter((p) => !s.missing.includes(p as Trade)).map((p) => (
            <label key={p} className="grid grid-cols-[1fr_10rem] items-center gap-3">
              <span>{partNames[p]}</span>
              <DateInput value={days[p] ?? null} onChange={(date) => setDays(({ [p]: _, ...rest }) => (date ? { ...rest, [p]: date } : rest))} />
            </label>
          ))}
        </div>
      </Form>
    </Dialog>
  )
}
