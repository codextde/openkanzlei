import { useState } from 'react'
import { usePeriod } from '../../../context.tsx'
import { api } from '../../../api.ts'
import { Button, Checkbox, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import type { Settings } from './shared.tsx'

const kinds = { freistellung: 'Freistellungsbescheid', anlage: 'Anlage zum Körperschaftsteuerbescheid', satzung: 'Bescheid nach § 60a AO (nur Satzung)' }
type Notice = NonNullable<Settings['notice']>

export function SettingsDialog({ data, onClose }: { data: Settings; onClose: () => void }) {
  const { clientId } = useRange()
  const { year } = usePeriod()
  const last = Number(year.end.slice(0, 4)) - 1
  const [form, setForm] = useState(data)
  const [notice, setNotice] = useState<Notice>(data.notice ?? { kind: 'freistellung', office: '', taxNumber: '', date: '', period: null })
  const set = (change: Partial<Settings>) => setForm({ ...form, ...change })
  const setN = (change: Partial<Notice>) => setNotice({ ...notice, ...change })
  const save = api.industry.npSaveSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const filled = notice.office || notice.taxNumber || notice.date
  const before = form.freeBefore[0]
  return (
    <Dialog
      open size="lg" title="Einstellungen zur Gemeinnützigkeit" hint="Gelten für Zuwendungsbestätigungen, Grenzen und die Erklärung" onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="np-settings" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="np-settings" onSubmit={() => save.mutate({ clientId, ...form, notice: filled ? notice : null })}>
        <Fields>
          <Field label="Förderung (Zweck laut Bescheid)" className="sm:col-span-2" hint="Steht so in der Bestätigung: Wir sind wegen Förderung …"><TextInput placeholder="des Sports (§ 52 Abs. 2 Satz 1 Nr. 21 AO)" value={form.purposes} onChange={(purposes) => set({ purposes })} /></Field>
          <Field label="Bescheid"><Select value={notice.kind} onChange={(kind) => setN({ kind })} options={kinds} /></Field>
          <Field label="Datum des Bescheids"><DateInput value={notice.date || null} onChange={(date) => setN({ date: date ?? '' })} /></Field>
          <Field label="Finanzamt"><TextInput value={notice.office} onChange={(office) => setN({ office })} /></Field>
          <Field label="Steuernummer im Bescheid"><TextInput value={notice.taxNumber} onChange={(taxNumber) => setN({ taxNumber })} /></Field>
          {notice.kind !== 'satzung' && <Field label="Letzter Veranlagungszeitraum"><TextInput placeholder="2022 bis 2024" value={notice.period} onChange={(period) => setN({ period: period || null })} /></Field>}
          <Field label="Satzung in der Fassung vom"><DateInput value={form.statutes} onChange={(statutes) => set({ statutes })} /></Field>
          <Field label="Unterschrift"><TextInput placeholder="Name und Amt" value={form.signer} onChange={(signer) => set({ signer: signer || null })} /></Field>
          <Field label="Wirtschafts-Identifikationsnummer" hint="Für das Zuwendungsempfängerregister"><TextInput value={form.registerId} onChange={(registerId) => set({ registerId: registerId || null })} /></Field>
        </Fields>
        <div className="mt-4 grid gap-0.5">
          <Checkbox checked={form.feesDeductible} onChange={(feesDeductible) => set({ feesDeductible })} label="Mitgliedsbeiträge sind als Spende abziehbar (nicht bei Sport, Brauchtum und Freizeit)" />
          <Checkbox checked={form.unsigned} onChange={(unsigned) => set({ unsigned })} label="Bestätigungen ohne Unterschrift, dem Finanzamt angezeigt (R 10b.1 Abs. 4 EStR)" />
          <Checkbox checked={form.sports} onChange={(sports) => set({ sports })} label="Sportverein mit Sportveranstaltungen (§ 67a AO)" />
          {form.sports && <Checkbox checked={form.optOut !== null} onChange={(on) => set({ optOut: on ? last + 1 : null })} label="Auf die Grenze für Sportveranstaltungen verzichtet, bindet fünf Jahre" />}
          <Checkbox checked={form.flatAds} onChange={(flatAds) => set({ flatAds })} label="Gewinn aus Werbung pauschal mit 15 % ansetzen (§ 64 Abs. 6 AO)" />
        </div>
        <div className="mt-4">
          <Fields>
            {form.optOut !== null && <Field label="Verzicht ab Jahr"><NumberInput digits={0} value={form.optOut} onChange={(optOut) => set({ optOut: optOut ?? last + 1 })} /></Field>}
            <Field label="Mittel aus Jahren unter der Einnahmengrenze" hint="Bleiben auf Dauer frei (AEAO zu § 55 Nr. 31)"><MoneyInput value={form.released || null} onChange={(n) => set({ released: n ?? 0 })} /></Field>
            <Field label="Freie Rücklage: ungenutzt aus der Zeit davor" hint="Nur für Jahre, die hier nicht gebucht sind"><MoneyInput value={before?.amount ?? null} onChange={(amount) => set({ freeBefore: amount ? [{ year: before?.year ?? last - 1, amount }] : [] })} /></Field>
            {before && <Field label="aus dem Jahr"><NumberInput digits={0} value={before.year} onChange={(y) => set({ freeBefore: [{ ...before, year: y ?? before.year }] })} /></Field>}
          </Fields>
        </div>
      </Form>
    </Dialog>
  )
}
