import { useState } from 'react'
import { Download, ExternalLink } from 'lucide-react'
import { portalOf, portals } from '~/core/legal/library/state.ts'
import { api, queryClient, upload } from '../../api.ts'
import { Badge, Button, Callout, Checkbox, DateInput, Dialog, DropZone, Field, Fields, Progress, Select, TextArea, TextInput, toast } from '../../kit/index.ts'

type Found = { name: string; error: string } | { key: string; name: string; abbr: string; title: string; validFrom: string | null; places: number; known: boolean }
interface Choice {
  on: boolean
  abbr: string
  title: string
  validFrom: string | null
}

/** Leads to the portal of a state and takes its laws: by address where the portal allows it, else from files, many at once. */
export function StateLaws({ state: own, onClose }: { state: string | null; onClose: () => void }) {
  const [state, setState] = useState(portalOf(own ?? '')?.state ?? 'NW')
  const [links, setLinks] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [found, setFound] = useState<Found[] | null>(null)
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<number | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const portal = portalOf(state)!
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    await work().catch((e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  const read = (list: File[]) => run(async () => {
    const { laws } = await upload<{ laws: Found[] }>('/legal/laws/state', list, { state })
    setFiles(list)
    setFound(laws)
    setChoices(Object.fromEntries(laws.flatMap((l) => ('key' in l ? [[l.key, { on: l.places > 1, abbr: l.abbr, title: l.title, validFrom: l.validFrom }]] : []))))
  })
  const chosen = Object.entries(choices).filter(([, c]) => c.on)
  const keep = () => run(async () => {
    const { saved, failed } = await upload<{ saved: { abbr: string; version: boolean }[]; failed: { name: string; error: string }[] }>('/legal/laws/state', files, { state, chosen: JSON.stringify(Object.fromEntries(chosen.map(([key, { on: _, ...c }]) => [key, c]))) })
    void queryClient.invalidateQueries({ queryKey: ['legal'] })
    if (saved.length) toast(saved.length === 1 ? `${saved[0]!.abbr} ${saved[0]!.version ? 'hat eine neue Fassung' : 'geladen'}` : `${saved.length} Gesetze geladen`)
    if (!failed.length) return onClose()
    setFailed(failed.map((f) => `${f.name}: ${f.error}`))
    setFound(null)
  })
  const addresses = [...new Set(links.split(/\s+/).filter((l) => /^https:\/\//.test(l)))].slice(0, 30)
  const fetchAll = () => run(async () => {
    const wrong: string[] = []
    let later = 0
    for (const [n, url] of addresses.entries()) {
      setDone(n / addresses.length)
      await api.legal.addPaperLink.call({ kind: 'state', issuer: portal.name, url }).then(({ id }) => api.legal.loadPaper.call({ id })).then((r) => r.result === 'later' && later++, (e: Error) => wrong.push(`${url}: ${e.message}`))
    }
    setDone(null)
    void queryClient.invalidateQueries({ queryKey: ['legal'] })
    if (later) toast(`${later === 1 ? 'Ein Gesetz folgt' : `${later} Gesetze folgen`} in den nächsten Minuten, das Portal bittet um Pausen`)
    if (!wrong.length) return onClose()
    setFailed(wrong)
  })
  const set = (key: string, change: Partial<Choice>) => setChoices({ ...choices, [key]: { ...choices[key]!, ...change } })
  return (
    <Dialog open size="lg" onClose={onClose} title="Landesrecht laden" footer={<><Button onClick={onClose}>Abbrechen</Button>{found ? <Button look="primary" busy={busy} disabled={!chosen.length || chosen.some(([, c]) => !c.abbr.trim())} onClick={() => void keep()}>{chosen.length === 1 ? 'Ein Gesetz übernehmen' : `${chosen.length} Gesetze übernehmen`}</Button> : addresses.length > 0 && <Button look="primary" icon={Download} busy={busy} onClick={() => void fetchAll()}>{addresses.length === 1 ? 'Ein Gesetz holen' : `${addresses.length} Gesetze holen`}</Button>}</>}>
      {found ? (
        <ul className="grid gap-5">
          {found.map((l) => ('error' in l ? (
            <li key={l.name}><Callout tone="warn" title={l.name}>{l.error}</Callout></li>
          ) : (
            <li key={l.key} className="grid gap-3 border-t border-line pt-4 first:border-0 first:pt-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><Checkbox checked={choices[l.key]!.on} onChange={(on) => set(l.key, { on })} label={l.name} />{l.known && choices[l.key]!.abbr === l.abbr && <Badge>neue Fassung</Badge>}{l.places > 1 ? <span className="text-sm text-muted">{l.places} Paragrafen</span> : <Badge tone="warn">keine Paragrafen erkannt</Badge>}</div>
              {choices[l.key]!.on && (
                <Fields>
                  <Field label="Kurzname"><TextInput value={choices[l.key]!.abbr} onChange={(abbr) => set(l.key, { abbr })} placeholder={`KAG ${portal.short}`} /></Field>
                  <Field label="Gilt ab" hint="Leer: ab wann diese Fassung gilt, ist nicht bekannt"><DateInput value={choices[l.key]!.validFrom} onChange={(validFrom) => set(l.key, { validFrom })} /></Field>
                  <div className="sm:col-span-2"><Field label="Titel"><TextInput value={choices[l.key]!.title} onChange={(title) => set(l.key, { title })} /></Field></div>
                </Fields>
              )}
            </li>
          )))}
        </ul>
      ) : (
        <div className="grid gap-5">
          {failed.length > 0 && <Callout tone="warn" title={failed.length === 1 ? 'Ein Text ging nicht' : `${failed.length} Texte gingen nicht`}>{failed.map((f) => <span key={f} className="block break-words">{f}</span>)}</Callout>}
          <Field label="Land"><Select value={state} onChange={setState} options={portals.map((p) => ({ value: p.state, label: p.name }))} /></Field>
          <p>Das Land veröffentlicht sein Recht kostenlos bei <a className="text-accent hover:underline inline-flex items-center gap-1" href={portal.url} target="_blank" rel="noreferrer">{new URL(portal.url).host.replace(/^www\./, '')}<ExternalLink size={14} aria-hidden /></a>. {portal.links ? 'Öffnen Sie dort die Gesetze, die Sie brauchen, und kopieren Sie ihre Adressen hierher. Den Text holt der Server Ihrer Kanzlei.' : 'Öffnen Sie dort das Gesetz als Gesamtausgabe und speichern Sie es als PDF. Automatische Abrufe lässt das Portal nicht zu.'}</p>
          {portal.links && <Field label="Adressen" hint="Eine je Zeile"><TextArea rows={3} value={links} onChange={setLinks} placeholder={portal.url} /></Field>}
          {done !== null && <Progress value={done} />}
          <DropZone accept=".pdf,.docx,.html,.htm,.txt,.xml,.zip" busy={busy && done === null} onFiles={(f) => void read(f)}>{portal.links ? 'Oder gespeicherte' : 'Gespeicherte'} Dateien hierher ziehen, auch viele auf einmal oder ein ZIP</DropZone>
        </div>
      )}
    </Dialog>
  )
}
