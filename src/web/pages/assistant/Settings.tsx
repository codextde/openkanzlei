import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Button, Callout, Card, Combobox, confirm, Field, Fields, Form, Page, Segmented, Spinner, Switch, Table, TextInput } from '../../kit/index.ts'
import { ClientSwitches } from './ClientSwitches.tsx'
import { Calls } from './Calls.tsx'
import { DataNotice } from './DataNotice.tsx'
import { MaskPreview } from './MaskPreview.tsx'

type Values = Out<'assistant', 'settings'>
const anthropicUrl = 'https://api.anthropic.com'
const models = [{ value: 'claude-opus-5-6', label: 'Claude Opus 5.6', note: 'gründlich' }, { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'schnell, günstig' }, { value: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'auch ohne Speicherung' }]
const purposes: Record<string, string> = { read: 'Belege lesen', chat: 'Fragen', letter: 'Briefe', recipe: 'Eigene Assistenten', help: 'Fragen zum Programm', matter: 'Akten', test: 'Verbindungstest' }

export default function Settings() {
  const { data } = api.assistant.settings.use()
  if (!data) return <Spinner />
  const { usage, clients, legal, ...settings } = data
  return (
    <Page title="KI" narrow hint="Hilft beim Lesen schwieriger Belege, beantwortet Fragen und entwirft Briefe. Alles andere läuft auch ohne.">
      <Provider key={JSON.stringify(settings)} settings={data} legal={legal} />
      <MaskPreview clients={clients} />
      {data.ready && <ClientSwitches clients={clients} />}
      {usage.length > 0 && (
        <Card title="Nutzung in den letzten 30 Tagen" flush>
          <Table rows={usage} rowKey={(u) => u.purpose} columns={[
            { key: 'purpose', label: 'Wofür', render: (u) => purposes[u.purpose] ?? u.purpose },
            { key: 'calls', label: 'Anfragen', type: 'number', width: 110 },
            { key: 'errors', label: 'Davon Fehler', type: 'number', width: 120, wide: true },
            { key: 'input', label: 'Token gesendet', type: 'number', width: 140, render: (u) => u.input.toLocaleString('de-DE') },
            { key: 'output', label: 'Token erhalten', type: 'number', width: 140, render: (u) => u.output.toLocaleString('de-DE') },
          ]} />
        </Card>
      )}
      {usage.length > 0 && <Calls purposes={purposes} />}
    </Page>
  )
}

function Provider({ settings: s, legal }: { settings: Values; legal: boolean }) {
  const [form, setForm] = useState({ active: s.active, provider: s.provider, url: s.url, model: s.model, readModel: s.readModel, vision: s.vision, read: s.read, chat: s.chat, letters: s.letters, help: s.help, matters: s.matters, forClients: s.forClients, mask: s.mask })
  const [key, setKey] = useState('')
  const [error, setError] = useState<{ field?: string; text: string }>()
  const [result, setResult] = useState<{ good: boolean; text: string }>()
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(undefined), setResult(undefined))
  const save = api.assistant.saveSettings.useMutation({ success: 'Gespeichert', onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const test = api.assistant.test.useMutation({ onSuccess: (r) => setResult({ good: true, text: `${r.models.join(' und ')} ${r.models.length > 1 ? 'antworten' : 'antwortet'}.` }), onError: (e) => (setResult({ good: false, text: e.message }), true) })
  const anthropic = form.provider === 'anthropic'
  const dirty = key !== '' || Object.entries(form).some(([k, v]) => s[k as keyof typeof form] !== v)
  const problem = (field: string) => error?.field === field && error.text
  const choose = (provider: Values['provider']) => provider !== form.provider && set(provider === 'anthropic' ? { provider, url: anthropicUrl, model: models[0]!.value, readModel: models[0]!.value, mask: true } : { provider, url: 'http://localhost:11434/v1', model: '', readModel: '', mask: false })
  const forget = async () => (await confirm({ title: 'Schlüssel löschen?', text: 'Die KI ist danach aus. Der Schlüssel lässt sich nicht wieder anzeigen.', action: 'Löschen', danger: true })) && save.mutate({ ...form, active: false, key: '' })
  const model = (field: 'model' | 'readModel') => (anthropic ? <Combobox free value={form[field]} options={models} onChange={(v) => set({ [field]: v })} /> : <TextInput value={form[field]} onChange={(v) => set({ [field]: v })} placeholder={field === 'model' ? 'Name wie beim Anbieter' : 'dasselbe Modell'} />)
  return (
    <Form className="flex flex-col gap-4" onSubmit={() => save.mutate({ ...form, key: key || undefined })}>
      <Card>
        <div className="flex flex-col gap-4">
          <Switch checked={form.active} onChange={(active) => set({ active })} label={<span className="font-semibold">KI verwenden</span>} hint={s.ready ? 'Eingeschaltet. Es zählen nur die unten freigegebenen Mandanten.' : 'Ausgeschaltet. Es gehen keine Daten an einen Anbieter.'} />
          <div><Segmented label="Anbieter" value={form.provider} onChange={choose} items={[{ value: 'anthropic', label: 'Anthropic' }, { value: 'openai', label: 'Eigener oder anderer Server' }]} /></div>
          {!anthropic && <Field label="Adresse" error={problem('url')} hint="Schnittstelle nach Art von OpenAI, zum Beispiel Ollama, LM Studio oder vLLM. Die Adresse endet meist auf /v1."><TextInput value={form.url} onChange={(url) => set({ url })} /></Field>}
          <Fields>
            <Field label="Modell" error={problem('model')} hint="Für Fragen und Briefe.">{model('model')}</Field>
            <Field label="Modell für Belege" hint="Liest, was die festen Regeln nicht sicher erkennen.">{model('readModel')}</Field>
          </Fields>
          <Field label="Schlüssel" error={problem('key')} hint={s.hasKey ? 'Ein Schlüssel ist verschlüsselt gespeichert. Leer lassen, wenn er bleibt.' : anthropic ? 'Aus der Anthropic Console unter „API keys“. Wird verschlüsselt gespeichert.' : 'Nur wenn der Server einen verlangt. Wird verschlüsselt gespeichert.'}>
            <div className="flex gap-2">
              <TextInput type="password" autoComplete="new-password" aria-label="Schlüssel" value={key} onChange={(v) => (setKey(v), setError(undefined))} placeholder={s.hasKey ? '••••••••••••' : ''} />
              {s.hasKey && <Button onClick={forget}>Löschen</Button>}
            </div>
          </Field>
        </div>
      </Card>
      <Card title="Namen und Nummern">
        <Switch checked={form.mask} onChange={(mask) => set({ mask })} label="Vor dem Senden ersetzen" hint="Namen und Anschriften aus den Stammdaten, IBAN, Steuernummern, USt-IdNr., Sozialversicherungsnummern, Geburtstage, Telefon und E-Mail gehen als Platzhalter hinaus. In der Antwort stehen wieder die echten Angaben. Belege gehen dann nur als erkannter Text, nie als Bild." />
        <p className="text-sm text-muted mt-2">Ein Name, der nirgends im Programm steht, bleibt lesbar, ebenso Beträge, Buchungstexte und der Inhalt von Schreiben. Bei einem Modell im eigenen Netz ist das Ersetzen nicht nötig.</p>
      </Card>
      <Card title="Wofür">
        <Switch checked={form.read} onChange={(read) => set({ read })} label="Schwierige Belege lesen" hint="Nur wenn die eigene Erkennung ein Feld nicht sicher liest. Jeder Wert bleibt als Vorschlag gekennzeichnet." />
        {!anthropic && form.read && !form.mask && <Switch checked={form.vision} onChange={(vision) => set({ vision })} label="Das Modell versteht Bilder" hint="Sonst bekommt es nur den erkannten Text." />}
        <Switch checked={form.chat} onChange={(chat) => set({ chat })} label="Fragen zur Buchführung" hint="Das Modell darf nachsehen, aber nichts ändern, und sieht nur, was die fragende Person sehen darf." />
        {form.chat && <Switch checked={form.forClients} onChange={(forClients) => set({ forClients })} label="Auch Mandanten dürfen fragen" hint="Nur zu den eigenen Zahlen, höchstens 40 Fragen am Tag und Person." />}
        <Switch checked={form.letters} onChange={(letters) => set({ letters })} label="Briefe entwerfen" hint="An Mandanten oder das Finanzamt. Verschickt wird nichts von selbst." />
        <Switch checked={form.help} onChange={(help) => set({ help })} label="Fragen zum Programm" hint="In der Hilfe. Gesendet werden die Frage und Auszüge aus dem Handbuch, keine Daten von Mandanten. Ohne KI zeigt die Hilfe die passenden Stellen." />
        {legal && <Switch checked={form.matters} onChange={(matters) => set({ matters })} label="Akten der Rechtsberatung" hint="Akte zusammenfassen, Fristen vorschlagen, Schreiben entwerfen. Dokumente der Akte gehen als Text an das Modell, Diktate zum Abschreiben als Aufnahme. Werden Namen ersetzt, verlassen Aufnahmen das eigene Netz nicht. Prüfen Sie vorher § 43e BRAO." />}
      </Card>
      <DataNotice url={form.url} mask={form.mask} matters={legal && form.matters} keeps={anthropic && [form.model, form.readModel].includes('claude-opus-5-6')} />
      {error && !['url', 'key', 'model'].includes(error.field ?? '') && <Callout tone="bad">{error.text}</Callout>}
      {result && <Callout tone={result.good ? 'good' : 'bad'}>{result.text}</Callout>}
      <div className="flex gap-2">
        <Button look="primary" type="submit" busy={save.isPending} disabled={!dirty}>Speichern</Button>
        {s.ready && <Button busy={test.isPending} disabled={dirty} title={dirty ? 'Erst speichern' : undefined} onClick={() => test.mutate({})}>Verbindung testen</Button>}
      </div>
    </Form>
  )
}
