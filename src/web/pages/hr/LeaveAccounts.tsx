import { useState } from 'react'
import { FileText, Send } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Facts, Field, Fields, NumberInput, Sheet, Spacer, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { daysText, plural } from './parts.tsx'

type Account = Out<'hr', 'leaveAccounts'>[number]
const n = (x: number) => x.toLocaleString('de-DE')

/** Entitlement, carry-over and rest of everybody, and the notice without which nothing lapses. */
export function LeaveAccounts({ year }: { year: number }) {
  const client = useClient()
  const write = useCan('lohn:write')
  const { data } = api.hr.leaveAccounts.use({ clientId: client.id, year })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [shown, setShown] = useState<number | null>(null)
  const [informing, setInforming] = useState(false)
  const open = (data ?? []).filter((a) => a.protected && !a.informedAt && a.rest > 0)
  const current = data?.find((a) => a.employeeId === shown)
  return (
    <>
      {open.length > 0 && write && (
        <Callout tone="warn" title={`${plural(open.length, 'Mitarbeiter wurde', 'Mitarbeiter wurden')} noch nicht an den Resturlaub ${year} erinnert`} actions={<Button size="sm" onClick={() => (setSelected(new Set(open.map((a) => a.employeeId))), setInforming(true))}>Alle erinnern</Button>}>
          Urlaub verfällt nur, wenn der Arbeitgeber rechtzeitig darauf hingewiesen hat (§ 7 BUrlG, BAG vom 19.02.2019).
        </Callout>
      )}
      {selected.size > 0 && !informing && <Toolbar><span>{plural(selected.size, 'Mitarbeiter', 'Mitarbeiter')} gewählt</span><Spacer /><Button icon={Send} onClick={() => setInforming(true)}>An Urlaub erinnern</Button></Toolbar>}
      <Card flush>
        <Table<Account> rows={data} rowKey={(a) => a.employeeId} onRow={(a) => setShown(a.employeeId)} selection={write ? { selected, onChange: setSelected } : undefined} empty={<Empty title="In diesem Jahr war niemand beschäftigt." />}
          columns={[
            { key: 'name', label: 'Mitarbeiter' }, { key: 'entitlement', label: 'Anspruch', type: 'number', value: (a) => a.entitlement + a.adjustment, render: (a) => n(a.entitlement + a.adjustment) }, { key: 'carried', label: 'Übertrag', type: 'number', wide: true, render: (a) => n(a.carried) },
            { key: 'taken', label: 'Genommen', type: 'number', render: (a) => n(a.taken) }, { key: 'planned', label: 'Geplant', type: 'number', wide: true, render: (a) => n(a.planned) }, { key: 'lapsed', label: 'Verfallen', type: 'number', wide: true, render: (a) => (a.lapsed ? n(a.lapsed) : '') },
            { key: 'rest', label: 'Noch frei', type: 'number', render: (a) => <span className={a.rest < 0 ? 'text-bad font-semibold' : 'font-semibold'}>{n(a.rest)}</span> },
            { key: 'informedAt', label: 'Erinnert', wide: true, render: (a) => (a.informedAt ? formatDate(a.informedAt) : a.protected && a.rest > 0 ? <Badge tone="warn">nein</Badge> : '') },
          ]} />
      </Card>
      {informing && <Inform year={year} ids={[...selected].map(Number)} onClose={(done) => (setInforming(false), done && setSelected(new Set()))} />}
      {current && <AccountSheet key={current.employeeId} account={current} year={year} write={write} onClose={() => setShown(null)} />}
    </>
  )
}

function Inform({ year, ids, onClose }: { year: number; ids: number[]; onClose: (done: boolean) => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const inform = api.hr.informLeave.useMutation({ success: (r) => (r.told ? `Gespeichert, ${plural(r.told, 'Mitarbeiter hat', 'Mitarbeiter haben')} eine Mitteilung bekommen` : 'Gespeichert. Bitte die Schreiben ausdrucken.'), onSuccess: () => onClose(true) })
  return (
    <Dialog open size="sm" title={`An Urlaub ${year} erinnern`} onClose={() => onClose(false)} footer={<><Button onClick={() => onClose(false)}>Abbrechen</Button><Button look="primary" busy={inform.isPending} disabled={!date} onClick={() => date && inform.mutate({ clientId: client.id, year, employeeIds: ids, date })}>Hinweis festhalten</Button></>}>
      <div className="grid grid-cols-1 gap-3.5">
        <p>{plural(ids.length, 'Mitarbeiter', 'Mitarbeiter')}. Wer einen eigenen Zugang hat, bekommt eine Mitteilung. Für alle anderen drucken Sie das Schreiben (im Konto des Mitarbeiters) und händigen es aus.</p>
        <Field label="Datum des Hinweises"><DateInput value={date} onChange={setDate} /></Field>
      </div>
    </Dialog>
  )
}

function AccountSheet({ account: a, year, write, onClose }: { account: Account; year: number; write: boolean; onClose: () => void }) {
  const client = useClient()
  const [opening, setOpening] = useState<number | null>(a.opening || null)
  const [adjustment, setAdjustment] = useState<number | null>(a.adjustment || null)
  const [note, setNote] = useState(a.note ?? '')
  const save = api.hr.saveLeaveYear.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const changed = (opening ?? 0) !== a.opening || (adjustment ?? 0) !== a.adjustment || note !== (a.note ?? '')
  return (
    <Sheet open title={`Urlaub ${year}: ${a.name}`} onClose={onClose} footer={<><Button icon={FileText} href={`/api/hr/leave-notice/${client.id}/${a.employeeId}/${year}`}>Schreiben zum Resturlaub</Button>{write && <Button look="primary" busy={save.isPending} disabled={!changed} onClick={() => save.mutate({ clientId: client.id, employeeId: a.employeeId, year, opening, adjustment: adjustment ?? 0, note: note || null })}>Speichern</Button>}</>}>
      <div className="grid grid-cols-1 gap-5">
        <Facts items={[['Vertraglich', daysText(a.leave.agreed)], ['Davon gesetzlich', daysText(a.leave.statutory)], ['Zusatzurlaub (§ 208 SGB IX)', a.leave.disabled ? daysText(a.leave.disabled) : null], ['Anspruch', daysText(a.entitlement)], ['Korrektur', a.adjustment ? daysText(a.adjustment) : null], ['Übertrag', daysText(a.carried)], ['Verfallen', a.lapsed ? daysText(a.lapsed) : null], ['Genommen', daysText(a.taken)], ['Geplant', daysText(a.planned)], ['Beantragt', a.asked ? daysText(a.asked) : null], [<b key="r">Noch frei</b>, <b key="v">{daysText(a.rest)}</b>]]} />
        {a.leave.notes.length > 0 && <ul className="text-sm text-muted grid gap-1">{a.leave.notes.map((x) => <li key={x}>{x}</li>)}</ul>}
        <p className="text-sm text-muted">{a.carryReason}</p>
        {write && (
          <div className="grid grid-cols-1 gap-3.5">
            <Fields>
              <Field label="Mitgebrachte Tage" hint="Rest aus einem Vorjahr, das hier nicht geführt wurde."><NumberInput digits={1} value={opening} onChange={setOpening} /></Field>
              <Field label="Korrektur in Tagen"><NumberInput digits={1} value={adjustment} onChange={setAdjustment} /></Field>
            </Fields>
            <Field label="Grund"><TextInput value={note} onChange={setNote} placeholder="Zusatztag für Betriebszugehörigkeit" /></Field>
          </div>
        )}
      </div>
    </Sheet>
  )
}
