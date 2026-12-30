import { useState } from 'react'
import { MapPin, Plus } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Callout, Card, confirm, Empty, Field, Sheet, Spinner, Table, TextInput } from '../../kit/index.ts'
import { PickList } from './PickList.tsx'

type Site = Out<'system', 'sites'>[number]
type Places = Out<'system', 'sitePlaces'>

/** Sites of the firm, closed off from each other. */
export function Sites() {
  const sites = api.system.sites.use()
  const places = api.system.sitePlaces.use()
  const [open, setOpen] = useState<Site | 'new' | null>(null)
  const add = <Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Standort anlegen</Button>
  const without = places.data?.clients.filter((c) => c.siteId === null).length ?? 0
  const everybody = places.data?.people.filter((p) => p.siteId === null) ?? []
  return (
    <>
      <Card flush title={sites.data?.length ? 'Standorte' : undefined} actions={sites.data?.length ? add : undefined}>
        <Table rows={sites.data} rowKey={(s) => s.id} onRow={setOpen} current={open && open !== 'new' ? open.id : null}
          empty={<Empty icon={MapPin} title="Eine Kanzlei, ein Standort" action={add}>Für mehrere Standorte oder Gesellschaften in einer Installation: Jeder hat eigene Mandanten, eigene Leute und eine eigene Administration. Wer zu einem Standort gehört, sieht vom anderen nichts.</Empty>}
          columns={[{ key: 'name', label: 'Standort' }, { key: 'clients', label: 'Mandanten', width: 130 }, { key: 'people', label: 'Personen', width: 130 }]} />
      </Card>
      {(sites.data?.length ?? 0) > 0 && places.data && <Callout tone={without ? 'warn' : 'accent'} title={without ? `${without === 1 ? 'Ein Mandant gehört' : `${without} Mandanten gehören`} noch zu keinem Standort` : undefined}>
        Ohne Standort, also für die gesamte Kanzlei, {everybody.length === 1 ? 'arbeitet' : 'arbeiten'} {everybody.map((p) => p.name).join(', ')}. Diese Personen sehen alles, auch Mandanten ohne Standort.
      </Callout>}
      {open && (places.data ? <SiteSheet site={open === 'new' ? null : open} sites={sites.data ?? []} places={places.data} onClose={() => setOpen(null)} /> : <Spinner />)}
    </>
  )
}

function SiteSheet({ site, sites, places, onClose }: { site: Site | null; sites: Site[]; places: Places; onClose: () => void }) {
  const me = useMe()
  const here = (list: { id: number; siteId: number | null }[]) => new Set(site ? list.filter((x) => x.siteId === site.id).map((x) => x.id) : [])
  const [name, setName] = useState(site?.name ?? '')
  const [clients, setClients] = useState(() => here(places.clients))
  const [people, setPeople] = useState(() => here(places.people))
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const fail = (e: { field?: string; message: string }) => (setError(e), true)
  const assign = api.system.assignSite.useMutation({ onError: fail })
  const saveSite = api.system.saveSite.useMutation({ onError: fail })
  const remove = api.system.removeSite.useMutation({ success: 'Standort gelöscht', onSuccess: onClose, onError: fail })
  const other = (id: number | null) => (id === null || id === site?.id ? undefined : `jetzt ${sites.find((s) => s.id === id)?.name}`)
  const save = async () => {
    const { id } = await saveSite.mutateAsync({ id: site?.id, name })
    const [c, p] = [here(places.clients), here(places.people)]
    const gone = { clientIds: [...c].filter((x) => !clients.has(x)), userIds: [...p].filter((x) => !people.has(x)) }
    const added = { clientIds: [...clients].filter((x) => !c.has(x)), userIds: [...people].filter((x) => !p.has(x)) }
    if (added.clientIds.length + added.userIds.length) await assign.mutateAsync({ siteId: id, ...added })
    if (gone.clientIds.length + gone.userIds.length) await assign.mutateAsync({ siteId: null, ...gone })
    onClose()
  }
  return (
    <Sheet open size="lg" title={site ? site.name : 'Standort anlegen'} onClose={onClose} footer={<>
      {site && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={async () => (await confirm({ title: `${site.name} löschen?`, text: 'Das geht nur, wenn ihm keine Mandanten und Personen mehr zugeordnet sind.', action: 'Löschen', danger: true })) && remove.mutate({ id: site.id })}>Löschen</Button>}
      <Button onClick={onClose}>Abbrechen</Button>
      <Button look="primary" busy={saveSite.isPending || assign.isPending} disabled={!name.trim()} onClick={() => void save().catch(() => undefined)}>Speichern</Button>
    </>}>
      <div className="grid grid-cols-1 gap-5">
        {error && error.field !== 'name' && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Name" error={error?.field === 'name' && error.message}><TextInput autoFocus={!site} value={name} onChange={(v) => (setName(v), setError(null))} placeholder="Zum Beispiel Ulm" /></Field>
        <section className="grid grid-cols-1 gap-2"><h3 className="font-semibold">Mandanten</h3><PickList items={places.clients.map((c) => ({ id: c.id, label: `${c.number} ${c.name}`, note: other(c.siteId) }))} picked={clients} onChange={setClients} placeholder="Nummer oder Name" /></section>
        <section className="grid grid-cols-1 gap-2">
          <h3 className="font-semibold">Personen der Kanzlei</h3>
          <PickList items={places.people.filter((p) => p.id !== me.id).map((p) => ({ id: p.id, label: p.name, note: [p.role === 'admin' ? 'Administration' : p.role === 'partner' ? 'Kanzleileitung' : null, other(p.siteId)].filter(Boolean).join(', ') || undefined }))} picked={people} onChange={setPeople} placeholder="Name" />
          <p className="text-sm text-muted">Wer hier steht, arbeitet nur noch für diesen Standort: Mandanten, Kollegen, Aufgaben, Post, Auswertungen und Protokoll der anderen sind nicht zu sehen. Mit der Rolle Administration verwaltet die Person die Leute und Rechte des Standorts, nicht die ganze Kanzlei.</p>
        </section>
      </div>
    </Sheet>
  )
}
