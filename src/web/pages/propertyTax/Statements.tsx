import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { CHANGES, NO_SEND } from '~/core/tax/property/form.ts'
import { noticeDue, type Reason, REASONS } from '~/core/tax/property/procedure.ts'
import { emptyFacts, KINDS, type Facts, type Kind } from '~/core/tax/property/types.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Details, Dialog, Field, Fields, Form, Menu, Select, Sheet, Table, TextArea, TextInput } from '../../kit/index.ts'
import { FactsForm } from './FactsForm.tsx'
import { Result } from './Result.tsx'
import { type Detail, type StatementRow, useRights } from './shared.tsx'

const State = ({ s }: { s: StatementRow }) =>
  s.filedOn ? <Badge tone="good">Abgegeben am {formatDate(s.filedOn)}</Badge> : s.due ? <Badge tone={s.due < today() ? 'bad' : 'warn'}>Bis {formatDate(s.due)}</Badge> : <Badge>Offen</Badge>

/** Valuations of the property and the entry aid for each. */
export function Statements({ data, onChange }: { data: Detail; onChange: (row: StatementRow) => void }) {
  const client = useClient()
  const { mayWrite, mayFile } = useRights()
  const [shown, setShown] = useState<number | null>(null)
  const [filing, setFiling] = useState<StatementRow | null>(null)
  const remove = api.propertyTax.removeStatement.useMutation({ success: 'Gelöscht' })
  const drop = async (s: StatementRow) => (await confirm({ title: `${REASONS[s.reason].label} löschen?`, text: 'Die Frist dazu wird abgeschlossen. Die Berechnung zeigt wieder die vorige Feststellung.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, propertyId: data.property.id, id: s.id })
  const open = data.statements.find((s) => s.id === shown)
  return (
    <>
      <Card flush title="Erklärungen und Anzeigen">
        <Table rows={data.statements} rowKey={(s) => s.id} onRow={(s) => setShown(s.id)} columns={[
          { key: 'date', label: 'Zum', type: 'date', width: 110 },
          { key: 'reason', label: 'Grund', render: (s) => <div className="max-md:py-1"><div>{REASONS[s.reason].label}</div><div className="md:hidden"><State s={s} /></div></div> },
          { key: 'value', label: data.property.state === 'HE' ? 'Messbetrag' : 'Wert', type: 'money', wide: true, value: (s) => (s.reason === 'end' ? null : (s.value ?? s.base)) },
          { key: 'state', label: 'Stand', wide: true, sortable: false, render: (s) => <State s={s} /> },
          { key: 'menu', label: '', width: 44, sortable: false, render: (s) => (
            <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
              { label: 'Eingabehilfe', onSelect: () => setShown(s.id) },
              mayFile && !s.filedOn && { label: 'Als abgegeben eintragen', onSelect: () => setFiling(s) },
              mayWrite && !s.filedOn && { label: 'Ändern', onSelect: () => onChange(s) },
              mayWrite && !s.filedOn && data.statements.length > 1 && { label: 'Löschen', danger: true, onSelect: () => void drop(s) },
            ]} />
          ) },
        ]} />
      </Card>
      {open && (
        <Sheet open size="lg" onClose={() => setShown(null)} title={`Eingabehilfe ${REASONS[open.reason].label}`} hint={`Auf den ${formatDate(open.date)}, ${REASONS[open.reason].law}`} footer={
          <>
            <Button href={fileUrl(`propertyTax/${client.id}/${data.property.id}/statements/${open.id}/declaration.csv`)}>CSV</Button>
            <Button href={fileUrl(`propertyTax/${client.id}/${data.property.id}/statements/${open.id}/declaration.pdf`)}>PDF</Button>
            {mayFile && !open.filedOn && <Button look="primary" onClick={() => setFiling(open)}>Als abgegeben eintragen</Button>}
          </>
        }>
          <div className="grid gap-5">
            {open.missing.length > 0 && <Callout tone="warn" title="Hier fehlt noch etwas">{open.missing.join('; ')}</Callout>}
            <p className="text-muted">{NO_SEND}</p>
            {open.form.map((part) => (
              <section key={part.title}>
                <h3 className="font-semibold border-b border-line pb-1 mb-1">{part.title}</h3>
                <dl>
                  {part.rows.map((r, i) => (
                    <div key={i} className="grid grid-cols-[28px_1fr_1fr] gap-3 py-1">
                      <span className="text-faint text-right tabular-nums" title={r.line ? `Zeile ${r.line}` : undefined}>{r.line}</span>
                      <dt className="text-muted">{r.label}</dt>
                      <dd className="font-medium break-words">{r.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </Sheet>
      )}
      {filing && <FilingDialog propertyId={data.property.id} row={filing} onClose={() => setFiling(null)} />}
    </>
  )
}

function FilingDialog({ propertyId, row, onClose }: { propertyId: number; row: StatementRow; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [ticket, setTicket] = useState('')
  const file = api.propertyTax.fileStatement.useMutation({ success: 'Abgabe eingetragen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Abgabe eintragen" hint="Danach lassen sich die Angaben nicht mehr ändern." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="filed" busy={file.isPending}>Eintragen</Button></>}>
      <Form id="filed" className="grid gap-4" onSubmit={() => date && file.mutate({ clientId: client.id, propertyId, id: row.id, date, ticket: ticket || null })}>
        <Field label="Abgegeben am"><DateInput value={date} onChange={setDate} /></Field>
        <Field label="Transferticket"><TextInput value={ticket} onChange={setTicket} /></Field>
      </Form>
    </Dialog>
  )
}

const changeReasons: Reason[] = ['value', 'kind', 'both', 'owner', 'end']
const farmLines = ['27', '29', '40', '41']
const commonLines = ['30', '32', '33', '34', '36', '48']
/** Lines of the notice of change that make sense for this property, the usual ones first. */
function linesFor(kind: Kind): { common: string[]; rare: string[] } {
  const fits = Object.keys(CHANGES).filter((line) => (kind === 'farm' ? farmLines.includes(line) || Number(line) >= 43 : !farmLines.includes(line)))
  const usual = kind === 'farm' ? [...farmLines, '48'] : commonLines
  return { common: fits.filter((line) => usual.includes(line)), rare: fits.filter((line) => !usual.includes(line)) }
}

/** A change of the property: reported once a year until 31 March. */
export function StatementDialog({ data, row, onClose }: { data: Detail; row: StatementRow | null; onClose: () => void }) {
  const client = useClient()
  const { property } = data
  const before = data.statements.find((s) => (row ? s.date < row.date : true))
  const [reason, setReason] = useState<Reason>(row?.reason ?? 'value')
  const [changedOn, setChangedOn] = useState<string | null>(row?.changedOn ?? null)
  const [changes, setChanges] = useState<string[]>(row?.changes ?? [])
  const [text, setText] = useState(row?.text ?? '')
  const [facts, setFacts] = useState<Facts>(row?.facts ?? before!.facts)
  const [due, setDue] = useState<string | null>(row?.reason === 'main' ? row.due : null)
  const [error, setError] = useState<{ text: string; field?: string } | null>(null)
  const save = api.propertyTax.saveStatement.useMutation({ success: row ? 'Gespeichert' : 'Änderung angelegt', onSuccess: onClose, onError: (e) => (setError({ text: e.message, field: e.field }), true) })
  const main = reason === 'main' || reason === 'new'
  const lines = linesFor(facts.kind)
  const boxes = (list: string[]) => (
    <div className="grid sm:grid-cols-2 gap-x-6">
      {list.map((line) => <Checkbox key={line} checked={changes.includes(line)} onChange={(on) => setChanges(on ? [...changes, line].sort() : changes.filter((c) => c !== line))} label={CHANGES[line]} />)}
    </div>
  )
  const known = changedOn ? noticeDue(changedOn, property.state) : null
  const changeKind = (kind: Kind) => {
    const fresh = emptyFacts(kind)
    setFacts(kind === 'farm' || facts.kind === 'farm' ? fresh : { ...facts, kind, living: fresh.living, buildings: kind === 'vacant' ? [] : facts.buildings.length ? facts.buildings : fresh.buildings, farm: null })
  }
  return (
    <Dialog open size="lg" onClose={onClose} title={row ? REASONS[row.reason].label : 'Änderung melden'} hint={property.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="statement" busy={save.isPending}>Speichern</Button></>}>
      <Form id="statement" className="grid gap-6" onSubmit={() => save.mutate({ clientId: client.id, propertyId: property.id, id: row?.id, reason, changedOn, facts, changes, text, due })}>
        <Fields columns={2}>
          {!main && <Field label="Art der Feststellung"><Select value={reason} onChange={setReason} options={changeReasons.map((r) => ({ value: r, label: REASONS[r].label }))} /></Field>}
          {reason !== 'main' && <Field label={reason === 'new' ? 'Entstanden am' : 'Geändert am'} error={error?.field === 'changedOn' ? error.text : undefined} hint={known ? `Zählt ab 1. Januar ${Number(changedOn!.slice(0, 4)) + 1}, anzuzeigen bis ${formatDate(known.due)} (${known.law})` : undefined}><DateInput value={changedOn} onChange={setChangedOn} /></Field>}
          {reason === 'main' && <Field label="Frist laut Aufforderung" hint="Nur, wenn das Finanzamt eine Frist gesetzt hat"><DateInput value={due} onChange={setDue} /></Field>}
        </Fields>
        {!main && (
          <>
            <div className="grid gap-2">
              <p className="text-sm font-medium text-muted">Was hat sich geändert?</p>
              {boxes(lines.common)}
              <Details label="Weitere Gründe" open={lines.rare.some((line) => changes.includes(line))}>{boxes(lines.rare)}</Details>
            </div>
            <Field label="Beschreibung für das Finanzamt"><TextArea rows={3} value={text} onChange={setText} /></Field>
          </>
        )}
        {reason !== 'end' && reason !== 'owner' && (
          <>
            {(reason === 'kind' || reason === 'both' || main) && <Fields columns={2}><Field label="Art des Grundstücks"><Select value={facts.kind} onChange={changeKind} options={KINDS} /></Field></Fields>}
            <FactsForm state={property.state} place={property.place} parcels={property.parcels} facts={facts} onChange={setFacts} />
            <Result state={property.state} facts={facts} year={changedOn ? Number(changedOn.slice(0, 4)) + 1 : data.view.year} before={before && before.id !== row?.id ? before.facts : undefined} rate={data.view.rate} />
          </>
        )}
        {reason === 'owner' && <p className="text-muted">Den Verkauf meldet der Notar. Eine eigene Anzeige brauchen Sie nur für Gebäude auf fremdem Grund und Boden (§ 228 Abs. 2 BewG). Neue Eigentümer und Anteile ändern Sie in den Stammdaten.</p>}
        {reason === 'end' && <p className="text-muted">Ab dem folgenden Jahr fällt keine Grundsteuer mehr an, zum Beispiel weil das Grundstück aufgeteilt oder ganz befreit wurde.</p>}
        {error && error.field !== 'changedOn' && <p className="text-bad" role="alert">{error.text}</p>}
      </Form>
    </Dialog>
  )
}
