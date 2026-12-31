import { useState } from 'react'
import { ExternalLink, FileText, Plus, ScanBarcode, Trash2 } from 'lucide-react'
import { retireReasons, tillKinds as kinds, tseKinds } from '~/core/cash/tills.ts'
import { formatDate, today } from '~/core/dates.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Empty, Field, Fields, Form, Select, Sheet, Table, TextInput } from '../../kit/index.ts'
import { DutyNotice } from './Duty.tsx'
import type { Till } from './shared.ts'

type TillForm = Omit<Till, 'id' | 'due' | 'gaps'>
const blank: TillForm = { kind: 'tablet', serial: '', maker: null, model: null, software: null, version: null, tseKind: null, tseSerial: null, tseCertificate: null, tseStarted: null, place: null, note: null, acquired: today(), started: null, retired: null, reason: null, reportedAt: null, retiredReportedAt: null }

/** Register of electronic tills with the report to the tax office (§ 146a Abs. 4 AO). */
export function Tills() {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const { data } = api.cash.tills.use({ clientId: client.id })
  const [open, setOpen] = useState<Till | 'new' | null>(null)
  const due = data?.filter((t) => t.due) ?? []
  return (
    <>
      <DutyNotice full />
      {due.length > 0 && <Callout tone={due.some((t) => t.due! < today()) ? 'bad' : 'warn'} title={`${due.length === 1 ? 'Ein Kassensystem ist' : `${due.length} Kassensysteme sind`} dem Finanzamt zu melden, spätestens am ${formatDate(due.map((t) => t.due!).sort()[0])}`} actions={<Button size="sm" icon={ExternalLink} href="https://www.elster.de">Mein ELSTER</Button>}>
        <p>Die Mitteilung geben Sie in Mein ELSTER ab. Das Blatt „Angaben für die Mitteilung“ enthält alles in der Reihenfolge des Formulars. Tragen Sie danach hier das Datum ein.</p>
        {due.filter((t) => t.gaps.length > 0).map((t) => <p key={t.id} className="mt-1">Vorher klären bei {t.serial}: {t.gaps.join('; ')}.</p>)}
      </Callout>}
      <Card flush title="Elektronische Kassen" actions={<>{Boolean(data?.length) && <Button size="sm" icon={FileText} href={fileUrl(`cash/${client.id}/tills`)}>Angaben für die Mitteilung</Button>}{mayWrite && Boolean(data?.length) && <Button size="sm" icon={Plus} onClick={() => setOpen('new')}>Kasse</Button>}</>}>
        <Table rows={data} rowKey={(t) => t.id} onRow={mayWrite ? setOpen : undefined} empty={<Empty icon={ScanBarcode} title="Keine elektronische Kasse" action={mayWrite && <Button icon={Plus} onClick={() => setOpen('new')}>Kasse eintragen</Button>}>Elektronische Kassen brauchen eine technische Sicherheitseinrichtung (TSE) und müssen dem Finanzamt gemeldet werden. Eine offene Ladenkasse nicht.</Empty>} columns={[
          { key: 'kind', label: 'Art', render: (t) => <div className="py-1">{kinds[t.kind]}<div className="text-muted text-sm">{[t.maker, t.model, t.software].filter(Boolean).join(', ')}</div></div> }, { key: 'serial', label: 'Seriennummer', wide: true }, { key: 'tseSerial', label: 'TSE', wide: true, render: (t) => (t.tseSerial ? <span title={t.tseSerial}>{t.tseSerial.slice(0, 12)}{t.tseSerial.length > 12 ? '…' : ''}</span> : <Badge tone="warn">fehlt</Badge>) }, { key: 'acquired', label: 'Seit', type: 'date', width: 110 },
          { key: 'state', label: 'Mitteilung', width: 150, value: (t) => t.due, render: (t) => (t.due ? <Badge tone={t.due < today() ? 'bad' : 'warn'}>bis {formatDate(t.due)}</Badge> : t.retired ? <Badge>abgeschafft</Badge> : <Badge tone="good">gemeldet</Badge>) },
        ]} />
      </Card>
      <p className="text-muted">OpenKanzlei führt das Kassenbuch und ist selbst keine Registrierkasse: Es signiert keine Verkäufe und ersetzt keine TSE. Wer mit einer elektronischen Kasse verkauft, liest deren Tagesabschluss hier ein.</p>
      {open && <TillSheet till={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </>
  )
}

function TillSheet({ till, onClose }: { till: Till | null; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState<TillForm>(() => { if (!till) return blank; const { id: _, due: __, gaps: ___, ...rest } = till; return rest })
  const save = api.cash.saveTill.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.cash.removeTill.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const set = (change: Partial<TillForm>) => setForm({ ...form, ...change })
  const text = (key: 'maker' | 'model' | 'software' | 'version' | 'tseSerial' | 'tseCertificate' | 'place' | 'note', label: string, placeholder?: string) => <Field label={label}><TextInput value={form[key]} placeholder={placeholder} onChange={(v) => set({ [key]: v || null })} /></Field>
  const date = (key: 'started' | 'tseStarted' | 'retired' | 'reportedAt' | 'retiredReportedAt', label: string) => <Field label={label}><DateInput value={form[key]} onChange={(v) => set({ [key]: v })} /></Field>
  return (
    <Sheet open title={till ? kinds[till.kind] : 'Kasse eintragen'} onClose={onClose} footer={<>{till && <Button look="danger" icon={Trash2} aria-label="Kasse löschen" className="mr-auto" onClick={() => remove.mutate({ clientId: client.id, id: till.id })} />}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="till" busy={save.isPending}>Speichern</Button></>}>
      <Form id="till" className="grid gap-5" onSubmit={() => save.mutate({ clientId: client.id, id: till?.id, till: form })}>
        <Fields>
          <Field label="Art"><Select value={form.kind} options={kinds} onChange={(kind) => set({ kind: kind as TillForm['kind'] })} /></Field>
          <Field label="Seriennummer der Kasse"><TextInput value={form.serial} onChange={(serial) => set({ serial })} /></Field>
          {text('maker', 'Hersteller')}{text('model', 'Modell')}{text('software', 'Software')}{text('version', 'Version der Software')}
          {text('place', 'Betriebsstätte', 'leer: Anschrift aus den Stammdaten')}{text('note', 'Bemerkung', form.kind === 'taxi' || form.kind === 'odometer' ? 'Kfz-Kennzeichen' : undefined)}
        </Fields>
        <Fields>
          <Field label="Bauform der TSE"><Select value={form.tseKind} empty="keine Angabe" options={tseKinds} onChange={(v) => set({ tseKind: (v || null) as TillForm['tseKind'] })} /></Field>
          {text('tseCertificate', 'Zertifizierungs-ID des BSI', '0000-2024')}{date('tseStarted', 'TSE in Betrieb seit')}
        </Fields>
        {text('tseSerial', 'Seriennummer der TSE', '64 Zeichen, steht auf dem Kassenbeleg')}
        <Fields>
          <Field label="Angeschafft am"><DateInput value={form.acquired} onChange={(v) => v && set({ acquired: v })} /></Field>{date('started', 'In Betrieb seit')}{date('reportedAt', 'Gemeldet am')}
          {date('retired', 'Abgeschafft am')}
          {form.retired && <Field label="Grund"><TextInput value={form.reason} list="till-reasons" onChange={(v) => set({ reason: v || null })} /><datalist id="till-reasons">{retireReasons.map((r) => <option key={r} value={r} />)}</datalist></Field>}{form.retired && date('retiredReportedAt', 'Abschaffung gemeldet am')}
        </Fields>
      </Form>
    </Sheet>
  )
}
