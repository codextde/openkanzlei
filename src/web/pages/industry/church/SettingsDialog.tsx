import { useState } from 'react'
import { api } from '../../../api.ts'
import { useClient, usePeriod } from '../../../context.tsx'
import { Button, DateInput, Details, Dialog, Field, Fields, Form, NumberInput, Select, Switch } from '../../../kit/index.ts'
import { bodyNames, type ChurchSettings } from './Overview.tsx'

export function SettingsDialog({ settings, onClose }: { settings: ChurchSettings; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const [form, setForm] = useState({ body: settings.body, foundedOn: settings.foundedOn, until: settings.until, shiftsExcluded: settings.shiftsExcluded, goal: settings.goal })
  const [index, setIndex] = useState<Record<string, number | null>>(settings.index)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.churchSaveSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const published = settings.published.values as Record<string, number>
  const last = Number(year.end.slice(0, 4))
  const first = Math.min(last - 5, ...(form.foundedOn ? [Number(form.foundedOn.slice(0, 4))] : []))
  const years = Array.from({ length: last - first + 1 }, (_, i) => String(last - i))
  const capital = form.body !== 'kirche'
  const submit = () => save.mutate({ clientId: client.id, ...form, index: Object.fromEntries(Object.entries(index).filter((e): e is [string, number] => Boolean(e[1]))) })
  return (
    <Dialog
      open title="Art und Regeln" hint="Aus Stiftungsgeschäft und Satzung." onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="church-settings" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="church-settings" onSubmit={submit}>
        <Fields>
          <Field label="Art" className="sm:col-span-2"><Select value={form.body} onChange={(body) => set({ body })} options={bodyNames} /></Field>
          {capital && <Field label="Anerkannt am" hint="Beginn der Frist nach § 62 Abs. 4 AO"><DateInput value={form.foundedOn} onChange={(foundedOn) => set({ foundedOn })} /></Field>}
          {form.body === 'verbrauch' && <Field label="Letztes Jahr" hint="Mindestens zehn Jahre, § 82 BGB"><NumberInput digits={0} value={form.until} onChange={(until) => set({ until })} /></Field>}
          {form.body === 'stiftung' && <Field label="Ziel des Kapitalerhalts"><Select value={form.goal} onChange={(goal) => set({ goal })} options={{ real: 'Real, mit Preisindex', nominal: 'Nominal' }} /></Field>}
        </Fields>
        {capital && <div className="mt-3"><Switch checked={form.shiftsExcluded} onChange={(shiftsExcluded) => set({ shiftsExcluded })} label="Gewinne aus Umschichtungen bleiben im Vermögen" hint="Einschalten, wenn die Satzung ihre Verwendung für den Zweck ausschließt (§ 83c Abs. 1 Satz 3 BGB)." /></div>}
        {form.body === 'stiftung' && (
          <div className="mt-3">
            <Details label="Preisindex" open={form.goal === 'real' && years.some((y) => !index[y] && !published[y])}>
              <p className="text-sm text-muted mb-3">{settings.published.name}. Eigene Werte gehen vor; leer heißt veröffentlichter Wert.</p>
              <Fields columns={4}>{years.map((y) => <Field key={y} label={y}><NumberInput digits={1} placeholder={published[y]?.toLocaleString('de-DE') ?? 'Fehlt'} value={index[y]} onChange={(n) => setIndex({ ...index, [y]: n })} /></Field>)}</Fields>
              <p className="text-sm text-faint mt-3">Quelle: {settings.published.source}</p>
            </Details>
          </div>
        )}
      </Form>
    </Dialog>
  )
}
