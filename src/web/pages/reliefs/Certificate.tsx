import { useState } from 'react'
import { ChevronLeft, FileDown, PenLine, Plus, Table2 } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { type Certificate, certificateLaw, contractCosts, emptyCertificateYear, questionsOf, staffMonths } from '~/core/tax/reliefs/certificate.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, Empty, Facts, Spinner, Table } from '../../kit/index.ts'
import { Line, Missing, stateName } from '../dutyReports/shared.tsx'
import { contractNames, type Edit, Editors } from './CertificateEditors.tsx'
import { hoursText } from './shared.tsx'

export type CertificateData = Out<'reliefs', 'certificate'>

/** Answers for the certificate of the BSFZ, one project at a time. */
export function CertificatePage({ id, onBack }: { id: number; onBack: () => void }) {
  const client = useClient()
  const mayWrite = useCan('steuern:write')
  const { data: found, error } = api.reliefs.certificate.use({ clientId: client.id, id })
  const [edit, setEdit] = useState<Edit | null>(null)
  const save = api.reliefs.saveCertificate.useMutation({ success: 'Gespeichert', onSuccess: () => setEdit(null) })
  if (error) return <Empty title={error.message} action={<Button onClick={onBack}>Zu den Vorhaben</Button>} />
  if (!found) return <Spinner />
  const { project, data, years } = found
  const file = (name: string) => fileUrl(`reliefs/${client.id}/certificate/${id}/${name}`)
  const change = (what: Edit) => mayWrite && <Button size="sm" icon={PenLine} onClick={() => setEdit(what)}>Ändern</Button>
  const add = (what: Edit, label: string) => mayWrite && <Button size="sm" icon={Plus} onClick={() => setEdit(what)}>{label}</Button>
  const contractors = data.contract === 'none' ? [] : data.contractors
  const partners = data.cooperation ? data.partners : []
  const who = (key: string) => (key === 'own' ? client.name : (contractors.find((x) => x.id === key)?.name ?? ''))
  const rows = years.map((year) => data.years.find((y) => y.year === year) ?? emptyCertificateYear(year))
  const none = (text: string) => <p className="px-4 py-3 text-muted">{text}</p>
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" look="quiet" icon={ChevronLeft} onClick={onBack}>Alle Vorhaben</Button><span className="flex-1" />
        <Button size="sm" icon={FileDown} href={file('sheet.pdf')}>PDF</Button><Button size="sm" icon={Table2} href={file('sheet.csv')}>CSV</Button>
      </div>
      <Callout title={`Antrag auf Bescheinigung: ${project.title}`}>Die Antworten geben Sie im Portal der Bescheinigungsstelle ein, in dieser Reihenfolge. Senden kann das Programm sie nicht, weil es dafür kein Datenformat gibt.</Callout>
      <Missing items={found.gaps} />
      <Card title="Angaben" actions={change('main')}>
        <Facts columns={2} items={[['Laufzeit', `${formatDate(project.start)} bis ${project.end ? formatDate(project.end) : 'offen'}`], ['Forschungszweig', data.field || 'offen'], ['Eigene Arbeiten', data.own ? 'Ja' : 'Nein'], ['In Auftrag gegeben', contractNames[data.contract]], ['Kooperation', data.cooperation ? 'Ja' : 'Nein'], ['Verwertung', data.use || 'offen'], ['Schlagworte', data.keywords.join(', ') || 'offen'], ['Schon beschieden', data.previous ? `Vorhaben ${data.previous}` : 'Nein']]} />
      </Card>
      <Card title="Beschreibung" actions={change('texts')}>
        <div className="grid gap-4">
          {questionsOf(data).map((q) => (
            <div key={q.key}>
              <p className="flex justify-between gap-3 font-medium"><span>{q.label}</span><span className="text-sm text-muted tabular-nums font-normal whitespace-nowrap">{data[q.key].length.toLocaleString('de-DE')} von {q.limit.toLocaleString('de-DE')} Zeichen</span></p>
              <p className={data[q.key] ? 'whitespace-pre-line' : 'text-muted'}>{data[q.key] || q.hint}</p>
            </div>
          ))}
        </div>
      </Card>
      {data.contract !== 'none' && (
        <Card flush title="Auftragnehmer" actions={add({ contractor: contractors.length }, 'Auftragnehmer')}>
          {contractors.length ? <ul>{contractors.map((x, n) => <Line key={x.id} title={x.name || 'Noch unbekannt'} sub={[x.kind, stateName(x.country)].filter(Boolean).join(', ')} value={formatEuro(years.reduce((s, y) => s + (x.costs[y] ?? 0), 0))} onClick={() => setEdit({ contractor: n })} />)}</ul> : none('Noch niemand eingetragen.')}
        </Card>
      )}
      {data.cooperation && (
        <Card flush title="Kooperationspartner" actions={add({ partner: partners.length }, 'Partner')}>
          {partners.length ? <ul>{partners.map((x, n) => <Line key={x.id} title={x.name} sub={[x.kind, stateName(x.country)].filter(Boolean).join(', ')} onClick={() => setEdit({ partner: n })} />)}</ul> : none('Noch niemand eingetragen.')}
        </Card>
      )}
      <Card flush title="Arbeitsplan" actions={add({ pack: data.packages.length }, 'Arbeitspaket')}>
        {data.packages.length ? <ul>{data.packages.map((w, n) => <Line key={n} title={w.title} sub={[`${formatMonth(w.from)} bis ${formatMonth(w.to)}`, w.by.map(who).filter(Boolean).join(', ')].filter(Boolean).join(', ')} value={w.hours ? `${hoursText(w.hours)} Stunden` : `${hoursText(w.months)} Monate`} onClick={() => setEdit({ pack: n })} />)}</ul> : none('Das Portal verlangt mindestens ein Arbeitspaket.')}
      </Card>
      <Card flush title="Kosten und Personal">
        <Table rows={rows} rowKey={(y) => y.year} onRow={mayWrite ? (y) => setEdit({ year: y.year }) : undefined} columns={[
          { key: 'year', label: 'Jahr', render: (y) => y.year },
          { key: 'pay', label: 'Personalkosten', type: 'money', total: true },
          { key: 'months', label: 'Personenmonate', type: 'number', value: staffMonths, render: (y) => hoursText(staffMonths(y)) },
          { key: 'contracts', label: 'Aufträge', type: 'money', wide: true, total: true, value: (y) => contractCosts(data, y.year) },
          { key: 'rest', label: 'Sachkosten und Sonstiges', type: 'money', wide: true, total: true, value: (y) => y.material + y.misc },
        ]} />
      </Card>
      <Card flush title="Wirtschaftsgüter" actions={add({ asset: data.assets.length }, 'Wirtschaftsgut')}>
        {data.assets.length ? <ul>{data.assets.map((a, n) => <Line key={n} title={a.name} sub={[a.maker, a.model, a.count > 1 && `${a.count} Stück`].filter(Boolean).join(', ')} value={formatEuro(a.price)} onClick={() => setEdit({ asset: n })} />)}</ul> : none('Nur Maschinen und Geräte über 800 € je Stück, angeschafft nach dem 27.03.2024 und nur für das Vorhaben genutzt.')}
      </Card>
      <p className="text-sm text-muted">Fragen und Zeichenzahlen: {certificateLaw.source}.</p>
      {edit !== null && <Editors edit={edit} found={found} busy={save.isPending} onClose={() => setEdit(null)} onSave={mayWrite ? (next: Certificate) => save.mutate({ clientId: client.id, id, data: next }) : undefined} />}
    </>
  )
}
