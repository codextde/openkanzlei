import { useState } from 'react'
import { Building2, ExternalLink, FileText, Mail, Phone, Plus, User } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { contactRoles, idKinds, idMethods, paperKinds, paperStates, risks } from '~/server/modules/practice/kinds.ts'
import { api, fileUrl, type Out, upload } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, DateInput, Facts, Field, Fields, Form, NumberInput, Select, Sheet, Spinner, Switch, Tabs, TextInput, toast } from '../../kit/index.ts'
import { AmlForm, ContactForm, PaperForm } from './ClientForms.tsx'
import { PapersDialog } from './PapersDialog.tsx'
import { PoaDialog } from './PoaDialog.tsx'
import { NewLetter } from './LetterSheet.tsx'
import { ClientHistory } from './Notes.tsx'
import { Heading, StaffSelect } from './parts.tsx'

export type ClientFile = Out<'practice', 'clientFile'>
type Tab = 'overview' | 'history' | 'contacts' | 'aml' | 'papers' | 'fees'

export function ClientSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const mayWrite = useCan('kanzlei:write')
  const [, navigate] = useLocation()
  const [tab, setTab] = useState<Tab>('overview')
  const [writing, setWriting] = useState(false)
  const { data, error } = api.practice.clientFile.use({ clientId: id }, { keepPrevious: false })
  if (!data) return <Sheet open size="lg" onClose={onClose} title="Mandant">{error ? error.message : <Spinner />}</Sheet>
  const { client: c } = data
  return (
    <>
      <Sheet open size="lg" onClose={onClose} title={c.name} hint={[c.number, c.city, c.since && `Mandant seit ${formatDate(c.since)}`, c.archived && 'abgelegt'].filter(Boolean).join(', ')}
        footer={<>{mayWrite && <Button icon={Mail} onClick={() => setWriting(true)}>Brief schreiben</Button>}<Button icon={ExternalLink} onClick={() => navigate(`/m/${id}`)}>Zum Mandanten</Button></>}>
        <Tabs value={tab} onChange={setTab} items={[{ value: 'overview', label: 'Überblick' }, { value: 'history', label: 'Verlauf' }, { value: 'contacts', label: 'Personen', count: data.contacts.length || undefined }, { value: 'aml', label: 'Geldwäsche' }, { value: 'papers', label: 'Verträge', count: data.papers.length || undefined }, { value: 'fees', label: 'Abrechnung' }]} />
        <div className="pt-4">
          {tab === 'overview' ? <Overview data={data} /> : tab === 'history' ? <ClientHistory clientId={id} onLeave={navigate} /> : tab === 'contacts' ? <Contacts data={data} /> : tab === 'aml' ? <Aml data={data} /> : tab === 'papers' ? <Papers data={data} /> : <Fees clientId={id} />}
        </div>
      </Sheet>
      {writing && <NewLetter clientId={id} onClose={() => setWriting(false)} />}
    </>
  )
}

function Overview({ data }: { data: ClientFile }) {
  const { client: c, crm } = data
  const mayWrite = useCan('kanzlei:write')
  const [, navigate] = useLocation()
  const [tag, setTag] = useState('')
  const save = api.practice.saveCrm.useMutation({ onSuccess: () => setTag('') })
  const set = (change: Partial<typeof crm>) => save.mutate({ clientId: c.id, ...crm, ...change })
  const due = api.practice.deadlines.use({ clientId: c.id, state: 'open' }).data?.filter((d) => d.status === 'open')
  const tasks = api.practice.tasks.use({ clientId: c.id, state: 'active' })
  return (
    <div className="grid grid-cols-1 gap-5">
      <Facts columns={2} items={[['Anschrift', [c.street, `${c.zip ?? ''} ${c.city ?? ''}`.trim()].filter(Boolean).join(', ')], ['Ansprechpartner', c.contact], ['Telefon', c.phone && <a key="p" className="text-accent" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>{c.phone}</a>], ['E-Mail', c.email && <a key="m" className="text-accent" href={`mailto:${c.email}`}>{c.email}</a>], ['Mandat bis', formatDate(c.until)]]} />
      <Fields>
        <Field label="Verantwortlich"><StaffSelect value={crm.leadId} onChange={(leadId) => mayWrite && set({ leadId })} /></Field>
        <Field label="Anrede in Briefen"><Select value={crm.salutation ?? undefined} empty="Damen und Herren" onChange={(v) => mayWrite && set({ salutation: (v || null) as typeof crm.salutation })} options={{ herr: `Herr ${c.contact?.split(' ').at(-1) ?? ''}`, frau: `Frau ${c.contact?.split(' ').at(-1) ?? ''}` }} /></Field>
      </Fields>
      <div>
        <div className="text-sm font-medium text-muted mb-1">Merkmale</div>
        <div className="flex flex-wrap items-center gap-1.5">
          {crm.tags.map((t) => <span key={t} className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-sunken">{t}{mayWrite && <button type="button" aria-label={`${t} entfernen`} className="text-faint hover:text-bad" onClick={() => set({ tags: crm.tags.filter((x) => x !== t) })}>×</button>}</span>)}
          {mayWrite && <Form onSubmit={() => tag.trim() && set({ tags: [...new Set([...crm.tags, tag.trim()])] })}><TextInput aria-label="Neues Merkmal" className="w-36! h-7!" placeholder="Hinzufügen" value={tag} onChange={setTag} /></Form>}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
        <section><Heading>Nächste Fristen</Heading>{(due ?? []).slice(0, 6).map((d) => <button key={d.id} type="button" className="flex w-full justify-between gap-3 py-1 text-left hover:text-accent" onClick={() => navigate(`/fristen?id=${d.id}`)}><span className="truncate">{d.title}</span><span className={d.due < today() ? 'text-bad' : 'text-muted'}>{formatDate(d.due)}</span></button>)}{due?.length === 0 && <p className="text-muted">Keine offenen Fristen.</p>}</section>
        <section><Heading>Offene Aufgaben</Heading>{(tasks.data ?? []).slice(0, 6).map((t) => <button key={t.id} type="button" className="flex w-full justify-between gap-3 py-1 text-left hover:text-accent" onClick={() => navigate(`/aufgaben?id=${t.id}`)}><span className="truncate">{t.title}</span><span className="text-muted">{formatDate(t.due)}</span></button>)}{tasks.data?.length === 0 && <p className="text-muted">Keine offenen Aufgaben.</p>}</section>
      </div>
      {data.relatedTo.length > 0 && <section><Heading>Beteiligt an</Heading>{data.relatedTo.map((r, i) => <button key={i} type="button" className="flex w-full justify-between gap-3 py-1 text-left hover:text-accent" onClick={() => navigate(`/mandanten?id=${r.id}`)}><span>{r.name}</span><span className="text-muted">{contactRoles[r.role]}{r.share ? `, ${r.share.toLocaleString('de-DE')} %` : ''}</span></button>)}</section>}
    </div>
  )
}

function Contacts({ data }: { data: ClientFile }) {
  const mayWrite = useCan('kanzlei:write')
  const [, navigate] = useLocation()
  const [editing, setEditing] = useState<ClientFile['contacts'][number] | 'new' | null>(null)
  return (
    <>
      {data.contacts.length === 0 && <p className="text-muted py-3">Geschäftsführung, Gesellschafter, Ehepartner und Ansprechpartner stehen hier, mit Geburtstag und Anteil.</p>}
      <ul>
        {data.contacts.map((p) => (
          <li key={p.id} className="flex items-start gap-3 py-2.5 border-b border-line last:border-0">
            {p.relatedClientId ? <Building2 size={18} strokeWidth={1.7} className="text-muted mt-0.5 shrink-0" /> : <User size={18} strokeWidth={1.7} className="text-muted mt-0.5 shrink-0" />}
            <div className="min-w-0 flex-1">
              <div className="font-medium">{p.name}<span className="font-normal text-muted ml-2">{contactRoles[p.role]}{p.share !== null ? `, ${p.share.toLocaleString('de-DE')} %` : ''}</span>{Boolean(p.beneficial) && <span className="ml-2"><Badge>Wirtschaftlich berechtigt</Badge></span>}</div>
              <div className="text-sm text-muted flex flex-wrap gap-x-4">{p.birthday && <span>geboren {formatDate(p.birthday)}</span>}{p.phone && <a className="hover:text-accent inline-flex items-center gap-1" href={`tel:${p.phone.replace(/[^\d+]/g, '')}`}><Phone size={12} />{p.phone}</a>}{p.email && <a className="hover:text-accent" href={`mailto:${p.email}`}>{p.email}</a>}{p.relatedClientId && <button type="button" className="text-accent" onClick={() => navigate(`/mandanten?id=${p.relatedClientId}`)}>{p.relatedName}</button>}{p.note && <span>{p.note}</span>}</div>
            </div>
            {mayWrite && <Button size="sm" look="quiet" onClick={() => setEditing(p)}>Ändern</Button>}
          </li>
        ))}
      </ul>
      {mayWrite && <Button className="mt-3" icon={Plus} onClick={() => setEditing('new')}>Person hinzufügen</Button>}
      {editing && <ContactForm clientId={data.client.id} contact={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/** A file belonging to a check or an agreement: open it, or put one there. */
function Attachment({ kind, id, has }: { kind: 'aml' | 'paper'; id: number; has: boolean }) {
  const mayWrite = useCan('kanzlei:write')
  if (has) return <Button size="sm" icon={FileText} href={fileUrl(`/practice/papers/${kind}/${id}`)}>Datei</Button>
  if (!mayWrite) return null
  return (
    <label className="inline-flex items-center h-7 px-2.5 rounded-md text-sm font-medium whitespace-nowrap text-muted hover:bg-hover hover:text-text cursor-pointer focus-within:outline-2 outline-accent">Datei ablegen
      <input type="file" className="sr-only" accept=".pdf,image/*" onChange={(e) => e.target.files?.[0] && upload(`/practice/papers/${kind}/${id}`, [e.target.files[0]]).then(() => toast('Datei abgelegt.'), (x: Error) => toast(x.message, 'bad'))} />
    </label>
  )
}

function Aml({ data }: { data: ClientFile }) {
  const mayWrite = useCan('kanzlei:write')
  const [adding, setAdding] = useState(false)
  const last = data.aml[0]
  return (
    <>
      {!last ? <Callout tone="bad" title="Noch nicht geprüft">Vor Beginn des Mandats müssen Vertragspartner und wirtschaftlich Berechtigte identifiziert sein (§§ 10, 11 GwG).</Callout> : last.renewAt <= today() ? <Callout tone="warn" title={`Seit dem ${formatDate(last.renewAt)} zu erneuern`} /> : null}
      <ul className="mt-1">
        {data.aml.map((a, n) => (
          <li key={a.id} className="py-3 border-b border-line last:border-0">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 mb-1.5"><span className="font-medium">{a.person}<span className="ml-2"><Badge tone={a.risk === 'high' ? 'warn' : 'plain'}>{risks[a.risk]}es Risiko</Badge></span>{n > 0 && <span className="ml-2 text-sm font-normal text-muted">frühere Prüfung</span>}</span><span className="flex gap-1.5"><Attachment kind="aml" id={a.id} has={a.documentId !== null} /><Button size="sm" href={fileUrl(`/practice/aml/${a.id}/record`)}>Nachweis</Button></span></div>
            <Facts columns={2} items={[['Geprüft', `${formatDate(a.date)}${a.by ? `, ${a.by}` : ''}`], ['Nächste Prüfung', formatDate(a.renewAt)], ['Nachweis', `${idKinds[a.idKind]}${a.idNumber ? ` ${a.idNumber}` : ''}`], ['Verfahren', idMethods[a.method]], ['Politisch exponiert', a.pep ? 'Ja' : 'Nein'], ['Transparenzregister', a.registerDate ? `${formatDate(a.registerDate)}, ${a.registerMatches ? 'stimmt überein' : 'Abweichung'}` : null]]} />
            {a.owners && <p className="text-muted mt-1.5">Wirtschaftlich berechtigt: {a.owners}</p>}
            <p className="text-muted mt-1">{a.reason}</p>
          </li>
        ))}
      </ul>
      {mayWrite && <Button className="mt-3" icon={Plus} onClick={() => setAdding(true)}>{last ? 'Prüfung erneuern' : 'Prüfung eintragen'}</Button>}
      {adding && <AmlForm data={data} onClose={() => setAdding(false)} />}
    </>
  )
}

function Papers({ data }: { data: ClientFile }) {
  const mayWrite = useCan('kanzlei:write')
  const [editing, setEditing] = useState<ClientFile['papers'][number] | 'new' | null>(null)
  const [making, setMaking] = useState<'papers' | 'poa' | null>(null)
  const ask = api.practice.askForPaper.useMutation({ success: 'Der Mandant kann im Portal zustimmen.' })
  const expired = (p: ClientFile['papers'][number]) => p.status === 'signed' && p.validUntil !== null && p.validUntil < today()
  return (
    <>
      {data.papers.length === 0 && <p className="text-muted py-3">Mandatsvereinbarung, Auftragsbedingungen, Haftungsbegrenzung, Vergütungsvereinbarung und Vollmachten. Was Sie hier erstellen und verschicken, landet von selbst in dieser Liste.</p>}
      <ul>
        {data.papers.map((p) => (
          <li key={p.id} className="flex max-md:flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 border-b border-line last:border-0">
            <div className="min-w-0 flex-1 max-md:basis-full"><div className="truncate">{p.title}</div><div className="text-sm text-muted">{[paperKinds[p.kind], p.signedAt && `unterschrieben ${formatDate(p.signedAt)}`, p.validUntil && `gültig bis ${formatDate(p.validUntil)}`, p.database && 'in der Vollmachtsdatenbank', p.scope].filter(Boolean).join(', ')}</div></div>
            <Badge tone={expired(p) ? 'bad' : p.status === 'signed' ? 'good' : p.status === 'sent' ? 'accent' : 'plain'}>{expired(p) ? 'Abgelaufen' : paperStates[p.status]}</Badge>
            {mayWrite && p.documentId !== null && p.kind !== 'poa' && (p.status === 'sent' || p.status === 'draft') && <Button size="sm" busy={ask.isPending} onClick={() => ask.mutate({ id: p.id })}>Im Portal bestätigen lassen</Button>}
            <Attachment kind="paper" id={p.id} has={p.documentId !== null} />
            {mayWrite && <Button size="sm" look="quiet" onClick={() => setEditing(p)}>Ändern</Button>}
          </li>
        ))}
      </ul>
      {mayWrite && <div className="flex flex-wrap gap-2 mt-3"><Button look={data.papers.length ? 'plain' : 'primary'} icon={FileText} onClick={() => setMaking('papers')}>Unterlagen erstellen</Button><Button onClick={() => setMaking('poa')}>Amtliche Vollmacht</Button><Button icon={Plus} onClick={() => setEditing('new')}>Dokument eintragen</Button></div>}
      {making === 'papers' && <PapersDialog clientId={data.client.id} onClose={() => setMaking(null)} />}
      {making === 'poa' && <PoaDialog clientId={data.client.id} onClose={() => setMaking(null)} />}
      {editing && <PaperForm clientId={data.client.id} paper={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function Fees({ clientId }: { clientId: number }) {
  const { data } = api.practice.clientFees.use({ clientId })
  return data ? <FeesForm clientId={clientId} initial={data} /> : <Spinner />
}
function FeesForm({ clientId, initial }: { clientId: number; initial: Out<'practice', 'clientFees'> }) {
  const mayWrite = useCan('kanzlei:write')
  const [form, setForm] = useState(initial)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveClientFees.useMutation({ success: 'Gespeichert.', onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Form className="grid gap-3.5" onSubmit={() => save.mutate({ clientId, ...form })}>
      {error && !['mandateRef', 'email'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
      <Fields>
        <Field label="Zahlweise"><Select value={form.payment} onChange={(payment) => set({ payment })} options={{ transfer: 'Überweisung', debit: 'Lastschrift' }} /></Field>
        <Field label="Zahlungsziel in Tagen" hint="Leer lassen für den Standard der Kanzlei"><NumberInput digits={0} value={form.termDays} onChange={(termDays) => set({ termDays })} /></Field>
        {form.payment === 'debit' && <><Field label="Mandatsreferenz" error={wrong('mandateRef')}><TextInput value={form.mandateRef} onChange={(mandateRef) => set({ mandateRef })} /></Field><Field label="Mandat vom"><DateInput value={form.mandateDate} onChange={(mandateDate) => set({ mandateDate })} /></Field></>}
        <Field label="Rechnungen an" error={wrong('email')} hint="Leer lassen für die E-Mail aus den Stammdaten"><TextInput type="email" value={form.email} onChange={(email) => set({ email })} /></Field>
        <Field label="Format"><Select value={form.format} onChange={(format) => set({ format })} options={{ zugferd: 'PDF mit E-Rechnung (ZUGFeRD)', xrechnung: 'XRechnung', pdf: 'Nur PDF' }} /></Field>
        <Field label={form.format === 'xrechnung' ? 'Leitweg-ID' : 'Referenz des Mandanten'}><TextInput value={form.reference} onChange={(reference) => set({ reference })} /></Field>
      </Fields>
      <div>
        <Switch checked={form.consumer} onChange={(consumer) => set({ consumer })} label="Privatperson" hint="Verzugszinsen fünf statt neun Prozentpunkte über dem Basiszins (§ 288 BGB)." />
        <Switch checked={form.dunningBlocked} onChange={(dunningBlocked) => set({ dunningBlocked })} label="Nie mahnen" />
      </div>
      {mayWrite && <div><Button type="submit" look="primary" busy={save.isPending}>Speichern</Button></div>}
    </Form>
  )
}
