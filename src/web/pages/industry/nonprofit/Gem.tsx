import { Copy } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import type { GemRow } from '~/core/industry/nonprofit/gem.ts'
import { formatCents } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { Badge, Button, Callout, Card, Money, Spacer, Spinner, Split, Table, toast, Toolbar } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import { branch } from '../place.ts'
import { SettingsButton, Tools } from './shared.tsx'

const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast('Kopiert'), () => toast('Kopieren geht hier nicht. Bitte markieren und von Hand kopieren.', 'bad'))
const textOf = (r: GemRow): string => (r.kind === 'money' ? formatCents(r.value as number) : String(r.value ?? ''))

/** What the books know for KSt 1 with Anlage Gem, in the order of the form. */
export default function Gem() {
  const { clientId, fiscalYearId } = useRange()
  const { data } = api.industry.npGem.use({ clientId, fiscalYearId })
  if (!data) return <Spinner />
  return (
    <>
      <Toolbar><p className="text-muted">Körperschaftsteuererklärung KSt 1 mit Anlage Gem, {data.year}</p><Spacer /><Tools report="gem" /></Toolbar>
      <Callout title="Ausfüllhilfe zum Übertragen">Die Werte kommen aus den Büchern. Übertragen Sie sie in Mein ELSTER, dieses Programm sendet die Erklärung nicht. Die Zeilen können sich im Vordruck Ihres Jahres verschieben.{data.annexes.length > 0 ? ` Weil die Geschäftsbetriebe steuerpflichtig sind, gehören auch dazu: ${data.annexes.join(', ')}.` : ' Weitere Anlagen für die Geschäftsbetriebe sind nach diesen Zahlen nicht nötig.'}</Callout>
      {data.unassigned > 0 && <Callout tone="warn" title={`${data.unassigned === 1 ? 'Eine Buchung' : `${data.unassigned} Buchungen`} ohne Bereich`} actions={<Button size="sm" href={branch(clientId, 'nonprofit', 'bereiche')}>Zuordnen</Button>}>Die Angaben zu den Geschäftsbetrieben stimmen erst, wenn alles zugeordnet ist.</Callout>}
      <Split side={<Register data={data.register} />}>
        {data.parts.map((p) => (
          <Card key={p.title} flush title={p.title}>
            <Table<GemRow>
              rows={p.rows} rowKey={(x) => `${x.line}${x.label}`}
              columns={[
                { key: 'line', label: 'Zeile', width: 96, sortable: false, wide: true, className: 'text-muted whitespace-nowrap' },
                { key: 'label', label: 'Angabe', sortable: false, render: (x) => <span className="block py-1.5">{x.label}{x.hint && <span className="block text-sm text-muted">{x.hint}</span>}</span> },
                { key: 'value', label: 'Wert', type: 'number', sortable: false, className: 'whitespace-normal!', value: textOf, render: (x) => (x.open ? <Badge tone="warn">Selbst eintragen</Badge> : x.kind === 'money' ? <Money cents={x.value as number} /> : <span className="block py-1.5">{x.value}</span>) },
                { key: 'copy', label: '', width: 44, sortable: false, render: (x) => !x.open && <Button size="sm" look="quiet" icon={Copy} aria-label={`${x.label} kopieren`} onClick={() => copy(textOf(x))} /> },
              ]}
            />
          </Card>
        ))}
      </Split>
    </>
  )
}

function Register({ data: r }: { data: Out<'industry', 'npGem'>['register'] }) {
  return (
    <Card title="Zuwendungsempfängerregister" actions={<SettingsButton size="sm" label="Ändern" />}>
      <dl className="grid gap-2.5">
        {[['Name', r.name], ['Anschrift', r.address], ['Wirtschafts-Identifikationsnummer', r.id], ['Förderung', r.purposes], ['Finanzamt', r.office], ['Letzter Bescheid', r.notice && formatDate(r.notice)], ['IBAN für Spenden', r.iban]].map(([label, value]) => (
          <div key={label}><dt className="text-sm text-muted">{label}</dt><dd className="break-words">{value || <span className="text-warn">Fehlt noch</span>}</dd></div>
        ))}
      </dl>
      <p className="mt-3 text-sm text-muted">Das Bundeszentralamt für Steuern führt dieses Register öffentlich (§ 60b AO). Vergleichen Sie den Eintrag nach jedem Bescheid mit diesen Angaben.</p>
    </Card>
  )
}
