import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Callout, Card, confirm, Facts, Field, Fields, Form, MoneyInput, Select, TextArea, TextInput } from '../../kit/index.ts'
import type { TownScope } from './shared.tsx'

const percent = (n: number) => `${n.toLocaleString('de-DE')} %`
function feeFacts({ dunning: { fee, law, deadlineDays } }: TownScope['info']): [string, string][] {
  const rows: [string, string][] = fee.kind === 'table' ? fee.steps.map((s, k) => [s.upTo === null ? `Über ${formatEuro(fee.steps[k - 1]!.upTo!)}` : `Bis ${formatEuro(s.upTo)}`, formatEuro(s.fee)])
    : fee.kind === 'share' ? [[`Bis ${formatEuro(fee.upTo)}`, formatEuro(fee.fee)], ['Darüber', `${percent(fee.percent)} des Mehrbetrags`], ...(fee.max ? [['Höchstens', formatEuro(fee.max)] as [string, string]] : []), ...(fee.withPenalty ? [['Höchstens neben Säumniszuschlägen', formatEuro(fee.withPenalty)] as [string, string]] : [])] : []
  return [...rows, ['Frist', `${deadlineDays} Tage nach Zugang der Mahnung`], ...(law ? [['Rechtsgrundlage', law] as [string, string]] : [])]
}

/** Another state, as long as nothing hangs on the chart of the first one. */
function StateCard({ clientId, info }: TownScope) {
  const [state, setState] = useState(info.state)
  const change = api.public.setUp.useMutation({ success: 'Kontenrahmen gewechselt' })
  const next = info.available.find((a) => a.state === state)!
  return (
    <Card title="Land">
      <div className="flex flex-col gap-4">
        <Field label="Kontenrahmen, Muster und Fristen von" hint={info.changeable ? 'Wechseln können Sie bis zur ersten Buchung, zum ersten Ansatz und zur ersten Anlage.' : 'Mit diesem Rahmen wird schon gearbeitet. Das Land lässt sich nicht mehr wechseln.'}><Select value={state} disabled={!info.changeable} onChange={(v) => setState(v ?? state)} options={info.available.map((a) => ({ value: a.state, label: a.name }))} /></Field>
        {state !== info.state && <div><Button busy={change.isPending} onClick={async () => { if (await confirm({ title: `Zu ${next.name} wechseln?`, text: `Die Konten von ${info.stateName} werden durch die von ${next.name} ersetzt. Eigene Konten und Produkte bleiben.`, action: 'Wechseln' })) change.mutate({ clientId, state }) }}>Wechseln</Button></div>}
        {info.ownAccounts.length > 0 && <Callout title="Konten, die das Programm ergänzt">Der Kontenrahmen des Landes lässt sie offen: {info.ownAccounts.map((a) => `${a.nr} ${a.name}`).join(', ')}.</Callout>}
      </div>
    </Card>
  )
}

export function Settings(scope: TownScope) {
  const { clientId, info } = scope
  const { fee } = info.dunning
  const [form, setForm] = useState({ materiality: info.config.materiality, reminderFee: info.config.reminderFee, fundsCheck: info.config.fundsCheck, remedy: info.config.remedy, office: info.config.office, enforcement: info.config.enforcement, mayor: info.config.mayor, treasurer: info.config.treasurer, enforcementLaw: info.config.enforcementLaw, enforcementRemedy: info.config.enforcementRemedy, seizureFee: info.config.seizureFee, travelFee: info.config.travelFee, disclosureLaw: info.config.disclosureLaw, saleLaw: info.config.saleLaw, landLaw: info.config.landLaw, arrestLaw: info.config.arrestLaw, disclosureFee: info.config.disclosureFee })
  const mayCommit = useCan('rewe:commit')
  const save = api.public.saveSettings.useMutation({ success: 'Gespeichert' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const text = (key: 'office' | 'enforcement' | 'mayor' | 'treasurer', label: string, hint?: string) => <Field label={label} hint={hint}><TextInput value={form[key]} onChange={(v) => set({ [key]: v })} /></Field>
  return (
    <Form className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId, ...form })}>
      <Card title="Haushalt">
        <Fields>
          <Field label="Buchung ohne Mittel" hint="Gilt, sobald der Haushalt beschlossen ist."><Select value={form.fundsCheck} onChange={(v) => set({ fundsCheck: v ?? 'block' })} options={{ block: 'Ablehnen', warn: 'Zulassen und unter Verfügbare Mittel anzeigen' }} /></Field>
          <Field label={`Zustimmung ${info.texts.councilOf} ab`} hint={info.materiality === null ? `Über- und außerplanmäßige Mittel, ${info.texts.overLaw}. Den Betrag legt die Gemeinde fest.` : `Leer: ${formatEuro(info.materiality)}, ${info.texts.overLaw}.`}><MoneyInput value={form.materiality} onChange={(materiality) => set({ materiality })} /></Field>
        </Fields>
      </Card>
      <Card title="Bescheide und Schreiben">
        <div className="flex flex-col gap-4">
          <Fields>
            {text('office', 'Stelle für Widersprüche', 'Steht in der Rechtsbehelfsbelehrung.')}
            {text('enforcement', 'Vollstreckungsbehörde', 'Wird in der Mahnung genannt. Leer: die Gemeinde selbst.')}
            {text('mayor', 'Bürgermeisterin oder Bürgermeister')}
            {text('treasurer', 'Kämmerin oder Kämmerer')}
          </Fields>
          <Field label="Eigene Rechtsbehelfsbelehrung" hint={<>{info.defaultRemedy.text ? `Leer: der Text für ${info.stateName}.` : `Für ${info.stateName} liefert das Programm keinen Text. Ohne ihn lassen sich keine Bescheide freigeben.`} {'{{gemeinde}} und {{anschrift}}'} werden eingesetzt. Bitte lassen Sie einen eigenen Text rechtlich prüfen.</>}><TextArea rows={6} value={form.remedy} placeholder={info.defaultRemedy.text} onChange={(remedy) => set({ remedy })} /></Field>
        </div>
      </Card>
      <Card title="Mahngebühr">
        <div className="flex flex-col gap-4">
          {fee.kind === 'own' && <Field label="Gebühr je Mahnung" hint={fee.min === null ? `Die Gebührenordnung von ${info.stateName} ist nicht im Programm. Bitte tragen Sie den Betrag ein, der bei Ihnen gilt; leer heißt ohne Gebühr.` : `Das Land lässt ${formatEuro(fee.min)} bis ${formatEuro(fee.max ?? 0)} zu. Leer: ${formatEuro(fee.min)}.`}><MoneyInput value={form.reminderFee} onChange={(reminderFee) => set({ reminderFee })} /></Field>}
          <Facts items={feeFacts(info)} />
        </div>
      </Card>
      <Card title="Vollstreckung">
        <div className="flex flex-col gap-4">
          {info.ownEnforcement.law && <Field label="Rechtsgrundlage der Pfändung" hint={`Das Vollstreckungsrecht von ${info.stateName} ist nicht im Programm. Der Text steht unter jeder Verfügung.`}><TextInput value={form.enforcementLaw} onChange={(enforcementLaw) => set({ enforcementLaw })} /></Field>}
          {info.ownEnforcement.law && <Fields>
            <Field label="Rechtsgrundlage der Vermögensauskunft" hint="Leer: diese Maßnahme bleibt gesperrt."><TextInput value={form.disclosureLaw} onChange={(disclosureLaw) => set({ disclosureLaw })} /></Field>
            <Field label="Rechtsgrundlage der Versteigerung"><TextInput value={form.saleLaw} onChange={(saleLaw) => set({ saleLaw })} /></Field>
            <Field label="Rechtsgrundlage der Sicherungshypothek"><TextInput value={form.landLaw} onChange={(landLaw) => set({ landLaw })} /></Field>
          </Fields>}
          {info.ownEnforcement.arrest && <Field label="Rechtsgrundlage des Arrests" hint={`Für ${info.stateName} nennt das Programm keine, etwa die Vorschrift des Landes mit § 324 der Abgabenordnung. Leer: diese Maßnahme bleibt gesperrt.`}><TextInput value={form.arrestLaw} onChange={(arrestLaw) => set({ arrestLaw })} /></Field>}
          {(info.ownEnforcement.fee || info.ownEnforcement.travel || info.ownEnforcement.disclosure) && <Fields>
            {info.ownEnforcement.fee && <Field label="Gebühr je Pfändung" hint="Die Kostenordnung des Landes ist nicht im Programm. Leer heißt ohne Gebühr."><MoneyInput value={form.seizureFee} onChange={(seizureFee) => set({ seizureFee })} /></Field>}
            {info.ownEnforcement.disclosure && <Field label="Gebühr der Vermögensauskunft"><MoneyInput value={form.disclosureFee} onChange={(disclosureFee) => set({ disclosureFee })} /></Field>}
            {info.ownEnforcement.travel && <Field label="Wegegeld je Besuch"><MoneyInput value={form.travelFee} onChange={(travelFee) => set({ travelFee })} /></Field>}
          </Fields>}
          <Field label="Rechtsbehelfsbelehrung unter Maßnahmen der Vollstreckung" hint="Leer: ohne Belehrung, dann bleibt ein Jahr für den Widerspruch (§ 58 Abs. 2 der Verwaltungsgerichtsordnung). Bitte lassen Sie den Text rechtlich prüfen."><TextArea rows={4} value={form.enforcementRemedy} onChange={(enforcementRemedy) => set({ enforcementRemedy })} /></Field>
          {info.enforcementSources.length > 0 && <p className="text-sm text-muted">Gebühren und Verweise nach: {info.enforcementSources.map((s, k) => <span key={s.url}>{k > 0 && ', '}<a className="text-accent" href={s.url} target="_blank" rel="noreferrer">{s.name}</a></span>)}.</p>}
        </div>
      </Card>
      {mayCommit && <div><Button look="primary" type="submit" busy={save.isPending}>Speichern</Button></div>}
      <StateCard {...scope} />
    </Form>
  )
}
