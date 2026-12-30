import { useState } from 'react'
import { type Influence, influences, type Method, methodFor, methodProblem, methods, reasonFor, suggestInfluence } from '~/core/costing/methods.ts'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { Button, Callout, confirm, DateInput, Details, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextArea, TextInput } from '../../kit/index.ts'
import { Footer } from '../costing/GroupForms.tsx'
import type { Bodies, BodyRow } from './Group.tsx'
import type { TownScope } from './shared.tsx'

const words = (text: string) => text.replace('das Mutterunternehmen', 'die Kommune').replace('das Tochterunternehmen', 'der Aufgabenträger').replace('des Konzerns', 'der Kommune')
const textFields = [['base', 'Anschrift, Gründungsjahr'], ['purpose', 'Gegenstand und Zweck'], ['aim', 'Ziel und Erfüllung des öffentlichen Zwecks'], ['owners', 'Alle Anteilseigner mit ihren Anteilen'], ['organs', 'Organe und ihre Mitglieder']] as const

/** One body with its share, how it comes into the group accounts, and what the report on holdings says about it. */
export function BodyDialog({ scope: { clientId, year }, data, row, onClose }: { scope: TownScope; data: Bodies; row: BodyRow | null; onClose: () => void }) {
  const member = row?.member ?? null
  const [form, setForm] = useState(() => ({
    bodyId: row?.bodyId ?? null, name: row?.name ?? '', kind: row?.kind ?? 'company' as BodyRow['kind'], via: row?.via ?? null, influence: row?.influence ?? 'control' as Influence, share: (row?.share ?? null) as number | null, price: (row?.price ?? null) as number | null, nominal: row?.nominal ?? null,
    left: Boolean(row?.outside), outside: row?.outside ?? '', texts: row?.texts ?? {} as Record<string, string>,
    method: member?.method ?? (row ? methodFor(row.influence) : 'full') as Method, reason: member?.reason ?? '', acquired: (member?.acquired ?? `${year}-01-01`) as string | null, equity: (member?.equity ?? null) as number | null, reserves: member?.reserves ?? 0, reserveYears: member?.reserveYears ?? 10, goodwillYears: member?.goodwillYears || 10,
    figures: data.figures.filter((f) => f.clientId === row?.bodyId),
  }))
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const share = (value: number | null) => { const influence = suggestInfluence(value ?? 0); set({ share: value, influence, method: methodFor(influence) }) }
  const save = api.public.saveBody.useMutation({ success: 'Aufgabenträger gespeichert', onSuccess: onClose })
  const remove = api.public.removeBody.useMutation({ success: 'Aufgabenträger entfernt', onSuccess: onClose })
  const inside = form.bodyId !== null && !form.left
  const summed = form.method === 'full' || form.method === 'proportional'
  const found = api.public.bodyEquity.use(inside && form.acquired ? { clientId, bodyId: form.bodyId!, day: form.acquired } : false)
  const inclusion = { share: form.share ?? 0, influence: form.influence, method: form.method, reason: form.reason }
  const [problem, asked] = inside ? [methodProblem(inclusion), reasonFor(inclusion)] : [null, null]
  const equity = form.equity ?? found.data?.equity ?? null
  const ready = form.name.trim().length > 1 && form.share !== null && form.share > 0 && (!form.left || form.outside.trim().length > 1) && (!inside || (form.acquired !== null && !problem && (!asked || form.reason.trim() !== '') && (equity !== null || form.method === 'cost')))
  const clients = [...(row?.bodyId ? [{ value: row.bodyId, label: row.name }] : []), ...data.clients.map((c) => ({ value: c.id, label: `${c.number} ${c.name}` }))]
  const ends = data.years.map((y) => `${y}-12-31`).toSorted()
  const figure = (end: string, change: Partial<(typeof form.figures)[number]>) => { const old = form.figures.find((f) => f.year === end) ?? { clientId: form.bodyId!, year: end, equity: 0, result: 0, paid: 0 }; set({ figures: [...form.figures.filter((f) => f.year !== end), { ...old, ...change }] }) }
  const send = () => save.mutate({
    clientId, id: row?.id, bodyId: form.bodyId, name: form.name, kind: form.kind, via: form.via, influence: form.influence, share: form.share!, price: form.price ?? 0, nominal: form.nominal, outside: form.left ? form.outside : null, texts: form.texts,
    member: inside ? { method: form.method, reason: asked ? form.reason : '', acquired: form.acquired!, equity: equity ?? 0, reserves: summed || form.method === 'equity' ? form.reserves : 0, reserveYears: form.reserveYears, goodwillYears: form.goodwillYears, figures: form.method === 'equity' ? form.figures.map(({ clientId: _, ...f }) => f) : [] } : null,
  })
  const submit = async () => { if (!row?.bodyId || form.bodyId === row.bodyId || await confirm({ title: 'Anderen Mandanten verwenden?', text: `Verknüpfte Konten, Anpassungen, Käufe und Verkäufe gehören zu den Büchern von ${row.name} und gehen verloren.`, action: 'Verwenden', danger: true })) send() }
  const drop = async () => { if (await confirm({ title: `${row!.name} entfernen?`, text: 'Verknüpfte Konten, Anpassungen und die Angaben zum Beteiligungsbericht gehen verloren. Der Mandant und seine Buchführung bleiben.', action: 'Entfernen', danger: true })) remove.mutate({ clientId, id: row!.id }) }
  return (
    <Dialog open size="lg" title={row ? row.name : 'Aufgabenträger anlegen'} onClose={onClose} footer={<Footer form="body" busy={save.isPending} ready={ready} onClose={onClose} onRemove={row ? () => void drop() : undefined} />}>
      <Form id="body" className="flex flex-col gap-5" onSubmit={() => void submit()}>
        <Fields>
          <Field label="Bücher bei der Kanzlei" hint={form.bodyId === null ? 'Ohne Mandanten steht der Träger nur im Beteiligungsbericht, seine Zahlen tragen Sie ein.' : undefined}><Select value={form.bodyId} empty="Keine" onChange={(v) => { const bodyId = Number(v) || null; set({ bodyId, name: form.name || (data.clients.find((c) => c.id === bodyId)?.name ?? '') }) }} options={clients} /></Field>
          <Field label="Name"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Rechtsform"><Select value={form.kind} onChange={(kind) => set({ kind })} options={data.kinds} /></Field>
          <Field label="Gehalten von"><Select value={form.via} empty="Der Kommune selbst" onChange={(v) => set({ via: Number(v) || null })} options={data.bodies.filter((x) => x.id !== row?.id).map((x) => ({ value: x.id, label: x.name }))} /></Field>
          <Field label="Anteil in Prozent" hint={form.via ? 'Anteil des Trägers darüber. Den Anteil der Kommune rechnet das Programm aus.' : undefined}><NumberInput value={form.share} onChange={share} min={0} max={100} /></Field>
          <Field label="Einfluss der Kommune"><Select value={form.influence} onChange={(influence) => set({ influence, method: methodFor(influence) })} options={Object.fromEntries(Object.entries(influences).map(([key, text]) => [key, text.replace('das Unternehmen', 'den Träger').replace('führt es', 'führt ihn')])) as Record<Influence, string>} /></Field>
          <Field label="Anschaffungskosten der Anteile" hint="So, wie sie beim Halter gebucht sind."><MoneyInput value={form.price} onChange={(price) => set({ price })} /></Field>
          <Field label="Stammkapital" hint="Für den Beteiligungsbericht."><MoneyInput value={form.nominal} onChange={(nominal) => set({ nominal })} /></Field>
        </Fields>
        {form.bodyId !== null && (
          <Fields>
            <Field label="Im Gesamtabschluss"><Select value={form.left ? 'out' : form.method} onChange={(v) => (v === 'out' ? set({ left: true }) : set({ left: false, method: v as Method }))} options={{ ...methods, out: 'Nicht einbeziehen' }} /></Field>
            {inside && <Field label="Erste Einbeziehung am" hint="Meist der Tag der ersten Gesamtbilanz."><DateInput value={form.acquired} onChange={(acquired) => set({ acquired })} /></Field>}
          </Fields>
        )}
        {form.left && <Field label="Warum bleibt er draußen?" hint={`Steht so im Gesamtanhang.${member ? ' Bisherige Angaben und Anpassungen bleiben gespeichert.' : ''}`}><TextInput value={form.outside} onChange={(outside) => set({ outside })} placeholder="zum Beispiel: von untergeordneter Bedeutung" /></Field>}
        {inside && problem && <Callout tone="bad">{words(problem)}</Callout>}
        {inside && asked && <Field label={words(asked)}><TextArea rows={2} value={form.reason} onChange={(reason) => set({ reason })} /></Field>}
        {inside && form.method !== 'cost' && (
          <Fields>
            <Field label={`Eigenkapital vor dem ${formatDate(form.acquired ?? '')}`} hint={found.data?.equity != null ? <>Die Bücher zeigen mit den Anpassungen dieses Tages <Button size="sm" look="quiet" onClick={() => set({ equity: found.data!.equity })}>{(found.data.equity / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €</Button></> : 'Ganzes Eigenkapital des Trägers, nicht nur der Anteil der Kommune.'}><MoneyInput value={equity} onChange={(v) => set({ equity: v })} /></Field>
            <Field label="Stille Reserven" hint="Was sein Vermögen an diesem Tag mehr wert war."><MoneyInput value={form.reserves} onChange={(v) => set({ reserves: v ?? 0 })} /></Field>
            {form.reserves > 0 && <Field label="Reserven abschreiben über Jahre"><NumberInput value={form.reserveYears} onChange={(v) => set({ reserveYears: v ?? 10 })} /></Field>}
            {data.rule.goodwill ? <Field label="Firmenwert abschreiben über Jahre"><NumberInput value={form.goodwillYears} onChange={(v) => set({ goodwillYears: v ?? 10 })} /></Field> : <p className="text-sm text-muted self-center">Einen Firmenwert schreibt Ihr Land nicht planmäßig ab.</p>}
          </Fields>
        )}
        {inside && form.method === 'equity' && (
          <Details label="Eigenkapital und Ergebnis je Jahr" open={form.figures.length > 0}>
            <p className="text-sm text-muted mb-3">Nur nötig, wenn die Bücher nicht hier geführt werden.</p>
            {ends.filter((end) => end >= (form.acquired ?? '')).map((end) => { const f = form.figures.find((x) => x.year === end); return <Fields key={end} columns={3}><Field label={`Eigenkapital ${formatDate(end)}`}><MoneyInput value={f?.equity ?? null} onChange={(v) => figure(end, { equity: v ?? 0 })} /></Field><Field label="Jahresergebnis"><MoneyInput value={f?.result ?? null} onChange={(v) => figure(end, { result: v ?? 0 })} /></Field><Field label="Ausgeschüttet"><MoneyInput value={f?.paid ?? null} min={0} onChange={(v) => figure(end, { paid: v ?? 0 })} /></Field></Fields> })}
          </Details>
        )}
        <Details label="Texte für den Beteiligungsbericht">
          <Fields columns={1}>{textFields.map(([key, label]) => <Field key={key} label={label}><TextArea rows={key === 'base' ? 1 : 2} value={form.texts[key] ?? ''} onChange={(v) => set({ texts: { ...form.texts, [key]: v } })} /></Field>)}</Fields>
        </Details>
      </Form>
    </Dialog>
  )
}
