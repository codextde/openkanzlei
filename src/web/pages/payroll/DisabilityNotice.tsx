import { useState } from 'react'
import { Download, FileText, Pencil } from 'lucide-react'
import { formatDate, formatMonth, monthNames, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, Dialog, Empty, Facts, Field, Form, NumberInput, Table, TextInput } from '../../kit/index.ts'
import { DisabilityProof } from './DisabilityProof.tsx'
import { file, plural, SubmittedDialog } from './parts.tsx'

export type DisabilityYear = Out<'payroll', 'disabilityYear'>
type Month = DisabilityYear['months'][number]
const times = { 1: '', 2: 'unter 18 Stunden, zugelassen', 3: 'unter 18 Stunden, Altersteilzeit oder Teilzeitausbildung', 4: '', 5: 'unter 18 Stunden, Zulassung beantragt' } as const

/** The yearly notice of § 163 SGB IX: figures of the months, list of persons, files for IW-Elan. */
export function DisabilityNotice({ year }: { year: number }) {
  const client = useClient()
  const [mayWrite, maySubmit] = [useCan('lohn:write'), useCan('lohn:commit')]
  const { data: y } = api.payroll.disabilityYear.use({ clientId: client.id, year })
  const [shown, setShown] = useState<boolean | null>(null)
  const [dialog, setDialog] = useState<'months' | 'submit' | number | null>(null)
  const submit = api.payroll.submitDisabilityYear.useMutation({ success: 'Gespeichert', onSuccess: () => setDialog(null) })
  if (!y) return null
  const duty = (y.levy?.group ?? 0) > 0
  const open = shown ?? duty
  const path = (format = '') => file(client.id, `disability?year=${year}${format}`)
  const person = typeof dialog === 'number' ? dialog : null
  return (
    <Card title="Schwerbehinderte Menschen, Anzeige und Ausgleichsabgabe" flush actions={<div className="flex flex-wrap items-center justify-end gap-2">
      {y.submittedAt && <Badge tone="good">{`abgegeben ${formatDate(y.submittedAt)}`}</Badge>}
      {open && <><Button size="sm" icon={FileText} href={path()}>PDF</Button><Button size="sm" icon={Download} href={path('&format=xlsx')}>Excel</Button><Button size="sm" icon={Download} disabled={y.gaps.length > 0} href={y.gaps.length ? undefined : path('&format=elan')}>Für IW-Elan</Button></>}
      {open && maySubmit && (y.submittedAt ? <Button size="sm" look="quiet" onClick={() => submit.mutate({ clientId: client.id, year, sent: null })}>Wieder öffnen</Button> : <Button size="sm" look="primary" disabled={y.gaps.length > 0} onClick={() => setDialog('submit')}>Abgegeben</Button>)}
      {!duty && <Button size="sm" look="quiet" onClick={() => setShown(!open)}>{open ? 'Weniger' : 'Zahlen zeigen'}</Button>}
    </div>}>
      <p className="px-4 pb-3 text-muted">
        {!y.levy ? `Für ${year} gibt es noch keine Arbeitsplätze oder keine Beträge.`
          : duty ? `Ab 20 Arbeitsplätzen im Jahresdurchschnitt zeigen Arbeitgeber der Agentur für Arbeit bis ${formatDate(y.due)} ihre Zahlen an und zahlen bis dahin auch die Ausgleichsabgabe an das Integrationsamt (§§ 160, 163 SGB IX). Die Frist lässt sich nicht verlängern. Laden Sie die Dateien in das kostenlose Programm IW-Elan und senden Sie die Anzeige von dort.`
          : `Im Durchschnitt ${y.levy.average.toLocaleString('de-DE')} Arbeitsplätze. Unter 20 braucht es keine Anzeige, außer die Agentur für Arbeit fordert dazu auf (§ 163 Abs. 4 SGB IX).`}
        {y.open && y.levy && ' Die Beträge sind vorläufig.'}
      </p>
      {open && (
        <div className="flex flex-col gap-4 pb-4">
          {y.gaps.length > 0 && <div className="px-4"><Callout tone={duty && y.due < today() ? 'bad' : 'warn'} title="Für IW-Elan fehlt noch"><ul>{y.gaps.map((g) => <li key={g}>{g}</li>)}</ul></Callout></div>}
          <div className="grid gap-4 lg:grid-cols-[1fr_360px] items-start">
            <div>
              <Table rows={y.months} rowKey={(m) => m.month} columns={[
                { key: 'month', label: 'Monat', sortable: false, render: (m) => <>{monthNames[Number(m.month.slice(5)) - 1]}{m.typed && <span className="text-sm text-muted">, eingetragen</span>}</> },
                ...([['all', '1 Alle'], ['training', '2 Ausbildung'], ['except', '3 Ausnahmen'], ['jobs', '4 Zählen'], ['filled', '5 Besetzt']] as const).map(([key, label]) => ({ key, label, type: 'number' as const, sortable: false, total: y.months.reduce((n, m) => n + (m[key] ?? 0), 0).toLocaleString('de-DE') })),
              ]} />
            </div>
            <div className="px-4 flex flex-col gap-3">
              <Facts items={y.steps} />
              {mayWrite && <div><Button size="sm" icon={Pencil} onClick={() => setDialog('months')}>Monate eintragen</Button></div>}
              <p className="text-sm text-muted">Spalte 3: unter 18 Wochenstunden, höchstens acht Wochen, oder ruhend mit Vertretung. Werkstattrechnungen, Guthaben aus dem Vorjahr und Nebenbetriebe tragen Sie in IW-Elan ein.</p>
            </div>
          </div>
          <Table rows={y.people} rowKey={(p) => p.id} onRow={mayWrite ? (p) => setDialog(p.id) : undefined} empty={<Empty title="Niemand im Verzeichnis">Der Grad der Behinderung steht beim Mitarbeiter unter Sozialversicherung.</Empty>} columns={[
            { key: 'name', label: 'Verzeichnis', render: (p) => <><div>{p.name}</div><div className="text-sm text-muted">{[p.disability && `Grad ${p.disability.degree}${p.disability.equal ? ', gleichgestellt' : ''}`, `${p.hours.toLocaleString('de-DE')} Stunden`, p.away && `nicht da ${formatDate(p.away.from)} bis ${formatDate(p.away.to)}`, p.proof.replaced && 'mit Vertretung', p.limited && 'Freistellung in Altersteilzeit'].filter(Boolean).join(', ')}</div></> },
            { key: 'records', label: 'Eintrag', wide: true, render: (p) => p.records.map((r) => <div key={r.start}>{`${r.group} ab ${formatDate(r.start)}${r.end ? ` bis ${formatDate(r.end)}` : ''}`}{times[r.time] && <span className="text-sm text-muted">{`, ${times[r.time]}`}</span>}</div>) },
            { key: 'proof', label: 'Nachweis', wide: true, render: (p) => [p.proof.office, p.proof.reference].filter(Boolean).join(', ') },
            { key: 'gaps', label: 'Stand', width: 170, value: (p) => p.gaps.length, render: (p) => (p.gaps.length ? <Badge tone="bad">{plural(p.gaps.length, 'Angabe fehlt', 'Angaben fehlen')}</Badge> : p.records.length ? <Badge tone="good">vollständig</Badge> : <Badge>zählt nicht</Badge>) },
          ]} />
          {mayWrite && y.others.length > 0 && <div className="px-4 max-w-md"><Field label="Weitere Person mit Besonderheit" hint="Zum Beispiel ein Ehrenamt oder ein Bergmannsversorgungsschein"><Combobox value={null} onChange={(id) => setDialog(Number(id))} options={y.others.map((o) => ({ value: String(o.id), label: o.name }))} placeholder="Name" /></Field></div>}
        </div>
      )}
      {dialog === 'months' && <MonthsDialog y={y} onClose={() => setDialog(null)} />}
      {person !== null && <DisabilityProof y={y} id={person} onClose={() => setDialog(null)} />}
      {dialog === 'submit' && <SubmittedDialog title="Anzeige abgegeben" text="Gesendet aus IW-Elan. Die Ausgleichsabgabe überweisen Sie an das Integrationsamt, das IW-Elan nennt." busy={submit.isPending} onClose={() => setDialog(null)} onSave={(sent) => submit.mutate({ clientId: client.id, year, sent })} />}
    </Card>
  )
}

const keys = ['all', 'training', 'except', 'filled'] as const
const heads = ['1 Alle', '2 Ausbildung', '3 Ausnahmen', '5 Besetzt']
function MonthsDialog({ y, onClose }: { y: DisabilityYear; onClose: () => void }) {
  const client = useClient()
  const [typed, setTyped] = useState<Record<string, Partial<Record<(typeof keys)[number], number | null>>>>(Object.fromEntries(y.months.filter((m) => m.typed).map((m) => [m.month, { all: m.all, training: m.training, except: m.except, filled: m.filled }])))
  const [reference, setReference] = useState(y.reference)
  const save = api.payroll.saveDisabilityYear.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const base = (m: Month, k: (typeof keys)[number]) => (m.typed ? 0 : (m[k] ?? 0))
  const months = Object.fromEntries(y.months.flatMap((m) => {
    const t = typed[m.month]
    return t && keys.some((k) => t[k] !== null && t[k] !== undefined) ? [[m.month, Object.fromEntries(keys.map((k) => [k, t[k] ?? base(m, k)])) as Record<(typeof keys)[number], number>]] : []
  }))
  return (
    <Dialog open onClose={onClose} title={`Arbeitsplätze ${y.year}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="disability-months" busy={save.isPending}>Speichern</Button></>}>
      <Form id="disability-months" onSubmit={() => save.mutate({ clientId: client.id, year: y.year, months, reference })} className="flex flex-col gap-4">
        <p className="text-muted">Nur für Monate, die nicht hier abgerechnet sind, oder wenn die Zahl nicht stimmt. Leere Felder nehmen die Zahl aus der Abrechnung. Gezählt wird die höchste Zahl im Monat.</p>
        <div className="grid grid-cols-[90px_repeat(4,1fr)] gap-x-2 gap-y-1 items-center">
          <span />{heads.map((h) => <span key={h} className="text-sm text-muted">{h}</span>)}
          {y.months.map((m) => [
            <span key={m.month}>{monthNames[Number(m.month.slice(5)) - 1]}</span>,
            ...keys.map((k, i) => <NumberInput key={m.month + k} digits={0} aria-label={`${heads[i]} im ${formatMonth(m.month)}`} placeholder={!m.typed && m[k] !== null ? String(m[k]) : ''} value={typed[m.month]?.[k] ?? null} onChange={(v) => setTyped({ ...typed, [m.month]: { ...typed[m.month], [k]: v === null ? null : Math.max(0, Math.trunc(v)) } })} />),
          ])}
        </div>
        <Field label="Aktenzeichen beim Integrationsamt"><TextInput value={reference} onChange={(t) => setReference(t || null)} /></Field>
      </Form>
    </Dialog>
  )
}
