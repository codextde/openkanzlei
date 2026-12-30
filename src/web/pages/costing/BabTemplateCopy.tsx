import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, Dialog, Empty, SearchInput, Spinner } from '../../kit/index.ts'
import type { Template } from './BabTemplateForm.tsx'

/** Puts a template to other clients and says what is still to do there. */
export function CopyTemplate({ template, onClose }: { template: Template; onClose: () => void }) {
  const { id: clientId } = useClient()
  const { data } = api.costing.babTemplateTargets.use({ clientId, name: template.name })
  const [chosen, setChosen] = useState<Set<number>>(new Set())
  const [search, setSearch] = useState('')
  const [replace, setReplace] = useState(false)
  const [result, setResult] = useState<Out<'costing', 'copyBabTemplate'> | null>(null)
  const copy = api.costing.copyBabTemplate.useMutation({ onSuccess: setResult })
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = (data ?? []).filter((c) => words.every((w) => `${c.number} ${c.name}`.toLowerCase().includes(w)))
  const taken = (data ?? []).filter((c) => c.taken && chosen.has(c.id))
  const toggle = (id: number, on: boolean) => {
    const next = new Set(chosen)
    if (on) next.add(id)
    else next.delete(id)
    setChosen(next)
  }
  if (result) return <Result result={result} onClose={onClose} />
  return (
    <Dialog open title="Vorlage übertragen" hint={`„${template.name}“ zu anderen Mandanten. Schlüssel und Kostenstellen werden nach Name und Nummer zugeordnet.`} onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={chosen.size === 0 || (taken.length > 0 && !replace)} busy={copy.isPending} onClick={() => copy.mutate({ clientId, id: template.id, to: [...chosen], replace })}>{chosen.size > 1 ? `Zu ${chosen.size} Mandanten` : 'Übertragen'}</Button></>}>
      {!data ? <Spinner /> : data.length === 0 ? <Empty title="Kein weiterer Mandant">Sie brauchen bei einem anderen Mandanten das Recht, im Rechnungswesen zu schreiben.</Empty> : (
        <div className="grid gap-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Mandant suchen" />
          <div className="grid gap-1 max-h-[46dvh] overflow-y-auto">
            {shown.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 min-h-9">
                <Checkbox checked={chosen.has(c.id)} onChange={(on) => toggle(c.id, on)} label={<>{c.number} {c.name}</>} />
                <span className="text-sm text-muted whitespace-nowrap">{c.taken ? 'hat eine mit diesem Namen' : c.chart.toUpperCase()}</span>
              </div>
            ))}
            {shown.length === 0 && <p className="text-muted">Kein Mandant passt zur Suche.</p>}
          </div>
          {taken.length > 0 && <Checkbox checked={replace} onChange={setReplace} label={`Vorhandene Vorlage ersetzen bei ${taken.map((c) => c.name).join(', ')}`} />}
        </div>
      )}
    </Dialog>
  )
}

const Result = ({ result, onClose }: { result: Out<'costing', 'copyBabTemplate'>; onClose: () => void }) => (
  <Dialog open title="Übertragen" hint={result.length === 1 ? 'Die Vorlage steht beim Mandanten zur Auswahl.' : `Die Vorlage steht bei ${result.length} Mandanten zur Auswahl.`} onClose={onClose} footer={<Button look="primary" onClick={onClose}>Fertig</Button>}>
    <div className="grid gap-3">
      {result.map((r) => (
        <div key={r.clientId}>
          <div className="font-medium">{r.name}</div>
          <ul className="text-muted">
            {r.keys.length > 0 && <li>Neu angelegte Schlüssel: {r.keys.join(', ')}</li>}
            {r.empty.length > 0 && <li>Darin fehlen noch die Mengen: {r.empty.join(', ')}</li>}
            {r.centers.length > 0 && <li>Kostenstellen, die dort fehlen: {r.centers.join(', ')}</li>}
            {r.accounts.length > 0 && <li>Wegen des anderen Kontenrahmens ohne diese Konten: {r.accounts.join(', ')}</li>}
            {r.keys.length + r.centers.length + r.accounts.length === 0 && <li>Alles passt.</li>}
          </ul>
        </div>
      ))}
    </div>
  </Dialog>
)
