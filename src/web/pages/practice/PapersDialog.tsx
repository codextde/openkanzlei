import { useState } from 'react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { type FirmForm, firmForms, liabilityLimits } from '~/core/practice/offer.ts'
import { api, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Callout, Checkbox, DateInput, Dialog, Field, Fields, Form, MoneyInput, Select, Spinner, TextArea, TextInput } from '../../kit/index.ts'

type Templates = Out<'practice', 'paperTemplates'>

/** The papers a mandate starts with, as drafts in the outgoing mail. */
export function PapersDialog({ clientId, onClose }: { clientId: number; onClose: () => void }) {
  const { data } = api.practice.paperTemplates.use({ clientId })
  return data ? <Papers clientId={clientId} data={data} onClose={onClose} /> : <Dialog open onClose={onClose} title="Unterlagen erstellen"><Spinner /></Dialog>
}

function Papers({ clientId, data, onClose }: { clientId: number; data: Templates; onClose: () => void }) {
  const me = useMe()
  const [, navigate] = useLocation()
  const [keys, setKeys] = useState<string[]>(['mandatsvereinbarung', 'vollmacht'])
  const [form, setForm] = useState({ start: today() as string | null, services: data.services.join('\n'), limit: data.liability.limits.agreed as number | null, partners: '' })
  const [settings, setSettings] = useState(false)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const create = api.practice.createPapers.useMutation({ success: (o) => (o.ids.length === 1 ? 'Der Entwurf liegt im Postausgang.' : `${o.ids.length} Entwürfe liegen im Postausgang.`), onSuccess: () => (onClose(), navigate('/post?ansicht=ausgang')), onError: (e) => (setError(e), true) })
  const wants = (key: string) => keys.includes(key)
  const wrong = (field: string) => error?.field === field && error.message
  if (settings) return <LiabilityDialog initial={data.liability} onClose={() => setSettings(false)} />
  return (
    <Dialog open size="lg" onClose={onClose} title="Unterlagen erstellen" hint="Eigene Texte dieser Software, keine Formulare eines Verlags. Bitte vor dem ersten Einsatz prüfen und unter Post, Vorlagen anpassen." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="papers" look="primary" disabled={keys.length === 0} busy={create.isPending}>{keys.length > 1 ? `${keys.length} Entwürfe erstellen` : 'Entwurf erstellen'}</Button></>}>
      <Form id="papers" className="grid gap-4" onSubmit={() => create.mutate({ clientId, keys, beginn: formatDate(form.start), services: form.services, limit: wants('haftung') ? form.limit : null, partners: form.partners })}>
        {error && !['limit'].includes(error.field ?? '') && <Callout tone="warn" actions={error.field === 'insured' && me.chief && <Button size="sm" onClick={() => setSettings(true)}>Haftung einstellen</Button>}>{error.message}</Callout>}
        <Field label="Was brauchen Sie?"><div className="grid sm:grid-cols-2 gap-x-6">{data.templates.map((t) => <Checkbox key={t.key} label={t.name} checked={wants(t.key)} onChange={(on) => (setKeys(on ? [...keys, t.key] : keys.filter((k) => k !== t.key)), setError(null))} />)}</div></Field>
        <Fields>
          <Field label="Leistungen" hint="Eine je Zeile"><TextArea rows={6} value={form.services} onChange={(services) => set({ services })} placeholder="Buchführung" /></Field>
          <div className="grid gap-3.5 content-start">
            <Field label="Beginn"><DateInput value={form.start} onChange={(start) => set({ start })} /></Field>
            {wants('haftung') && <Field label="Höchstbetrag im Einzelfall" error={wrong('limit')} hint={`Mindestens ${formatEuro(data.liability.limits.agreed)} (§ 67a Abs. 1 Nr. 1 StBerG). Er muss mit dem Mandanten besprochen sein.`}><MoneyInput value={form.limit} onChange={(limit) => set({ limit })} /></Field>}
            {wants('haftung-partner') && <Field label="Bearbeitende Gesellschafter"><TextInput value={form.partners} onChange={(partners) => set({ partners })} /></Field>}
          </div>
        </Fields>
        {wants('auftragsbedingungen') && <p className="text-sm text-muted">Die Auftragsbedingungen begrenzen die Haftung auf {formatEuro(data.liability.terms)}. {me.chief && <button type="button" className="text-accent" onClick={() => setSettings(true)}>Haftung einstellen</button>}</p>}
      </Form>
    </Dialog>
  )
}

function LiabilityDialog({ initial, onClose }: { initial: Templates['liability']; onClose: () => void }) {
  const [form, setForm] = useState({ form: initial.form, insured: initial.insured, terms: initial.terms as number | null })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const limits = liabilityLimits(form.form)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveLiability.useMutation({ success: 'Haftung gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open onClose={onClose} title="Haftung der Kanzlei" hint="Wie die Kanzlei aufgestellt ist, entscheidet über die Mindestversicherung und damit über jede Begrenzung." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="liability" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="liability" className="grid gap-3.5" onSubmit={() => save.mutate({ ...form, terms: form.terms ?? limits.terms })}>
        <Field label="Rechtsform"><Select value={form.form} onChange={(f) => set({ form: f as FirmForm, terms: liabilityLimits(f as FirmForm).terms })} options={firmForms} /></Field>
        <Field label="Versichert je Schadenfall" error={wrong('insured')} hint={`Vorgeschrieben sind mindestens ${formatEuro(limits.agreed)}. Der Betrag steht in Ihrer Police.`}><MoneyInput value={form.insured} onChange={(insured) => set({ insured })} /></Field>
        <Field label="Höchstbetrag in den Auftragsbedingungen" error={wrong('terms')} hint={`Mindestens ${formatEuro(limits.terms)}, und nur mit Versicherungsschutz in dieser Höhe (§ 67a Abs. 1 Nr. 2 StBerG).`}><MoneyInput value={form.terms} onChange={(terms) => set({ terms })} /></Field>
      </Form>
    </Dialog>
  )
}
