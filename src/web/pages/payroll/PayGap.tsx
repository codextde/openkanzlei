import { useState } from 'react'
import { FileText, Pencil, Users } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, Checkbox, Combobox, DateInput, Dialog, Empty, Facts, Field, Fields, Form, NumberInput, Output, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { file, plural } from './parts.tsx'

type Report = Out<'payroll', 'payGap'>
const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 1 })
const share = (n: number | null) => (n === null ? <span className="text-muted">zu wenige</span> : `${n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).replace('-', '−')} %`)
const quarters = ['Unteres Viertel', 'Zweites Viertel', 'Drittes Viertel', 'Oberstes Viertel']

/** Pay of women and men in a year, and the answer to the request of one person (EntgTranspG). */
export function PayGap({ year }: { year: number }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data: y } = api.payroll.payGap.use({ clientId: client.id, year })
  const [dialog, setDialog] = useState<'groups' | 'request' | null>(null)
  if (!y) return <Spinner />
  if (!y.months) return <Card><Empty icon={Users} title="Noch keine festgeschriebene Abrechnung">{`Der Vergleich entsteht aus den Abrechnungen für ${year}.`}</Empty></Card>
  const { report: r, staff } = y
  const gaps = [{ name: 'Gesamtes Entgelt', ...r.total }, { name: 'Grundentgelt', ...r.basic }, { name: 'Ergänzendes und variables Entgelt', ...r.variable }]
  const parts = [{ name: 'Mit ergänzendem oder variablem Entgelt', people: null as number | null, ...r.withVariable }, ...(r.quartiles ?? []).map((q, i) => ({ name: `${quarters[i]} der Entgelte`, ...q }))]
  const crew = [{ name: 'Alle', all: staff.all, women: staff.women.all, men: staff.men.all }, { name: 'Vollzeit', all: staff.women.fullTime + staff.men.fullTime, women: staff.women.fullTime, men: staff.men.fullTime }, { name: 'Teilzeit', all: staff.women.partTime + staff.men.partTime, women: staff.women.partTime, men: staff.men.partTime }]
  return (
    <>
      <Card title={`Entgelt von Frauen und Männern ${year}`} flush actions={<div className="flex flex-wrap justify-end gap-2">
        <Output size="sm" files={[{ label: 'PDF', href: file(client.id, `pay-gap?year=${year}`) }, { label: 'Excel', href: file(client.id, `pay-gap?year=${year}&format=xlsx`) }]} />
        <Button size="sm" look="primary" onClick={() => setDialog('request')}>Auskunft erteilen</Button>
      </div>}>
        <p className="px-4 pb-3 text-muted">{`Unterschied je bezahlter Stunde in Prozent des Entgelts der Männer, aus ${plural(y.months, 'abgerechnetem Monat', 'abgerechneten Monaten')}. Ein Minus heißt: Frauen bekommen mehr. Eine Zahl steht nur da, wenn mindestens ${y.fewest} Frauen und ${y.fewest} Männer dahinter stehen.`}</p>
        <Table rows={gaps} rowKey={(g) => g.name} columns={[
          { key: 'name', label: 'Entgeltgefälle', sortable: false }, { key: 'mean', label: 'Durchschnitt', type: 'number', width: 130, sortable: false, render: (g) => share(g.mean) }, { key: 'median', label: 'Median', type: 'number', width: 110, sortable: false, render: (g) => share(g.median) },
        ]} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Card title="Anteile" flush>
          <Table rows={parts} rowKey={(p) => p.name} columns={[
            { key: 'name', label: 'Gruppe', sortable: false }, { key: 'women', label: 'Frauen', type: 'number', width: 100, sortable: false, render: (p) => share(p.women) }, { key: 'men', label: 'Männer', type: 'number', width: 100, sortable: false, render: (p) => share(p.men) },
          ]} />
        </Card>
        <Card title="Beschäftigte im Durchschnitt der Monate" flush>
          <Table rows={crew} rowKey={(c) => c.name} columns={[
            { key: 'name', label: `Vollzeit ab ${number(y.fullWeek)} Stunden`, sortable: false }, { key: 'all', label: 'Alle', type: 'number', width: 80, sortable: false, render: (c) => number(c.all) }, { key: 'women', label: 'Frauen', type: 'number', width: 80, sortable: false, render: (c) => number(c.women) }, { key: 'men', label: 'Männer', type: 'number', width: 80, sortable: false, render: (c) => number(c.men) },
          ]} />
        </Card>
      </div>
      <Card title="Gleiche oder gleichwertige Arbeit" flush actions={mayWrite && <Button size="sm" icon={Pencil} onClick={() => setDialog('groups')}>Gruppen und Kriterien</Button>}>
        <p className="px-4 pb-3 text-muted">Ohne Zuordnung bildet jede Stellenbezeichnung eine Gruppe, bei Tarifentgelt jede Entgeltgruppe. Fassen Sie zusammen, was nach Ausbildung, Verantwortung und Belastung vergleichbar ist.</p>
        <Table rows={r.groups} rowKey={(g) => g.name} columns={[
          { key: 'name', label: 'Gruppe' }, { key: 'women', label: 'Frauen', type: 'number', width: 80 }, { key: 'men', label: 'Männer', type: 'number', width: 80 },
          { key: 'total', label: 'Gefälle gesamt', type: 'number', width: 130, value: (g) => g.total.mean, render: (g) => share(g.total.mean) }, { key: 'median', label: 'Median', type: 'number', width: 110, wide: true, value: (g) => g.total.median, render: (g) => share(g.total.median) },
          { key: 'basic', label: 'Grundentgelt', type: 'number', width: 120, wide: true, value: (g) => g.basic.mean, render: (g) => share(g.basic.mean) }, { key: 'variable', label: 'Variabel', type: 'number', width: 110, wide: true, value: (g) => g.variable.mean, render: (g) => share(g.variable.mean) },
        ]} />
      </Card>
      <Card title="Was gilt"><div className="flex flex-col gap-2 text-muted">{y.legalState.map((t) => <p key={t}>{t}</p>)}</div></Card>
      {dialog === 'groups' && <GroupsDialog y={y} onClose={() => setDialog(null)} />}
      {dialog === 'request' && <RequestDialog y={y} onClose={() => setDialog(null)} />}
    </>
  )
}

function GroupsDialog({ y, onClose }: { y: Report; onClose: () => void }) {
  const client = useClient()
  const [groups, setGroups] = useState(y.settings.groups)
  const [fullWeek, setFullWeek] = useState(y.settings.fullWeek)
  const [criteria, setCriteria] = useState(y.settings.criteria)
  const save = api.payroll.savePayGapSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Gruppen und Kriterien" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="pay-groups" busy={save.isPending}>Speichern</Button></>}>
      <Form id="pay-groups" onSubmit={() => save.mutate({ clientId: client.id, groups, fullWeek, criteria })} className="flex flex-col gap-4">
        {y.titles.length > 0 && <p className="text-muted">Stellen mit gleicher oder gleichwertiger Arbeit bekommen denselben Namen.</p>}
        <Fields>{y.titles.map((t) => <Field key={t.title} label={`${t.title} (${t.people})`}><TextInput value={groups[t.title]} placeholder={t.title} maxLength={80} onChange={(g) => setGroups({ ...groups, [t.title]: g })} /></Field>)}</Fields>
        <Field label="Wochenstunden einer Vollzeitstelle" hint="Leer: die häufigste Arbeitszeit im Betrieb"><NumberInput value={fullWeek} placeholder={number(y.fullWeek)} onChange={setFullWeek} /></Field>
        <Field label="Wie wird das Entgelt festgelegt?" hint="Steht so in jeder Auskunft (§ 11 Abs. 2 EntgTranspG)"><TextArea rows={4} maxLength={1500} value={criteria} onChange={(t) => setCriteria(t || null)} /></Field>
      </Form>
    </Dialog>
  )
}

function RequestDialog({ y, onClose }: { y: Report; onClose: () => void }) {
  const client = useClient()
  const [employeeId, setEmployee] = useState<number | null>(null)
  const [received, setReceived] = useState<string | null>(today())
  const [parts, setParts] = useState<string[]>([])
  const ready = employeeId !== null && received !== null
  const { data: a, error } = api.payroll.payRequest.use(ready ? { clientId: client.id, employeeId, year: y.year, received, parts } : false, { keepPrevious: false })
  const others = a?.other === 'm' ? 'Männer' : 'Frauen'
  return (
    <Dialog open onClose={onClose} title="Auskunft nach dem Entgelttransparenzgesetz" footer={<><Button onClick={onClose}>Schließen</Button><Button look="primary" icon={FileText} disabled={!a} href={a && ready ? file(client.id, `pay-request?year=${y.year}&employee=${employeeId}&received=${received}&parts=${parts.join(',')}`) : undefined}>Brief als PDF</Button></>}>
      <div className="flex flex-col gap-4 min-h-72">
        <p className="text-muted">{`Den Anspruch haben Beschäftigte in Betrieben mit in der Regel mehr als 200 Beschäftigten (§ 12 Abs. 1 EntgTranspG), hier sind es im Durchschnitt ${number(y.staff.all)}. Sie antworten in Textform.`}</p>
        <Fields>
          <Field label="Wer fragt?"><Combobox value={employeeId === null ? null : String(employeeId)} onChange={(id) => setEmployee(id ? Number(id) : null)} options={y.people.map((p) => ({ value: String(p.id), label: p.name }))} placeholder="Name" /></Field>
          <Field label="Anfrage erhalten am"><DateInput value={received} onChange={setReceived} /></Field>
        </Fields>
        {y.parts.length > 0 && (
          <div>
            <p className="font-medium mb-1">Einzelne Bestandteile, höchstens zwei</p>
            <div className="grid sm:grid-cols-2 gap-x-4">{y.parts.map((p) => <Checkbox key={p.nr} checked={parts.includes(p.nr)} disabled={parts.length >= 2 && !parts.includes(p.nr)} onChange={(on) => setParts(on ? [...parts, p.nr] : parts.filter((nr) => nr !== p.nr))} label={p.name} />)}</div>
          </div>
        )}
        {error && <Callout tone="bad">{error.message}</Callout>}
        {a && <Facts items={[
          ['Vergleichstätigkeit', a.group], ['Zu beantworten bis', <span key="due" className={a.late ? 'text-bad' : undefined}>{formatDate(a.due)}</span>],
          [`Median der ${others}`, a.answer ? `${formatEuro(a.answer.gross)} im Monat bei ${number(a.fullWeek)} Wochenstunden` : `Keine Angabe: Weniger als sechs ${others} in dieser Gruppe (§ 12 Abs. 3 EntgTranspG)`],
          ...(a.answer?.parts ?? []).map((p): [string, string] => [p.name, formatEuro(p.amount)]),
        ]} />}
        {a && !a.criteria && !a.table && <Callout tone="warn">Im Brief steht nur, dass das Entgelt im Arbeitsvertrag vereinbart ist. Die Kriterien tragen Sie unter „Gruppen und Kriterien“ ein.</Callout>}
      </div>
    </Dialog>
  )
}
