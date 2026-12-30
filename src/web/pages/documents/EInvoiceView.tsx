import { formatIban } from '~/core/checks.ts'
import { formatDate } from '~/core/dates.ts'
import { unitShort } from '~/core/einvoice/units.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Callout, Details, Facts, Spinner } from '../../kit/index.ts'

type Party = Out<'documents', 'einvoice'>['invoice']['seller']
const categories: Record<string, string> = { S: 'Umsatzsteuer', Z: 'Nullsatz', E: 'steuerfrei', AE: 'Steuerschuld des Empfängers', K: 'innergemeinschaftliche Lieferung', G: 'Ausfuhr', O: 'nicht steuerbar' }
const types: Record<string, string> = { '380': 'Rechnung', '381': 'Gutschrift', '384': 'Rechnungskorrektur', '389': 'Gutschrift des Empfängers', '326': 'Teilrechnung', '386': 'Anzahlungsrechnung' }

const PartyBlock = ({ label, party }: { label: string; party: Party }) => (
  <div className="min-w-0">
    <div className="text-sm text-muted">{label}</div>
    <div className="font-medium">{party.name}</div>
    <div>{party.street}</div>
    <div>{[party.zip, party.city].filter(Boolean).join(' ')}{party.country && party.country !== 'DE' ? `, ${party.country}` : ''}</div>
    {party.vatId && <div className="text-sm text-muted">USt-IdNr. {party.vatId}</div>}
    {party.taxNumber && <div className="text-sm text-muted">Steuernummer {party.taxNumber}</div>}
    {party.email && <div className="text-sm text-muted break-all">{party.email}</div>}
  </div>
)

/** The XML of an e-invoice, laid out for reading. For the tax office this counts, not the picture. */
export function EInvoiceView({ id }: { id: number }) {
  const client = useClient()
  const { data, error } = api.documents.einvoice.use({ clientId: client.id, id }, { keepPrevious: false })
  if (error) return <div className="p-4"><Callout tone="bad">{error.message}</Callout></div>
  if (!data) return <Spinner />
  const { invoice: i, findings, rules, ruleCount } = data
  const broken = rules.filter((r) => r.severity === 'error').length
  const service = i.deliveryDate ? formatDate(i.deliveryDate) : [i.periodStart, i.periodEnd].filter(Boolean).map(formatDate).join(' bis ')
  return (
    <article className="p-5 flex flex-col gap-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{types[i.typeCode] ?? 'Rechnung'} {i.number}</h2>
        <span className="text-sm text-muted">{i.profile}</span>
      </header>
      {findings.length === 0 ? <Callout tone="good">Alle Pflichtangaben nach § 14 UStG sind vorhanden, die Summen stimmen.</Callout> : (
        <Callout tone={findings.some((f) => f.level === 'error') ? 'bad' : 'warn'} title="Prüfung der Rechnung">
          <ul>{findings.map((f) => <li key={f.text}>{f.text}{f.law && <span className="text-muted"> ({f.law})</span>}</li>)}</ul>
        </Callout>
      )}
      <Callout tone={broken ? 'bad' : rules.length ? 'warn' : 'good'} title={broken ? `${broken === 1 ? 'Eine Regel' : `${broken} Regeln`} der EN 16931 verletzt` : undefined}>
        {broken ? 'Bitte den Aussteller um eine berichtigte Rechnung bitten. Programme können die Daten sonst falsch lesen.' : rules.length ? 'Die Datei hält die Pflichtregeln der EN 16931 ein und gibt Anlass zu Hinweisen.' : `Die Datei hält alle geprüften Regeln der EN 16931${/xrechnung/i.test(i.profile) ? ' und der XRechnung' : ''} ein.`}
        {rules.length > 0 && (
          <Details label={`Prüfbericht mit ${ruleCount === 1 ? 'einer Meldung' : `${ruleCount} Meldungen`}`}>
            <ul className="flex flex-col gap-2">
              {rules.map((r, n) => <li key={n}><Badge tone={r.severity === 'error' ? 'bad' : 'warn'}>{r.rule}</Badge> {r.message}{r.path && <span className="block text-sm text-muted break-all">{r.path}</span>}</li>)}
            </ul>
            {ruleCount > rules.length && <p className="mt-2 text-muted">Gezeigt werden die ersten {rules.length}.</p>}
          </Details>
        )}
      </Callout>
      <div className="grid sm:grid-cols-2 gap-5"><PartyBlock label="Von" party={i.seller} /><PartyBlock label="An" party={i.buyer} /></div>
      <Facts columns={2} items={[['Rechnungsdatum', formatDate(i.issueDate)], ['Leistung', service], ['Fällig', formatDate(i.dueDate)], ['Bestellnummer', i.orderNumber], ['Vertrag', i.contractNumber], ['Käuferreferenz', i.buyerReference], ['Zu Rechnung', i.precedingNumber], ['Skonto', i.skonto.map((s) => `${s.percent.toLocaleString('de-DE')} % in ${s.days} Tagen`).join(', ')]]} />
      {i.lines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="grid-table">
            <thead><tr><th>Position</th><th className="text-right!">Menge</th><th className="text-right!">Preis</th><th className="text-right!">Satz</th><th className="text-right!">Netto</th></tr></thead>
            <tbody>
              {i.lines.map((l, n) => (
                <tr key={n}>
                  <td className="min-w-40">{l.name}{l.details && <div className="text-sm text-muted">{l.details}</div>}</td>
                  <td className="text-right whitespace-nowrap">{l.quantity?.toLocaleString('de-DE')} {unitShort(l.unit)}</td>
                  <td className="text-right whitespace-nowrap">{l.price?.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}</td>
                  <td className="text-right whitespace-nowrap">{l.category === 'S' ? `${l.rate.toLocaleString('de-DE')} %` : l.category}</td>
                  <td className="text-right whitespace-nowrap">{formatCents(l.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="self-end w-[min(100%,340px)]">
        <Facts items={[
          ...i.adjustments.map((a): [string, string] => [a.label || (a.charge ? 'Zuschlag' : 'Nachlass'), `${a.charge ? '' : '−'}${formatCents(a.amount)}`]),
          ['Netto', formatCents(i.totals.net)],
          ...i.taxes.map((t): [string, string] => [t.category === 'S' ? `Umsatzsteuer ${t.rate.toLocaleString('de-DE')} %` : (categories[t.category] ?? t.category), formatCents(t.tax)]),
          ['Gesamt', <strong key="g">{i.currency === 'EUR' ? formatEuro(i.totals.gross) : `${formatCents(i.totals.gross)} ${i.currency}`}</strong>],
          ['Bereits gezahlt', i.totals.prepaid ? formatCents(i.totals.prepaid) : null], ['Zu zahlen', i.totals.prepaid ? formatCents(i.totals.payable) : null],
        ]} />
      </div>
      <Facts items={[['IBAN', i.payment.iban && formatIban(i.payment.iban)], ['Kontoinhaber', i.payment.holder], ['Verwendungszweck', i.payment.reference], ['Zahlungsbedingungen', i.terms]]} />
      {i.notes.length > 0 && <div className="text-sm text-muted whitespace-pre-wrap">{i.notes.join('\n')}</div>}
    </article>
  )
}
