import { Copy, Pencil, Play, Plus, Trash2, WandSparkles } from 'lucide-react'
import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, confirm, Empty, Menu, Spinner } from '../../kit/index.ts'
import { Blocked } from './Blocked.tsx'
import { RecipeForm } from './RecipeForm.tsx'
import { RunRecipe } from './RunRecipe.tsx'

export type Recipe = Out<'assistant', 'recipes'>[number]
export const sourceNames: Record<Recipe['sources'][number], string> = { figures: 'Zahlen und Buchungen', documents: 'Belege und Dokumente', handbook: 'Handbuch', law: 'Gesetze und Urteile' }

/** Instructions the firm uses again and again, for every client. */
export function Recipes({ state, onRun }: { state: Out<'assistant', 'state'>; onRun: (run: { id: number; name: string; values: Record<string, string> }) => void }) {
  const { data } = api.assistant.recipes.use()
  const [editing, setEditing] = useState<Partial<Recipe> | null>(null)
  const [running, setRunning] = useState<Recipe | null>(null)
  const remove = api.assistant.removeRecipe.useMutation({ success: 'Gelöscht' })
  if (!data) return <Spinner />
  const drop = async (r: Recipe) => (await confirm({ title: `„${r.name}“ löschen?`, text: r.shared ? 'Er verschwindet auch bei allen Kollegen. Frühere Ergebnisse bleiben.' : 'Frühere Ergebnisse bleiben.', action: 'Löschen', danger: true })) && remove.mutate({ id: r.id })
  const create = <Button look={data.length ? 'plain' : 'primary'} icon={Plus} onClick={() => setEditing({})}>Assistent anlegen</Button>
  return (
    <div className="max-w-[860px] flex flex-col gap-4 pb-4">
      {state.chat !== null && <Blocked reason={state.chat} state={state} instead="Anlegen und ändern können Sie Assistenten trotzdem." />}
      {data.length === 0 ? <Card><Empty icon={WandSparkles} title="Noch keine eigenen Assistenten" action={create}>Speichern Sie eine Anweisung, die Sie oft brauchen, zum Beispiel den Monatsbrief zur BWA. Danach starten Sie sie bei jedem Mandanten mit einem Klick.</Empty></Card> : (
        <>
          <div className="flex items-center justify-between gap-3"><p className="text-muted">Feste Anweisungen, die Sie bei jedem Mandanten starten können.</p>{create}</div>
          <ul className="flex flex-col gap-2">
            {data.map((r) => (
              <li key={r.id} className="bg-surface border border-line rounded-lg px-4 py-3 flex flex-wrap items-start gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1 basis-72">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{r.name}</span>{r.letter && <Badge>Brief</Badge>}{!r.shared && <Badge>nur für mich</Badge>}</div>
                  {r.description && <p>{r.description}</p>}
                  <p className="text-sm text-muted">{r.sources.length ? `Darf nachsehen in: ${r.sources.map((s) => sourceNames[s]).join(', ')}` : 'Sieht nirgends nach'}{r.shared && `. Von ${r.mine ? 'Ihnen' : r.author}, für die ganze Kanzlei`}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" icon={Play} disabled={state.chat !== null} onClick={() => setRunning(r)}>Starten</Button>
                  <Menu trigger={(p) => <Button {...p} size="sm" look="quiet">Mehr</Button>} items={[
                    r.mayEdit && { label: 'Bearbeiten', icon: Pencil, onSelect: () => setEditing(r) },
                    { label: 'Kopie anlegen', icon: Copy, onSelect: () => setEditing({ ...r, id: undefined, name: `${r.name} (Kopie)`, shared: false }) },
                    r.mayEdit && { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => void drop(r) },
                  ]} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && <RecipeForm recipe={editing} onClose={() => setEditing(null)} />}
      {running && <RunRecipe recipe={running} state={state} onClose={() => setRunning(null)} onRun={(values) => (setRunning(null), onRun({ id: running.id, name: running.name, values }))} />}
    </div>
  )
}
