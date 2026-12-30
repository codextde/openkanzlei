import { Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { type ArrestOffice, arrestOffices } from '~/core/public/arrest.ts'
import { formatReference } from '~/core/public/reference.ts'
import { api } from '../../api.ts'
import { Button, Callout, DateInput, Field, Fields, MoneyInput, Select, TextArea, TextInput } from '../../kit/index.ts'
import type { Arrest, ArrestAct, ArrestStep } from './Arrests.tsx'
import { AddressFields, FormDialog, noAddress, PersonInput, type PersonValue, type TownScope } from './shared.tsx'

const line = { text: '', due: null as string | null, amount: null as number | null }
export function OrderArrestDialog({ scope: { clientId, day, info }, onClose }: { scope: TownScope; onClose: () => void }) {
  const [person, setPerson] = useState<PersonValue>({ partnerId: null, person: null })
  const { data: terms } = api.public.arrestTerms.use({ clientId, partnerId: person.partnerId })
  const [form, setForm] = useState({ by: undefined as ArrestOffice | undefined, reference: '', lines: [line], deposit: null as number | null, reason: '', court: { ...noAddress, name: 'Amtsgericht ' } })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const order = api.public.orderArrest.useMutation({ success: (r) => `Arrest ${r.nr} geschrieben`, onSuccess: onClose })
  const by = form.by ?? terms?.by[0] ?? 'office'
  const known = terms?.claims.find((c) => c.reference === form.reference)
  const claims = known?.claims ?? form.lines.flatMap((l) => (l.text.trim() && l.amount ? [{ ...l, amount: l.amount }] : []))
  const total = sum(claims.map((c) => c.amount))
  const change = (k: number, c: Partial<typeof line>) => set({ lines: form.lines.map((l, n) => (n === k ? { ...l, ...c } : l)) })
  return (
    <FormDialog
      size="lg" title="Arrest" hint="Sichert eine Forderung, bevor Sie sie vollstrecken können" action={by === 'court' ? 'Antrag schreiben' : 'Anordnung schreiben'} busy={order.isPending} onClose={onClose}
      disabled={!terms || (!person.partnerId && !person.person?.name) || !total || !form.deposit || form.reason.trim().length < 20 || (by === 'court' && !form.court.city)}
      onSubmit={() => order.mutate({ clientId, ...person, reference: known?.reference ?? null, date: day, by, court: by === 'court' ? form.court : null, claims, deposit: form.deposit!, reason: form.reason })}
    >
      <PersonInput value={person} onChange={(value) => { setPerson(value); set({ reference: '' }) }} />
      {terms && terms.by.length > 1 && <Field label="Wer ordnet an"><Select value={by} onChange={(v) => set({ by: v })} options={Object.fromEntries(terms.by.map((x) => [x, arrestOffices[x]])) as Record<ArrestOffice, string>} /></Field>}
      {terms && terms.by.length === 1 && by === 'court' && <Callout>In {info.stateName} ordnet das Amtsgericht den Arrest auf Ihren Antrag an. Zustellen und vollziehen müssen Sie ihn selbst.</Callout>}
      {by === 'court' && <AddressFields label="Amtsgericht am Ort der Sache" value={form.court} onChange={(court) => set({ court })} />}
      {Boolean(terms?.claims.length) && <Field label="Forderung" hint="Sie muss noch nicht fällig sein."><Select value={form.reference} onChange={(reference) => set({ reference })} empty="Noch nicht festgesetzt" options={terms!.claims.map((c) => ({ value: c.reference, label: `${formatReference(c.reference)}, ${c.claims[0]!.text}, ${formatEuro(sum(c.claims.map((x) => x.amount)))}` }))} /></Field>}
      {!known && form.lines.map((l, k) => (
        <Fields key={k} columns={3}>
          <Field label="Forderung"><TextInput value={l.text} onChange={(text) => change(k, { text })} placeholder="Gewerbesteuer 2026, geschätzt" /></Field>
          <Field label="Fällig am" hint={k ? undefined : 'Falls schon bekannt'}><DateInput value={l.due} onChange={(due) => change(k, { due })} /></Field>
          <Field label="Betrag"><MoneyInput value={l.amount} onChange={(amount) => change(k, { amount })} /></Field>
        </Fields>
      ))}
      {!known && <div><Button size="sm" icon={Plus} onClick={() => set({ lines: [...form.lines, line] })}>Weitere Forderung</Button></div>}
      <Field label="Hinterlegungssumme" hint={total ? `Forderungen ${formatEuro(total)}, dazu Zinsen, Zuschläge und Kosten. Wer sie hinterlegt, wendet den Arrest ab.` : 'Wer sie hinterlegt, wendet den Arrest ab.'}><MoneyInput value={form.deposit} onChange={(deposit) => set({ deposit })} /></Field>
      <Field label="Warum die Vollstreckung sonst scheitert" hint="Tatsachen, keine Vermutungen: Vermögen wird verschoben, der Betrieb zieht ins Ausland. Schlechte Zahlungsmoral genügt nicht."><TextArea rows={4} value={form.reason} onChange={(reason) => set({ reason })} /></Field>
      {by === 'office' && <Callout>Unterschreiben Sie die Anordnung mit der Hand und lassen Sie sie förmlich zustellen. In elektronischer Form ist sie unwirksam.</Callout>}
    </FormDialog>
  )
}

const kinds = { bank: 'Guthaben bei einer Bank', wage: 'Arbeitseinkommen beim Arbeitgeber', other: 'Eine andere Forderung', goods: 'Bewegliche Sachen durch den Außendienst', land: 'Grundstück mit einer Arresthypothek' }
const holders = { bank: 'Bank', wage: 'Arbeitgeber', other: 'Wer zahlen soll', goods: 'Wer geht hin?', land: 'Grundbuchamt' }
function ActDialog({ clientId, day, arrest: a, onClose }: { clientId: number; day: string; arrest: Arrest; onClose: () => void }) {
  const [form, setForm] = useState({ kind: 'bank' as keyof typeof kinds, date: day as string | null, holder: noAddress, subject: '', fee: undefined as number | null | undefined })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const act = api.public.actArrest.useMutation({ success: 'Schreiben liegt bereit', onSuccess: onClose })
  const { kind, holder } = form
  const fee = form.fee === undefined ? (kind === 'land' ? a.fees.land : a.fees.claim) : form.fee
  return (
    <FormDialog title={`Arrest ${a.nr} vollziehen`} hint={`${a.name}, bis ${formatEuro(a.deposit)}`} action="Schreiben" busy={act.isPending} onClose={onClose}
      disabled={!form.date || !holder.name || (kind !== 'goods' && !holder.city) || ((kind === 'other' || kind === 'land') && form.subject.trim().length < 5)} onSubmit={() => act.mutate({ clientId, id: a.id, kind, date: form.date!, holder, subject: form.subject, fee: fee ?? 0 })}>
      {a.actBy && <Callout tone={a.actBy < day ? 'warn' : 'accent'}>Vollziehen lässt sich der Arrest bis zum {formatDate(a.actBy)}.{!a.servedOn && ' Danach stellen Sie die Anordnung innerhalb einer Woche zu, sonst wirkt die Pfändung nicht.'}</Callout>}
      <Fields><Field label="Gesichert wird"><Select value={kind} onChange={(v) => set({ kind: v })} options={kinds} /></Field><Field label="Am"><DateInput max={day} value={form.date} onChange={(date) => set({ date })} /></Field></Fields>
      {kind === 'goods' ? <Field label={holders.goods}><TextInput value={holder.name} onChange={(name) => set({ holder: { ...holder, name } })} /></Field> : <AddressFields label={holders[kind]} value={holder} onChange={(v) => set({ holder: v })} />}
      <Field label={kind === 'bank' ? 'IBAN' : kind === 'wage' ? 'Personalnummer' : kind === 'land' ? 'Grundbuch, Blatt, Flur und Flurstück' : kind === 'goods' ? 'Hinweise' : 'Anspruch'} hint={kind === 'bank' ? 'Leer: alle Konten bei dieser Bank' : undefined}><TextArea rows={2} value={form.subject} onChange={(subject) => set({ subject })} /></Field>
      <Field label="Gebühr"><MoneyInput value={fee} onChange={(v) => set({ fee: v })} /></Field>
      <Callout>{kind === 'land' ? 'Der Antrag beim Grundbuchamt zählt als Vollziehung. Er muss dort rechtzeitig eingehen.' : 'Die Pfändung sichert nur. Einziehen oder versteigern dürfen Sie erst, wenn die Forderung vollstreckbar ist.'}</Callout>
    </FormDialog>
  )
}

export function ArrestDialog({ scope, step, arrest: a, act, onClose }: { scope: TownScope; step: ArrestStep; arrest: Arrest; act?: ArrestAct; onClose: () => void }) {
  const { clientId, day } = scope
  const { id } = a
  const [date, setDate] = useState<string | null>(day)
  const [text, setText] = useState('')
  const [signed, setSigned] = useState<string | null>(null)
  const [granted, setGranted] = useState<'yes' | 'no'>('yes')
  const [deposit, setDeposit] = useState<number | null>(a.deposit)
  const [reference, setReference] = useState(a.reference ?? '')
  const { data: cases } = api.public.enforcementCases.use(step === 'collect' && { clientId, date: day })
  const done = { onSuccess: onClose }
  const serve = api.public.serveArrest.useMutation({ success: 'Zustellung eingetragen', ...done })
  const answer = api.public.answerArrest.useMutation({ success: 'Entscheidung eingetragen', ...done })
  const collect = api.public.collectArrest.useMutation({ success: (r) => (r.count ? `${r.count === 1 ? 'Eine Einziehungsverfügung' : `${r.count} Einziehungsverfügungen`} geschrieben` : 'Der Arrest geht in die Vollstreckung über'), ...done })
  const [result, setResult] = useState<'passed' | 'lifted'>('passed')
  const end = api.public.endArrestAct.useMutation({ success: 'Eingetragen', ...done })
  const lift = api.public.liftArrest.useMutation({ success: 'Aufgehoben, die Schreiben liegen bereit', ...done })
  if (step === 'act') return <ActDialog clientId={clientId} day={day} arrest={a} onClose={onClose} />
  if (step === 'serve') return (
    <FormDialog size="sm" title={act ? 'Zustellung der Pfändung' : 'Zustellung der Anordnung'} hint={act?.holder.name ?? a.name} action="Eintragen" busy={serve.isPending} disabled={!date} onClose={onClose} onSubmit={() => serve.mutate({ clientId, id, act: act?.id ?? null, date: date! })}>
      <Field label="Zugestellt am" hint={act ? 'Ab dann wirkt die Pfändung. Dieser Tag bestimmt ihren Rang.' : 'Tag auf der Zustellungsurkunde'}><DateInput value={date} onChange={setDate} /></Field>
    </FormDialog>
  )
  if (step === 'end' && act) return (
    <FormDialog size="sm" title={act.kind === 'land' ? 'Arresthypothek beenden' : 'Pfändung der Sachen beenden'} hint={a.name} action="Eintragen" busy={end.isPending} disabled={!date} onClose={onClose} onSubmit={() => end.mutate({ clientId, id: act.id, date: date!, result })}>
      <Field label="Was ist geschehen?"><Select value={result} onChange={setResult} options={{ passed: act.kind === 'land' ? 'Jetzt eine Zwangshypothek' : 'Im Fall als gepfändet erfasst', lifted: `Nicht mehr nötig, Schreiben an ${act.holder.name}` }} /></Field>
      <Field label="Am"><DateInput min={a.endedOn ?? undefined} max={day} value={date} onChange={setDate} /></Field>
    </FormDialog>
  )
  if (step === 'answer') return (
    <FormDialog title="Entscheidung des Gerichts" hint={a.court?.name} action="Eintragen" busy={answer.isPending} disabled={!date || !signed || (granted === 'no' && text.trim().length < 3)} onClose={onClose} onSubmit={() => answer.mutate({ clientId, id, granted: granted === 'yes', signedOn: signed!, receivedOn: date!, deposit: deposit ?? 0, note: text })}>
      <Field label="Ergebnis"><Select value={granted} onChange={setGranted} options={{ yes: 'Arrest angeordnet', no: 'Antrag abgelehnt' }} /></Field>
      <Fields><Field label="Entschieden am"><DateInput min={a.date} value={signed} onChange={setSigned} /></Field><Field label="Bei uns eingegangen am"><DateInput min={a.date} value={date} onChange={setDate} /></Field></Fields>
      {granted === 'yes' ? <Field label="Hinterlegungssumme laut Gericht"><MoneyInput value={deposit} onChange={setDeposit} /></Field> : <Field label="Grund"><TextInput value={text} onChange={setText} /></Field>}
    </FormDialog>
  )
  if (step === 'collect') {
    const mine = cases?.filter((c) => c.partnerId === a.partnerId && c.sums.total > 0) ?? []
    return (
      <FormDialog title="Forderung ist vollstreckbar" hint={a.name} action="Übergehen" busy={collect.isPending} disabled={!mine.some((c) => c.reference === reference)} onClose={onClose} onSubmit={() => collect.mutate({ clientId, id, reference, date: day })}>
        {cases && !mine.length ? <Callout tone="warn" title="Noch nicht vollstreckbar">Setzen Sie die Forderung fest, mahnen Sie sie und geben Sie sie unter Mahnung an die Vollstreckung. Danach geht es hier weiter.</Callout> : <Field label="Kassenzeichen in der Vollstreckung"><Select value={mine.some((c) => c.reference === reference) ? reference : ''} onChange={setReference} empty="Bitte wählen" options={mine.map((c) => ({ value: c.reference, label: `${formatReference(c.reference)}, ${formatEuro(c.sums.total)} offen` }))} /></Field>}
        <Callout>{a.acts.some((x) => !x.endedOn && x.kind !== 'land' && x.kind !== 'goods') && 'Jede gepfändete Forderung wird jetzt eingezogen und behält ihren Rang. '}{a.acts.some((x) => x.kind === 'land' && !x.endedOn) && 'Die Arresthypothek lassen Sie beim Grundbuchamt in eine Sicherungshypothek umschreiben. '}{a.acts.some((x) => x.kind === 'goods' && !x.endedOn) && 'Für gepfändete Sachen beauftragen Sie den Außendienst neu.'}</Callout>
      </FormDialog>
    )
  }
  return (
    <FormDialog size="sm" title={a.signedOn ? `Arrest ${a.nr} aufheben` : 'Antrag zurücknehmen'} hint={a.name} action={a.signedOn ? 'Aufheben' : 'Zurücknehmen'} busy={lift.isPending} disabled={!date || text.trim().length < 3} onClose={onClose} onSubmit={() => lift.mutate({ clientId, id, date: date!, reason: text })}>
      <Field label="Am"><DateInput min={a.date} value={date} onChange={setDate} /></Field>
      <Field label="Grund" hint="Zum Beispiel: Die Person hat die Summe hinterlegt. Alle Pfändungen aus dem Arrest enden, Bank und Grundbuchamt bekommen ein Schreiben."><TextInput value={text} onChange={setText} /></Field>
    </FormDialog>
  )
}
