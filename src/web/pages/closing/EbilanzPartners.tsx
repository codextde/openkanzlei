import { FileCode2, FileText, Send } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl } from '../../api.ts'
import { Badge, Button, Callout, Card, Spinner } from '../../kit/index.ts'
import { states } from './Ebilanz.tsx'
import { Hint, useYear } from './parts.tsx'

/** Special and supplementary balance sheets, each a record of its own for the tax office of the partnership. */
export function PartnerRecords({ final }: { final: boolean }) {
  const { key, mayWork } = useYear()
  const { data } = api.closing.ebilanzPartners.use(key)
  const file = api.closing.filePartnerEbilanz.useMutation({ success: 'Liegt jetzt bei den Übermittlungen' })
  if (!data) return <Spinner />
  return (
    <>
      {data.map((r) => {
        const errors = r.findings.filter((f) => f.level === 'error')
        const state = r.filing && states[r.filing.status]
        const sent = r.filing && ['sent', 'accepted', 'manual'].includes(r.filing.status)
        const base = `closing/${key.clientId}/${key.fiscalYearId}/partner/${r.shareholderId}/${r.kind}`
        return (
          <Card key={`${r.shareholderId}${r.kind}`} title={<>{r.title} {state && <Badge tone={state.tone}>{state.label}</Badge>}</>}
            actions={<>
              <Button size="sm" icon={FileText} href={fileUrl(`${base}/ebilanz.pdf`)}>Lesefassung</Button><Button size="sm" icon={FileCode2} href={fileUrl(`${base}/ebilanz.xbrl`)}>XBRL-Datei</Button>
              {sent || r.filing ? <Button size="sm" href="/uebermittlungen">Zur Übermittlung</Button> : mayWork && <Button size="sm" look="primary" icon={Send} disabled={errors.length > 0} busy={file.isPending && file.variables?.shareholderId === r.shareholderId && file.variables.kind === r.kind} onClick={() => file.mutate({ ...key, shareholderId: r.shareholderId, kind: r.kind })}>An ELSTER übergeben</Button>}
            </>}>
            <div className="grid gap-3">
              <p className="text-muted">Nummer {r.number} laut Anlage FB, Bilanzsumme {formatEuro(r.total)}, Kapital {formatEuro(r.capital)}, Ergebnis {formatEuro(r.profit)}</p>
              {r.findings.filter((f) => f.level === 'error' || final).map((f) => <Callout key={f.text} tone={f.level === 'error' ? 'bad' : 'accent'} actions={f.field === 'partners' && <Button size="sm" href="/gesellschafter">Gesellschafter</Button>}>{f.text}</Callout>)}
            </div>
          </Card>
        )
      })}
      <Hint>Jede Sonder- und Ergänzungsbilanz geht als eigener Datensatz an das Finanzamt der Gesellschaft (§ 5b Abs. 1 EStG), nach Steuerrecht und mit der Rechtsform Mitunternehmer. {final ? 'Sie gelten wie die Gesamthandsbilanz als endgültig.' : 'Solange die E-Bilanz unter „Angaben“ als vorläufig gilt, sind auch sie vorläufig.'} Die Zahlen stammen aus „Gesellschafter“, Reiter „Sonder- und Ergänzungsbilanzen“.</Hint>
    </>
  )
}
