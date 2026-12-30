import { useMemo, useState } from 'react'
import { addMonths, formatDate, today } from '~/core/dates.ts'
import { type ClaimKind, claimKinds, costKinds, type InterestMode, interestModes, paymentPlan } from '~/core/legal/claim.ts'
import { limitationEnd, limitationKinds, type LimitationKind } from '~/core/legal/periods.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type ApiError } from '../../api.ts'
import { Button, Callout, confirm, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, TextInput } from '../../kit/index.ts'
import type { MatterData } from './Matter.tsx'
import type { ClaimData } from './MatterClaims.tsx'

type Entry = ClaimData['entries'][number]

export function NewClaim({ matter, onClose, onDone }: { matter: MatterData; onClose: () => void; onDone: (id: number) => void }) {
  const debtors = matter.parties.filter((p) => p.role === 'opponent')
  const [form, setForm] = useState({ title: matter.title, debtorId: debtors[0]?.id ?? null, reason: '', amount: matter.value, date: today() as string, interest: 'business' as InterestMode, rate: null as number | null, interestFrom: null as string | null, limitation: 'regular' as LimitationKind, limitationFrom: null as string | null })
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const add = api.legal.addClaim.useMutation({ success: 'Forderungskonto angelegt', onSuccess: (r) => onDone(r.id), onError: (e) => (setError(e), Boolean(e.field)) })
  const from = form.limitationFrom ?? form.date
  const save = () => add.mutate({ matterId: matter.id, title: form.title, debtorId: form.debtorId, reason: form.reason || null, limitation: form.limitation, limitationFrom: from, entries: [{ kind: 'principal', date: form.date, text: form.reason || form.title, amount: form.amount ?? 0, interest: form.interest, rate: form.interest === 'fixed' ? form.rate : null, interestFrom: form.interest === 'none' ? null : (form.interestFrom ?? form.date) }] })
  return (
    <Dialog open onClose={onClose} size="lg" title="Forderungskonto anlegen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="claim" busy={add.isPending} disabled={!form.amount || !form.title.trim()}>Anlegen</Button></>}>
      <Form id="claim" onSubmit={save} className="grid gap-4">
        <Fields>
          <Field label="Bezeichnung"><TextInput value={form.title} onChange={(title) => set({ title })} /></Field>
          <Field label="Schuldner" hint={debtors.length ? undefined : 'Erst den Gegner in der Übersicht eintragen'} error={error?.field === 'debtorId' ? error.message : undefined}><Select value={form.debtorId} onChange={(id) => set({ debtorId: Number(id) || null })} options={debtors.map((d) => ({ value: d.id, label: d.name }))} /></Field>
          <Field label="Grund" hint="z. B. Rechnung 2026-114"><TextInput value={form.reason} onChange={(reason) => set({ reason })} /></Field>
          <Field label="Hauptforderung" error={error?.field?.startsWith('entries') ? error.message : undefined}><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Vom"><DateInput value={form.date} onChange={(d) => d && set({ date: d })} /></Field>
          <Field label="Zinsen"><Select value={form.interest} onChange={(interest) => set({ interest })} options={interestModes} /></Field>
          {form.interest === 'fixed' && <Field label="Zinssatz in Prozent"><NumberInput value={form.rate} onChange={(rate) => set({ rate })} /></Field>}
          {form.interest !== 'none' && <Field label="Verzug seit" hint="Tag nach dem Fristende der Mahnung, spätestens 30 Tage nach Rechnung (§ 286 BGB)"><DateInput placeholder={formatDate(form.date)} value={form.interestFrom} onChange={(interestFrom) => set({ interestFrom })} /></Field>}
          <Field label="Verjährung"><Select value={form.limitation} onChange={(limitation) => set({ limitation })} options={Object.fromEntries(Object.entries(limitationKinds).map(([k, v]) => [k, v.label])) as Record<LimitationKind, string>} /></Field>
          <Field label={limitationKinds[form.limitation].start}><DateInput placeholder={formatDate(form.date)} value={form.limitationFrom} onChange={(limitationFrom) => set({ limitationFrom })} /></Field>
        </Fields>
        <p className="text-muted">Verjährt am {formatDate(limitationEnd(form.limitation, from).end)} ({limitationKinds[form.limitation].law}). Der Tag steht danach im Fristenbuch.</p>
        {form.interest === 'business' && <p className="text-sm text-muted">9 Punkte über dem Basiszinssatz gelten nur, wenn kein Verbraucher beteiligt ist (§ 288 Abs. 2 BGB).</p>}
      </Form>
    </Dialog>
  )
}

export function EntryDialog({ claim, entry, kind: first, onClose }: { claim: ClaimData; entry: Entry | null; kind: ClaimKind; onClose: () => void }) {
  const [form, setForm] = useState<Omit<Entry, 'id' | 'amount'> & { amount: number | null }>(entry ? { ...entry } : { date: today(), kind: first, text: { payment: 'Zahlung', cost: '', interest: 'Zinsen laut Titel', principal: '' }[first], amount: null, interest: 'none', rate: null, interestFrom: null, credit: 'law', costKind: null })
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const wrong = (field: string) => (error?.field === field ? error.message : undefined)
  const save = api.legal.saveClaimEntry.useMutation({ success: (r) => (r.total <= 0 ? 'Die Forderung ist bezahlt' : `Eingetragen, offen sind ${formatEuro(r.total)}`), onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  const remove = api.legal.removeClaimEntry.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const bears = form.kind === 'principal' || form.kind === 'cost'
  return (
    <Dialog open onClose={onClose} title={entry ? 'Posten ändern' : first === 'payment' ? 'Zahlung eintragen' : first === 'cost' ? 'Kosten eintragen' : 'Posten eintragen'} footer={<>{entry && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Posten löschen?', text: 'Das Konto wird neu gerechnet.', action: 'Löschen', danger: true })) && remove.mutate({ id: entry.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="entry" busy={save.isPending} disabled={!form.amount}>Speichern</Button></>}>
      <Form id="entry" onSubmit={() => save.mutate({ id: entry?.id, claimId: claim.id, date: form.date, kind: form.kind, text: form.text, amount: form.amount ?? 0, interest: form.interest, rate: form.rate, interestFrom: form.interestFrom, credit: form.credit, costKind: form.costKind })} className="grid gap-4">
        <Fields>
          <Field label="Betrag" error={wrong('amount')}><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Datum" error={wrong('date')}><DateInput value={form.date} onChange={(d) => d && set({ date: d })} /></Field>
          {(entry || first === 'principal') && <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={claimKinds} /></Field>}
          <Field label="Text" error={wrong('text')}><TextInput value={form.text} onChange={(text) => set({ text })} placeholder={form.kind === 'cost' ? 'z. B. Gerichtskosten Mahnbescheid' : undefined} /></Field>
          {form.kind === 'cost' && <Field label="Art der Kosten" hint="Bestimmt die Stelle im amtlichen Formular"><Select value={form.costKind ?? undefined} empty="wie der Titel" onChange={(costKind) => set({ costKind: costKind || null })} options={costKinds} /></Field>}
          {bears && <Field label="Zinsen"><Select value={form.interest} onChange={(interest) => set({ interest })} options={interestModes} /></Field>}
          {bears && form.interest === 'fixed' && <Field label="Zinssatz in Prozent" error={wrong('rate')}><NumberInput value={form.rate} onChange={(rate) => set({ rate })} /></Field>}
          {bears && form.interest !== 'none' && <Field label="Zinsen seit"><DateInput placeholder={formatDate(form.date)} value={form.interestFrom} onChange={(interestFrom) => set({ interestFrom })} /></Field>}
        </Fields>
        {form.kind === 'payment' && (
          <div className="grid gap-1.5">
            <Segmented label="Anrechnung" value={form.credit} onChange={(credit) => set({ credit })} items={[{ value: 'law', label: claim.creditOrder === 'loan' ? 'Nach § 497 BGB' : 'Nach § 367 BGB' }, { value: 'principal', label: 'Zuerst Hauptforderung' }]} />
            <p className="text-sm text-muted">{form.credit === 'law' ? (claim.creditOrder === 'loan' ? 'Erst Kosten, dann Hauptforderung, zuletzt Zinsen.' : 'Erst Kosten, dann Zinsen, zuletzt die Hauptforderung.') : 'Nur wenn der Schuldner es so bestimmt hat und der Gläubiger einverstanden ist.'}</p>
          </div>
        )}
      </Form>
    </Dialog>
  )
}

export function PlanDialog({ claim, onClose }: { claim: ClaimData; onClose: () => void }) {
  const [first, setFirst] = useState<string | null>(claim.plan?.first ?? `${addMonths(today(), 1).slice(0, 7)}-01`)
  const [monthly, setMonthly] = useState<number | null>(claim.plan?.monthly ?? null)
  const [error, setError] = useState<string | null>(null)
  const plan = useMemo(() => (first && monthly && monthly >= 100 ? paymentPlan(claim.entries, first, monthly, today(), claim.creditOrder) : null), [claim, first, monthly])
  const save = api.legal.saveClaim.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const last = plan?.rates.at(-1)
  return (
    <Dialog open size="sm" onClose={onClose} title="Raten vereinbaren" footer={<>{claim.plan && <Button className="mr-auto" onClick={() => save.mutate({ id: claim.id, plan: null })}>Aufheben</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="plan" busy={save.isPending} disabled={!plan || plan.endless}>Speichern</Button></>}>
      <Form id="plan" onSubmit={() => first && monthly && save.mutate({ id: claim.id, plan: { first, monthly } })} className="grid gap-4">
        <Fields><Field label="Rate im Monat" error={error ?? undefined}><MoneyInput value={monthly} onChange={(v) => (setMonthly(v), setError(null))} /></Field><Field label="Erste Rate am"><DateInput value={first} onChange={setFirst} /></Field></Fields>
        {plan && (plan.endless || !last ? <Callout tone="warn">Mit dieser Rate ist die Forderung auch nach zehn Jahren nicht bezahlt.</Callout> : <p>{plan.rates.length === 1 ? 'Eine Rate' : `${plan.rates.length} Raten`} bis {formatDate(last.date)}, die letzte mit {formatEuro(last.amount)}. Bis dahin kommen {formatEuro(plan.interest)} Zinsen dazu.</p>)}
        <p className="text-sm text-muted">Lassen Sie den Schuldner die Forderung schriftlich anerkennen; dann beginnt die Verjährung neu (§ 212 BGB). Eine Vereinbarung über Raten kann eine Einigungsgebühr auslösen (Nr. 1000 VV RVG).</p>
      </Form>
    </Dialog>
  )
}
