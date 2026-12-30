import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { allowance, relations, taxClass } from '~/core/advisory/giftTax.ts'
import { formatEuro } from '~/core/money.ts'
import { type Acquirer, emptyAcquirer, type Estate, type Person } from '~/core/tax/estate/types.ts'
import { Button, Card, Checkbox, DateInput, Field, Fields, Select, Sheet, Split } from '../../kit/index.ts'
import { Cash, Num } from '../advisory/shared.tsx'
import { NeedFields, SpecialFields } from './Special.tsx'
import { Day, type Editing, Group, ItemRow, newId, personName, replaced, Share, Text } from './shared.tsx'

function PersonFields({ value, onChange }: { value: Person; onChange: (change: Partial<Person>) => void }) {
  return (
    <Fields>
      <Text label="Name, Vorname" value={value.name} onChange={(name) => onChange({ name })} />
      <Day label="Geburtsdatum" value={value.birthDate} onChange={(birthDate) => onChange({ birthDate })} />
      <Text label="Straße, Hausnummer" value={value.street} onChange={(street) => onChange({ street })} />
      <Text label="Postleitzahl, Ort" value={value.city} onChange={(city) => onChange({ city })} />
      <Text label="Finanzamt" value={value.taxOffice} onChange={(taxOffice) => onChange({ taxOffice })} />
      <Text label="Steuernummer" value={value.taxNumber} onChange={(taxNumber) => onChange({ taxNumber })} />
      <Text label="Steuer-Identifikationsnummer" value={value.taxId} onChange={(taxId) => onChange({ taxId })} />
    </Fields>
  )
}

export function People({ e, r, set, locked }: Editing) {
  const [open, setOpen] = useState<string | null>(null)
  const death = e.kind === 'death'
  const change = (id: string, c: Partial<Acquirer>) => set({ acquirers: replaced(e.acquirers, id, c) })
  const add = () => {
    const id = newId()
    set({ acquirers: [...e.acquirers, { ...emptyAcquirer(id), num: e.acquirers.length ? 0 : 1 }] })
    setOpen(id)
  }
  const drop = (id: string) => {
    setOpen(null)
    const others = <T extends { who: string }>(list: T[]) => list.filter((p) => p.who !== id)
    set({
      acquirers: e.acquirers.filter((a) => a.id !== id), assets: e.assets.map((a) => ({ ...a, to: others(a.to), takenBy: a.takenBy === id ? '' : a.takenBy, home: { ...a.home, by: a.home.by.filter((x) => x !== id) } })),
      debts: e.debts.map((d) => ({ ...d, to: others(d.to), receiver: d.receiver === id ? '' : d.receiver })),
    })
  }
  const shown = e.acquirers.find((a) => a.id === open)
  return (
    <Split wide side={
      <Card flush title={e.periodic ? 'Stiftung' : death ? 'Erben und andere Erwerber' : 'Beschenkte'} actions={!locked && !e.periodic && <Button size="sm" icon={Plus} onClick={add}>Person</Button>}>
        <ul>
          {e.acquirers.map((a) => (
            <ItemRow key={a.id} title={personName(e, a.id)} onClick={() => setOpen(a.id)} value={formatEuro(r.acquirers.find((x) => x.id === a.id)?.due ?? 0)}
              sub={e.periodic ? 'Familienstiftung' : [relations[a.relation], a.num > 0 ? `${death ? 'Erbteil' : 'Anteil'} ${a.num}/${a.den}` : death ? 'kein Erbe' : 'nach Zuordnung', `Steuerklasse ${'I'.repeat(r.acquirers.find((x) => x.id === a.id)?.cls ?? taxClass(a.relation, e.kind))}`].join(', ')} />
          ))}
        </ul>
      </Card>
    }>
      <Card title={e.periodic ? 'Stichtag' : death ? 'Erblasser' : 'Schenker'}>
        <fieldset disabled={locked} className="grid gap-5">
          {!e.periodic && <PersonFields value={e.giver} onChange={(c) => set({ giver: { ...e.giver, ...c } })} />}
          <Fields>
            <Field label={e.periodic ? 'Steuer entsteht am' : death ? 'Todestag' : 'Ausgeführt am'} hint={e.periodic ? '30 Jahre nach dem ersten Übergang von Vermögen auf die Stiftung' : undefined}><DateInput value={e.date} onChange={(date) => date && set({ date })} /></Field>
            {!e.periodic && <Text label={death ? 'Sterbeort' : 'Notar, Urkunde'} value={e.place} onChange={(place) => set({ place })} />}
            {!e.periodic && <Field label="Steuerpflicht" hint={e.liability === 'limited' ? 'Nur Inlandsvermögen nach § 121 BewG zählt, der Freibetrag wird gekürzt.' : 'Einer von beiden lebt im Inland oder ist als Deutscher noch keine fünf Jahre weg.'}><Select value={e.liability} onChange={(liability: Estate['liability']) => set({ liability })} options={{ full: 'unbeschränkt', limited: 'beschränkt, beide Seiten im Ausland' }} /></Field>}
            {death && <>
              <Field label="Güterstand"><Select value={e.regime} onChange={(regime: Estate['regime']) => set({ regime })} options={{ single: 'nicht verheiratet', gains: 'Zugewinngemeinschaft', separate: 'Gütertrennung', community: 'Gütergemeinschaft' }} /></Field>
              <Field label="Testament oder Erbvertrag"><Select value={e.will} onChange={(will: Estate['will']) => set({ will })} options={{ none: 'nein, gesetzliche Erbfolge', will: 'Testament', contract: 'Erbvertrag' }} /></Field>
              <Text label="Testamentsvollstrecker" value={e.executor} onChange={(executor) => set({ executor })} />
            </>}
          </Fields>
          {e.liability === 'limited' && death && <Checkbox checked={e.assistance} onChange={(assistance) => set({ assistance })} label="Der Wohnsitzstaat leistet Amtshilfe, Versorgungsfreibetrag nach § 17 Abs. 3 ErbStG möglich" />}
          {(!death || e.will !== 'none') && !e.periodic && <Checkbox checked={e.official} onChange={(official) => set({ official })} label={death ? 'Von einem deutschen Gericht, Notar oder Konsul eröffnet' : 'Von einem deutschen Gericht oder Notar beurkundet'} />}
        </fieldset>
      </Card>
      {shown && <AcquirerSheet e={e} a={shown} locked={locked} onChange={(c) => change(shown.id, c)} onRemove={() => drop(shown.id)} onClose={() => setOpen(null)} />}
    </Split>
  )
}

function AcquirerSheet({ e, a, locked, onChange, onRemove, onClose }: { e: Estate; a: Acquirer; locked: boolean; onChange: (c: Partial<Acquirer>) => void; onRemove: () => void; onClose: () => void }) {
  const death = e.kind === 'death'
  const first = taxClass(a.relation, e.kind) === 1
  if (e.periodic) return (
    <Sheet open size="lg" onClose={onClose} title={personName(e, a.id)} hint="Doppelter Freibetrag 800.000 €, Steuersatz der Klasse I für die Hälfte" footer={<Button look="primary" onClick={onClose}>Fertig</Button>}>
      <fieldset disabled={locked} className="grid gap-6">
        <Group title="Stiftung"><PersonFields value={a} onChange={onChange} /></Group>
        {e.assets.some((x) => x.business) && <NeedFields a={a} onChange={onChange} />}
        <Group title="Anzeige"><Fields><Day label="Anzeige verschickt am" value={a.noticeSent} onChange={(noticeSent) => onChange({ noticeSent })} /></Fields></Group>
      </fieldset>
    </Sheet>
  )
  return (
    <Sheet open size="lg" onClose={onClose} title={personName(e, a.id)} hint={`Freibetrag ${formatEuro(allowance(a.relation, e.kind))}, Steuerklasse ${'I'.repeat(taxClass(a.relation, e.kind))}`}
      footer={<>{!locked && e.acquirers.length > 1 && <Button look="quiet" icon={Trash2} onClick={onRemove}>Entfernen</Button>}<Button look="primary" onClick={onClose}>Fertig</Button></>}>
      <fieldset disabled={locked} className="grid gap-6">
        <Group title="Person">
          <PersonFields value={a} onChange={onChange} />
          <Fields>
            <Field label={death ? 'Verhältnis zum Erblasser' : 'Verhältnis zum Schenker'} hint={death ? 'Die Person ist für den Verstorbenen …' : 'Die Person ist für den Schenker …'}><Select value={a.relation} onChange={(relation: Acquirer['relation']) => onChange({ relation })} options={relations} /></Field>
            <Share label={death ? 'Erbteil' : 'Anteil an allem'} hint={death ? '0 für Personen, die nur ein Vermächtnis, einen Pflichtteil oder eine Versicherung erhalten' : '0, wenn die Gegenstände einzeln zugeordnet sind'} num={a.num} den={a.den} onChange={(num, den) => onChange({ num, den })} />
          </Fields>
        </Group>
        <Group title="Befreiungen und Abzüge">
          <Fields>
            <Cash label="Pflege oder Unterhalt" hint="angemessenes Entgelt, höchstens 20.000 € (§ 13 Abs. 1 Nr. 9)" value={a.care} onChange={(care) => onChange({ care })} />
            {death && (a.relation === 'spouse' || a.relation === 'child') && <Cash label="Kapitalwert der Hinterbliebenenbezüge" hint="kürzt den Freibetrag nach § 17" value={a.pensionValue} onChange={(pensionValue) => onChange({ pensionValue })} />}
            <Cash label="Weitere Befreiung nach § 13" value={a.otherExempt} onChange={(otherExempt) => onChange({ otherExempt })} />
            <Text label="Grund der weiteren Befreiung" value={a.otherReason} onChange={(otherReason) => onChange({ otherReason })} />
            <Cash label="Anrechenbare ausländische Steuer" hint="§ 21 ErbStG" value={a.foreignTax} onChange={(foreignTax) => onChange({ foreignTax })} />
          </Fields>
          {!death && <Checkbox checked={a.taxPaidByGiver} onChange={(taxPaidByGiver) => onChange({ taxPaidByGiver })} label="Der Schenker zahlt auch die Steuer" />}
          <Checkbox checked={a.deductionUsed} onChange={(deductionUsed) => onChange({ deductionUsed })} label="Abzugsbetrag für Betriebsvermögen (150.000 €) in den letzten zehn Jahren schon genutzt" />
        </Group>
        {death && a.relation === 'spouse' && (
          <Group title="Zugewinnausgleich, § 5 Abs. 1 ErbStG">
            <Fields columns={3}>
              <Cash label="Ausgleichsforderung" hint="berechnet nach §§ 1373 bis 1390 BGB" value={a.gains.claim} onChange={(claim) => onChange({ gains: { ...a.gains, claim } })} />
              <Cash label="Endvermögen, Verkehrswert" hint="leer: kein Unterschied zum Steuerwert" value={a.gains.market} onChange={(market) => onChange({ gains: { ...a.gains, market } })} />
              <Cash label="Endvermögen, Steuerwert" hint="leer: aus Vermögen und Schulden" value={a.gains.taxValue} onChange={(taxValue) => onChange({ gains: { ...a.gains, taxValue } })} />
            </Fields>
          </Group>
        )}
        <Group title="Frühere Erwerbe von derselben Person, § 14 ErbStG">
          {a.prior.map((p) => {
            const set = (c: Partial<typeof p>) => onChange({ prior: replaced(a.prior, p.id, c) })
            return (
              <div key={p.id} className="border border-line rounded-lg p-4 grid gap-3.5">
                <Fields columns={3}>
                  <Day label="Datum" value={p.date} onChange={(date) => set({ date })} />
                  <Text label="Was" value={p.label} onChange={(label) => set({ label })} />
                  <Text label="Finanzamt, Steuernummer" value={p.office} onChange={(office) => set({ office })} />
                  <Cash label="Steuerwert damals" hint="nach Befreiungen, vor dem Freibetrag" value={p.value} onChange={(value) => set({ value })} />
                  <Cash label="Freibetrag damals" value={p.allowance} onChange={(v) => set({ allowance: v })} />
                  <Cash label="Steuer damals" hint="vor einer Entlastung nach § 19a" value={p.tax} onChange={(tax) => set({ tax })} />
                  <Cash label="Darin begünstigtes Betriebsvermögen" hint="für die Grenze von 26 Mio. €" value={p.favoured} onChange={(favoured) => set({ favoured })} />
                  {e.liability === 'limited' && <Cash label="Vermögen, das hier nicht steuerpflichtig war" hint="kürzt den Freibetrag (§ 16 Abs. 2)" value={p.outside ?? 0} onChange={(outside) => set({ outside })} />}
                </Fields>
                {a.after.on && <Checkbox checked={p.bound ?? false} onChange={(bound) => set({ bound })} label="Stammte vom zuerst Verstorbenen und wurde nach dem Verhältnis zu ihm besteuert" />}
                {!locked && <div><Button size="sm" look="quiet" icon={Trash2} onClick={() => onChange({ prior: a.prior.filter((x) => x.id !== p.id) })}>Entfernen</Button></div>}
              </div>
            )
          })}
          {!locked && <div><Button size="sm" icon={Plus} onClick={() => onChange({ prior: [...a.prior, { id: newId(), date: null, label: '', value: 0, allowance: 0, tax: 0, favoured: 0, office: '' }] })}>Früherer Erwerb</Button></div>}
        </Group>
        {death && first && (
          <Group title="Dasselbe Vermögen schon einmal versteuert, § 27 ErbStG">
            <Fields>
              <Day label="Der Verstorbene erwarb es am" value={a.repeat.date} onChange={(date) => onChange({ repeat: { ...a.repeat, date } })} />
              <Cash label="Steuer damals auf dieses Vermögen" value={a.repeat.tax} onChange={(tax) => onChange({ repeat: { ...a.repeat, tax } })} />
              <Cash label="Wert damals nach Schulden" value={a.repeat.then} onChange={(then) => onChange({ repeat: { ...a.repeat, then } })} />
              <Cash label="Wert heute nach Schulden" hint="nur, was jetzt auf diese Person übergeht" value={a.repeat.now} onChange={(now) => onChange({ repeat: { ...a.repeat, now } })} />
            </Fields>
          </Group>
        )}
        <SpecialFields e={e} a={a} onChange={onChange} />
        <Group title="Anzeige, Bescheid, Stundung">
          <Fields>
            <Day label={death ? 'Vom Erwerb erfahren am' : 'Von der Schenkung erfahren am'} hint="Beginn der Dreimonatsfrist" value={a.knownOn} onChange={(knownOn) => onChange({ knownOn })} />
            <Day label="Anzeige verschickt am" value={a.noticeSent} onChange={(noticeSent) => onChange({ noticeSent })} />
            <Day label="Steuer festgesetzt am" value={a.assessedOn} onChange={(assessedOn) => onChange({ assessedOn })} />
            {death && <Num label="Stundung für Betriebsvermögen, Jahre" hint="höchstens 7 (§ 28 Abs. 1)" digits={0} value={a.deferralYears} onChange={(n) => onChange({ deferralYears: Math.min(7, Math.max(0, n)) })} />}
          </Fields>
        </Group>
      </fieldset>
    </Sheet>
  )
}
