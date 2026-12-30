import { useState } from 'react'
import { api, type ApiError, type Out } from '../../api.ts'
import { Button, Card, Field, Fields, Form, NumberInput, Page, Select, Spinner, Switch, TextInput } from '../../kit/index.ts'

export default function LegalSettings() {
  const { data } = api.legal.settings.use()
  return <Page title="Rechtsberatung" narrow>{data ? <Settings key={JSON.stringify(data)} initial={data} /> : <Spinner />}</Page>
}

function Settings({ initial }: { initial: Out<'legal', 'settings'> }) {
  const [form, setForm] = useState(initial)
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.legal.saveSettings.useMutation({ success: 'Gespeichert', onSuccess: () => setError(null), onError: (e) => (setError(e), Boolean(e.field)) })
  const connect = api.legal.connectTrust.useMutation({ success: 'Anderkonto ist verbunden' })
  const wrong = (field: string) => (error?.field === field ? error.message : undefined)
  return (
    <Form onSubmit={() => save.mutate({ enabled: form.enabled, pattern: form.pattern, iban: form.iban, bank: form.bank, moneyDays: form.moneyDays, trustAccountId: form.trustAccountId, safeId: form.safeId, courtKey: form.courtKey })} className="grid gap-4">
      <Card>
        <Switch checked={form.enabled} onChange={(enabled) => set({ enabled })} label="Die Kanzlei berät auch in Rechtssachen" hint="Zeigt Akten, Gerichtstermine, Gebühren nach RVG, Fremdgeld und Forderungen. Für Kanzleien mit Rechtsanwälten." />
      </Card>
      {form.enabled && (
        <>
          <Card title="Akten">
            <Fields>
              <Field label="Zeichen neuer Akten" hint="NNNN laufende Nummer, YY oder YYYY Jahr" error={wrong('pattern')}><TextInput value={form.pattern} onChange={(pattern) => set({ pattern })} /></Field>
            </Fields>
          </Card>
          <Card title="Anderkonto">
            <Fields>
              <Field label="IBAN" error={wrong('iban')}><TextInput value={form.iban} onChange={(iban) => set({ iban })} /></Field>
              <Field label="Bank"><TextInput value={form.bank} onChange={(bank) => set({ bank })} /></Field>
              <Field label="Fremdgeld ist überfällig nach Tagen" hint="Fremdes Geld ist unverzüglich weiterzuleiten (§ 43a Abs. 7 BRAO)" error={wrong('moneyDays')}><NumberInput digits={0} value={form.moneyDays} onChange={(v) => set({ moneyDays: v ?? 0 })} /></Field>
              {initial.books && <Field label="Bankkonto in den Büchern der Kanzlei" hint={initial.books.name} error={wrong('trustAccountId')}><Select value={form.trustAccountId} empty="Nicht verbunden" onChange={(id: number) => set({ trustAccountId: id || null })} options={initial.books.accounts.map((a) => ({ value: a.id, label: `${a.account} ${a.name}` }))} /></Field>}
            </Fields>
            {!initial.trustAccountId && (initial.books
              ? <div className="mt-3"><Button size="sm" busy={connect.isPending} disabled={!initial.iban} onClick={() => connect.mutate({})}>Anderkonto in den Büchern anlegen</Button><p className="text-sm text-muted mt-1.5">Legt ein eigenes Sachkonto und ein Bankkonto an. Ab dann bucht OpenKanzlei jede Bewegung gegen Fremdgeld, mit dem Aktenzeichen als Beleg.</p></div>
              : <p className="text-sm text-muted mt-3">Führt die Kanzlei hier eigene Bücher (Honorare, Einstellungen), bucht OpenKanzlei Fremdgeld mit und stimmt es mit der Bank ab.</p>)}
          </Card>
<Card title="Gerichte">
            <Fields>
              <Field label="Eigene SAFE-ID im beA" hint="Steht in den amtlichen Formularen"><TextInput value={form.safeId} onChange={(safeId) => set({ safeId })} /></Field>
              <Field label="Kennziffer der Mahngerichte" hint="Acht Ziffern, für Mahnanträge als EDA-Datei; vergibt das Mahngericht" error={wrong('courtKey')}><TextInput value={form.courtKey} onChange={(courtKey) => set({ courtKey })} /></Field>
            </Fields>
            <p className="text-sm text-muted mt-3">OpenKanzlei verbindet sich nicht mit dem besonderen elektronischen Anwaltspostfach; dafür braucht es die beA-Karte der Bundesnotarkammer. Schriftsätze und die amtlichen Formulare der Zwangsvollstreckung kommen fertig ausgefüllt als PDF heraus, der Mahnantrag als Datenblatt oder Datei.</p>
          </Card>
        </>
      )}
      <div><Button look="primary" type="submit" busy={save.isPending}>Speichern</Button></div>
    </Form>
  )
}
