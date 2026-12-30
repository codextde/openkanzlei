import { useMemo, useState } from 'react'
import { CheckCircle2, FileText, Plus, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { reviewOf } from '~/core/tax/estate/later.ts'
import { nameOf } from '~/core/tax/estate/pieces.ts'
import { type Later as Event, type LaterKind, laterKinds } from '~/core/tax/estate/types.ts'
import { api } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Select, Split, Table } from '../../kit/index.ts'
import { Cash, Num } from '../advisory/shared.tsx'
import { type Editing, personName, Steps } from './shared.tsx'

const hints: Record<LaterKind, string> = {
  sale: 'Auch die Entnahme wesentlicher Betriebsgrundlagen, die Auflösung der Gesellschaft oder das Ende der Poolvereinbarung.', payroll: 'Summe aller Löhne über die ganze Frist von fünf oder sieben Jahren.', withdrawal: 'Entnahmen über Einlagen, Gewinne und 150.000 € hinaus, in der ganzen Frist.',
  family: 'Entnahmegrenze, Verfügungsbeschränkung oder Abfindungsregel ist innerhalb von 20 Jahren geändert.', limit: 'Mit diesem Erwerb zusammen kann die Grenze von 26 Mio. € überschritten sein.', home: 'Auszug oder Verkauf innerhalb von zehn Jahren ohne zwingenden Grund.', heritage: 'Verkauf innerhalb von zehn Jahren.',
  acquired: 'Schenkung oder Erbschaft von irgendwem innerhalb von zehn Jahren nach einem Erlass.',
}

export function Later({ id, e, r, place, open, later }: Editing & { later: Event[] }) {
  const client = useClient()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const [adding, setAdding] = useState(false)
  const [who, setWho] = useState('')
  const review = useMemo(() => reviewOf(e, later, place), [e, later, place])
  const notify = api.estate.notifyLater.useMutation({ success: 'Anzeige eingetragen' })
  const remove = api.estate.removeLater.useMutation({ success: 'Entfernt' })
  const button = mayWrite && r.acquirers.length > 0 && <Button size="sm" look={later.length ? 'plain' : 'primary'} icon={Plus} onClick={() => setAdding(true)}>Vorgang</Button>
  const touched = review.people.filter((p) => later.some((l) => l.who === p.id))
  const shown = review.result.acquirers.find((a) => a.id === (who || touched[0]?.id))
  return (
    <>
      <Split wide side={later.length > 0 && (
        <Card flush title="Steuer vorher und nachher">
          <Table rows={touched} rowKey={(p) => p.id} onRow={(p) => setWho(p.id)} columns={[
            { key: 'id', label: 'Erwerber', sortable: false, render: (p) => personName(e, p.id) }, { key: 'before', label: 'Bisher', type: 'money', sortable: false }, { key: 'after', label: 'Neu', type: 'money', sortable: false }, { key: 'more', label: 'Nachzahlung', type: 'money', total: true, sortable: false },
          ]} />
        </Card>
      )}>
        <Card flush title="Was nach dem Erwerb passiert ist" actions={later.length > 0 && button}>
          {later.length === 0 ? (
            <Empty title="Bisher nichts eingetragen" action={button}>Verkauf, zu hohe Entnahmen, verfehlte Lohnsumme, Auszug aus dem Familienheim: Tragen Sie es hier ein, auch wenn die Erklärung schon abgegeben ist. Das Programm rechnet die Steuer neu und schreibt die Anzeige.</Empty>
          ) : (
            <ul>
              {review.events.map((l) => (
                <li key={l.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3 border-t border-line first:border-t-0">
                  <div className="min-w-0 flex-1 basis-64">
                    <div className="font-medium">{l.title}</div>
                    <div className="text-sm text-muted">{[formatDate(l.date), personName(e, l.who)].filter(Boolean).join(', ')}{l.effect && `. ${l.effect}`}</div>
                    <div className="text-sm text-faint">{l.law}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {l.notified ? <Badge tone="good">Angezeigt am {formatDate(l.notified)}</Badge> : l.due ? <span className={l.due < today() ? 'text-bad font-medium' : ''}>Anzeige bis {formatDate(l.due)}</span> : null}
                    <Button size="sm" icon={FileText} onClick={() => open(`later.pdf?who=${l.who}`)}>Anzeige</Button>
                    {mayWrite && !l.notified && <Button size="sm" look="quiet" icon={CheckCircle2} aria-label="Heute angezeigt" title="Heute angezeigt" onClick={() => notify.mutate({ clientId: client.id, id: l.id, date: today() })} />}
                    {mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label="Entfernen" onClick={() => void confirm({ title: 'Vorgang entfernen?', text: 'Die Steuer wird dann wieder ohne ihn gerechnet.', action: 'Entfernen', danger: true }).then((ok) => ok && remove.mutate({ clientId: client.id, id: l.id }))} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {shown && later.length > 0 && <Card flush title={`Neue Berechnung für ${personName(e, shown.id)}`}><Steps steps={shown.steps} /></Card>}
      </Split>
      {adding && <Add id={id} e={e} r={r} onClose={() => setAdding(false)} />}
    </>
  )
}

function Add({ id, e, r, onClose }: Pick<Editing, 'id' | 'e' | 'r'> & { onClose: () => void }) {
  const client = useClient()
  const [x, setX] = useState<Omit<Event, 'id'>>({ kind: 'sale', who: e.acquirers[0]!.id, asset: '', date: today(), percent: 100, amount: 0, reinvested: false, notified: null })
  const set = (c: Partial<typeof x>) => setX({ ...x, ...c })
  const add = api.estate.addLater.useMutation({ success: 'Eingetragen', onSuccess: onClose })
  const general = x.kind === 'limit' || x.kind === 'acquired'
  const own = r.acquirers.find((a) => a.id === x.who)?.pieces ?? []
  const fits = e.assets.filter((a) => own.some((p) => p.asset === a.id) && (x.kind === 'home' ? a.home.area > 0 : x.kind === 'heritage' ? a.heritage > 0 : a.business !== null))
  const asset = fits.some((a) => a.id === x.asset) ? x.asset : (fits[0]?.id ?? '')
  const amount = { payroll: 'Erreichte Lohnsumme', withdrawal: 'Überentnahmen', limit: 'Wert des begünstigten Vermögens', acquired: 'Wert nach Schulden' }[x.kind as string]
  return (
    <Dialog open size="md" onClose={onClose} title="Vorgang eintragen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="add-later" busy={add.isPending} disabled={!general && !asset}>Eintragen</Button></>}>
      <Form id="add-later" className="grid gap-3.5" onSubmit={() => add.mutate({ clientId: client.id, caseId: id, ...x, asset: general ? '' : asset })}>
        <Field label="Was ist passiert" hint={hints[x.kind]}><Select value={x.kind} onChange={(kind: LaterKind) => set({ kind })} options={laterKinds} /></Field>
        <Fields>
          <Field label="Erwerber"><Select value={x.who} onChange={(who) => set({ who })} options={e.acquirers.map((a) => ({ value: a.id, label: personName(e, a.id) }))} /></Field>
          {!general && <Field label="Vermögen" hint={fits.length ? undefined : 'Dafür ist in diesem Fall nichts eingetragen.'}><Select value={asset} onChange={(v) => set({ asset: v })} options={fits.map((a) => ({ value: a.id, label: nameOf(e, a) }))} /></Field>}
          <Field label="Am"><DateInput value={x.date} onChange={(date) => date && set({ date })} /></Field>
          {x.kind === 'sale' && <Num label="Verkaufter Teil, %" value={x.percent} onChange={(percent) => set({ percent })} />}
          {amount && <Cash label={amount} value={x.amount} onChange={(n) => set({ amount: n })} />}
        </Fields>
        {x.kind === 'sale' && <Checkbox checked={x.reinvested} onChange={(reinvested) => set({ reinvested })} label="Der Erlös ist innerhalb von sechs Monaten wieder in begünstigtes Vermögen derselben Art geflossen" />}
      </Form>
    </Dialog>
  )
}
