import { Plus, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { Button, Card, Field, Fields, MoneyInput, Select, Switch, TextInput } from '../../kit/index.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import type { FormProps } from './recordFields.tsx'

/** Work on a seagoing ship: contributions follow average pay, and notices carry keys of their own. */
export function SeaFields({ r, set, disabled }: FormProps) {
  const client = useClient()
  const { data } = api.payroll.seaKeys.use(r.sea ? { clientId: client.id } : false)
  const s = r.sea
  if (!s) return !disabled && r.kind !== 'official' ? <div><Button icon={Plus} onClick={() => set({ sea: { job: '12', insurance: '10', ship: '40', licence: '00', key: '', average: null, board: 'full', fund: 'both', taxKept: false } })}>Seefahrt</Button></div> : null
  if (!data) return null
  const change = (patch: Partial<typeof s>) => set({ sea: { ...s, ...patch } })
  const position = data.positions[s.key]
  const list = (label: string, name: 'job' | 'insurance' | 'ship' | 'licence', options: Record<string, string>) => (
    <Field label={label}><Select value={s[name]} onChange={(v) => change({ [name]: v })} options={Object.entries(options).sort(([a], [b]) => a.localeCompare(b)).map(([value, text]) => ({ value, label: `${value} ${text}` }))} disabled={disabled} /></Field>
  )
  return (
    <Card title="Seefahrt" actions={!disabled && <Button look="quiet" size="sm" icon={Trash2} onClick={() => set({ sea: null })}>Entfernen</Button>}>
      <p className="mb-3 text-sm text-muted">Beiträge zur Sozialversicherung richten sich nach der Durchschnittsheuer der BG Verkehr, die Lohnsteuer nach dem Verdienst (§ 92 SGB VII, § 233 SGB V). Die Personengruppe an Land bleibt eingetragen, gemeldet wird die der Seefahrt.</p>
      <Fields columns={3}>
        <Field label="Kennzahl der Dienststellung" hint={position ? `${position.name}${position.amount ? `, ${formatEuro(position.amount)} im Monat` : ''}` : 'Vier Ziffern aus der Beitragsübersicht der BG Verkehr'}><TextInput value={s.key} maxLength={4} onChange={(key) => change({ key: key.replace(/\D/g, '') })} /></Field>
        <Field label="Durchschnittsheuer" hint="Leer: aus der Tabelle. Nur für ein Jahr eintragen, das dem Programm noch fehlt"><MoneyInput value={s.average} onChange={(average) => change({ average })} disabled={disabled} /></Field>
        <Field label="Verpflegung an Bord"><Select value={s.board} onChange={(board) => change({ board })} options={data.boards} disabled={disabled} /></Field>
        <Field label="Seemannskasse"><Select value={s.fund} onChange={(fund) => change({ fund })} options={data.funds} disabled={disabled} /></Field>
        {list('Berufsgruppe', 'job', data.jobs)}{list('Versicherungsart', 'insurance', data.insurances)}{list('Fahrzeuggruppe', 'ship', data.ships)}{list('Patent', 'licence', data.licences)}
      </Fields>
      <div className="mt-3"><Switch checked={Boolean(s.taxKept)} onChange={(taxKept) => change({ taxKept })} disabled={disabled} label="Der Reeder behält die Lohnsteuer ein (§ 41a Abs. 4 EStG)" hint="Nur für Handelsschiffe unter der Flagge und im Register eines EU- oder EWR-Staats, im Verkehr mit ausländischen Häfen. Das Gesetz gilt für Löhne bis Mai 2027." /></div>
    </Card>
  )
}
