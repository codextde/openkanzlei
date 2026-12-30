import { useState } from 'react'
import { type Influence, influences, type Method, methodFor, methodProblem, methods, reasonFor, suggestInfluence } from '~/core/costing/methods.ts'
import { today } from '~/core/dates.ts'
import { formatEuro, round } from '~/core/money.ts'
import { api } from '../../api.ts'
import { Callout, confirm, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextArea, TextInput } from '../../kit/index.ts'
import { Footer } from './GroupForms.tsx'
import type { GroupData } from './GroupView.tsx'

type Money = number | null
const blank = { equity: null as Money, result: null as Money, paid: null as Money }

/** A company the parent holds shares in: share and influence decide how it comes into the group accounts. */
export function MemberForm({ group, member, onClose }: { group: GroupData; member: GroupData['members'][number] | null; onClose: () => void }) {
  const clients = api.clients.list.use()
  const [form, setForm] = useState(() => ({
    clientId: member?.clientId ?? null as number | null, share: (member?.share ?? 100) as number | null, influence: (member ? member.influence : 'control') as Influence | null, method: (member?.method ?? 'full') as Method, reason: member?.reason ?? '',
    acquired: (member?.acquired ?? today()) as string | null, price: (member?.price ?? null) as Money, equity: (member?.equity ?? null) as Money, reserves: (member?.reserves ?? 0) as Money,
    reserveYears: (member?.reserveYears ?? 10) as number | null, goodwillYears: (member?.goodwillYears ?? 10) as number | null, currency: member?.currency ?? 'EUR', equityRate: (member?.equityRate ?? 1) as number | null,
  }))
  const [chosen, setChosen] = useState(member !== null)
  const [rates, setRates] = useState(() => group.years.map((y) => ({ year: y.end, name: y.name, ...(group.rates.find((r) => r.memberId === member?.id && r.year === y.end) ?? { closing: null as number | null, average: null as number | null }) })))
  const [figures, setFigures] = useState(() => group.years.map((y) => ({ ...blank, ...group.figures.find((f) => f.memberId === member?.id && f.year === y.end), year: y.end, name: y.name })))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  // Until somebody says otherwise, the influence follows the share.
  const setShare = (share: number | null) => {
    const influence = share ? suggestInfluence(share) : form.influence
    set({ share, ...(!chosen && influence && { influence, method: methodFor(influence) }) })
  }
  const save = api.costing.saveMember.useMutation({ success: 'Unternehmen gespeichert', onSuccess: onClose })
  const remove = api.costing.removeMember.useMutation({ success: 'Unternehmen entfernt', onSuccess: onClose })
  const summed = form.method === 'full' || form.method === 'proportional'
  const atCost = form.method === 'cost'
  // A later step may bring the company into the sums, then its books and their currency count.
  const later = member?.steps.some((s) => s.share > 0 && (s.method === 'full' || s.method === 'proportional')) ?? false
  const foreign = (summed || later) && form.currency !== 'EUR'
  const taken = new Set([group.parentId, ...group.members.map((m) => m.clientId)])
  const reserves = form.reserves ?? 0
  const bought = round((((form.equity ?? 0) + reserves - round((reserves * group.taxRate) / 100)) * (form.share ?? 0)) / 100)
  const goodwill = (form.price ?? 0) - bought
  const inclusion = { share: form.share ?? 0, influence: form.influence, method: form.method, reason: form.reason }
  const [problem, question] = [methodProblem(inclusion), reasonFor(inclusion)]
  const ready = Boolean(form.clientId && form.share && form.influence && form.acquired && form.price !== null && (atCost || form.equity !== null) && (!question || form.reason.trim()))
  const submit = () => ready && save.mutate({
    groupId: group.id, clientId: form.clientId!, share: form.share!, influence: form.influence!, method: form.method, reason: question ? form.reason : '', acquired: form.acquired!, price: form.price!, equity: form.equity ?? 0, reserves, reserveYears: form.reserveYears ?? 10, goodwillYears: form.goodwillYears ?? 10,
    currency: form.currency.toUpperCase(), equityRate: form.equityRate || 1,
    rates: foreign ? rates.flatMap((r) => (r.closing && r.average ? [{ year: r.year, closing: r.closing, average: r.average }] : [])) : [],
    figures: figures.flatMap((f) => (f.equity !== null && f.result !== null ? [{ year: f.year, equity: f.equity, result: f.result, paid: f.paid ?? 0 }] : [])),
  })
  return (
    <Dialog
      open size="lg" title={member?.name ?? 'Unternehmen eintragen'} onClose={onClose}
      footer={<Footer form="member" busy={save.isPending} ready={ready} onClose={onClose} onRemove={member ? async () => (await confirm({ title: `${member.name} aus dem Konzern nehmen?`, text: 'Verknüpfungen und Bestände mit diesem Unternehmen werden gelöscht.', action: 'Entfernen', danger: true })) && remove.mutate({ groupId: group.id, clientId: member.clientId }) : undefined} />}
    >
      <Form id="member" onSubmit={submit}>
        <Fields columns={3}>
          <Field label="Mandant"><Select disabled={Boolean(member)} value={form.clientId} onChange={(clientId) => set({ clientId })} options={(clients.data ?? []).filter((c) => c.id === member?.clientId || (!taken.has(c.id) && c.legalForm !== 'privat')).map((c) => ({ value: c.id, label: `${c.number} ${c.name}` }))} /></Field>
          <Field label="Anteil in Prozent"><NumberInput value={form.share} onChange={setShare} /></Field>
          <Field label="Erworben am"><DateInput value={form.acquired} onChange={(acquired) => set({ acquired })} /></Field>
          <Field label="Das Mutterunternehmen" hint={chosen ? undefined : 'Vorschlag aus dem Anteil. Bitte prüfen.'}><Select value={form.influence} onChange={(influence) => (setChosen(true), set({ influence, method: methodFor(influence) }))} options={influences} /></Field>
          <Field label="Methode"><Select value={form.method} onChange={(method) => (setChosen(true), set({ method }))} options={methods} /></Field>
        </Fields>
        {problem && <div className="mt-3"><Callout tone="warn">{problem}</Callout></div>}
        {question && <Field className="mt-3" label={question} hint="Steht im Konzernanhang."><TextArea rows={2} maxLength={400} value={form.reason} onChange={(reason) => set({ reason })} /></Field>}
        <div className="mt-3.5"><Fields columns={3}>
          <Field label="Anschaffungskosten der Anteile"><MoneyInput value={form.price} onChange={(price) => set({ price })} /></Field>
          {!atCost && <Field label="Eigenkapital an diesem Tag" hint="Zu Buchwerten, ganzes Unternehmen."><MoneyInput value={form.equity} onChange={(equity) => set({ equity })} /></Field>}
          {!atCost && <Field label="Stille Reserven im Anlagevermögen" hint="Ganzes Unternehmen."><MoneyInput value={form.reserves} onChange={(v) => set({ reserves: v })} /></Field>}
          {!atCost && <Field label="Reserven abschreiben über Jahre"><NumberInput value={form.reserveYears} onChange={(reserveYears) => set({ reserveYears })} /></Field>}
          {!atCost && <Field label="Firmenwert abschreiben über Jahre" hint="Zehn Jahre, wenn sich die Dauer nicht schätzen lässt (§ 253 Abs. 3 HGB)."><NumberInput value={form.goodwillYears} onChange={(goodwillYears) => set({ goodwillYears })} /></Field>}
          {(summed || later) && <Field label="Währung der Bücher"><TextInput maxLength={3} value={form.currency} onChange={(currency) => set({ currency: currency.toUpperCase() })} /></Field>}
        </Fields></div>
        {ready && !atCost && <p className="mt-4 text-muted">Erworbenes Eigenkapital {formatEuro(bought)}. {goodwill >= 0 ? 'Geschäfts- oder Firmenwert' : 'Passiver Unterschiedsbetrag'} {formatEuro(Math.abs(goodwill))}.</p>}
        {(!summed || member?.steps.some((s) => s.share > 0 && s.method !== 'full' && s.method !== 'proportional')) && (
          <div className="mt-5">
            <div className="font-medium">Zahlen des Unternehmens in Euro</div>
            <p className="text-muted mb-3">{atCost ? 'Eigenkapital und Ergebnis stehen im Konzernanhang (§ 313 Abs. 2 Nr. 4 HGB).' : 'Aus dem letzten Jahresabschluss, für das ganze Unternehmen. Im Jahr des Erwerbs oder des Wechsels zu at equity das Ergebnis seit diesem Tag.'} Leer lassen, wenn seine Bücher hier geführt werden.</p>
            <Fields columns={3}>
              {figures.flatMap((f, i) => ([['equity', 'Eigenkapital'], ['result', 'Ergebnis'], ['paid', 'Ausschüttung']] as const).map(([key, label]) => (
                <Field key={`${key}${f.year}`} label={`${label} ${f.name}`}><MoneyInput value={f[key]} onChange={(value) => setFigures(figures.map((x, k) => (k === i ? { ...x, [key]: value } : x)))} /></Field>
              )))}
            </Fields>
          </div>
        )}
        {foreign && (
          <div className="mt-5">
            <div className="font-medium">Kurse, 1 Euro in {form.currency}</div>
            <p className="text-muted mb-3">Bilanz zum Stichtagskurs, Ergebnis zum Durchschnittskurs, Eigenkapital zum Kurs am Tag des Erwerbs (§ 308a HGB).</p>
            <Fields columns={3}>
              <Field label="Eigenkapital, Erwerbstag"><NumberInput digits={6} value={form.equityRate} onChange={(equityRate) => set({ equityRate })} /></Field>
              {rates.flatMap((r, i) => [
                <Field key={`c${r.year}`} label={`Stichtag ${r.name}`}><NumberInput digits={6} value={r.closing} onChange={(closing) => setRates(rates.map((x, k) => (k === i ? { ...x, closing } : x)))} /></Field>,
                <Field key={`a${r.year}`} label={`Durchschnitt ${r.name}`}><NumberInput digits={6} value={r.average} onChange={(average) => setRates(rates.map((x, k) => (k === i ? { ...x, average } : x)))} /></Field>,
              ])}
            </Fields>
          </div>
        )}
      </Form>
    </Dialog>
  )
}
