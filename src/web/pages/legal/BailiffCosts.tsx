import { X } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { bailiffBill, type BailiffCase, bailiffCases, bailiffFeeRules, type BailiffItem, type BailiffWork, expectedItems, scheduleSince, travelSteps } from '~/core/legal/bailiffCosts.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type ApiError } from '../../api.ts'
import { Button, Callout, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, Switch, TextInput } from '../../kit/index.ts'
import type { Enforcement } from './EnforcementForm.tsx'

type BailiffOrder = Enforcement & { input: Extract<Enforcement['input'], { kind: 'bailiff' }> }
export const isBailiff = (e: Enforcement): e is BailiffOrder => e.input.kind === 'bailiff'
const ruleOf = (no: number | null) => bailiffFeeRules.find((r) => r.no === no)
/** Whether a fee may stand beside the ones chosen: not twice, and not beside the one it replaces. */
const fits = (no: number, items: BailiffItem[]) => !items.some((i) => i.no === no || ruleOf(i.no)!.instead === no || ruleOf(no)!.instead === i.no)

/** Works out what the bailiff may charge and books the bill that came. */
export function BailiffBillDialog({ claimId, order, onClose }: { claimId: number; order?: BailiffOrder; onClose: () => void }) {
  const [kind, setKind] = useState<BailiffCase>('seizure')
  const [failed, setFailed] = useState(order?.booked.some((b) => b.step === 'disclosure') ?? false)
  const [work, setWork] = useState<BailiffWork>({ items: order ? expectedItems(order.input, failed) : [...bailiffCases.seizure.items], hours: 0, distance: 1, double: false, other: 0 })
  const [form, setForm] = useState({ date: today() as string | null, number: '', amount: null as number | null, paid: false, party: '' })
  const [error, setError] = useState<ApiError | null>(null)
  const change = (values: Partial<BailiffWork>) => setWork({ ...work, ...values })
  const set = (values: Partial<typeof form>) => setForm({ ...form, ...values })
  const count = (no: number, n: number) => change({ items: work.items.map((i) => (i.no === no ? { no, count: n } : i)) })
  const bill = bailiffBill(work)
  const more = form.amount !== null && bill.total ? form.amount - bill.total : 0
  const book = api.legal.bookBailiffBill.useMutation({ success: 'Auf das Forderungskonto gebucht', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const amount = form.amount ?? bill.total
  return (
    <Dialog open size="lg" onClose={onClose} title="Kosten des Gerichtsvollziehers" footer={<><Button onClick={onClose}>Schließen</Button><Button look="primary" type="submit" form="bailiff-bill" busy={book.isPending} disabled={!form.date || !amount}>{formatEuro(amount)} buchen</Button></>}>
      <Form id="bailiff-bill" onSubmit={() => form.date && book.mutate({ claimId, enforcementId: order?.id ?? null, date: form.date, number: form.number, amount, paid: form.paid, party: form.party })} className="grid gap-5">
        {error && <Callout tone="bad">{error.message}</Callout>}
        {order?.filedOn && order.filedOn < scheduleSince && <Callout tone="warn">Dieser Auftrag ist vom {formatDate(order.filedOn)}. Für ihn gilt noch das Verzeichnis vor dem {formatDate(scheduleSince)} (§ 18 GvKostG). Bitte den Betrag der Rechnung eintragen.</Callout>}
        {!order && <Field label="Auftrag"><Select value={kind} onChange={(k) => (setKind(k), change({ items: [...bailiffCases[k].items] }))} options={Object.fromEntries(Object.entries(bailiffCases).map(([k, v]) => [k, v.label])) as Record<BailiffCase, string>} /></Field>}
        {order?.input.seizure && order.input.settlement !== 'only' && <div><Segmented label="Pfändung" value={failed ? 'failed' : 'done'} onChange={(v) => (setFailed(v === 'failed'), change({ items: expectedItems(order.input, v === 'failed') }))} items={[{ value: 'done', label: 'Pfändung gelungen' }, { value: 'failed', label: 'Pfändung gescheitert' }]} /></div>}
        <section className="grid gap-3">
          <ul className="grid divide-y divide-line">
            {bill.lines.map((l) => {
              const item = work.items.find((i) => i.no === l.no)
              return (
                <li key={l.no ?? 'other'} className="flex items-center gap-2 py-1.5 min-h-11">
                  <span className="min-w-0 flex-1"><span className="block">{l.label}</span>{l.no && <span className="block text-sm text-muted">Nr. {l.no}{!item && l.count > 1 && `, ${l.count} Stunden`}</span>}</span>
                  {item && ruleOf(l.no)?.repeat && <span className="w-14"><NumberInput digits={0} min={1} max={99} aria-label={`Anzahl ${l.label}`} value={item.count} onChange={(n) => count(item.no, n ?? 1)} /></span>}
                  <span className="w-20 text-right tabular-nums">{formatCents(l.amount)}</span>
                  <span className="w-7">{item && <Button look="quiet" size="sm" icon={X} aria-label={`${l.label} entfernen`} onClick={() => change({ items: work.items.filter((i) => i.no !== item.no) })} />}</span>
                </li>
              )
            })}
            <li className="flex gap-2 py-2 font-semibold"><span className="flex-1">Nach dem Kostenverzeichnis</span><span className="text-right tabular-nums">{formatCents(bill.total)}</span><span className="w-7" /></li>
          </ul>
          <Fields>
            <Field label="Weitere Gebühr"><Select value={undefined} empty="Aus dem Verzeichnis wählen" onChange={(no: number) => no && change({ items: [...work.items, { no, count: 1 }] })} options={bailiffFeeRules.filter((r) => fits(r.no, work.items)).map((r) => ({ value: r.no, label: `${r.no} ${r.label}` }))} /></Field>
            <Field label="Weg vom Amtsgericht" hint="Luftlinie, der weiteste Weg"><Select value={String(work.distance)} onChange={(v) => change({ distance: Number(v) })} options={travelSteps.map((label, n) => ({ value: String(n), label }))} /></Field>
            {work.items.some((i) => ruleOf(i.no)!.timed) && <Field label="Dauer vor Ort in Stunden" hint="Ab der vierten Stunde kostet jede 24 €"><NumberInput digits={1} min={0} max={99} value={work.hours || null} onChange={(hours) => change({ hours: hours ?? 0 })} /></Field>}
            <Field label="Auslagen an Dritte" hint="Schlüsseldienst, Spedition, Zustellung durch die Post"><MoneyInput value={work.other || null} onChange={(other) => change({ other: other ?? 0 })} /></Field>
          </Fields>
          <Switch checked={work.double} onChange={(double) => change({ double })} label="Auf Verlangen nachts, am Wochenende oder am Feiertag" hint="Dann doppelte Gebühren (§ 11 GvKostG)" />
          <p className="text-sm text-muted">Kostenverzeichnis zum GvKostG in der Fassung vom {formatDate(scheduleSince)} (BGBl. 2025 I Nr. 109), für Aufträge ab diesem Tag. Es ist eine Schätzung: Wie viele Wege und Zustellungen anfallen, zeigt erst die Rechnung.</p>
        </section>
        <section className="grid gap-3">
          <h3 className="font-semibold">Rechnung eintragen</h3>
          <Fields>
            <Field label="Betrag der Rechnung" hint={more ? `${formatEuro(Math.abs(more))} ${more > 0 ? 'mehr' : 'weniger'} als oben berechnet` : 'Leer: wie oben berechnet'}><MoneyInput placeholder={formatCents(bill.total)} value={form.amount} onChange={(v) => set({ amount: v })} /></Field>
            <Field label="Rechnung vom" error={error?.field === 'date' ? error.message : undefined}><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
            <Field label="Nummer" hint="Steht oben auf der Rechnung, z. B. DR II 123/26"><TextInput value={form.number} onChange={(number) => set({ number })} /></Field>
            {form.paid && <Field label="Gezahlt an"><TextInput value={form.party} onChange={(party) => set({ party })} placeholder="Gerichtsvollzieher" /></Field>}
          </Fields>
          <Switch checked={form.paid} onChange={(paid) => set({ paid })} label="Die Kanzlei hat bezahlt" hint="Dann steht der Betrag auch als Auslage im Aktenkonto, ohne Umsatzsteuer" />
        </section>
      </Form>
    </Dialog>
  )
}

const laterTexts = {
  disclosure: { title: 'Pfändung gescheitert', text: 'Der Gerichtsvollzieher hat nichts Pfändbares gefunden und nimmt gleich die Vermögensauskunft ab (§ 807 ZPO). Dafür entsteht eine eigene Anwaltsgebühr.' },
  inquiry: { title: 'Auskünfte eingeholt', text: 'Der Gerichtsvollzieher hat bei Rentenversicherung, Bundeszentralamt für Steuern oder Kraftfahrt-Bundesamt nachgefragt (§ 802l ZPO). Dafür entsteht eine eigene Anwaltsgebühr.' },
} as const
export type Later = BailiffOrder['later'][number]
export const laterTitle = (step: Later['step']) => laterTexts[step].title

/** A step that waited has been taken: its fee goes onto the claim. */
export function LaterFeeDialog({ order, later, onClose }: { order: BailiffOrder; later: Later; onClose: () => void }) {
  const [day, setDay] = useState<string | null>(today())
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.legal.bookLaterFee.useMutation({ success: (r) => `${formatEuro(r.amount)} auf das Forderungskonto gebucht`, onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  return (
    <Dialog open size="sm" onClose={onClose} title={laterTitle(later.step)} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="later-fee" busy={save.isPending} disabled={!day}>Gebühr buchen</Button></>}>
      <Form id="later-fee" onSubmit={() => day && save.mutate({ id: order.id, step: later.step, date: day })} className="grid gap-4">
        <p>{laterTexts[later.step].text}</p>
        <Field label="Geschehen am" error={error?.message}><DateInput value={day} onChange={setDay} /></Field>
        <p className="text-muted">{formatEuro(later.fee)} nach dem Stand von heute: 0,3 aus höchstens 2.000 € (§ 25 Abs. 1 Nr. 4 RVG, Nr. 3309 VV RVG). Der Schuldner trägt sie (§ 788 ZPO).</p>
      </Form>
    </Dialog>
  )
}
