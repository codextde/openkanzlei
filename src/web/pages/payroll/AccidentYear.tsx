import { useState } from 'react'
import { FileText } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, cx, Empty, Output, Table } from '../../kit/index.ts'
import { file, plural, SubmittedDialog } from './parts.tsx'

type Data = Out<'payroll', 'year'>
type Proof = Data['proofs'][number]
const states = { open: 'bereit', submitted: 'abgegeben', replaced: 'später storniert' } as const

/** Pay and hours for the accident insurance, and the Lohnnachweise made of them. */
export function AccidentYear({ year, data }: { year: number; data: Data }) {
  const client = useClient()
  const may = useCan('lohn:commit')
  const [ticking, setTicking] = useState<Proof | null>(null)
  const submit = api.payroll.submitProof.useMutation({ success: 'Als abgegeben vermerkt', onSuccess: () => setTicking(null) })
  const correct = api.payroll.correctProof.useMutation({ success: 'Stornierung und neuer Nachweis liegen bereit' })
  return (
    <>
      {data.accident.map((a, i) => (
        <Card key={i} title={`Berufsgenossenschaft: Entgelt und Arbeitsstunden${data.accident.length > 1 ? `, ${a.account.firm || 'neue Unternehmensnummer'}` : ''}`} flush actions={i === 0 && a.rows.length > 0 && <Output size="sm" files={[{ label: 'Excel', href: file(client.id, `accident?year=${year}`) }]} />}>
          <p className="px-4 pb-3 text-muted">{`${a.account.name || 'Berufsgenossenschaft noch nicht eingetragen'}${i === 0 && data.bg.member ? `, Mitgliedsnummer ${data.bg.member}` : ''}.${a.rows.length ? ` ${formatDate(a.from)} bis ${formatDate(a.to)}.` : ''}${a.cap ? ` Je Person zählen höchstens ${formatEuro(a.cap)}.` : ''}`}</p>
          {a.needsCap && <div className="px-4 pb-3"><Callout tone="warn">Jemand verdient mehr als das Zweifache der Bezugsgröße. Gemeldet wird höchstens der Höchstjahresarbeitsverdienst der Satzung. Bitte in den Lohneinstellungen eintragen.</Callout></div>}
          <Table rows={a.rows} rowKey={(r) => r.nr} empty={<Empty title="Noch nichts abgerechnet" />} columns={[
            { key: 'nr', label: 'Tarifstelle', width: 110, render: (r) => r.nr || <span className="text-bad">fehlt</span> }, { key: 'name', label: 'Bezeichnung' }, { key: 'people', label: 'Personen', type: 'number', width: 90 }, { key: 'hours', label: 'Stunden', type: 'number', width: 100 }, { key: 'pay', label: 'Entgelt', type: 'money', width: 140, total: true },
            { key: 'fee', label: 'Beitrag, geschätzt', type: 'money', width: 150, wide: true, value: (r) => (r.rate === null ? null : Math.round((r.pay * r.rate) / 1000)) },
          ]} />
        </Card>
      ))}
      <Card title={`Lohnnachweis ${year}`} flush>
        <p className="px-4 pb-3 text-muted">Zuerst die Abfrage der Stammdaten, dann der Nachweis bis zum 16. Februar. Eingegeben im SV-Meldeportal oder als Datei unter Meldungen, Reiter „Dateien“. Die Beitragsabrechnung nennt die Namen dahinter und gehört zu den Lohnunterlagen.</p>
        {data.proofs.flatMap((p) => (p.change ? [(
          <div key={p.id} className="px-4 pb-3">
            <Callout tone="warn" title={`${p.title}: heute anders`} actions={may && <Button size="sm" busy={correct.isPending} onClick={() => correct.mutate({ clientId: client.id, id: p.id })}>{p.change.now === null ? 'Stornieren' : 'Stornieren und neu melden'}</Button>}>
              {p.change.now === null ? 'Dafür gibt es keinen Grund mehr: Es arbeitet wieder jemand, oder Unfallversicherung und Unternehmensnummer sind andere.' : p.change.now === p.change.before ? 'Der Grund, die Stunden oder die Verteilung auf die Tarifstellen haben sich seit der Abgabe geändert.' : `Gemeldet sind ${formatEuro(p.change.before)}, heute sind es ${formatEuro(p.change.now)}.`}
            </Callout>
          </div>
        )] : []))}
        <Table rows={data.proofs} rowKey={(p) => p.id} empty={<Empty title="Noch nichts fällig">Die Abfrage steht ab Dezember hier, der Nachweis nach der Abrechnung für Dezember. Endet der Betrieb oder wechselt die Unfallversicherung, früher.</Empty>} columns={[
          { key: 'due', label: 'Bis', type: 'date', width: 120, value: (p) => p.submittedAt ?? p.due, render: (p) => <span className={cx(p.state === 'open' && p.due < today() && 'text-bad font-medium')}>{p.state === 'open' ? formatDate(p.due) : `am ${formatDate(p.submittedAt)}`}</span> },
          { key: 'title', label: 'Meldung', render: (p) => <><div>{p.title}</div><div className="text-sm text-muted">{p.state === 'open' && p.gaps.length ? `Es fehlt: ${p.gaps.join(', ')}` : p.carrier}</div></> },
          { key: 'state', label: 'Stand', width: 180, wide: true, render: (p) => (p.state === 'open' && p.gaps.length ? <Badge tone="bad">{plural(p.gaps.length, 'Angabe fehlt', 'Angaben fehlen')}</Badge> : <Badge tone={p.state === 'submitted' ? 'good' : undefined}>{p.state === 'submitted' && p.ticket ? p.ticket : states[p.state]}</Badge>) },
          { key: 'x', label: '', width: 210, render: (p) => <div className="flex justify-end gap-2">{p.list && <Button size="sm" look="quiet" icon={FileText} href={file(client.id, `accident-proof/${p.id}`)} aria-label="Beitragsabrechnung als PDF"><span className="hidden sm:inline">PDF</span></Button>}{may && p.state === 'open' && <Button size="sm" onClick={() => setTicking(p)}>Abgegeben</Button>}</div> },
        ]} />
      </Card>
      {ticking && <SubmittedDialog title={`${ticking.title}: abgegeben`} text="Eingegeben im SV-Meldeportal. Ändert sich danach der Lohn des Jahres, steht es hier und wartet auf Sie." busy={submit.isPending} onClose={() => setTicking(null)} onSave={(v) => submit.mutate({ clientId: client.id, id: ticking.id, ...v })} />}
    </>
  )
}
