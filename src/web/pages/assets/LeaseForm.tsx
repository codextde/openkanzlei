import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, Callout, Checkbox, CostInput, DateInput, Details, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, TextInput, useStandardAccounts } from '../../kit/index.ts'
import { everyNames, type LeaseDetail, ownerNames, ownerTone } from './Leases.tsx'

type Lease = Omit<LeaseDetail['lease'], 'id' | 'assetId' | 'loanId'>
const partialNames = { mileage: 'Abrechnung nach Kilometern', put: 'Andienungsrecht des Leasinggebers', share: 'Aufteilung des Mehrerlöses', cancel: 'Kündbar mit Abschlusszahlung' } as const

export function LeaseForm({ lease, onClose }: { lease?: LeaseDetail['lease']; onClose: () => void }) {
  const client = useClient()
  const [i, set] = useState<Lease>(() => lease ?? {
    name: '', lessor: '', contractNo: null, object: '', documentId: null, start: today(), months: 36, every: 1, payment: 0, special: 0, vatRate: 19, account: client.chart === 'skr03' ? '4570' : '6560', cost1: null, treatment: 'lessor', rate: null, notes: null,
    terms: { object: 'movable', coverage: 'partial', usefulLife: 72, objectCost: null, specialised: false, buyPrice: null, extensionRent: null, marketRent: null, partial: 'mileage', lessorShare: null, residual: null, ownerRisks: false },
  })
  useStandardAccounts(!lease && ((std) => set((v) => ({ ...v, account: std(v.account) }))))
  const t = i.terms
  const terms = (change: Partial<Lease['terms']>) => set({ ...i, terms: { ...t, ...change } })
  const check = api.assets.classifyLease.use(i.payment > 0 ? { clientId: client.id, lease: { start: i.start, months: i.months, every: i.every, payment: i.payment, special: i.special, terms: t } } : false).data
  const save = api.assets.saveLease.useMutation({ success: 'Vertrag gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="lg" onClose={onClose} title={lease ? lease.name : 'Neuer Leasingvertrag'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="lease" busy={save.isPending} disabled={!i.payment}>Speichern</Button></>}>
      <Form id="lease" className="grid grid-cols-1 gap-5" onSubmit={() => save.mutate({ clientId: client.id, id: lease?.id, lease: i })}>
        <Fields columns={3}>
          <Field label="Bezeichnung"><TextInput value={i.name} onChange={(name) => set({ ...i, name })} placeholder="Etwa Transporter Montage" /></Field>
          <Field label="Leasinggeber"><TextInput value={i.lessor} onChange={(lessor) => set({ ...i, lessor })} /></Field>
          <Field label="Vertragsnummer"><TextInput value={i.contractNo} onChange={(v) => set({ ...i, contractNo: v || null })} /></Field>
          <Field label="Beginn"><DateInput value={i.start} onChange={(d) => d && set({ ...i, start: d })} /></Field>
          <Field label="Grundmietzeit in Monaten"><NumberInput digits={0} min={1} value={i.months} onChange={(v) => set({ ...i, months: v ?? 1 })} /></Field>
          <Field label="Zahlung"><Select value={i.every} onChange={(v) => set({ ...i, every: v as Lease['every'] })} options={([1, 3, 6, 12] as const).map((value) => ({ value, label: everyNames[value] }))} /></Field>
          <Field label="Rate netto"><MoneyInput value={i.payment || null} onChange={(v) => set({ ...i, payment: v ?? 0 })} /></Field>
          <Field label="Sonderzahlung netto"><MoneyInput value={i.special || null} onChange={(v) => set({ ...i, special: v ?? 0 })} /></Field>
          <Field label="Aufwandskonto"><AccountInput value={i.account} onChange={(account) => set({ ...i, account })} /></Field>
        </Fields>
        <section className="grid grid-cols-1 gap-3.5">
          <h3 className="font-semibold">Wer bilanziert den Gegenstand</h3>
          <div className="flex flex-wrap gap-3">
            <Segmented value={t.object} onChange={(object) => terms({ object })} label="Gegenstand" items={[{ value: 'movable', label: 'Beweglich' }, { value: 'building', label: 'Gebäude' }]} />
            <Segmented value={t.coverage} onChange={(coverage) => terms({ coverage, partial: coverage === 'partial' ? 'mileage' : null })} label="Amortisation" items={[{ value: 'partial', label: 'Teilamortisation' }, { value: 'full', label: 'Vollamortisation' }]} />
          </div>
          <Fields columns={3}>
            <Field label="Nutzungsdauer in Monaten" hint="Nach der AfA-Tabelle"><NumberInput digits={0} value={t.usefulLife} onChange={(v) => terms({ usefulLife: v || null })} /></Field>
            <Field label="Kosten des Leasinggebers" hint="Listenpreis netto, wenn bekannt"><MoneyInput value={t.objectCost} onChange={(v) => terms({ objectCost: v || null })} /></Field>
            {t.coverage === 'partial' && t.object === 'movable' && <Field label="Am Ende"><Select value={t.partial} onChange={(partial) => terms({ partial })} options={partialNames} /></Field>}
            {t.partial === 'share' && <Field label="Anteil des Leasinggebers am Mehrerlös in Prozent"><NumberInput value={t.lessorShare} onChange={(lessorShare) => terms({ lessorShare })} /></Field>}
            {t.coverage === 'partial' && <Field label="Restwert"><MoneyInput value={t.residual} onChange={(residual) => terms({ residual })} /></Field>}
            <Field label="Kaufpreis nach der Grundmietzeit" hint="Leer: kein Kaufrecht"><MoneyInput value={t.buyPrice} onChange={(buyPrice) => terms({ buyPrice })} /></Field>
            <Field label="Miete im Jahr nach Verlängerung" hint="Leer: kein Verlängerungsrecht"><MoneyInput value={t.extensionRent} onChange={(extensionRent) => terms({ extensionRent })} /></Field>
            {t.object === 'building' && t.extensionRent !== null && <Field label="Übliche Miete im Jahr"><MoneyInput value={t.marketRent} onChange={(v) => terms({ marketRent: v || null })} /></Field>}
          </Fields>
          <div className="flex flex-wrap gap-x-6">
            <Checkbox checked={t.specialised} onChange={(specialised) => terms({ specialised })} label="Nur für diesen Betrieb brauchbar" />
            {t.object === 'building' && <Checkbox checked={t.ownerRisks} onChange={(ownerRisks) => terms({ ownerRisks })} label="Der Leasingnehmer trägt Risiken eines Eigentümers" />}
          </div>
          {check && (
            <Callout tone={ownerTone[check.owner]} title={check.owner === 'unclear' ? 'Die Zurechnung ist nicht eindeutig' : `Bilanziert beim ${ownerNames[check.owner]}`}>
              {check.reasons.join(' ')}
              <div className="mt-1 text-sm text-muted">{check.source}. Alle Zahlungen bis {formatDate(check.end)} zusammen {formatEuro(check.total)}.</div>
            </Callout>
          )}
        </section>
        <Details label="Weitere Angaben" open={Boolean(lease && (i.cost1 || i.rate || i.notes || i.object))}>
          <Fields columns={3}>
            <Field label="Gegenstand"><TextInput value={i.object} onChange={(object) => set({ ...i, object })} /></Field>
            <Field label="Kostenstelle"><CostInput dimension={1} value={i.cost1} onChange={(v) => set({ ...i, cost1: v || null })} /></Field>
            <Field label="Zinssatz für IFRS 16 in Prozent"><NumberInput value={i.rate} onChange={(rate) => set({ ...i, rate })} /></Field>
            <Field label="Notiz" className="sm:col-span-2 lg:col-span-3"><TextInput value={i.notes} onChange={(v) => set({ ...i, notes: v || null })} /></Field>
          </Fields>
          <Checkbox checked={t.ifrsExempt ?? false} onChange={(v) => terms({ ifrsExempt: v || undefined })} label="Nach IFRS nicht bilanzieren: höchstens zwölf Monate oder geringer Wert (IFRS 16.5)" />
        </Details>
      </Form>
    </Dialog>
  )
}
