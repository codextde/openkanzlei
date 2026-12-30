import { useState } from 'react'
import { Download, Search } from 'lucide-react'
import { api, type Out, queryClient } from '../../api.ts'
import { Button, Checkbox, Dialog, Form, SearchInput, toast } from '../../kit/index.ts'

export type LibraryData = Out<'legal', 'library'>
type Choice = { slug: string; title: string }

/** Loads one law after the other from the server of the firm. What is left when somebody closes the page, the hourly job fetches. */
export function useLoader() {
  const [state, setState] = useState<{ done: number; total: number } | null>(null)
  const load = async (ids: number[]) => {
    const failed: string[] = []
    for (const [done, id] of ids.entries()) {
      setState({ done, total: ids.length })
      await api.legal.loadLaw.call({ id }).catch((e: Error) => failed.push(e.message))
      void queryClient.invalidateQueries({ queryKey: ['legal'] })
    }
    setState(null)
    if (failed.length) toast(failed.length === 1 ? failed[0]! : `${failed.length} Gesetze ließen sich nicht laden. Der Grund steht in der Liste.`, 'bad')
    else toast(ids.length === 1 ? 'Gesetz geladen' : `${ids.length} Gesetze geladen`)
  }
  const add = async (laws: Choice[]) => {
    const { ids } = await api.legal.addLaws.call({ laws })
    await load(ids)
  }
  return { state, load, add }
}

export function AddLaws({ library, legal, onClose, onAdd }: { library: LibraryData; legal: boolean; onClose: () => void; onAdd: (laws: Choice[]) => void }) {
  const [chosen, setChosen] = useState<Map<string, string>>(() => {
    const first = library.laws.length ? [] : [...library.suggested, ...(legal ? library.suggestedLegal : [])]
    return new Map(library.groups.flatMap((g) => g.laws).filter((l) => first.includes(l.slug)).map((l) => [l.slug, l.title]))
  })
  const [search, setSearch] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const others = api.legal.lawContents.use(asked ? { text: asked } : false, { keepPrevious: false })
  const mine = new Set(library.laws.map((l) => l.slug))
  const set = (slug: string, title: string, on: boolean) => {
    const next = new Map(chosen)
    if (on) next.set(slug, title)
    else next.delete(slug)
    setChosen(next)
  }
  const box = (slug: string, title: string, abbr?: string) => <Checkbox key={slug} disabled={mine.has(slug)} checked={mine.has(slug) || chosen.has(slug)} onChange={(on) => set(slug, title, on)} label={abbr ? <><span className="font-medium">{abbr}</span> <span className="text-muted">{title}</span></> : title} />
  return (
    <Dialog open size="lg" onClose={onClose} title="Gesetze hinzufügen" hint="Der Server Ihrer Kanzlei holt die Texte von gesetze-im-internet.de und behält eine Kopie. Einmal in der Woche fragt er nach Änderungen."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" icon={Download} disabled={!chosen.size} onClick={() => onAdd([...chosen].map(([slug, title]) => ({ slug, title })))}>{chosen.size === 1 ? 'Ein Gesetz laden' : `${chosen.size} Gesetze laden`}</Button></>}>
      <div className="flex flex-col gap-5">
        {library.groups.map((g) => (
          <fieldset key={g.name}>
            <legend className="font-semibold mb-1.5">{g.name}</legend>
            <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5">{g.laws.map((l) => box(l.slug, l.title, l.abbr))}</div>
          </fieldset>
        ))}
        <section className="border-t border-line pt-4">
          <h3 className="font-semibold">Ein anderes Bundesgesetz</h3>
          <p className="text-sm text-muted mb-2">Sucht im Verzeichnis von gesetze-im-internet.de nach dem Titel.</p>
          <Form className="flex gap-2" onSubmit={() => search.trim().length > 2 && setAsked(search.trim())}><SearchInput value={search} onChange={setSearch} placeholder="Titel, zum Beispiel Partnerschaftsgesellschaft" className="max-w-[420px]!" /><Button type="submit" icon={Search} busy={others.isFetching} disabled={search.trim().length < 3}>Suchen</Button></Form>
          {others.error && <p className="text-bad mt-2">{others.error.message}</p>}
          {asked && others.data && <div key={asked} ref={(found) => { found?.scrollIntoView({ block: 'nearest' }) }} className="flex flex-col gap-1.5 mt-3">{others.data.laws.length ? others.data.laws.map((l) => box(l.slug, l.title)) : <p className="text-muted">Kein Gesetz mit diesen Wörtern im Titel.</p>}{others.data.more && <p className="text-sm text-muted">Es gibt mehr. Ein weiteres Wort grenzt sie ein.</p>}</div>}
        </section>
      </div>
    </Dialog>
  )
}
