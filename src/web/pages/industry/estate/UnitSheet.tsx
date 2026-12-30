import { useState } from 'react'
import { FileText, KeyRound, Plus } from 'lucide-react'
import { addMonths, formatDate, today } from '~/core/dates.ts'
import { type Due, dueKeys, dueParts, dueTotal } from '~/core/industry/estate/lease.ts'
import { api } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, NumberInput, Sheet, Switch, Table } from '../../../kit/index.ts'
import { PartnerInput } from '../construction/shared.tsx'
import type { EstateObject } from './ObjectForm.tsx'
import { type Lease, type Unit, UnitForm } from './ObjectSheet.tsx'
import { areaText, file } from './shared.tsx'

const labels = { house: { person: 'Mieter', contract: 'Mietvertrag', start: 'Einzug', end: 'Auszug' }, weg: { person: 'Eigentümer', contract: 'Eigentum', start: 'Eigentümer seit', end: 'Verkauft am' } }

export function UnitSheet({ object: o, unit: u, onClose }: { object: EstateObject; unit: Unit; onClose: () => void }) {
  const { id: clientId } = useClient()
  const mayWrite = useCan('rewe:write')
  const [editing, setEditing] = useState<'unit' | 'new' | { lease: Lease; part: 'lease' | 'terms' } | null>(null)
  const remove = api.industry.estateRemoveUnit.useMutation({ success: 'Einheit gelöscht', onSuccess: onClose })
  const words = labels[o.kind]
  const leases = o.leases.filter((l) => l.unitId === u.id).reverse()
  const free = !leases[0] || (leases[0].end !== null)
  return (
    <Sheet
      open size="lg" title={`Einheit ${u.nr}`} hint={[u.name, areaText(u.area), u.mea ? `${u.mea.toLocaleString('de-DE')} Anteile` : null].filter(Boolean).join(', ')} onClose={onClose}
      footer={mayWrite && <>{!leases.length && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ clientId, id: u.id })}>Löschen</Button>}<Button onClick={() => setEditing('unit')}>Einheit ändern</Button>{free && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>{words.contract} anlegen</Button>}</>}
    >
      <div className="grid gap-4">
        {!leases.length && <Empty icon={KeyRound} title={`Noch kein ${words.person}`}>Der {words.contract === 'Eigentum' ? 'Eintrag' : 'Vertrag'} hält fest, wer in der Einheit ist und was im Monat fällig wird.</Empty>}
        {leases.map((l) => <LeaseCard key={l.id} object={o} lease={l} mayWrite={mayWrite} onEdit={(part) => setEditing({ lease: l, part })} />)}
      </div>
      {editing === 'unit' && <UnitForm objectId={o.id} unit={u} weg={o.kind === 'weg'} onClose={() => setEditing(null)} />}
      {editing === 'new' && <LeaseForm object={o} unitId={u.id} start={leases[0]?.end ?? undefined} onClose={() => setEditing(null)} />}
      {editing && typeof editing === 'object' && editing.part === 'lease' && <LeaseForm object={o} unitId={u.id} lease={editing.lease} onClose={() => setEditing(null)} />}
      {editing && typeof editing === 'object' && editing.part === 'terms' && <TermsForm object={o} lease={editing.lease} onClose={() => setEditing(null)} />}
    </Sheet>
  )
}

function LeaseCard({ object: o, lease: l, mayWrite, onEdit }: { object: EstateObject; lease: Lease; mayWrite: boolean; onEdit: (part: 'lease' | 'terms') => void }) {
  const client = useClient()
  const [open, setOpen] = useState(l.end === null || l.end >= today())
  const { data: ledger } = api.industry.estateLedger.use(open && o.books ? { clientId: client.id, leaseId: l.id, limit: 12 } : false)
  const remove = api.industry.estateRemoveLease.useMutation({ success: 'Vertrag gelöscht' })
  const removeTerms = api.industry.estateRemoveTerms.useMutation({ success: 'Gelöscht' })
  const over = l.end !== null && l.end < today()
  const parts = dueKeys.filter((k) => l.terms.some((t) => t[k] > 0))
  const words = labels[o.kind]
  return (
    <Card
      title={<span className="inline-flex flex-wrap items-center gap-2">{l.partner} {over ? <Badge>bis {formatDate(l.end!)}</Badge> : l.end ? <Badge tone="warn">{words.end} {formatDate(l.end)}</Badge> : <Badge tone="good">seit {formatDate(l.start)}</Badge>}</span>}
      actions={over && !open ? <Button size="sm" onClick={() => setOpen(true)}>Zeigen</Button> : mayWrite && <><Button size="sm" onClick={() => onEdit('terms')}>Beträge ändern</Button><Button size="sm" onClick={() => onEdit('lease')}>Ändern</Button></>}
    >
      {open && (
        <div className="grid gap-4">
          <Facts columns={2} items={[[words.start, formatDate(l.start)], ['Personen', l.persons], ['Kaution', l.deposit > 0 && <Money cents={l.deposit} />], ['Zahlt zum', `${l.dueDay}. des Monats`], ['Lastschrift', l.collect ? 'Ja' : 'Nein'], ['Konto', l.account]]} />
          <div className="border border-line rounded-lg">
            <Table
              rows={[...l.terms].reverse()} rowKey={(t) => t.id}
              columns={[
                { key: 'from', label: 'Ab', type: 'date' }, ...parts.map((k) => ({ key: k, label: dueParts[k], type: 'money' as const, wide: k !== 'rent' })), { key: 'total', label: 'Gesamt', type: 'money', value: dueTotal },
                ...(mayWrite && l.terms.length > 1 ? [{ key: 'x', label: '', sortable: false, render: (t: (typeof l.terms)[number]) => <Button size="sm" look="quiet" onClick={() => removeTerms.mutate({ clientId: client.id, id: t.id })}>Löschen</Button> }] : []),
              ]}
            />
          </div>
          {ledger && ledger.length > 0 && (
            <div>
              <h3 className="font-semibold mb-1">Letzte Forderungen</h3>
              <Facts items={ledger.slice(0, 6).map((r) => [<span>{formatDate(r.dueDate)} <span className="text-faint">{r.doc1}</span></span>, <span className="inline-flex items-center gap-3"><Money cents={r.amount} />{r.open <= 0 ? <Badge tone="good">Bezahlt</Badge> : r.dueDate < today() ? <Badge tone="bad">Offen {(r.open / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })}</Badge> : <Badge>Fällig</Badge>}</span>])} />
            </div>
          )}
          <div className="flex gap-2">
            {o.kind === 'house' && <Button size="sm" icon={FileText} href={file(client.id, `terms/${l.id}`)}>Brief zur Miete</Button>}
            {mayWrite && !(ledger?.length) && <Button size="sm" look="quiet" onClick={async () => (await confirm({ title: 'Vertrag löschen?', text: 'Das geht nur, solange nichts gebucht ist.', action: 'Löschen' })) && remove.mutate({ clientId: client.id, id: l.id })}>Vertrag löschen</Button>}
          </div>
        </div>
      )}
    </Card>
  )
}

type Amounts = Record<keyof Due, number | null>
const blank: Amounts = { rent: null, costs: null, heating: null, parking: null, reserve: null }
const filled = (a: Amounts): Due => Object.fromEntries(dueKeys.map((k) => [k, a[k] ?? 0])) as Due

function AmountFields({ kind, value, onChange }: { kind: EstateObject['kind']; value: Amounts; onChange: (value: Amounts) => void }) {
  const keys = kind === 'house' ? (['rent', 'costs', 'heating', 'parking'] as const) : (['costs', 'heating', 'reserve'] as const)
  return (
    <>
      <Fields>{keys.map((k) => <Field key={k} label={kind === 'weg' && k === 'costs' ? 'Hausgeld für Kosten' : `${dueParts[k]}${k === 'costs' || k === 'heating' ? ', Vorauszahlung' : ''}`}><MoneyInput value={value[k]} onChange={(v) => onChange({ ...value, [k]: v })} /></Field>)}</Fields>
      <p className="text-muted mt-2">Zusammen <Money cents={dueTotal(filled(value))} euro /> im Monat</p>
    </>
  )
}

function LeaseForm({ object: o, unitId, lease: l, start, onClose }: { object: EstateObject; unitId: number; lease?: Lease; start?: string; onClose: () => void }) {
  const { id: clientId } = useClient()
  const words = labels[o.kind]
  const [form, setForm] = useState(() => ({ partnerId: l?.partnerId ?? null, start: l?.start ?? (start ? addMonths(`${start.slice(0, 7)}-01`, 1) : (today() as string | null)), end: l?.end ?? null, persons: l?.persons ?? (1 as number | null), dueDay: l?.dueDay ?? (3 as number | null), collect: Boolean(l?.collect), deposit: l?.deposit ?? (null as number | null), note: l?.note ?? null }))
  const [amounts, setAmounts] = useState<Amounts>(blank)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.estateSaveLease.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const high = o.kind === 'house' && !l && (form.deposit ?? 0) > (amounts.rent ?? 0) * 3 && (amounts.rent ?? 0) > 0
  return (
    <Dialog open size="lg" title={l ? `${words.contract} ändern` : `${words.contract} anlegen`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="lease" busy={save.isPending} disabled={!form.partnerId}>Speichern</Button></>}>
      <Form id="lease" onSubmit={() => form.partnerId && save.mutate({ clientId, id: l?.id, unitId, ...form, partnerId: form.partnerId, start: form.start ?? today(), persons: form.persons ?? 1, dueDay: form.dueDay ?? 3, deposit: form.deposit ?? 0, ...(l ? {} : { terms: filled(amounts) }) })}>
        <Fields>
          <Field label={words.person} hint="Neue Personen legen Sie unter Adressen als Kunden an"><PartnerInput kind="customer" value={form.partnerId} onChange={(partnerId) => set({ partnerId })} /></Field>
          <Field label="Personen im Haushalt"><NumberInput value={form.persons} onChange={(persons) => set({ persons })} /></Field>
          <Field label={words.start}><DateInput value={form.start} onChange={(v) => set({ start: v })} /></Field>
          <Field label={words.end} hint="Leer: läuft weiter"><DateInput value={form.end} onChange={(end) => set({ end })} /></Field>
          <Field label="Zahlt zum Tag des Monats"><NumberInput digits={0} value={form.dueDay} onChange={(dueDay) => set({ dueDay })} /></Field>
          {o.kind === 'house' && <Field label="Kaution" hint="Höchstens drei Kaltmieten (§ 551 BGB)"><MoneyInput value={form.deposit} onChange={(deposit) => set({ deposit })} /></Field>}
        </Fields>
        <div className="mt-4"><Switch checked={form.collect} onChange={(collect) => set({ collect })} label="Per Lastschrift einziehen" hint="Das SEPA-Mandat und die IBAN stehen unter Bank bei den Mandaten" /></div>
        {!l && <div className="mt-5"><h3 className="font-semibold mb-3">Im Monat fällig</h3><AmountFields kind={o.kind} value={amounts} onChange={setAmounts} /></div>}
        {high && <Callout tone="warn">Die Kaution ist höher als drei Kaltmieten.</Callout>}
      </Form>
    </Dialog>
  )
}

function TermsForm({ object: o, lease: l, onClose }: { object: EstateObject; lease: Lease; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [from, setFrom] = useState<string | null>(addMonths(`${today().slice(0, 7)}-01`, 1))
  const [amounts, setAmounts] = useState<Amounts>(() => ({ ...blank, ...Object.fromEntries(dueKeys.map((k) => [k, l.terms.at(-1)?.[k] ?? null])) }))
  const save = api.industry.estateSaveTerms.useMutation({ success: 'Neue Beträge gespeichert', onSuccess: onClose })
  return (
    <Dialog open title="Beträge ändern" hint={l.partner} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="terms" busy={save.isPending}>Speichern</Button></>}>
      <Form id="terms" onSubmit={() => save.mutate({ clientId, leaseId: l.id, from: from ?? today(), ...filled(amounts) })}>
        <Field label="Gilt ab" className="max-w-60 mb-3.5"><DateInput value={from} onChange={setFrom} /></Field>
        <AmountFields kind={o.kind} value={amounts} onChange={setAmounts} />
        <p className="text-muted mt-2">Gebuchte Monate ändern sich nicht. Eine Mieterhöhung braucht eine eigene Erklärung an den Mieter (§ 558a BGB).</p>
      </Form>
    </Dialog>
  )
}
