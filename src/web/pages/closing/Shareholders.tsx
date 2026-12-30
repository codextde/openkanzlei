import { Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { peopleOf } from '~/core/closing/entity.ts'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Details, Dialog, Empty, Field, Form, Money, MoneyInput, NumberInput, Page, Segmented, Select, Spinner, Table, Tabs, TextInput } from '../../kit/index.ts'
import { PartnerBooks } from './PartnerBooks.tsx'

type Person = Out<'closing', 'shareholders'>['list'][number]
type FormState = Omit<Person, 'id' | 'clientId'> & { id?: number }
const partnerships = ['gbr', 'ohg', 'kg', 'gmbh_co_kg', 'partg']
const liable = { unlimited: 'Persönlich haftend', limited: 'Kommanditist' }
const persons = { natural: 'Natürliche Person', corporation: 'Kapitalgesellschaft', partnership: 'Personengesellschaft' }

export default function Shareholders() {
  const client = useClient()
  const [tab, setTab] = useState<'people' | 'books'>('people')
  if (!partnerships.includes(client.legalForm)) return <People />
  return tab === 'people' ? <People tabs={<PartnerTabs value={tab} onChange={setTab} />} /> : <PartnerBooks tabs={<PartnerTabs value={tab} onChange={setTab} />} />
}
const PartnerTabs = (props: { value: 'people' | 'books'; onChange: (value: 'people' | 'books') => void }) => <Tabs {...props} items={[{ value: 'people', label: 'Personen' }, { value: 'books', label: 'Sonder- und Ergänzungsbilanzen' }]} />

/** Owners with shares and capital accounts; used by carry-forward, taxes and the E-Bilanz. */
function People({ tabs }: { tabs?: ReactNode }) {
  const client = useClient()
  const may = useCan('abschluss:write')
  const { data, error } = api.closing.shareholders.use({ clientId: client.id })
  const [current, setCurrent] = useState<FormState | null>(null)
  // The menu leaves the page out where a client has no such people.
  const words = peopleOf(client.legalForm) ?? peopleOf('einzelunternehmen')!
  if (error) return <Page title={words.title}><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  const partnership = partnerships.includes(client.legalForm)
  const sole = words.owner === 'Inhaber'
  // Nobody owns shares in these; the page keeps who acts for them.
  const board = !words.owner
  const blank: FormState = { number: null, name: '', firstName: null, role: sole ? 'owner' : partnership ? 'unlimited' : 'shareholder', person: 'natural', manager: !partnership, numerator: board || client.legalForm === 'eg' ? 0 : 1, denominator: 1, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null }
  const active = data.list.filter((p) => !p.until)
  // The members of a cooperative are many, so the list need not name them all.
  const whole = !sole && !board && client.legalForm !== 'eg'
  const standing = (p: Person) => (words.owner !== 'Gesellschafter' ? (p.numerator || p.nominal ? words.owner : '') : liable[p.role as keyof typeof liable] ?? words.owner)
  return (
    <Page title={words.title} actions={may && <Button look="primary" icon={Plus} onClick={() => setCurrent(blank)}>{words.one}</Button>}>
      {tabs}
      {whole && active.length > 0 && Math.abs(data.share - 1) > 0.0001 && <Callout tone="warn" title="Die Anteile ergeben zusammen nicht 100 %">Es sind {(data.share * 100).toLocaleString('de-DE', { maximumFractionDigits: 3 })} %. Ergebnis und Ausschüttung werden danach verteilt.</Callout>}
      <Card flush>
        <Table rows={data.list} rowKey={(p) => p.id} onRow={may ? (p) => setCurrent(p) : undefined} empty={<Empty title="Noch niemand erfasst">{board ? 'Wer hier steht, wird in Bericht, Anhang und Vollständigkeitserklärung genannt.' : 'Anteile und Kapitalkonten braucht das Programm für Saldenvortrag, Ergebnisverteilung, Feststellungserklärung und E-Bilanz.'}</Empty>} columns={[
          { key: 'name', label: 'Name', render: (p) => <>{[p.firstName, p.name].filter(Boolean).join(' ')} {p.manager && !sole && <Badge>{words.leads}</Badge>} {p.until && <Badge>bis {formatDate(p.until)}</Badge>}</> },
          ...(board ? [] : [{ key: 'role' as const, label: 'Stellung', wide: true, render: standing }, { key: 'share', label: 'Anteil', type: 'number' as const, width: 110, value: (p: Person) => p.numerator / p.denominator, render: (p: Person) => (p.numerator ? `${((p.numerator / p.denominator) * 100).toLocaleString('de-DE', { maximumFractionDigits: 2 })} %` : '') },
          { key: 'nominal', label: partnership ? 'Einlage' : client.legalForm === 'eg' ? 'Geschäftsguthaben' : 'Nennbetrag', type: 'money' as const, width: 130, wide: true, render: (p: Person) => <Money cents={p.nominal} blankZero /> }]), ...(partnership ? [{ key: 'capitalAccount' as const, label: 'Kapitalkonto', width: 120, wide: true }] : []),
          { key: 'taxId', label: 'Steuerliche Nummer', width: 160, wide: true, render: (p) => p.taxId ?? p.taxNumber ?? (p.numerator > 0 && <span className="text-warn">fehlt</span>) },
        ]} />
      </Card>
      {current && <PersonDialog person={current} partnership={partnership} sole={sole} board={board} one={words.one} acts={words.leads === 'Vorstand' ? 'Gehört zum Vorstand' : board ? 'Unterschreibt den Abschluss' : 'Führt die Geschäfte'} onClose={() => setCurrent(null)} />}
    </Page>
  )
}

function PersonDialog({ person, partnership, sole, board, one, acts, onClose }: { person: FormState; partnership: boolean; sole: boolean; board: boolean; one: string; acts: string; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(person)
  const set = (change: Partial<FormState>) => setForm({ ...form, ...change })
  const save = api.closing.saveShareholder.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.closing.removeShareholder.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const text = (name: 'taxId' | 'taxNumber' | 'street' | 'zip' | 'city' | 'firstName', label: string, className?: string) => <Field label={label} className={className}><TextInput value={form[name]} onChange={(v) => set({ [name]: v })} /></Field>
  const natural = form.person === 'natural'
  return (
    <Dialog open onClose={onClose} size="lg" title={form.id ? [person.firstName, person.name].filter(Boolean).join(' ') : one}
      footer={<>{form.id && <Button look="danger" className="mr-auto" onClick={async () => { if (await confirm({ title: 'Wirklich löschen?', text: 'Wer ausgeschieden ist, bekommt besser ein Austrittsdatum. Dann bleiben frühere Jahre richtig.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: form.id! }) }}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="person" busy={save.isPending}>Speichern</Button></>}>
      <Form id="person" onSubmit={() => { const { id, ...rest } = form; save.mutate({ ...rest, clientId: client.id, id }) }} className="grid gap-4">
        {!sole && !board && <div><Segmented label="Art" value={form.person} onChange={(p) => set({ person: p, firstName: p === 'natural' ? form.firstName : null })} items={Object.entries(persons).map(([value, label]) => ({ value: value as Person['person'], label }))} /></div>}
        <div className="grid gap-3 sm:grid-cols-2">{natural && text('firstName', 'Vorname')}<Field label={natural ? 'Nachname' : 'Firma'}><TextInput value={form.name} onChange={(name) => set({ name })} /></Field></div>
        {!sole && !board && (
          <div className="grid gap-3 sm:grid-cols-4">
            {client.legalForm === 'partg' ? null : partnership ? <Field label="Stellung" className="sm:col-span-2"><Select value={form.role} onChange={(role) => set({ role })} options={{ ...liable }} /></Field> : <Field label={client.legalForm === 'eg' ? 'Geschäftsguthaben' : 'Nennbetrag'} className="sm:col-span-2"><MoneyInput value={form.nominal} onChange={(nominal) => set({ nominal })} /></Field>}
            <Field label="Anteil Zähler"><NumberInput digits={0} value={form.numerator} onChange={(v) => set({ numerator: v ?? 0 })} /></Field><Field label="Nenner"><NumberInput digits={0} value={form.denominator} onChange={(v) => set({ denominator: v ?? 1 })} /></Field>
          </div>
        )}
        {partnership && (
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Kapitalkonto" className="sm:col-span-2"><AccountInput only="ledger" value={form.capitalAccount} onChange={(v) => set({ capitalAccount: v || null })} /></Field><Field label="Einlage"><MoneyInput value={form.nominal} onChange={(nominal) => set({ nominal })} /></Field><span className="max-sm:hidden" />
            <Field label="Privatkonten" className="sm:col-span-2" hint="Mit Komma getrennt; sie werden am Jahresende auf das Kapitalkonto geschlossen."><TextInput value={form.privateAccounts.join(', ')} onChange={(v) => set({ privateAccounts: v.split(/[,\s]+/).filter(Boolean) })} /></Field>
            <Field label="Vorabgewinn im Jahr"><MoneyInput value={form.advance || null} onChange={(v) => set({ advance: v ?? 0 })} /></Field><Field label="Nummer laut Anlage FB" hint="Leer: die nächste freie"><NumberInput digits={0} value={form.number} onChange={(number) => set({ number })} /></Field><Field label="Zinsen auf Kapital in %"><NumberInput value={form.interest || null} onChange={(v) => set({ interest: v ?? 0 })} /></Field>
          </div>
        )}
        {!sole && <Checkbox checked={form.manager} onChange={(manager) => set({ manager })} label={acts} />}
        <div className="grid gap-3 sm:grid-cols-2">{natural && text('taxId', 'Steuerliche Identifikationsnummer')}{text('taxNumber', 'Steuernummer')}</div>
        <Details label="Anschrift und Zeitraum" open={Boolean(form.street || form.since || form.until)}>
          <div className="grid gap-3 sm:grid-cols-4 pt-2">{text('street', 'Straße', 'sm:col-span-2')}{text('zip', 'PLZ')}{text('city', 'Ort')}<Field label={board ? 'Im Amt seit' : 'Beteiligt seit'}><DateInput value={form.since} onChange={(since) => set({ since })} /></Field><Field label="Ausgeschieden am"><DateInput value={form.until} onChange={(until) => set({ until })} /></Field></div>
        </Details>
      </Form>
    </Dialog>
  )
}
