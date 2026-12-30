import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Switch } from '../../kit/index.ts'
import type { Data } from './shared.tsx'

/** What the application asks about the company, and the assessment the allowance counts against. */
export function YearDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(data.settings)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.reliefs.saveResearchYear.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const partners = data.role === 'partner'
  const { data: known } = api.reliefs.corporateTaxOf.use(!partners && form.taxYear && form.taxYear >= 2020 && form.taxYear <= 2100 ? { clientId: client.id, year: form.taxYear } : false, { keepPrevious: false })
  return (
    <Dialog open size="lg" onClose={onClose} title="Unternehmen und Steuer" hint={`Wirtschaftsjahr ${data.period.name}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="research-year" busy={save.isPending}>Speichern</Button></>}>
      <Form id="research-year" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, fiscalEnd: data.period.end, settings: form })}>
        <div>
          <Switch checked={form.sme} onChange={(sme) => set({ sme })} label="Kleines oder mittleres Unternehmen" hint="Unter 250 Beschäftigte und höchstens 50 Mio. € Umsatz oder 43 Mio. € Bilanzsumme, Partner und verbundene Unternehmen mitgezählt. 35 statt 25 %." />
          <Switch checked={form.affiliated} onChange={(affiliated) => set({ affiliated, capShare: affiliated ? form.capShare : null })} label="Mit anderen Unternehmen verbunden" hint="Alle zusammen haben nur einen Höchstbetrag." />
          <Switch checked={form.difficulty} onChange={(difficulty) => set({ difficulty })} label="Unternehmen in Schwierigkeiten" hint="Etwa halbes Stammkapital verloren oder Insolvenz (Art. 2 Nr. 18 AGVO)." />
          <Switch checked={form.recovery} onChange={(recovery) => set({ recovery })} label="Offene Rückzahlung von Beihilfen an die EU-Kommission" />
        </div>
        <Fields>
          {form.affiliated && <Field label="Eigener Anteil am Höchstbetrag"><MoneyInput value={form.capShare} onChange={(capShare) => set({ capShare })} /></Field>}
          {data.role === 'own' && <Field label="De-minimis-Beihilfen der letzten drei Jahre" hint="Mit dieser Zulage zusammen höchstens 300.000 €"><MoneyInput value={form.deMinimis} onChange={(deMinimis) => set({ deMinimis: deMinimis ?? 0 })} /></Field>}
        </Fields>
        {!partners && (
          <>
            <h3 className="font-semibold">Nächste erste Steuerfestsetzung</h3>
            <Fields columns={3}>
              <Field label="Jahr"><NumberInput digits={0} value={form.taxYear} onChange={(taxYear) => set({ taxYear })} /></Field>
              <Field label="Voraussichtliche Steuer"><MoneyInput value={form.tax} onChange={(tax) => set({ tax })} /></Field>
              <Field label="Vorauszahlungen"><MoneyInput value={form.prepaid} onChange={(prepaid) => set({ prepaid })} /></Field>
            </Fields>
            {known && (known.tax !== form.tax || known.prepaid !== form.prepaid) && (
              <div className="flex flex-wrap items-center gap-3 text-muted">
                Laut Steuererklärung und Steuerkonto {formatEuro(known.tax)} Körperschaftsteuer, {formatEuro(known.prepaid)} vorausgezahlt.
                <Button size="sm" onClick={() => set({ tax: known.tax, prepaid: known.prepaid })}>Übernehmen</Button>
              </div>
            )}
            <Switch checked={form.reduce} onChange={(reduce) => set({ reduce })} label="Vorauszahlungen gleich mindern lassen" hint="Auf Antrag, für das älteste noch nicht veranlagte Jahr." />
          </>
        )}
      </Form>
    </Dialog>
  )
}
