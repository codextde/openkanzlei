import { useState } from 'react'
import { Download } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Field, Fields, Spinner, Table, TextInput, NumberInput } from '../../kit/index.ts'
import { file } from './parts.tsx'

type Data = Out<'payroll', 'fundNotice'>
const features: Record<string, string> = { '10': 'Umlage', '15': 'Beitrag', '19': 'Sanierungsgeld', '20': 'Zusatzbeitrag', '27': 'Mutterschutz', '28': 'Elternzeit', '40': 'Fehlzeit' }

/** Why the insurance ends while the job goes on. */
const reasons: Record<string, string> = { '20': 'neue Kontonummer', '28': 'anderer Abrechnungsverband', '29': 'andere Kasse' }

/** The yearly notice to the pension fund: every period with its booking key, and the file for it. */
export function FundNotice({ year, fund }: { year: number; fund: string }) {
  const client = useClient()
  const { data } = api.payroll.fundNotice.use({ clientId: client.id, year, fund })
  // While another fund loads, the numbers of the one before are still here.
  if (data?.fund !== fund) return <Spinner />
  return data.rows.length ? <Loaded key={`${client.id}:${year}:${fund}`} year={year} fund={fund} data={data} /> : null
}

function Loaded({ year, fund, data }: { year: number; fund: string; data: Data }) {
  const client = useClient()
  const off = !useCan('lohn:write')
  const [s, setS] = useState(data.settings)
  const save = api.payroll.saveFundNotice.useMutation()
  const store = (next = s) => save.mutate({ clientId: client.id, fund, ...next })
  const rows = data.rows.flatMap((p) => p.sections.map((x, n) => ({ ...x, person: p, key: `${p.key}:${n}`, first: n === 0 })))
  const missing = data.rows.filter((p) => p.missing).length
  const ready = !missing && data.settings.admission && data.settings.version
  return (
    <Card title={`Jahresmeldung ${year} an die Kasse`} actions={<Button size="sm" icon={Download} disabled={!ready} {...(ready ? { href: file(client.id, `fund-notice?year=${year}&fund=${fund}`) } : {})}>Meldedatei</Button>}>
      <div className="flex flex-col gap-4">
        <Fields columns={3}>
          <Field label="Zulassungsnummer"><TextInput value={s.admission} maxLength={4} disabled={off} onChange={(admission) => setS({ ...s, admission })} onBlur={() => store()} /></Field>
          <Field label="Versionsnummer" hint="Beide stehen in der Zulassung der Kasse"><TextInput value={s.version} maxLength={4} disabled={off} onChange={(version) => setS({ ...s, version })} onBlur={() => store()} /></Field>
          <Field label="Nummer der Datei" hint="Nach jeder eingereichten Datei eins höher"><NumberInput value={s.file} digits={0} disabled={off} onChange={(n) => setS({ ...s, file: n ?? 1 })} onBlur={() => store()} /></Field>
        </Fields>
        <Table rows={rows} rowKey={(r) => r.key} columns={[
          { key: 'name', label: 'Mitarbeiter', sortable: false, render: (r) => <span className="flex flex-col gap-1">{r.first && r.person.label}{r.first && r.person.left && <span className="text-sm text-muted">{`Abmeldung zum ${formatDate(r.person.left.on)}${reasons[r.person.left.reason] ? `, ${reasons[r.person.left.reason]}` : ''}`}</span>}<span className="sm:hidden text-sm text-muted">{features[r.feature]}<br />{`${r.payer} ${r.feature} ${r.tax}`}</span></span> },
          { key: 'insured', label: 'Versicherungsnummer', width: 170, sortable: false, render: (r) => r.first && <TextInput aria-label={`Versicherungsnummer ${r.person.label}`} className="h-8!" value={s.numbers[r.person.id] ?? ''} placeholder="fehlt" maxLength={14} disabled={off} onChange={(n) => setS({ ...s, numbers: { ...s.numbers, [r.person.id]: n } })} onBlur={() => store()} /> },
          { key: 'time', label: 'Zeitraum', width: 210, wide: true, sortable: false, render: (r) => `${formatDate(r.from)} bis ${formatDate(r.to)}` },
          { key: 'key', label: 'Schlüssel', width: 170, wide: true, sortable: false, render: (r) => <span>{`${r.payer} ${r.feature} ${r.tax}`}<span className="text-muted">{` ${features[r.feature] ?? ''}`}</span></span> },
          { key: 'pay', label: 'ZV-Entgelt', type: 'money', width: 120, sortable: false },
          { key: 'amount', label: 'Umlage, Beitrag', type: 'money', width: 130, wide: true, sortable: false },
        ]} />
        <p className="text-sm text-muted">Die Datei folgt der DATÜV-ZVE. Einreichen darf sie, wen die Kasse nach einem Antrag und einem Testlauf zugelassen hat. Ohne Zulassung tragen Sie die Werte im Portal der Kasse ein. Anmeldungen gehen immer über das Portal.</p>
      </div>
    </Card>
  )
}
