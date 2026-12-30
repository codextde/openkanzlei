import { Printer } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'wouter'
import { formatEuro } from '~/core/money.ts'
import { interestLines, interestNote } from '~/core/tax/interestLimit.ts'
import type { IncomeKind } from '~/server/modules/taxes/forms/fest.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Card, type Column, cx, Empty, Money, Table } from '../../kit/index.ts'
import type { ReturnData } from './useReturn.ts'

type Partner = NonNullable<NonNullable<ReturnData['outcome']>['partners']>[number]
const shortKinds: Record<IncomeKind, string> = { trade: 'Gewerbe', free: 'Freier Beruf', farm: 'Landwirtschaft', rent: 'Vermietung', capital: 'Kapital', sale: 'Private Verkäufe', service: 'Sonstige' }
const sums = /^([^:]{1,30}: )?(Summe der Einkünfte|Gesamtbetrag|Einkommen$|Zu versteuerndes|Festzusetzende|Körperschaftsteuer$|Gewerbeertrag|Steuermessbetrag|Gewerbesteuer |Nachzahlung|Erstattung|Einkünfte( aus|$| aller)|Steuerrückstellung|Gewerbesteuerrückstellung)/

/** From the entries to the tax, one step per line, with last year beside it. */
export function Calculation({ data }: { data: ReturnData }) {
  const client = useClient()
  const { outcome, previousOutcome } = data
  if (!outcome) return <Empty title="Zu dieser Erklärung gibt es keine Berechnung." />
  const before = Map.groupBy(previousOutcome?.steps ?? [], (s) => s.label)
  return (
    <div className="grid gap-4">
      <Card flush title="Berechnung" actions={<Button size="sm" icon={Printer} href={fileUrl(`taxes/${client.id}/${data.id}/calculation.pdf`)}>PDF</Button>}>
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead><tr><th>Schritt</th><th className="hidden md:table-cell">Vorschrift</th><th className="text-right!">{data.year}</th>{previousOutcome && <th className="text-right!">{previousOutcome.year}</th>}</tr></thead>
            <tbody>
              {outcome.steps.map((s) => (
                <tr key={s.step} className={cx(sums.test(s.label) && 'font-semibold')}>
                  <td>{s.label}</td>
                  <td className="hidden md:table-cell text-sm font-normal text-faint">{s.law}</td>
                  <td className="text-right"><Money cents={s.amount} /></td>
                  {previousOutcome && <td className="text-right font-normal text-muted"><Money cents={before.get(s.label)?.shift()?.amount} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {outcome.partners && outcome.partners.length > 0 && <Partners data={data} />}
      {outcome.partners?.some((p) => p.limited) && <Limited data={data} />}
      {outcome.municipalities && outcome.municipalities.length > 1 && (
        <Card flush title="Zerlegung auf die Gemeinden">
          <Table rows={outcome.municipalities} rowKey={(m) => m.name} columns={[{ key: 'name', label: 'Gemeinde' }, { key: 'multiplier', label: 'Hebesatz', type: 'number', render: (m) => `${m.multiplier} %` }, { key: 'base', label: 'Anteil am Messbetrag', type: 'money', total: true }, { key: 'tax', label: 'Gewerbesteuer', type: 'money', total: true }]} />
        </Card>
      )}
      {outcome.interest && (
        <Card flush title="Zinsschranke (§ 4h EStG, § 8a KStG)">
          {outcome.interest.free && <p className="px-4 pb-3 text-muted">{interestNote[outcome.interest.free]}</p>}
          <Table rows={interestLines(outcome.interest)} rowKey={(l) => l.label} columns={[{ key: 'label', label: 'Schritt' }, { key: 'amount', label: 'Betrag', type: 'money' }]} />
        </Card>
      )}
      {outcome.contribution && (
        <Card title="Steuerliches Einlagekonto (§ 27 KStG)">
          <p className="text-muted">
            Ausschüttbarer Gewinn zum Ende des Vorjahres: {formatEuro(outcome.contribution.distributable)}. {outcome.contribution.used ? `${formatEuro(outcome.contribution.used)} der Ausschüttungen kommen aus dem Einlagekonto und sind bei den Gesellschaftern steuerfrei.` : 'Die Ausschüttungen kommen ganz aus dem Gewinn.'} Bestand am Jahresende: {formatEuro(outcome.contribution.closing)}.
          </p>
        </Card>
      )}
    </div>
  )
}

function Partners({ data }: { data: ReturnData }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('steuern:write')
  const { data: arrived } = api.taxes.handedOver.use({ clientId: client.id, id: data.id })
  const handOver = api.taxes.handOver.useMutation({ success: (o) => (o.already ? 'Der Anteil steht dort schon und folgt dieser Feststellung von selbst.' : 'Anteil in die Einkommensteuer übernommen') })
  const kinds = data.outcome!.incomes?.map((x) => x.kind) ?? []
  const target = (id: string): ReactNode => {
    const t = arrived?.find((a) => a.partner === id)
    if (!t) return staff ? <span className="text-faint">Kein Mandant</span> : null
    if (t.returnId) return <Link className="text-accent" href={`~/m/${t.clientId}/steuern/${t.returnId}`}>{t.name}</Link>
    return staff && mayWrite ? <Button size="sm" busy={handOver.isPending} title={`An ${t.name} übergeben`} onClick={() => handOver.mutate({ clientId: client.id, id: data.id, partner: id })}>Übergeben</Button> : null
  }
  return (
    <Card flush title="Verteilung auf die Beteiligten">
      <Table rows={data.outcome!.partners} rowKey={(p) => p.id} columns={[
        { key: 'name', label: 'Name' },
        { key: 'part', label: 'Anteil', type: 'number', value: (p) => p.numerator / p.denominator, render: (p) => `${p.numerator}/${p.denominator}`, wide: true },
        { key: 'share', label: 'Gewinnanteil', type: 'money', total: true, wide: true },
        { key: 'own', label: 'Eigenes', type: 'money', value: (p) => p.advance + p.special - p.costs + p.supplement, total: true, wide: true },
        ...(kinds.length ? kinds : (['trade'] as const)).map((kind, i): Column<Partner> => ({ key: `income-${kind}`, label: kinds.length > 1 ? shortKinds[kind] : 'Einkünfte', type: 'money', value: (p) => p.incomes.find((x) => x.kind === kind)?.amount ?? 0, total: true, className: 'font-semibold', wide: i > 1 })),
        ...(data.outcome!.partners!.some((p) => p.tradeTaxBase) ? [{ key: 'tradeTaxBase', label: 'Messbetrag', type: 'money', total: true, wide: true } as const] : []),
        { key: 'target', label: 'Einkommensteuer', sortable: false, render: (p) => target(p.id) },
      ]} />
    </Card>
  )
}

/** § 15a EStG: what limited partners may deduct now, and what waits for later profits. */
function Limited({ data }: { data: ReturnData }) {
  const rows = data.outcome!.partners!.flatMap((p) => (p.limited ? [{ id: p.id, name: p.name, ...p.limited }] : []))
  return (
    <Card flush title="Verrechenbare Verluste (§ 15a EStG)">
      <Table rows={rows} rowKey={(p) => p.id} columns={[
        { key: 'name', label: 'Name', className: 'whitespace-nowrap' },
        { key: 'opening', label: 'Kapitalkonto Anfang', type: 'money', wide: true },
        { key: 'closing', label: 'Kapitalkonto Ende', type: 'money', wide: true },
        { key: 'deducted', label: 'Jetzt abziehbar', type: 'money', value: (p) => p.deductible + p.extended, wide: true },
        { key: 'restricted', label: 'Neu verrechenbar', type: 'money', wide: true },
        { key: 'offset', label: 'Mit Gewinn verrechnet', type: 'money', wide: true },
        { key: 'attributed', label: 'Gewinn nach Abs. 3', type: 'money', wide: true },
        { key: 'forward', label: 'Stand am Jahresende', type: 'money', className: 'font-semibold' },
      ]} />
    </Card>
  )
}
