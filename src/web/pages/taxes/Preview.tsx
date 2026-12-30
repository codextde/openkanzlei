import { useState } from 'react'
import { today, year } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Checkbox, cx, Empty, Field, NumberInput, Segmented, Spinner, Split } from '../../kit/index.ts'

type Year = NonNullable<Out<'taxes', 'preview'>>['years'][number]
const rows: { label: string; of: (y: Year) => number | null; strong?: boolean; quiet?: (y: Year) => boolean }[] = [
  { label: 'Zu versteuerndes Einkommen', of: (y) => y.taxableIncome },
  { label: 'Einkommensteuer', of: (y) => y.tax.main },
  { label: 'Solidaritätszuschlag', of: (y) => y.tax.soli },
  { label: 'Kirchensteuer', of: (y) => y.tax.church },
  { label: 'Durch Lohnsteuer und Kapitalertragsteuer gedeckt', of: (y) => -y.withheld },
  { label: 'Bleibt zu zahlen (Minus: Erstattung)', of: (y) => y.due, strong: true },
  { label: 'Vorauszahlungen', of: (y) => y.prepaid, quiet: (y) => !y.prepaidSet },
  { label: 'Abschlusszahlung im Folgejahr', of: (y) => y.rest },
  { label: 'Zahlungen in diesem Jahr', of: (y) => y.paidInYear, strong: true },
  { label: 'Gewerbesteuer der eigenen Betriebe', of: (y) => y.tradeTax },
]

/** Income tax of the next three years, from the entries of one year and a few assumptions. */
export function Preview() {
  const client = useClient()
  const thisYear = year(today())
  const [base, setBase] = useState(String(thisYear))
  const [growth, setGrowth] = useState({ wages: 2, profits: 2, other: 1 })
  const [keep, setKeep] = useState<string[]>([])
  const { data } = api.taxes.preview.use({ clientId: client.id, year: Number(base), ...growth, keep })
  const percent = (key: keyof typeof growth, label: string) => (
    <Field label={label}><NumberInput digits={1} min={-50} max={100} value={growth[key]} onChange={(v) => setGrowth({ ...growth, [key]: v ?? 0 })} /></Field>
  )
  if (data === undefined) return <Spinner label="Rechnet voraus" />
  return (
    <Split side={
      <>
        <Card title="Annahmen">
          <div className="grid gap-3">
            <Field label="Ausgangsjahr"><Segmented label="Ausgangsjahr" value={base} onChange={(y) => (setBase(y), setKeep([]))} items={[thisYear - 1, thisYear].map((y) => ({ value: String(y), label: String(y) }))} /></Field>
            <p className="text-muted">Zuwachs im Jahr in Prozent, ein Rückgang mit Minus:</p>
            {percent('wages', 'Gehalt')}
            {percent('profits', 'Gewinne')}
            {percent('other', 'Mieten, Renten und Kapitalerträge')}
          </div>
        </Card>
        {data && data.oneOffs.length > 0 && (
          <Card title="Einmaliges">
            <p className="text-muted mb-2">Bleibt in den Folgejahren weg. Was wiederkommt, bitte ankreuzen.</p>
            {data.oneOffs.map((o) => <Checkbox key={o.id} checked={keep.includes(o.id)} onChange={(on) => setKeep(on ? [...keep, o.id] : keep.filter((k) => k !== o.id))} label={`${o.label}, ${formatEuro(o.amount)}`} />)}
          </Card>
        )}
      </>
    }>
      {!data ? <Card><Empty title={`Noch keine Zahlen für ${base}`} action={<Button href={`/m/${client.id}/steuern`}>Zu den Steuererklärungen</Button>}>Die Vorschau rechnet mit den Angaben der Einkommensteuererklärung dieses oder des letzten Jahres.</Empty></Card> : (
        <Card title={`Einkommensteuer ${Number(base) + 1} bis ${Number(base) + 3}, in Euro`}>
          <div className="overflow-x-auto">
            <table className="grid-table">
              <thead><tr><th>Jahr</th>{data.years.map((y) => <th key={y.year} className="text-right! max-md:px-1.5!">{y.year}{y.tariffYear !== y.year && <span className="block font-normal text-faint">{`Tarif ${y.tariffYear}`}</span>}</th>)}</tr></thead>
              <tbody>
                {rows.filter((r) => r.strong || data.years.some((y) => r.of(y))).map((r) => (
                  <tr key={r.label} className={cx(r.strong && 'font-semibold')}>
                    <td className="md:min-w-44 hyphens-auto">{r.label}</td>
                    {data.years.map((y) => {
                      const amount = r.of(y)
                      return <td key={y.year} className={cx('text-right tabular-nums whitespace-nowrap max-md:px-1.5!', r.quiet?.(y) && 'text-muted')}>{amount === null ? '' : Math.round(amount / 100).toLocaleString('de-DE')}{r.quiet && amount !== 0 && <span className="block text-sm text-faint font-normal">{r.quiet(y) ? 'erwartet' : 'festgesetzt'}</span>}</td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mt-4 grid gap-1 text-sm text-muted">{data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </Card>
      )}
    </Split>
  )
}
