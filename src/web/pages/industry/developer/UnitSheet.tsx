import { useState } from 'react'
import { FileText, Pencil } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { conditions } from '~/core/industry/developer/plan.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Facts, Money, Sheet, Table } from '../../../kit/index.ts'
import { Extras } from './Extras.tsx'
import { PlanForm } from './PlanForm.tsx'
import { day, file, nextStage, saleNames, type SiteRow, type UnitRow } from './shared.tsx'
import { UnitForm } from './UnitForm.tsx'

type Stage = UnitRow['stages'][number]
const states = { planned: ['plain', 'Offen'], draft: ['accent', 'Entwurf'], open: ['warn', 'Berechnet'], partial: ['warn', 'Zum Teil bezahlt'], paid: ['good', 'Bezahlt'], missing: ['bad', 'Nicht gebucht'] } as const

export function UnitSheet({ unit: u, site, onClose }: { unit: UnitRow; site: SiteRow; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const mayInvoice = useCan('auftrag:write') && mayWrite
  const [editing, setEditing] = useState<'unit' | 'plan' | null>(null)
  const draft = api.industry.devDraftStage.useMutation({ success: 'Entwurf liegt unter Rechnungen' })
  const final = api.industry.devDraftFinal.useMutation({ success: 'Schlussrechnung liegt als Entwurf unter Rechnungen' })
  const remove = api.industry.devRemoveUnit.useMutation({ success: 'Einheit gelöscht', onSuccess: () => onClose() })
  const next = nextStage(u)
  const finalOpen = u.handoverOn !== null && (!u.final || u.final.state === 'planned')
  const status = (docId: number | null, state: Stage['bill']['state'], reached = false) => {
    const badge = state === 'planned' && reached && next ? <Badge tone="accent">Fällig</Badge> : <Badge tone={states[state][0]}>{states[state][1]}</Badge>
    return docId && state !== 'planned' ? <Link href={`/m/${client.id}/rechnungen/${docId}`}>{badge}</Link> : badge
  }
  return (
    <Sheet
      open size="lg" title={`${u.nr} ${u.name}`} hint={`${u.site}${u.buyer ? `, ${u.buyer}` : ''}`} onClose={onClose}
      footer={mayWrite && (
        <>
          <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: `Einheit ${u.nr} löschen?`, text: 'Der Ratenplan geht verloren. Buchungen bleiben.', action: 'Löschen' })) && remove.mutate({ clientId: client.id, id: u.id })}>Löschen</Button>
          <Button icon={Pencil} onClick={() => setEditing('unit')}>Ändern</Button>
          {mayInvoice && finalOpen && <Button look="primary" busy={final.isPending} onClick={() => final.mutate({ clientId: client.id, unitId: u.id })}>Schlussrechnung schreiben</Button>}
          {mayInvoice && !finalOpen && next && <Button look="primary" busy={draft.isPending} onClick={() => draft.mutate({ clientId: client.id, stageId: next.id })}>{u.stages.indexOf(next) + 1}. Rate berechnen</Button>}
        </>
      )}
    >
      <div className="grid gap-4">
        {u.contractOn && u.open.length > 0 && (
          <Callout tone="warn" title="Der Käufer muss noch nichts zahlen">
            Vor der ersten Rate brauchen Sie nach § 3 Abs. 1 MaBV:
            <ul className="list-disc pl-5 mt-1">{u.open.map((k) => <li key={k}>{conditions[k]}</li>)}</ul>
          </Callout>
        )}
        {u.excess > 0 && <Callout tone="bad" title={`${formatEuro(u.excess)} zu viel erhalten`}>Nach dem Bautenstand dürfen Sie {formatEuro(u.allowed)} haben. Zahlen Sie den Rest zurück oder verwahren Sie ihn getrennt (§ 6 MaBV).</Callout>}
        <Card>
          <div className="grid gap-x-10 gap-y-4 md:grid-cols-2">
            <Facts items={[['Kaufpreis', <Money cents={u.price} />], ['Preis mit Nachträgen', u.extras.length > 0 && <Money cents={u.total} />], ['Kaufvertrag', day(u.contractOn)], ['Mitteilung des Notars', day(u.notaryOn)], ['Auflassungsvormerkung', day(u.noticeOn)], ['Freistellung durch die Bank', day(u.releaseOn)]]} />
            <Facts items={[['Erhalten', <Money cents={u.received} />], ['Erlaubt nach Bautenstand', <Money cents={u.allowed} />], ['Sicherheit des Käufers', u.secured > 0 && `${formatEuro(u.secured)} ${u.security === 'kept' ? 'einbehalten' : 'als Bürgschaft'}`], ['Umsatzsteuer', saleNames[u.sale]], ['Übergeben', u.handoverOn && formatDate(u.handoverOn)], ['Im Grundbuch', u.registeredOn && formatDate(u.registeredOn)], ['Schlussrechnung', u.final && status(u.finalDocId, u.final.state)]]} />
          </div>
        </Card>
        <Card
          flush title="Ratenplan"
          actions={<><Button icon={FileText} href={file(client.id, `plan/${u.id}`)}>PDF</Button>{mayWrite && (!u.final || u.final.state === 'planned') && <Button onClick={() => setEditing('plan')}>Plan ändern</Button>}</>}
        >
          <Table<Stage>
            rows={u.stages} rowKey={(s) => s.id}
            columns={[
              { key: 'text', label: 'Rate', sortable: false, render: (s) => <span className="block py-1.5">{u.stages.indexOf(s) + 1}. {s.text}<span className="block text-sm text-muted">{[`${s.percent.toLocaleString('de-DE')} %`, s.reachedOn && `erreicht ${formatDate(s.reachedOn)}`, s.bill.doc1].filter(Boolean).join(', ')}</span></span> },
              { key: 'amount', label: 'Betrag', type: 'money', total: true },
              { key: 'kept', label: 'Sicherheit', type: 'money', wide: true, total: true, value: (s) => -s.kept, render: (s) => <Money cents={-s.kept} blankZero /> },
              { key: 'state', label: 'Stand', sortable: false, render: (s) => status(s.bill.docId, s.bill.state, s.reachedOn !== null) },
            ]}
          />
        </Card>
        {(u.contractOn || u.extras.length > 0) && <Extras unit={u} />}
        {finalOpen && <p className="text-muted">Mit der Übergabe geht die Wohnung auf den Käufer über. Die Schlussrechnung bucht den ganzen Preis als Umsatz und zieht die erhaltenen Raten ab.</p>}
      </div>
      {editing === 'unit' && <UnitForm site={site} unit={u} onClose={() => setEditing(null)} />}
      {editing === 'plan' && <PlanForm site={site} unit={u} onClose={() => setEditing(null)} />}
    </Sheet>
  )
}
