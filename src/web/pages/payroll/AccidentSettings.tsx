import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, confirm, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'

type Data = Out<'payroll', 'settings'>
type Bg = Data['settings']['bg']
type Class = Bg['classes'][number]
type Other = NonNullable<Bg['others']>[number]

function Classes({ list, disabled, onChange }: { list: Class[]; disabled: boolean; onChange: (list: Class[]) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium text-muted">Gefahrtarifstellen</p>
      {list.map((c, i) => {
        const change = (patch: Partial<Class>) => onChange(list.map((x, n) => (n === i ? { ...x, ...patch } : x)))
        return (
          <div key={i} className="grid grid-cols-[90px_1fr_110px_auto] gap-2">
            <TextInput aria-label="Nummer" placeholder="Nummer" value={c.nr} disabled={disabled} onChange={(nr) => change({ nr })} /><TextInput aria-label="Bezeichnung" placeholder="Bezeichnung" value={c.name} disabled={disabled} onChange={(name) => change({ name })} />
            <NumberInput aria-label="Gefahrklasse" placeholder="Klasse" value={c.rate || null} disabled={disabled} onChange={(n) => change({ rate: n ?? 0 })} />{!disabled && <Button look="quiet" icon={Trash2} aria-label="Tarifstelle entfernen" onClick={() => onChange(list.filter((_, n) => n !== i))} />}
          </div>
        )
      })}
      {!disabled && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => onChange([...list, { nr: '', name: '', rate: 0 }])}>Tarifstelle</Button></div>}
    </div>
  )
}

/** Carriers of the accident insurance with their classes and limits. */
export function AccidentCard({ value: bg, onChange, known, disabled: off }: { value: Bg; onChange: (bg: Bg) => void; known: Data['accident']; disabled: boolean }) {
  const set = (patch: Partial<Bg>) => onChange({ ...bg, ...patch })
  const others = bg.others ?? []
  const change = (i: number, patch: Partial<Other>) => set({ others: others.map((x, n) => (n === i ? { ...x, ...patch } : x)) })
  const offices = [{ value: '', label: 'Bitte wählen' }, ...Object.entries(known.offices).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'de'))]
  return (
    <Card title="Berufsgenossenschaft">
      <Fields columns={3}>
        <Field label="Name"><TextInput value={bg.name} disabled={off} onChange={(name) => set({ name })} /></Field><Field label="Mitgliedsnummer"><TextInput value={bg.member} disabled={off} onChange={(member) => set({ member })} /></Field><Field label="PIN für den Lohnnachweis"><TextInput value={bg.pin} disabled={off} onChange={(pin) => set({ pin })} /></Field>
        <Field label="Zuständig seit" hint="Leer: schon immer"><DateInput value={bg.from ?? null} disabled={off} onChange={(from) => set({ from })} /></Field><Field label="Zuständig bis" hint="Nur, wenn eine andere Unfallversicherung übernommen hat"><DateInput value={bg.until ?? null} disabled={off} onChange={(until) => set({ until })} /></Field>
      </Fields>
      <div className="mt-4 flex flex-col gap-4">
        <p className="text-sm text-muted">{known.office ? `Für die Dateien: ${known.offices[known.office] ?? known.office}, Unternehmensnummer ${known.firm || 'fehlt'}.` : 'Unfallversicherung und Unternehmensnummer für die Dateien fehlen noch.'} Beides steht unter Meldungen, Reiter „Dateien“.</p>
        <Classes list={bg.classes} disabled={off} onChange={(classes) => set({ classes })} />
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium text-muted">Höchstjahresarbeitsverdienst</p>
          {known.caps.length > 0 && <p>{known.caps.map((c) => `${c.year}: ${formatEuro(c.cap)}`).join(', ')}. <span className="text-muted">Nach der Liste der Deutschen Gesetzlichen Unfallversicherung, sie geht vor.</span></p>}
          {(bg.caps ?? []).map((c, i, caps) => {
            const edit = (patch: Partial<typeof c>) => set({ caps: caps.map((x, n) => (n === i ? { ...x, ...patch } : x)) })
            return (
              <div key={i} className="grid grid-cols-[90px_180px_auto] gap-2 justify-start">
                <NumberInput aria-label="Ab Jahr" digits={0} min={2000} max={2100} value={c.year} disabled={off} onChange={(year) => edit({ year: year ?? new Date().getFullYear() })} /><MoneyInput aria-label="Höchstjahresarbeitsverdienst" value={c.amount || null} disabled={off} onChange={(amount) => edit({ amount: amount ?? 0 })} />
                {!off && <Button look="quiet" icon={Trash2} aria-label="Betrag entfernen" onClick={() => set({ caps: caps.filter((_, n) => n !== i) })} />}
              </div>
            )
          })}
          <p className="text-sm text-muted">Mehr wird je Person und Jahr nicht gemeldet. Was nicht in der Liste steht, nennt die Satzung.</p>
          {!off && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => set({ caps: [...(bg.caps ?? []), { year: new Date().getFullYear(), amount: 0 }] })}>Betrag ab Jahr</Button></div>}
        </div>
        {others.map((o, i) => (
          <section key={i} className="border-t border-line pt-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2"><h3 className="font-medium">{o.name || known.offices[o.office] || 'Weitere Unfallversicherung'}</h3>{!off && <Button size="sm" look="quiet" icon={Trash2} onClick={() => set({ others: others.filter((_, n) => n !== i) })}>Entfernen</Button>}</div>
            <Fields columns={3}>
              <Field label="Unfallversicherung"><Select value={o.office} disabled={off} onChange={(office) => change(i, { office, name: known.offices[office] ?? '' })} options={offices} /></Field>
              <Field label="Unternehmensnummer" hint="Fünfzehn Ziffern"><TextInput value={o.firm} maxLength={15} disabled={off} onChange={(firm) => change(i, { firm })} /></Field>
              <Field label="PIN für den Lohnnachweis"><TextInput value={o.pin} disabled={off} onChange={(pin) => change(i, { pin })} /></Field>
              <Field label="Zuständig seit"><DateInput value={o.from} disabled={off} onChange={(from) => change(i, { from })} /></Field><Field label="Zuständig bis"><DateInput value={o.until} disabled={off} onChange={(until) => change(i, { until })} /></Field>
            </Fields>
            <Classes list={o.classes} disabled={off} onChange={(classes) => change(i, { classes })} />
          </section>
        ))}
        {!off && <div><Button size="sm" icon={Plus} onClick={() => set({ others: [...others, { name: '', office: '', firm: '', pin: '', from: null, until: null, classes: [] }] })}>Weitere oder frühere Unfallversicherung</Button></div>}
      </div>
    </Card>
  )
}

type Event = Data['settings']['events'][number]
const kinds: Record<Event['kind'], { label: string; day: string; text: string }> = {
  closed: { label: 'Betrieb eingestellt', day: 'Letzter Tag des Betriebs', text: 'Der Lohnnachweis ist sechs Wochen danach fällig, die Meldungen zur Unfallversicherung mit der nächsten Abrechnung. Den Austritt der Mitarbeiter tragen Sie selbst ein.' },
  transfer: { label: 'Betrieb an einen neuen Inhaber übergegangen', day: 'Tag des Übergangs', text: 'Alle Mitarbeiter treten hier am Tag davor aus, ohne Kündigung (§ 613a BGB). Beim neuen Inhaber legen Sie sie als Mitarbeiter eines eigenen Mandanten an.' },
  insolvency: { label: 'Insolvenz eröffnet oder mangels Masse abgewiesen', day: 'Tag des Beschlusses', text: 'Die Zeit bis zum Tag davor wird abgeschlossen: Abmeldung, neue Anmeldung und Lohnnachweis. Bis dahin läuft auch die Insolvenzgeldumlage. Wer freigestellt ist, bekommt eigene Meldungen. Tragen Sie danach die neue Unternehmensnummer als weitere Unfallversicherung ein.' },
  program: { label: 'Lohnabrechnung an ein anderes Programm abgegeben', day: 'Letzter Tag, der hier abgerechnet wird', text: 'Für die Zeit bis dahin entsteht ein eigener Lohnnachweis. Die Meldungen des Jahres macht das neue Programm.' },
}
/** The end of the firm, its sale, an insolvency, the last month in this program. */
export function FirmEvents({ events }: { events: Event[] }) {
  const client = useClient()
  const may = useCan('lohn:commit')
  const [adding, setAdding] = useState(false)
  const [kind, setKind] = useState<Event['kind']>('closed')
  const [day, setDay] = useState<string | null>(null)
  const add = api.payroll.addFirmEvent.useMutation({ success: 'Eingetragen', onSuccess: () => (setAdding(false), setDay(null)) })
  const drop = api.payroll.removeFirmEvent.useMutation({ success: 'Entfernt' })
  const ask = async (e: Event) => {
    if (await confirm({ title: `${kinds[e.kind].label}: entfernen?`, text: e.kind === 'transfer' ? 'Die Austritte der Mitarbeiter bleiben eingetragen. Bitte dort einzeln zurücknehmen.' : 'Offene Meldungen dazu verschwinden. Für abgegebene entstehen Stornierungen.', action: 'Entfernen', danger: true })) drop.mutate({ clientId: client.id, kind: e.kind })
  }
  return (
    <Card title="Ende, Verkauf, Insolvenz, Programmwechsel" actions={may && <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Eintragen</Button>}>
      {events.length === 0 ? <p className="text-muted">Nichts eingetragen. Diese Ereignisse lösen eigene Meldungen an die Krankenkassen und die Unfallversicherung aus.</p> : (
        <ul className="flex flex-col gap-2">{events.map((e) => <li key={e.kind} className="flex items-start justify-between gap-3"><div><div>{kinds[e.kind].label}, {formatDate(e.day)}</div><div className="text-sm text-muted">{kinds[e.kind].text}</div></div>{may && <Button size="sm" look="quiet" icon={Trash2} aria-label="Entfernen" onClick={() => void ask(e)} />}</li>)}</ul>
      )}
      {adding && (
        <Dialog open onClose={() => setAdding(false)} title="Ereignis eintragen" footer={<><Button onClick={() => setAdding(false)}>Abbrechen</Button><Button look="primary" type="submit" form="firm-event" disabled={!day} busy={add.isPending}>Eintragen</Button></>}>
          <Form id="firm-event" className="flex flex-col gap-4" onSubmit={() => day && add.mutate({ clientId: client.id, kind, day })}>
            <Field label="Was ist geschehen"><Select value={kind} onChange={setKind} options={Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, v.label])) as Record<Event['kind'], string>} /></Field>
            <Field label={kinds[kind].day}><DateInput value={day} onChange={setDay} /></Field>
            <Callout tone="plain">{kinds[kind].text}</Callout>
          </Form>
        </Dialog>
      )}
    </Card>
  )
}
