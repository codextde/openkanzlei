import { Download, FileText } from 'lucide-react'
import { useState } from 'react'
import { personOf, type PersonKind, personKinds } from '~/core/legal/forms/fields.ts'
import dunning from '~/data/recht/mahnung.json'
import { api, fileUrl } from '../../api.ts'
import { Button, Callout, Dialog, Field, Fields, Segmented, Select, Switch, TextInput } from '../../kit/index.ts'
import type { MatterData } from './Matter.tsx'
import type { ClaimData } from './MatterClaims.tsx'

const kinds = Object.entries(personKinds).map(([k, label]) => ({ value: k as PersonKind, label }))
/** Data for the online form of the Mahngerichte, or the file for firms with a code. */
export function CourtOrder({ claim, matter, onClose }: { claim: ClaimData; matter: MatterData; onClose: () => void }) {
  const { data: settings } = api.legal.settings.use({})
  const debtor = matter.parties.find((p) => p.id === claim.debtorId)
  const court = matter.parties.find((p) => p.role === 'court')
  const offices = (dunning.offices as Record<string, string[][]>)[matter.clientState] ?? []
  const [form, setForm] = useState({
    file: `MB${String(claim.id).padStart(4, '0').slice(-4)}`, court: '0', service: true, trial: true, zip: court?.zip ?? '', city: court?.city ?? matter.court?.replace(/^(Amts|Land)gericht\s+/i, '') ?? '',
    debtor: (debtor ? personOf(debtor).kind : null) as PersonKind | null, creditor: (matter.clientForm === 'privat' ? null : 'company') as PersonKind | null,
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const query = new URLSearchParams({ file: form.file, court: form.court, service: form.service ? '1' : '0', trial: form.trial ? '1' : '0', zip: form.zip, city: form.city, debtor: form.debtor ?? '', creditor: form.creditor ?? '' })
  const ready = settings?.courtKey && form.debtor && form.creditor && /^\d{5}$/.test(form.zip) && form.city.length > 1 && /^[A-Za-z0-9]{6}$/.test(form.file)
  return (
    <Dialog open size="lg" onClose={onClose} title="Mahnbescheid beantragen" footer={<><Button onClick={onClose}>Schließen</Button><Button icon={Download} disabled={!ready} href={ready ? fileUrl(`legal/matters/${matter.id}/eda/${claim.id}?${query}`) : undefined}>EDA-Datei</Button><Button look="primary" icon={FileText} href={fileUrl(`legal/matters/${matter.id}/claims/${claim.id}/mahnantrag`)}>Datenblatt</Button></>}>
      <div className="grid gap-5">
        <p>Der übliche Weg: das Datenblatt öffnen und die Angaben in den <a className="text-accent underline" href="https://www.online-mahnantrag.de" target="_blank" rel="noreferrer">Online-Mahnantrag</a> übernehmen. Er erzeugt die Datei, die Sie über beA an das Mahngericht schicken.</p>
        {matter.inputTax === null && matter.inputTaxDoubt && <Callout tone="warn" title={`Vorsteuerabzug „${matter.deducts ? 'ja' : 'nein'}“ bitte prüfen`}>{matter.inputTaxDoubt} Festlegen lässt er sich in der Akte unter Bearbeiten.</Callout>}
        <section className="grid gap-4 border-t border-line pt-4">
          <div><h3 className="font-semibold">Datei für das Mahngericht</h3><p className="text-muted mt-1">Kanzleien mit einer Kennziffer der Mahngerichte schicken Anträge als EDA-Datei. OpenKanzlei schreibt sie nach der veröffentlichten Satzbeschreibung 4.0 (Stand 27. Oktober 2026).</p></div>
          <Callout tone="warn">Noch mit keinem Mahngericht getestet, nur an den veröffentlichten Beispielen. Bitte vor dem ersten echten Antrag eine Testdatei mit Ihrem Mahngericht abstimmen.</Callout>
          {!settings?.courtKey ? <p>Tragen Sie zuerst Ihre Kennziffer ein: <a className="text-accent underline" href="/verwaltung/rechtsberatung">Rechtsberatung einstellen</a>. Sie bekommen sie beim Mahngericht.</p> : (
            <>
              <Fields>
                <Field label="Schuldner"><Segmented<PersonKind | ''> label="Schuldner" value={form.debtor ?? ''} onChange={(v) => v && set({ debtor: v })} items={kinds} /></Field>
                {matter.clientForm === 'privat' && <Field label="Mandant"><Segmented<PersonKind | ''> label="Mandant" value={form.creditor ?? ''} onChange={(v) => v && set({ creditor: v })} items={kinds} /></Field>}
                {offices.length > 1 && <Field label="Mahngericht"><Select value={form.court} onChange={(v) => set({ court: v })} options={offices.map((o, n) => ({ value: String(n), label: o[1]! }))} /></Field>}
                <Field label="Bezeichnung der Datei" hint="Sechs Zeichen, erst nach zwei Wochen wieder verwenden"><TextInput value={form.file} onChange={(file) => set({ file: file.toUpperCase().slice(0, 6) })} /></Field>
                <Field label="Prozessgericht, Postleitzahl" hint="Gericht für den Fall eines Widerspruchs"><TextInput value={form.zip} onChange={(zip) => set({ zip })} /></Field><Field label="Prozessgericht, Ort"><TextInput value={form.city} onChange={(city) => set({ city })} /></Field>
              </Fields>
              <Switch checked={form.service} onChange={(service) => set({ service })} label="Der Anspruch hängt von einer Gegenleistung ab, und sie ist erbracht" hint="Zum Beispiel Ware geliefert, Arbeit abgenommen (§ 690 Abs. 1 Nr. 4 ZPO)" />
              <Switch checked={form.trial} onChange={(trial) => set({ trial })} label="Bei Widerspruch das streitige Verfahren durchführen" />
              <p className="text-sm text-muted">Schicken Sie die Datei allein über beA an das Mahngericht, Nachrichtentyp „Mahn-Antrag“: nicht gepackt, ohne Strukturdatensatz und ohne weitere Schriftstücke. Das Gericht antwortet mit einer Quittungsdatei. Weicht darin eine Zahl ab, hat es den Antrag nicht übernommen.</p>
              {!claim.catalogue && <p className="text-bad">Es fehlt die Katalognummer. Sie steht unter Grundlage.</p>}
            </>
          )}
        </section>
      </div>
    </Dialog>
  )
}
