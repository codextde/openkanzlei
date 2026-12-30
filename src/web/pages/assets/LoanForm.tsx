import { useState } from 'react'
import { X } from 'lucide-react'
import { addMonths, formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, Callout, DateInput, Details, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, TextArea, TextInput, useStandardAccounts } from '../../kit/index.ts'
import type { LoanDetail } from './Loans.tsx'

type Loan = Omit<LoanDetail['loan'], 'id'>
type Terms = Loan['terms']

export function LoanForm({ loan, onClose }: { loan?: LoanDetail['loan']; onClose: () => void }) {
  const client = useClient()
  const old = client.chart === 'skr03'
  const [i, set] = useState<Loan>(() => loan ?? {
    name: '', lender: '', contractNo: null, purpose: null, documentId: null, account: old ? '0630' : '3150', interestAccount: old ? '2120' : '7320', feeAccount: null, moneyAccount: old ? '1200' : '1800', collateral: null, secured: 0, notes: null,
    terms: { amount: 0, payout: today(), disagio: 0, kind: 'annuity', rate: 4, rates: [], every: 1, first: addMonths(today(), 1), end: addMonths(today(), 60), repayFrom: null, instalment: null, dayCount: '30/360', fee: 0, extras: [], fixedUntil: null, opening: null },
  })
  useStandardAccounts(!loan && ((std) => set((v) => ({ ...v, account: std(v.account), interestAccount: std(v.interestAccount), moneyAccount: v.moneyAccount && std(v.moneyAccount) }))))
  const t = i.terms
  const terms = (change: Partial<Terms>) => set({ ...i, terms: { ...t, ...change } })
  const preview = api.assets.loanPreview.use(t.amount > 0 ? { clientId: client.id, terms: t } : false)
  const save = api.assets.saveLoan.useMutation({ success: 'Darlehen gespeichert', onSuccess: onClose })
  const p = preview.data
  return (
    <Dialog open size="lg" onClose={onClose} title={loan ? loan.name : 'Neues Darlehen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="loan" busy={save.isPending} disabled={t.amount <= 0}>Speichern</Button></>}>
      <Form id="loan" className="grid grid-cols-1 gap-5" onSubmit={() => save.mutate({ clientId: client.id, id: loan?.id, loan: i })}>
        <Fields columns={3}>
          <Field label="Bezeichnung"><TextInput value={i.name} onChange={(name) => set({ ...i, name })} /></Field>
          <Field label="Darlehensgeber"><TextInput value={i.lender} onChange={(lender) => set({ ...i, lender })} /></Field>
          <Field label="Vertragsnummer"><TextInput value={i.contractNo} onChange={(v) => set({ ...i, contractNo: v || null })} /></Field>
        </Fields>
        <div><Segmented value={t.kind} onChange={(kind) => terms({ kind, instalment: null })} label="Art der Rückzahlung" items={[{ value: 'annuity', label: 'Gleiche Raten' }, { value: 'linear', label: 'Gleiche Tilgung' }, { value: 'bullet', label: 'Rückzahlung am Ende' }]} /></div>
        <Fields columns={3}>
          <Field label="Darlehensbetrag"><MoneyInput value={t.amount || null} onChange={(v) => terms({ amount: v ?? 0 })} /></Field>
          <Field label="Zinssatz in Prozent"><NumberInput digits={4} value={t.rate} onChange={(v) => terms({ rate: v ?? 0 })} /></Field>
          <Field label="Zahlung"><Select value={t.every} onChange={(v) => terms({ every: v as Terms['every'] })} options={[{ value: 1, label: 'monatlich' }, { value: 3, label: 'vierteljährlich' }, { value: 6, label: 'halbjährlich' }, { value: 12, label: 'jährlich' }]} /></Field>
          <Field label="Ausgezahlt am"><DateInput value={t.payout} onChange={(d) => d && terms({ payout: d })} /></Field>
          <Field label="Erste Rate am"><DateInput value={t.first} onChange={(d) => d && terms({ first: d })} /></Field>
          <Field label="Ende der Laufzeit"><DateInput value={t.end} onChange={(d) => d && terms({ end: d })} /></Field>
          {t.kind !== 'bullet' && <Field label={t.kind === 'annuity' ? 'Rate aus Zins und Tilgung' : 'Tilgung je Rate'} hint="Leer: aus der Laufzeit berechnet"><MoneyInput value={t.instalment} onChange={(instalment) => terms({ instalment: instalment || null })} /></Field>}
          {t.kind !== 'bullet' && <Field label="Tilgung ab" hint="Leer: ab der ersten Rate"><DateInput value={t.repayFrom} onChange={(repayFrom) => terms({ repayFrom })} /></Field>}
          <Field label="Zinstage"><Select value={t.dayCount} onChange={(dayCount) => terms({ dayCount })} options={{ '30/360': '30/360', 'act/360': 'taggenau/360', 'act/365': 'taggenau/365' }} /></Field>
        </Fields>
        {preview.error ? <Callout tone="bad" title={preview.error.message} /> : p && (
          <p className="rounded-lg bg-sunken px-4 py-3">
            {t.kind === 'bullet' ? 'Zinsen je Rate' : 'Erste Rate mit Tilgung'} <strong>{formatEuro(p.instalment.interest + p.instalment.repayment + p.instalment.fee)}</strong>, {p.count} Zahlungen bis {formatDate(p.end)}, Zinsen insgesamt {formatEuro(p.interest)}{p.last.repayment > p.instalment.repayment * 2 && t.kind !== 'bullet' && <>, Schlussrate {formatEuro(p.last.repayment + p.last.interest)}</>}.
          </p>
        )}
        <Fields columns={3}>
          <Field label="Darlehenskonto"><AccountInput value={i.account} onChange={(account) => set({ ...i, account })} /></Field>
          <Field label="Konto für Zinsen"><AccountInput value={i.interestAccount} onChange={(interestAccount) => set({ ...i, interestAccount })} /></Field>
          <Field label="Zahlung über"><AccountInput only="money" value={i.moneyAccount} onChange={(v) => set({ ...i, moneyAccount: v || null })} /></Field>
        </Fields>
        <Details label="Disagio, Zinsänderungen, Sondertilgungen, Sicherheiten" open={Boolean(loan && (t.disagio || t.rates.length || t.extras.length || t.opening || i.collateral))}>
          <div className="grid grid-cols-1 gap-4 pt-1">
            <Fields columns={3}>
              <Field label="Disagio" hint="Wird über die Zinsbindung verteilt"><MoneyInput value={t.disagio || null} onChange={(v) => terms({ disagio: v ?? 0 })} /></Field>
              <Field label="Zinsbindung bis"><DateInput value={t.fixedUntil} onChange={(fixedUntil) => terms({ fixedUntil })} /></Field>
              <Field label="Gebühr je Rate"><MoneyInput value={t.fee || null} onChange={(v) => terms({ fee: v ?? 0 })} /></Field>
              {t.fee > 0 && <Field label="Konto für Gebühren" hint="Leer: wie Zinsen"><AccountInput value={i.feeAccount} onChange={(v) => set({ ...i, feeAccount: v || null })} /></Field>}
              <Field label="Restschuld übernommen am" hint="Wenn das Darlehen schon länger läuft"><DateInput value={t.opening?.date} onChange={(date) => terms({ opening: date ? { date, rest: t.opening?.rest ?? t.amount } : null })} /></Field>
              {t.opening && <Field label="Übernommene Restschuld"><MoneyInput value={t.opening.rest} onChange={(rest) => terms({ opening: { date: t.opening!.date, rest: rest ?? 0 } })} /></Field>}
            </Fields>
            <Field label="Neuer Zinssatz ab">
              <Lines rows={t.rates} onChange={(rates) => terms({ rates })} fresh={() => ({ from: today(), rate: t.rate })} add="Zinsänderung hinzufügen" render={(r, change) => (
                <><DateInput aria-label="Ab" value={r.from} onChange={(from) => from && change({ ...r, from })} /><NumberInput aria-label="Zinssatz in Prozent" digits={4} value={r.rate} onChange={(v) => change({ ...r, rate: v ?? 0 })} /></>
              )} />
            </Field>
            <Field label="Sondertilgungen">
              <Lines rows={t.extras} onChange={(extras) => terms({ extras })} fresh={() => ({ date: today(), amount: 100_000 })} add="Sondertilgung hinzufügen" render={(r, change) => (
                <><DateInput aria-label="Datum" value={r.date} onChange={(date) => date && change({ ...r, date })} /><MoneyInput aria-label="Betrag" value={r.amount} onChange={(v) => v && change({ ...r, amount: v })} /></>
              )} />
            </Field>
            <Fields>
              <Field label="Sicherheit" hint="Etwa Sicherungsübereignung oder Grundschuld"><TextInput value={i.collateral} onChange={(v) => set({ ...i, collateral: v || null })} /></Field>
              <Field label="Gesicherter Betrag" hint="Für den Anhang (§ 285 Nr. 1 HGB)"><MoneyInput value={i.secured || null} onChange={(v) => set({ ...i, secured: v ?? 0 })} /></Field>
              <Field label="Zweck"><TextInput value={i.purpose} onChange={(v) => set({ ...i, purpose: v || null })} /></Field>
              <Field label="Notiz"><TextArea rows={1} value={i.notes} onChange={(v) => set({ ...i, notes: v || null })} /></Field>
            </Fields>
          </div>
        </Details>
      </Form>
    </Dialog>
  )
}

function Lines<T>({ rows, onChange, fresh, add, render }: { rows: T[]; onChange: (rows: T[]) => void; fresh: () => T; add: string; render: (row: T, change: (row: T) => void) => React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-2 max-w-md">
      {rows.map((r, n) => (
        <div key={n} className="flex gap-2">
          {render(r, (next) => onChange(rows.map((x, k) => (k === n ? next : x))))}
          <Button look="quiet" icon={X} aria-label="Entfernen" onClick={() => onChange(rows.filter((_, k) => k !== n))} />
        </div>
      ))}
      <div><Button size="sm" onClick={() => onChange([...rows, fresh()])}>{add}</Button></div>
    </div>
  )
}
