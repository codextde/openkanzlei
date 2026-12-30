import { useState } from 'react'
import { FileText, Leaf, Plus, ReceiptText, Send } from 'lucide-react'
import { formatDate, today, year as yearOf } from '~/core/dates.ts'
import { costKeys } from '~/core/industry/estate/costs.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Money, NumberInput, Spinner, Stat, Stats, Table } from '../../../kit/index.ts'
import { branch } from '../place.ts'
import { PartySheet } from './PartySheet.tsx'
import { Reserve } from './Reserve.tsx'
import { file, Lines, ObjectPicker, useObject } from './shared.tsx'
import { Co2Form, LineForm } from './StatementForms.tsx'

export type Loaded = Out<'industry', 'estateStatement'>
export type Data = Loaded['data']
export type PartyRow = Loaded['parties'][number]
type Line = Loaded['settled']['lines'][number]

export default function Statement() {
  const client = useClient()
  const { ready, list, object, choose } = useObject()
  if (!ready) return <Spinner />
  if (!object) return <Card><Empty icon={ReceiptText} title="Noch kein Objekt" action={<Button href={branch(client.id, 'estate', 'objekte')}>Zu den Objekten</Button>}>Die Abrechnung verteilt die Kosten eines Objekts auf seine Einheiten.</Empty></Card>
  return <><ObjectPicker list={list} value={object.id} onChange={choose} /><Editor key={object.id} objectId={object.id} /></>
}

function Editor({ objectId }: { objectId: number }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const y = yearOf(usePeriod().year.end)
  const period = { clientId: client.id, objectId, from: `${y}-01-01`, to: `${y}-12-31` }
  const [dialog, setDialog] = useState<'co2' | 'send' | 'new' | { line: string } | null>(null)
  const [party, setParty] = useState<number | null>(null)
  const { data: s } = api.industry.estateStatement.use(period)
  const save = api.industry.estateSaveStatement.useMutation({ success: 'Gespeichert', onSuccess: () => setDialog(null) })
  const reopen = api.industry.estateReopenStatement.useMutation({ success: 'Abrechnung wieder offen' })
  if (!s) return <Spinner />
  const weg = s.object.kind === 'weg'
  const edit = mayWrite && !s.sentOn
  const store = (data: Data) => save.mutate({ ...period, data })
  const { lines } = s.settled
  const people = s.parties.filter((p) => p.leaseId !== null)
  const claims = sum(people.map((p) => Math.max(0, p.balance)))
  const refunds = -sum(people.map((p) => Math.min(0, p.balance)))
  const estimated = lines.filter((l) => l.estimated.length > 0 && !l.areaOnly)
  const areaOnly = lines.filter((l) => l.areaOnly)
  const open = !s.sentOn && !weg
  return (
    <>
      <Stats>
        <Stat label={`Kosten ${y}`} value={<Money cents={s.settled.total} euro />} delta={`${lines.length} Kostenarten`} />
        {!weg && <Stat label="Trägt der Vermieter" value={<Money cents={s.settled.landlord} euro />} delta="Leerstand und CO2-Anteil" />}
        <Stat label="Nachzahlungen" value={<Money cents={claims} euro />} delta={refunds ? `Guthaben ${formatEuro(refunds)}` : 'kein Guthaben'} />
        <Stat label={s.sentOn ? 'Verschickt' : weg ? 'Stand' : 'Muss ankommen bis'} value={s.sentOn ? formatDate(s.sentOn) : weg ? 'Entwurf' : formatDate(s.deadline)} tone={open && s.deadline < today() ? 'bad' : 'plain'} delta={open ? (s.deadline < today() ? 'Frist ist vorbei' : 'zwölf Monate nach dem Zeitraum') : s.sentOn ? 'Briefe liegen unter Dokumente' : 'für die Versammlung'} />
      </Stats>
      {open && s.deadline < today() && <Callout tone="bad" title="Die Frist ist vorbei">Nachzahlungen können Sie nicht mehr verlangen, Guthaben müssen Sie auszahlen (§ 556 Abs. 3 Satz 3 BGB).</Callout>}
      {areaOnly.length > 0 && <Callout tone="warn" title={`${areaOnly.map((l) => l.text).join(', ')} nur nach Fläche`} actions={<Button href={branch(client.id, 'estate', 'zaehler')}>Zu den Zählern</Button>}>Für mehr als ein Viertel der Fläche fehlen Ablesungen. Ohne Abrechnung nach Verbrauch dürfen Mieter ihren Anteil an den Heizkosten um 15 % kürzen (§ 12 HeizkostenV).</Callout>}
      {estimated.length > 0 && <Callout title="Verbrauch geschätzt">Für {[...new Set(estimated.flatMap((l) => l.estimated))].map((id) => s.parties.find((p) => p.unitId === id)?.unit).join(', ')} fehlt eine Ablesung. Es zählt der Durchschnitt des Hauses (§ 9a HeizkostenV).</Callout>}
      {!weg && !s.sentOn && !s.data.co2 && lines.some((l) => l.key === 'heat' && (l.kind === 4 || l.kind === 6)) && <Callout title="CO2-Kosten aufteilen" actions={edit && <Button icon={Leaf} onClick={() => setDialog('co2')}>Eintragen</Button>}>Bei Heizöl, Erdgas und Fernwärme trägt der Vermieter einen Teil. Fehlt die Angabe, dürfen Mieter um 3 % kürzen (§ 7 Abs. 4 CO2KostAufG).</Callout>}

      <Card flush title="Kosten" actions={edit && <>{!weg && s.data.co2 && <Button icon={Leaf} onClick={() => setDialog('co2')}>CO2</Button>}<Button icon={Plus} onClick={() => setDialog('new')}>Hinzufügen</Button></>}>
        <Table<Line>
          rows={lines} rowKey={(l) => l.id} onRow={edit ? (l) => setDialog({ line: l.id }) : undefined}
          empty={<Empty icon={ReceiptText} title={`Noch keine Kosten für ${y}`}>{s.object.books ? `Buchungen auf den Konten der Betriebskosten mit der Kostenstelle ${s.object.cost1} erscheinen hier von selbst.` : 'Tragen Sie die Kosten aus den Rechnungen ein.'}</Empty>}
          columns={[
            { key: 'text', label: 'Kostenart', render: (l) => <Lines main={l.text} sub={l.landlordCut > 0 ? `ohne ${formatEuro(l.landlordCut)} CO2-Anteil des Vermieters` : l.kind ? `§ 2 Nr. ${l.kind} BetrKV` : 'Kosten der Gemeinschaft'} /> },
            { key: 'key', label: 'Verteilung', wide: true, value: (l) => costKeys[l.key], render: (l) => <span className="whitespace-normal">{l.key === 'direct' ? `Nur ${s.parties.find((p) => p.unitId === l.unitId)?.unit}` : costKeys[l.key]}{l.key === 'heat' && !l.areaOnly && `, ${s.object.heatShare} %`}</span> },
            { key: 'labour', label: 'Lohn darin', type: 'money', wide: true, value: (l) => l.services + l.craftsmen, render: (l) => <Money cents={l.services + l.craftsmen} blankZero /> },
            { key: 'amount', label: 'Betrag', type: 'money', total: true },
          ]}
        />
      </Card>

      <Card
        flush title={weg ? 'Eigentümer' : 'Mieter'}
        actions={(
          <>
            {s.id && <Button icon={FileText} href={file(client.id, `statement/${s.id}`)}>PDF</Button>}
            {mayWrite && s.sentOn && <Button busy={reopen.isPending} onClick={async () => (await confirm({ title: 'Abrechnung wieder öffnen?', text: 'Die Buchungen der Ergebnisse werden zurückgenommen. Verschickte Briefe bleiben unter Dokumente.', action: 'Öffnen' })) && reopen.mutate({ clientId: client.id, id: s.id! })}>Wieder öffnen</Button>}
            {edit && !s.id && lines.length > 0 && <Button look="primary" busy={save.isPending} onClick={() => store(s.data)}>Entwurf speichern</Button>}
            {edit && s.id && <Button look="primary" icon={Send} disabled={s.to >= today()} title={s.to >= today() ? 'Erst nach dem Ende des Zeitraums' : undefined} onClick={() => setDialog('send')}>Abschließen</Button>}
          </>
        )}
      >
        <Table<PartyRow & { k: number }>
          rows={s.parties.map((p, k) => ({ ...p, k }))} rowKey={(p) => p.k} onRow={(p) => setParty(p.k)}
          columns={[
            { key: 'partner', label: 'Name', render: (p) => <Lines main={p.partner ?? <Badge tone="warn">Leer, trägt der Vermieter</Badge>} sub={`${p.unit}${p.from !== s.from || p.to !== s.to ? `, ${formatDate(p.from)} bis ${formatDate(p.to)}` : ''}`} /> },
            { key: 'total', label: 'Kosten', type: 'money', wide: true, total: true },
            { key: 'advances', label: weg ? 'Vorschüsse' : 'Vorausgezahlt', type: 'money', wide: true, total: true, render: (p) => p.leaseId !== null && <Money cents={p.advances} /> },
            { key: 'balance', label: 'Ergebnis', type: 'money', total: true, render: (p) => p.leaseId !== null && <span className={p.balance < 0 ? 'text-good' : undefined}><Money cents={Math.abs(p.balance)} /> <span className="text-sm text-muted">{p.balance > 0 ? 'zahlt nach' : p.balance < 0 ? 'bekommt' : ''}</span></span> },
          ]}
        />
      </Card>
      {edit && s.id && s.to >= today() && <p className="text-muted">Abschließen können Sie nach dem {formatDate(s.to)}. Bis dahin ist das ein Entwurf mit den Kosten, die schon gebucht sind.</p>}
      {weg && s.reserve && <Reserve s={s} edit={edit} saving={save.isPending} onSave={store} />}

      {party !== null && s.parties[party] && <PartySheet s={s} index={party} edit={edit} saving={save.isPending} onSave={store} onClose={() => setParty(null)} />}
      {dialog === 'co2' && <Co2Form s={s} saving={save.isPending} onSave={store} onClose={() => setDialog(null)} />}
      {dialog === 'new' && <LineForm s={s} line={null} saving={save.isPending} onSave={store} onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === 'object' && <LineForm s={s} line={s.data.lines.find((l) => l.id === dialog.line)!} saving={save.isPending} onSave={store} onClose={() => setDialog(null)} />}
      {dialog === 'send' && <SendForm s={s} onClose={() => setDialog(null)} />}
    </>
  )
}

function SendForm({ s, onClose }: { s: Loaded; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState({ date: today() as string | null, termDays: 30 as number | null })
  const send = api.industry.estateSendStatement.useMutation({ success: (r) => `${r.letters} Briefe liegen unter Dokumente${r.entries ? `, ${r.entries} Ergebnisse gebucht` : ''}`, onSuccess: onClose })
  const people = s.parties.filter((p) => p.leaseId !== null).length
  const late = s.object.kind === 'house' && (form.date ?? '') > s.deadline
  return (
    <Dialog open title="Abrechnung abschließen" hint={s.object.name} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="send" busy={send.isPending}>{people} Briefe erstellen</Button></>}>
      <Form id="send" onSubmit={() => send.mutate({ clientId, id: s.id!, date: form.date ?? today(), termDays: form.termDays ?? 0 })}>
        <Fields>
          <Field label="Datum der Briefe"><DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} /></Field>
          <Field label="Zahlbar in Tagen"><NumberInput digits={0} value={form.termDays} onChange={(termDays) => setForm({ ...form, termDays })} /></Field>
        </Fields>
        <p className="mt-3 text-muted">Jeder bekommt einen Brief mit seinem Anteil. {s.object.books ? 'Nachzahlungen und Guthaben stehen danach unter Offene Posten.' : 'Gebucht wird nichts, weil die Buchhaltung des Objekts woanders läuft.'} Verschicken Sie die Briefe per Post oder E-Mail.</p>
        {late && <Callout tone="bad">Nach dem {formatDate(s.deadline)} gibt es keine Nachzahlung mehr. Die Briefe sagen das, gebucht werden nur Guthaben.</Callout>}
      </Form>
    </Dialog>
  )
}
