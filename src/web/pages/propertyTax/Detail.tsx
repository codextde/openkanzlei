import { useState } from 'react'
import { ChevronLeft, FileDown, MoreHorizontal } from 'lucide-react'
import { useLocation, useParams } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { OWNERSHIP } from '~/core/tax/property/form.ts'
import { REASONS } from '~/core/tax/property/procedure.ts'
import { KINDS, modelOf, MODELS } from '~/core/tax/property/types.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, confirm, Empty, Facts, Menu, Page, Spinner, Split, Stat, Stats } from '../../kit/index.ts'
import { Notices } from './Notices.tsx'
import { Payments, RateButton } from './Payments.tsx'
import { PropertyDialog } from './PropertyDialog.tsx'
import { Remissions } from './Remissions.tsx'
import { type Detail, percent, type StatementRow, STATES, Steps, useRights, useTaxYear, YearSelect } from './shared.tsx'
import { StatementDialog, Statements } from './Statements.tsx'

const LIST = '/weitere-steuern?ansicht=grundsteuer'

export default function PropertyPage() {
  const client = useClient()
  const { id } = useParams<{ id: string }>()
  const [year, setYear, query] = useTaxYear()
  const { data, error } = api.propertyTax.get.use({ clientId: client.id, id: Number(id), year })
  if (error) return <Empty title={error.message} action={<Button href={LIST}>Zu den Grundstücken</Button>} />
  if (!data) return <Spinner />
  return <Property data={data} setYear={setYear} list={LIST + query} />
}

function Property({ data, setYear, list }: { data: Detail; setYear: (year: number) => void; list: string }) {
  const client = useClient()
  const [, go] = useLocation()
  const { mayWrite } = useRights()
  const [editing, setEditing] = useState(false)
  const [change, setChange] = useState<StatementRow | 'new' | null>(null)
  const { property: p, view: v } = data
  const remove = api.propertyTax.remove.useMutation({ success: 'Grundstück gelöscht', onSuccess: () => go(list) })
  const drop = async () => (await confirm({ title: `${p.name} löschen?`, text: 'Feststellungen, Bescheide und Fristen dazu verschwinden. Nach einem Verkauf tragen Sie besser den Tag in den Stammdaten ein.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: p.id })
  const open = data.statements.find((s) => !s.filedOn && s.due)
  const kind = (v.statement ?? data.statements[0])?.facts.kind
  const a = v.assessment
  return (
    <Page title={<span className="flex items-center gap-1"><Button look="quiet" size="sm" icon={ChevronLeft} aria-label="Zu den Grundstücken" href={list} />{p.name}</span>} hint={[p.street, [p.zip, p.place].filter(Boolean).join(' ')].filter(Boolean).join(', ')}
      actions={
        <>
          <YearSelect value={v.year} onChange={setYear} />
          <Menu trigger={(t) => <Button icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
            a !== null && { label: 'Berechnung als PDF', icon: FileDown, href: fileUrl(`propertyTax/${client.id}/${p.id}/calculation.pdf?year=${v.year}`) },
            mayWrite && { label: 'Stammdaten ändern', onSelect: () => setEditing(true) },
            mayWrite && { label: 'Löschen', danger: true, onSelect: () => void drop() },
          ]} />
          {mayWrite && !p.soldOn && <Button look="primary" onClick={() => setChange('new')}>Änderung melden</Button>}
        </>
      }>
      {open && <Callout tone={open.due! < today() ? 'bad' : 'warn'} title={`${REASONS[open.reason].label} auf den ${formatDate(open.date)} bis ${formatDate(open.due)} abgeben`}>{open.missing.length ? `Es fehlt noch: ${open.missing.join('; ')}.` : open.text || 'Alle Angaben sind da. Die Eingabehilfe steht unter „Erklärungen und Anzeigen“.'}</Callout>}
      <Stats>
        {a?.value != null && <Stat label={a.valueLabel} value={formatEuro(a.value)} />}
        <Stat label="Messbetrag" value={a ? formatEuro(a.base) : '–'} />
        <Stat label="Hebesatz" value={<span className="flex items-center gap-1">{percent(v.rate)}<RateButton data={data} /></span>} delta={v.fixedRate ? 'Nach Landesrecht' : undefined} />
        <Stat label={`Grundsteuer ${v.year}`} value={v.tax === null ? '–' : formatEuro(v.tax)} />
      </Stats>
      <Split side={
        <>
          <Card title="Stammdaten">
            <Facts items={[
              ['Art', kind && KINDS[kind]], ['Nutzung', p.usage], ['Land', STATES[p.state]], ['Verfahren', kind === 'farm' ? 'Ertragswert' : MODELS[modelOf(p.state)]], ['Aktenzeichen', p.fileNumber], ['Finanzamt', p.taxOffice], ['Eigentum', OWNERSHIP[p.ownership]],
              ['Eigentümer', p.owners.map((o, i) => <span key={i} className="block">{o.name}{o.denominator !== 1 && `, ${o.numerator.toLocaleString('de-DE')}/${o.denominator.toLocaleString('de-DE')}`}</span>)],
              ['Verkauft am', p.soldOn && formatDate(p.soldOn)], ['Notiz', p.note],
            ]} />
          </Card>
          {p.parcels.length > 0 && (
            <Card title="Flurstücke">
              <ul className="grid gap-2">
                {p.parcels.map((x, i) => <li key={i} className="flex justify-between gap-4"><span>{[x.district, x.parcel].filter(Boolean).join(', ') || 'Ohne Nummer'}<span className="block text-sm text-muted">{[x.sheet && `Blatt ${x.sheet}`, x.field && `Flur ${x.field}`].filter(Boolean).join(', ')}</span></span><span className="tabular-nums whitespace-nowrap">{x.area.toLocaleString('de-DE')} m²{x.denominator !== 1 && <span className="block text-sm text-muted text-right">{x.numerator.toLocaleString('de-DE')}/{x.denominator.toLocaleString('de-DE')}</span>}</span></li>)}
              </ul>
            </Card>
          )}
          <Remissions data={data} />
        </>
      }>
        <Statements data={data} onChange={setChange} />
        <Notices data={data} />
        <Payments data={data} />
      </Split>
      {a && (
        <Card title={`Berechnung ${v.year}`}>
          {a.notes.map((n) => <p key={n} className="text-muted mb-3">{n}</p>)}
          <Steps assessment={a} />
        </Card>
      )}
      {editing && <PropertyDialog property={p} onClose={() => setEditing(false)} />}
      {change && <StatementDialog data={data} row={change === 'new' ? null : change} onClose={() => setChange(null)} />}
    </Page>
  )
}
