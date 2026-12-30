import { FileText, Receipt } from 'lucide-react'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Money, Table } from '../../../kit/index.ts'
import { file } from './shared.tsx'

type Row = Out<'industry', 'devTaxes'>[number]
const names = { exempt: 'steuerfrei', option: 'mit Option' } as const

/** Input tax per unit and what the sale changes about it, § 15a Abs. 2 UStG. */
export default function InputTax() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.devTaxes.use({ clientId: client.id })
  const book = api.industry.devBookTax.useMutation({ success: 'Berichtigung gebucht' })
  const undo = api.industry.devUndoTax.useMutation({ success: 'Berichtigung zurückgenommen' })
  const wrong = sum((data ?? []).map((r) => r.wrong))
  const state = (r: Row) => {
    if (r.entryId) return mayWrite ? <Button look="quiet" onClick={async () => (await confirm({ title: 'Berichtigung zurücknehmen?', text: 'Eine offene Buchung wird gelöscht, eine festgeschriebene storniert.', action: 'Zurücknehmen' })) && undo.mutate({ clientId: client.id, unitId: r.unitId })}>Gebucht, zurücknehmen</Button> : <Badge tone="good">Gebucht</Badge>
    if (r.wrong) return <Badge tone="bad">Voranmeldung berichtigen</Badge>
    if (!r.correction) return <Badge tone="good">Passt</Badge>
    if (!r.handoverOn) return <Badge tone="warn">Bei der Übergabe</Badge>
    return mayWrite ? <Button busy={book.isPending} onClick={() => book.mutate({ clientId: client.id, unitId: r.unitId })}>Buchen</Button> : <Badge tone="warn">Offen</Badge>
  }
  return (
    <>
      {wrong > 0 && <Callout tone="bad" title={`${formatEuro(wrong)} Vorsteuer ohne Recht abgezogen`}>Alle Einheiten sollen steuerfrei verkauft werden, dann gibt es keinen Vorsteuerabzug (§ 15 Abs. 2 Nr. 1 UStG). Buchen Sie die Baurechnungen mit ihrem vollen Betrag und berichtigen Sie die Voranmeldung des Monats.</Callout>}
      <Card flush title="Vorsteuer je Einheit" actions={data && data.length > 0 && <Button icon={FileText} href={file(client.id, 'report/tax')}>PDF</Button>}>
        <Table<Row>
          rows={data} rowKey={(r) => r.unitId}
          empty={<Empty icon={Receipt} title="Noch keine Einheiten">Legen Sie unter Bauvorhaben die Wohnungen oder Häuser an. Ihr Anteil an der Vorsteuer folgt der Wohnfläche.</Empty>}
          columns={[
            { key: 'unit', label: 'Einheit', render: (r) => <span className="block py-1.5"><span className="font-medium">{r.unit}</span><span className="block text-sm text-muted">geplant {names[r.planned]}, verkauft {names[r.sold]}</span></span> },
            { key: 'handoverOn', label: 'Übergabe', type: 'date', wide: true },
            { key: 'total', label: 'Vorsteuer', type: 'money', wide: true, total: true },
            { key: 'deducted', label: 'Abgezogen', type: 'money', wide: true, total: true, render: (r) => <Money cents={r.deducted} blankZero /> },
            { key: 'correction', label: 'Berichtigung', type: 'money', total: true, render: (r) => <Money cents={r.correction} signed blankZero /> },
            { key: 'state', label: '', sortable: false, render: state },
          ]}
        />
        <p className="px-4 py-3 text-muted">Verkaufen Sie anders als geplant, ändert sich der Vorsteuerabzug einmal, im Monat der Übergabe (§ 15a Abs. 2 UStG).</p>
        {data?.some((r) => r.correction !== 0 && r.annual) && <p className="px-4 py-3 text-muted">Bis 6.000 € je Einheit zählt die Berichtigung erst in der Jahreserklärung (§ 44 Abs. 3 UStDV).</p>}
      </Card>
    </>
  )
}
