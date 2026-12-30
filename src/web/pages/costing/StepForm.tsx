import { useState } from 'react'
import { type Influence, influences, type Method, methodFor, methodProblem, methods, reasonFor, suggestInfluence } from '~/core/costing/methods.ts'
import { isSale, isSummed, isUpgrade, moveProblem } from '~/core/costing/stake.ts'
import { today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { Callout, confirm, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextArea } from '../../kit/index.ts'
import { Footer } from './GroupForms.tsx'
import type { GroupData } from './GroupView.tsx'

type Member = GroupData['members'][number]
export type Step = Member['steps'][number]
type Held = { share: number; method: Method }

/** The member as it stands on a day, after the purchases and sales up to then. */
export function memberOn(m: Member, day: string): Member {
  const last = m.steps.findLast((s) => s.day <= day)
  return last ? { ...m, share: last.share, method: last.method, influence: last.influence, reason: last.reason } : m
}

/** What the program will do with the step, in the words of the law. */
function effect(before: Held, after: Held, view: GroupData['shareView']): string {
  const known = before.share > 0
  if (after.share === 0) return 'Das Unternehmen scheidet an diesem Tag aus. Erträge und Aufwendungen zählen bis zum Vortag, das Ergebnis des Verkaufs ist der Preis abzüglich seines Werts im Konzern.'
  if (isUpgrade(known ? before : null, after)) return after.method === 'cost' ? 'Die Anteile stehen ab diesem Tag zu Anschaffungskosten im Konzern.' : `Vermögen und Schulden werden an diesem Tag neu bewertet.${known ? ' Die bisherigen Anteile gehen mit ihrem Wert im Konzern ein, ein Ergebnis entsteht nicht.' : ''}`
  if (after.method !== before.method) return `Der abgegebene Teil ist verkauft, sein Ergebnis steht in der Gewinn- und Verlustrechnung. Der Rest geht mit den Werten des Konzerns weiter, ab jetzt ${after.method === 'cost' ? 'zu Anschaffungskosten' : methods[after.method].toLowerCase()}.`
  if (after.method === 'full') return view === 'capital' ? 'Die Beherrschung bleibt. Der Unterschied zwischen Preis und Anteil am Eigenkapital geht ohne Wirkung auf das Ergebnis ins Eigenkapital des Konzerns.' : after.share > before.share ? 'Die Beherrschung bleibt. Was über dem übernommenen Teil des Eigenkapitals bezahlt ist, wird ein weiterer Firmenwert.' : 'Die Beherrschung bleibt. Der Unterschied zwischen Preis und abgegebenem Wert ist Ergebnis des Jahres.'
  return after.share > before.share ? 'Die neuen Anteile stehen mit eigenem Firmenwert neben den bisherigen.' : 'Der Unterschied zwischen Preis und abgegebenem Wert ist Ergebnis des Jahres.'
}

/** Shares bought or sold after the first purchase, or a change of influence. */
export function StepForm({ group, member: first, step, onClose }: { group: GroupData; member: Member; step: Step | null; onClose: () => void }) {
  const [form, setForm] = useState(() => ({
    clientId: first.clientId, day: (step?.day ?? today()) as string | null, share: (step?.share ?? null) as number | null, price: (step?.price ?? null) as number | null, influence: (step?.influence ?? null) as Influence | null, method: (step?.method ?? 'cost') as Method, reason: step?.reason ?? '',
    equity: (step?.equity ?? null) as number | null, paid: (step?.paid || null) as number | null, reserves: (step?.reserves || null) as number | null, reserveYears: (step?.reserveYears ?? 10) as number | null, goodwillYears: (step?.goodwillYears ?? 10) as number | null, rate: (step?.rate ?? null) as number | null,
  }))
  const [chosen, setChosen] = useState(step !== null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const setShare = (share: number | null) => {
    const influence = share === null ? form.influence : suggestInfluence(share)
    set({ share, ...(!chosen && influence && { influence, method: methodFor(influence) }) })
  }
  const save = api.costing.saveStep.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.costing.removeStep.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const member = group.members.find((m) => m.clientId === form.clientId)!
  const before: Held = member.steps.findLast((s) => s.id !== step?.id && s.day < (form.day ?? '')) ?? member
  const gone = form.share === 0
  const after: Held = { share: form.share ?? 0, method: gone ? 'cost' : form.method }
  const entered = form.share !== null && form.influence !== null
  const problem = !entered ? null : (moveProblem(before, after) ?? (gone ? null : methodProblem({ ...after, influence: form.influence, reason: '' })))
  const question = entered && !gone ? reasonFor({ ...after, influence: form.influence, reason: '' }) : null
  const sale = isSale(before.share ? before : null, after) || gone
  const summed = isSummed(before.method) || isSummed(after.method)
  const valued = !gone && after.method !== 'cost' && !sale
  const ready = Boolean(entered && form.day && form.price !== null && !(entered && moveProblem(before, after)) && (!question || form.reason.trim()))
  const submit = () => ready && save.mutate({
    groupId: group.id, clientId: form.clientId, id: step?.id, day: form.day!, share: form.share!, price: form.price!, influence: form.influence!, method: form.method, reason: question ? form.reason : '', equity: form.equity, paid: form.paid ?? 0,
    reserves: valued ? (form.reserves ?? 0) : 0, reserveYears: form.reserveYears ?? 10, goodwillYears: form.goodwillYears ?? 10, rate: form.rate,
  })
  return (
    <Dialog
      open size="lg" title={step ? `${member.name}: Kauf oder Verkauf ändern` : 'Kauf oder Verkauf von Anteilen'} hint="Auch ein Wechsel des Einflusses ohne Preis" onClose={onClose}
      footer={<Footer form="step" busy={save.isPending} ready={ready} onClose={onClose} onRemove={step ? async () => (await confirm({ title: 'Diesen Kauf oder Verkauf löschen?', text: 'Der Konzernabschluss rechnet danach so, als hätte es ihn nicht gegeben.', action: 'Löschen', danger: true })) && remove.mutate({ groupId: group.id, clientId: form.clientId, id: step.id }) : undefined} />}
    >
      <Form id="step" onSubmit={submit}>
        <Fields columns={3}>
          <Field label="Unternehmen"><Select disabled={step !== null} value={form.clientId} onChange={(clientId) => set({ clientId })} options={group.members.map((m) => ({ value: m.clientId, label: m.name }))} /></Field>
          <Field label="Tag"><DateInput value={form.day} onChange={(day) => set({ day })} /></Field>
          <Field label="Anteil danach in Prozent" hint={`Bisher ${before.share.toLocaleString('de-DE')} %, ${before.share ? methods[before.method].toLowerCase() : 'verkauft'}. 0 heißt: alles verkauft.`}><NumberInput value={form.share} onChange={setShare} /></Field>
          {!gone && <Field label="Das Mutterunternehmen danach" hint={chosen ? undefined : 'Vorschlag aus dem Anteil. Bitte prüfen.'}><Select value={form.influence} onChange={(influence) => (setChosen(true), set({ influence, method: methodFor(influence) }))} options={influences} /></Field>}
          {!gone && <Field label="Methode danach"><Select value={form.method} onChange={(method) => (setChosen(true), set({ method }))} options={methods} /></Field>}
          <Field label={sale ? 'Erhaltener Preis' : 'Gezahlter Preis'}><MoneyInput value={form.price} onChange={(price) => set({ price })} /></Field>
        </Fields>
        {problem ? <div className="mt-3"><Callout tone="warn">{problem}</Callout></div> : entered && <p className="mt-3 text-muted max-w-[90ch]">{effect(before, after, group.shareView)}</p>}
        {question && <Field className="mt-3" label={question} hint="Steht im Konzernanhang."><TextArea rows={2} maxLength={400} value={form.reason} onChange={(reason) => set({ reason })} /></Field>}
        <div className="mt-3.5"><Fields columns={3}>
          <Field label="Eigenkapital am Vortag" hint="Ganzes Unternehmen, zu Buchwerten. Leer lassen, wenn seine Bücher hier geführt werden."><MoneyInput value={form.equity} onChange={(equity) => set({ equity })} /></Field>
          {before.method === 'equity' && form.equity !== null && <Field label="Ausschüttung im Jahr bis zu diesem Tag" hint="Ganzes Unternehmen."><MoneyInput value={form.paid} onChange={(paid) => set({ paid })} /></Field>}
          {valued && <Field label="Neu aufgedeckte stille Reserven" hint="Ganzes Unternehmen, ohne schon angesetzte."><MoneyInput value={form.reserves} onChange={(reserves) => set({ reserves })} /></Field>}
          {valued && <Field label="Reserven abschreiben über Jahre"><NumberInput value={form.reserveYears} onChange={(reserveYears) => set({ reserveYears })} /></Field>}
          {valued && <Field label="Firmenwert abschreiben über Jahre"><NumberInput value={form.goodwillYears} onChange={(goodwillYears) => set({ goodwillYears })} /></Field>}
          {summed && member.currency !== 'EUR' && <Field label={`Kurs an diesem Tag, 1 Euro in ${member.currency}`}><NumberInput digits={6} value={form.rate} onChange={(rate) => set({ rate })} /></Field>}
        </Fields></div>
      </Form>
    </Dialog>
  )
}
