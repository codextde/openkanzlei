import { useState } from 'react'
import { FileText, Plus, ShieldCheck } from 'lucide-react'
import { addMonths, formatDate, today } from '~/core/dates.ts'
import { deferVat, retention } from '~/core/industry/construction/retention.ts'
import { formatEuro, splitGross } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, NumberInput, Segmented, Select, Sheet, Stat, Stats, Table, TextInput, Toolbar } from '../../../kit/index.ts'
import { file, PartnerInput } from './shared.tsx'

type Row = Out<'industry', 'buildRetentions'>['rows'][number]
const kinds = { performance: 'Vertragserfüllung, bis zur Abnahme', warranty: 'Gewährleistung, nach der Abnahme' }
const stateBadge = (r: Row) => (r.state === 'guarantee' ? <Badge tone="good">Bürgschaft</Badge> : r.state === 'released' ? <Badge>Erledigt</Badge> : r.dueDate <= today() ? <Badge tone="warn">Fällig</Badge> : <Badge tone="accent">Einbehalten</Badge>)

export default function Retentions() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [direction, setDirection] = useState<Row['direction']>('customer')
  const [open, setOpen] = useState<Row | 'new' | null>(null)
  const { data } = api.industry.buildRetentions.use({ clientId: client.id })
  const balance = client.profitMethod === 'bilanz'
  const add = mayWrite && balance && <Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Anlegen</Button>
  return (
    <>
      {!balance && <Callout>Bei der Einnahmenüberschussrechnung zählt erst die Zahlung. Ein Einbehalt bleibt einfach als offener Rest auf der Rechnung stehen.</Callout>}
      {data && data.rows.length > 0 && (
        <Stats>
          <Stat label="Kunden halten zurück" value={<Money cents={data.customers} euro />} delta={data.due ? `${data.due} fällig` : 'nichts fällig'} tone={data.due ? 'warn' : 'plain'} />
          <Stat label="Sie halten zurück" value={<Money cents={data.suppliers} euro />} delta="bei Nachunternehmern" />
        </Stats>
      )}
      <Toolbar><Segmented label="Richtung" value={direction} onChange={setDirection} items={[{ value: 'customer', label: 'Von Kunden' }, { value: 'supplier', label: 'Bei Nachunternehmern' }]} /></Toolbar>
      <Card flush title="Einbehalte" actions={<>{data && data.rows.length > 0 && <Button icon={FileText} href={file(client.id, 'report/retentions')}>PDF</Button>}{add}</>}>
        <Table<Row>
          rows={data?.rows.filter((r) => r.direction === direction)} rowKey={(r) => r.id} onRow={setOpen}
          empty={<Empty icon={ShieldCheck} title="Keine Einbehalte" action={add}>{direction === 'customer' ? 'Behält ein Kunde einen Teil der Rechnung als Sicherheit, wandert der Betrag auf ein eigenes Konto. So mahnen Sie ihn nicht vor der Fälligkeit an.' : 'Behalten Sie bei einem Nachunternehmer eine Sicherheit ein, steht sie hier bis zur Auszahlung.'}</Empty>}
          columns={[
            { key: 'partner', label: 'Partner', render: (r) => <span className="block py-1.5">{r.partner}<span className="block text-sm text-muted">{[r.doc1, r.project].filter(Boolean).join(', ')}</span></span> },
            { key: 'kind', label: 'Zweck', wide: true, value: (r) => kinds[r.kind].split(',')[0] },
            { key: 'dueDate', label: 'Fällig', type: 'date' },
            { key: 'state', label: 'Stand', wide: true, render: stateBadge },
            { key: 'amount', label: 'Betrag', type: 'money', total: true },
          ]}
        />
      </Card>
      {open === 'new' && <RetentionForm kind={direction} onClose={() => setOpen(null)} />}
      {open && open !== 'new' && <RetentionSheet row={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function RetentionSheet({ row: r, onClose }: { row: Row; onClose: () => void }) {
  const { id: clientId } = useClient()
  const mayWrite = useCan('rewe:write')
  const [ending, setEnding] = useState(false)
  const remove = api.industry.buildRemoveRetention.useMutation({ success: 'Einbehalt zurückgenommen', onSuccess: onClose })
  const customer = r.direction === 'customer'
  return (
    <Sheet
      open title={`Einbehalt zu ${r.doc1}`} hint={r.partner} onClose={onClose}
      footer={mayWrite && (
        <>
          <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Einbehalt zurücknehmen?', text: 'Offene Buchungen werden gelöscht, festgeschriebene storniert. Der Betrag steht danach wieder in der Rechnung.', action: 'Zurücknehmen' })) && remove.mutate({ clientId, id: r.id })}>Zurücknehmen</Button>
          {r.state === 'open' && <Button look="primary" onClick={() => setEnding(true)}>{customer ? 'Auszahlung verlangen' : 'Auszahlung freigeben'}</Button>}
        </>
      )}
    >
      <Facts items={[
        ['Betrag', <strong><Money cents={r.amount} euro /></strong>], ['Zweck', kinds[r.kind]], ['Projekt', r.project], ['Rechnung vom', formatDate(r.date)], ['Fällig am', formatDate(r.dueDate)], ['Stand', stateBadge(r)], ['Konto', r.account],
        ['Erledigt am', r.endedOn && formatDate(r.endedOn)], ['Bürge', r.guarantor], ['Bürgschaft Nr.', r.guaranteeNr], ['Notiz', r.note],
      ]} />
      {customer && r.vatRate > 0 && (
        <Callout tone={r.deferred ? 'good' : 'accent'} title={r.deferred ? 'Umsatzsteuer wartet auf die Zahlung' : 'Umsatzsteuer ist schon fällig'}>
          {r.deferred ? `Grund: ${r.reason}. Geht das Geld ein, bucht das Programm die Steuer im selben Monat als fällig.` : 'Sie entsteht mit der Leistung, auch für den einbehaltenen Teil. Bei Abschlägen entsteht sie erst mit dem Geld.'}
        </Callout>
      )}
      {ending && <EndForm row={r} onClose={(done) => (setEnding(false), done && onClose())} />}
    </Sheet>
  )
}

function EndForm({ row: r, onClose }: { row: Row; onClose: (done?: boolean) => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState({ date: today() as string | null, termDays: 14 as number | null, guarantee: false, guarantor: '', nr: '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const end = api.industry.buildEndRetention.useMutation({ success: (x) => `Der Betrag steht als ${x.doc1} unter Offene Posten`, onSuccess: () => onClose(true) })
  return (
    <Dialog open size="sm" title={r.direction === 'customer' ? 'Auszahlung verlangen' : 'Auszahlung freigeben'} onClose={() => onClose()} footer={<><Button onClick={() => onClose()}>Abbrechen</Button><Button look="primary" type="submit" form="end" busy={end.isPending}>Buchen</Button></>}>
      <Form id="end" onSubmit={() => end.mutate({ clientId, id: r.id, date: form.date ?? today(), termDays: form.termDays ?? 0, guarantee: form.guarantee ? { guarantor: form.guarantor, nr: form.nr || null } : null })}>
        <p className="mb-3">{formatEuro(r.amount)} gehen vom Einbehaltskonto zurück auf das Konto von {r.partner}.</p>
        <Fields>
          <Field label="Am"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
          <Field label="Zahlbar in Tagen"><NumberInput digits={0} value={form.termDays} onChange={(termDays) => set({ termDays })} /></Field>
        </Fields>
        <div className="mt-3"><Checkbox checked={form.guarantee} onChange={(guarantee) => set({ guarantee })} label="Eine Bürgschaft ersetzt den Einbehalt" /></div>
        {form.guarantee && <div className="mt-2"><Fields><Field label="Bürge"><TextInput value={form.guarantor} onChange={(guarantor) => set({ guarantor })} /></Field><Field label="Nummer der Urkunde"><TextInput value={form.nr} onChange={(nr) => set({ nr })} /></Field></Fields></div>}
      </Form>
    </Dialog>
  )
}

function RetentionForm({ kind: direction, onClose }: { kind: Row['direction']; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({ partnerId: null as number | null, projectId: null as number | null, doc1: null as string | null, kind: 'warranty' as Row['kind'], percent: 5 as number | null, amount: null as number | null, dueDate: null as string | null, vatRate: direction === 'customer' ? 19 : 0, impossible: false, reason: '', note: '' })
  const docs = api.industry.buildRetentionDocs.use(form.partnerId ? { clientId: client.id, partnerId: form.partnerId } : false)
  const { data: projects } = api.industry.buildProjects.use({ clientId: client.id })
  const save = api.industry.buildSaveRetention.useMutation({ success: (r) => (r.deferred ? 'Einbehalt gebucht, die Steuer wartet' : 'Einbehalt gebucht'), onSuccess: onClose })
  const doc = docs.data?.find((d) => d.doc1 === form.doc1)
  /** Percent and invoice suggest the amount; a typed amount stays. */
  const set = (change: Partial<typeof form>) => {
    const next = { ...form, ...change }
    const chosen = docs.data?.find((d) => d.doc1 === next.doc1)
    const project = projects?.rows.find((p) => p.id === next.projectId)
    if (change.projectId && project?.reverse) next.vatRate = 0
    if (chosen && !('amount' in change) && ('doc1' in change || 'percent' in change || 'vatRate' in change || 'projectId' in change)) next.amount = retention({ ...splitGross(chosen.amount, next.vatRate), percent: next.percent ?? 0, reverse: false })
    if (chosen && !('dueDate' in change) && ('doc1' in change || 'projectId' in change) && !next.dueDate) next.dueDate = addMonths(chosen.date, project?.warrantyMonths ?? 60)
    setForm(next)
  }
  const wait = direction === 'customer' && doc && form.dueDate && form.amount ? deferVat({ date: doc.date, dueDate: form.dueDate, amount: form.amount, vatRate: form.vatRate, guaranteeImpossible: true, soll: client.vatMethod === 'soll' }) : null
  return (
    <Dialog open title="Einbehalt anlegen" hint={direction === 'customer' ? 'Ein Kunde behält einen Teil Ihrer Rechnung als Sicherheit' : 'Sie behalten einen Teil der Rechnung eines Nachunternehmers'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="retention" busy={save.isPending} disabled={!doc}>Buchen</Button></>}>
      <Form id="retention" onSubmit={() => doc && save.mutate({ clientId: client.id, partnerId: form.partnerId!, projectId: form.projectId, doc1: doc.doc1, date: doc.date, amount: form.amount ?? 0, kind: form.kind, dueDate: form.dueDate ?? '', vatRate: form.vatRate, guaranteeImpossible: form.impossible, reason: form.reason || null, note: form.note || null })}>
        <Fields>
          <Field label={direction === 'customer' ? 'Kunde' : 'Nachunternehmer'}><PartnerInput kind={direction} value={form.partnerId} onChange={(partnerId) => set({ partnerId, doc1: null, amount: null })} /></Field>
          <Field label="Offene Rechnung" hint={form.partnerId && docs.data?.length === 0 ? 'Keine offene Rechnung gebucht' : undefined}><Select value={form.doc1} onChange={(doc1) => set({ doc1 })} empty="Bitte wählen" options={(docs.data ?? []).map((d) => ({ value: d.doc1, label: `${d.doc1} vom ${formatDate(d.date)}, ${formatEuro(d.open)}` }))} /></Field>
          <Field label="Projekt"><Select value={form.projectId} onChange={(id) => set({ projectId: Number(id) || null })} empty="Ohne Projekt" options={(projects?.rows ?? []).map((p) => ({ value: p.id, label: `${p.nr} ${p.name}` }))} /></Field>
          <Field label="Zweck"><Select value={form.kind} onChange={(kind) => set({ kind })} options={kinds} /></Field>
          <Field label="Prozent" hint="VOB/B: höchstens 10 % je Zahlung"><NumberInput value={form.percent} onChange={(percent) => set({ percent })} /></Field>
          <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Fällig am"><DateInput value={form.dueDate} onChange={(dueDate) => set({ dueDate })} /></Field>
          <Field label="Umsatzsteuer der Rechnung"><Select value={String(form.vatRate)} onChange={(v) => set({ vatRate: Number(v) })} options={{ 19: '19 %', 0: 'Ohne, § 13b UStG' }} /></Field>
        </Fields>
        {wait?.deferred && (
          <div className="mt-3">
            <Checkbox checked={form.impossible} onChange={(impossible) => set({ impossible })} label={`Eine Bürgschaft war nicht möglich, ${formatEuro(wait.tax)} Steuer erst bei Zahlung`} />
            {form.impossible && <Field label="Nachweis" hint="Zum Beispiel die Ablehnung der Bank mit Datum. Ohne Nachweis im Einzelfall ist die Steuer sofort fällig (UStAE 17.1 Abs. 5)."><TextInput value={form.reason} onChange={(reason) => set({ reason })} /></Field>}
          </div>
        )}
      </Form>
    </Dialog>
  )
}
