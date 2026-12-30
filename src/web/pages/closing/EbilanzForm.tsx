import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api.ts'
import { Button, Card, Checkbox, Facts, Field, Form, MoneyInput, Select, TextInput } from '../../kit/index.ts'
import type { EbilanzData } from './Ebilanz.tsx'
import { Hint, useYear } from './parts.tsx'

/** Master data of the report (GCD) and the choices of the year. */
export function EbilanzForm({ data }: { data: EbilanzData }) {
  const { key, mayWork } = useYear()
  const [choices, setChoices] = useState(data.choices)
  const [extras, setExtras] = useState(data.extras)
  const save = api.closing.saveEbilanz.useMutation({ success: 'Gespeichert' })
  const { master: m, correctionOptions, differences, form } = data.report!
  const set = (change: Partial<typeof choices>) => setChoices({ ...choices, ...change })
  const more = (change: Partial<typeof extras>) => setExtras({ ...extras, ...change })
  return (
    <Form onSubmit={() => save.mutate({ ...key, choices: { ...choices, corrections: choices.corrections.filter((c) => c.element && c.amount) }, extras })} className="grid gap-4 lg:grid-cols-2 items-start">
      <Card title="Bericht">
        <div className="grid gap-3">
          <Field label="Bilanzart" hint={differences ? `${differences} Unterschiede zwischen Handels- und Steuerbilanz sind gebucht.` : 'Handels- und Steuerbilanz sind gleich, die Einheitsbilanz genügt.'}><Select disabled={!mayWork} value={choices.standard ?? ''} onChange={(v) => set({ standard: (v || null) as typeof choices.standard })} options={[{ value: '', label: `Automatisch (${data.options.standards[differences ? 'HGBM' : 'HAOE']})` }, ...Object.entries(data.options.standards).map(([value, label]) => ({ value, label }))]} /></Field>
          <Checkbox disabled={!mayWork} checked={choices.final} onChange={(final) => set({ final })} label="Endgültig" />
          <Field label="Grund der Übermittlung"><Select disabled={!mayWork} value={choices.revision} onChange={(revision) => set({ revision })} options={data.options.revisions} /></Field>
          <Field label="Taxonomie"><Select disabled={!mayWork} value={choices.version ?? ''} onChange={(v) => set({ version: (v || null) as typeof choices.version })} options={[{ value: '', label: `Automatisch (${data.automatic})` }, ...data.taxonomies.map((t) => ({ value: t.version, label: `${t.version}${t.loaded ? '' : ', noch nicht geladen'}` }))]} /></Field>
        </div>
      </Card>
      <Card title="Unternehmen">
        <div className="grid gap-3">
          <Field label="Gegenstand des Unternehmens"><TextInput disabled={!mayWork} value={extras.business} onChange={(business) => more({ business })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Hausnummer" hint={m.houseNo && !extras.houseNo ? `Aus der Anschrift: ${m.houseNo}` : undefined}><TextInput disabled={!mayWork} value={extras.houseNo} onChange={(houseNo) => more({ houseNo })} /></Field>
            <Field label="Wirtschafts-Identifikationsnummer"><TextInput disabled={!mayWork} placeholder="DE123456789-00001" value={extras.businessId} onChange={(businessId) => more({ businessId })} /></Field>
          </div>
          {form !== 'KSt' && <Field label="Einkunftsart"><Select disabled={!mayWork} value={extras.income} onChange={(income) => more({ income })} options={data.options.incomeKinds} /></Field>}
          {form === 'PG' && <Checkbox disabled={!mayWork} checked={extras.option1a} onChange={(option1a) => more({ option1a })} label="Zur Körperschaftsteuer optiert (§ 1a KStG)" />}
          <Facts items={[['Name', m.name], ['Rechtsform', m.legal.label], ['Anschrift', `${m.street} ${m.houseNo}, ${m.zip} ${m.city}`], ['Steuernummer', m.taxNumber || <span className="text-bad">fehlt</span>], ['Finanzamt', m.taxOffice || <span className="text-bad">fehlt</span>], ['Gesellschafter', m.partners.length || '']]} />
        </div>
      </Card>
      {form !== 'KSt' && (
        <Card title="Zu- und Abrechnungen außerhalb der Bilanz" className="lg:col-span-2">
          <div className="grid gap-2">
            {choices.corrections.map((c, i) => (
              <div key={i} className="grid gap-2 grid-cols-[1fr_140px_auto]">
                <Select aria-label="Position" disabled={!mayWork} value={c.element} empty="Position wählen" onChange={(element) => set({ corrections: choices.corrections.map((x, n) => (n === i ? { ...x, element } : x)) })} options={correctionOptions.map((o) => ({ value: o.id, label: o.label }))} />
                <MoneyInput aria-label="Betrag" disabled={!mayWork} value={c.amount || null} onChange={(v) => set({ corrections: choices.corrections.map((x, n) => (n === i ? { ...x, amount: v ?? 0 } : x)) })} />
                {mayWork && <Button icon={X} look="quiet" aria-label="Entfernen" onClick={() => set({ corrections: choices.corrections.filter((_, n) => n !== i) })} />}
              </div>
            ))}
            {mayWork && <div><Button icon={Plus} onClick={() => set({ corrections: [...choices.corrections, { element: '', amount: 0 }] })}>Position</Button></div>}
            <Hint>Bewirtung, Gewerbesteuer, private Steuern und Investitionsabzugsbeträge kommen von selbst aus Buchführung und Anlagen. Hier steht nur, was darüber hinausgeht.</Hint>
          </div>
        </Card>
      )}
      {mayWork && <div className="lg:col-span-2"><Button look="primary" type="submit" busy={save.isPending}>Speichern</Button></div>}
    </Form>
  )
}
