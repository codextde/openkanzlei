import { FileText } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { taxReturnKinds } from '~/core/elster/notice.ts'
import { formatEuro } from '~/core/money.ts'
import type { ComparedLine, ReadNotice } from '~/server/modules/elster/assessed.ts'
import { api, documentUrl, type Out, upload } from '../../api.ts'
import { Button, Callout, cx, DateInput, Details, Dialog, DropZone, Facts, Field, Fields, Form, Money, MoneyInput, Select, TextArea, toast } from '../../kit/index.ts'
import type { Filing } from './dialogs.tsx'

type Assessment = Filing['assessments'][number]
type Delivery = Assessment['delivery']
const target = (f: Filing) => ({ clientId: f.clientId, id: f.id })
const uploadTo = (f: Filing, files: File[]) => upload<{ documentId: number; read: ReadNotice }>(`elster/${f.clientId}/${f.id}/assessment`, files.slice(0, 1))
const accepts = 'application/pdf,image/*'

/** What the tax office made of a filing. */
export function Assessed({ filing: f, mayWrite }: { filing: Filing; mayWrite: boolean }) {
  return (
    <section className="grid gap-3">
      <h3 className="font-semibold">Bescheid</h3>
      {f.assessable === 'taxes' ? <FromTaxReturns f={f} mayWrite={mayWrite} /> : <Own f={f} mayWrite={mayWrite} />}
    </section>
  )
}

function Own({ f, mayWrite }: { f: Filing; mayWrite: boolean }) {
  const [form, setForm] = useState<Start | null>(null)
  const [busy, setBusy] = useState(false)
  const send = async (files: File[]) => {
    setBusy(true)
    try {
      const { documentId, read } = await uploadTo(f, files)
      setForm({ documentId, fileName: files[0]!.name, read })
    } catch (e) {
      toast((e as Error).message, 'bad')
    }
    setBusy(false)
  }
  return (
    <>
      {f.assessments.map((a) => <Result key={a.id} f={f} a={a} mayWrite={mayWrite} onEdit={() => setForm({ assessment: a })} />)}
      {f.assessments.length === 0 && <p className="text-muted">{f.type === 'LStA' || f.type === 'UStVA' || f.type === 'UStSVA' ? 'Folgt das Finanzamt der Anmeldung, kommt kein Bescheid. Weicht es ab, halten Sie den Bescheid hier fest.' : 'Ein Bescheid kommt nur, wenn das Finanzamt von der Erklärung abweicht oder den Vorbehalt aufhebt (§§ 167, 168 AO).'}</p>}
      {mayWrite && (
        <>
          <DropZone compact busy={busy} multiple={false} accept={accepts} onFiles={(files) => void send(files)}>Bescheid aus Mein ELSTER oder als Scan hierher ziehen oder auswählen</DropZone>
          <p className="text-sm text-muted">Selbst abholen kann OpenKanzlei den Bescheid nicht: Dafür braucht es ELSTER mit eigener Freischaltung. <button type="button" className="text-accent hover:underline" onClick={() => setForm({})}>Ohne Datei eintragen</button></p>
        </>
      )}
      {form && <AssessmentDialog f={f} start={form} onClose={() => setForm(null)} />}
    </>
  )
}

function Result({ f, a, mayWrite, onEdit }: { f: Filing; a: Assessment; mayWrite: boolean; onEdit: () => void }) {
  const [, navigate] = useLocation()
  const accept = api.elster.acceptAssessment.useMutation({ success: 'Als geprüft vermerkt. Die Einspruchsfrist ist erledigt.' })
  const object = api.elster.objectToAssessment.useMutation({ success: 'Der Einspruch liegt als Entwurf im Postausgang.', onSuccess: (r) => navigate(`~/post?ansicht=ausgang&id=${r.postId}`) })
  const ids = { ...target(f), assessmentId: a.id }
  const open = a.status === 'open'
  const late = today() > a.objectionEnd
  return (
    <div className="border border-line rounded-lg p-4 grid gap-3">
      <Callout tone={a.difference > 0 ? 'warn' : 'good'} title={a.difference === 0 ? 'Wie angemeldet' : `${formatEuro(Math.abs(a.difference))} ${a.difference > 0 ? 'mehr' : 'weniger'} festgesetzt als angemeldet`}>
        {a.objection?.sentAt ? `Der Einspruch ging am ${formatDate(a.objection.sentAt.slice(0, 10))} hinaus.` : !open ? 'Geprüft und in Ordnung.' : late ? `Die Einspruchsfrist ist am ${formatDate(a.objectionEnd)} abgelaufen.` : `Einspruch ist bis ${formatDate(a.objectionEnd)} möglich.`}
      </Callout>
      <Facts columns={2} items={[
        ['Bescheid vom', formatDate(a.date)], ['Bekannt gegeben', formatDate(a.delivered)],
        ['Angemeldet', <Money key="d" cents={a.declared} euro />], ['Festgesetzt', <Money key="a" cents={a.amount} euro />],
        ['Unterschied zahlen bis', a.payUntil && formatDate(a.payUntil)],
      ]} />
      {a.lines.length > 0 && (
        <ul className="grid gap-1.5 border-t border-line pt-3">
          {a.lines.map((l) => <li key={l.key} className="flex flex-wrap justify-between gap-x-4"><span className="min-w-0">{l.code && <span className="text-muted mr-2">{l.code}</span>}{l.label}</span><span className="tabular-nums ml-auto"><span className="text-muted">{formatEuro(l.ours)}</span>, Bescheid <strong className="font-medium">{formatEuro(l.theirs)}</strong></span></li>)}
        </ul>
      )}
      {a.note && <p className="text-muted">{a.note}</p>}
      <div className="flex flex-wrap gap-2">
        {mayWrite && open && !a.objection && <Button size="sm" look={a.difference > 0 ? 'plain' : 'primary'} busy={accept.isPending} onClick={() => accept.mutate(ids)}>In Ordnung</Button>}
        {mayWrite && open && !a.objection && !late && <Button size="sm" look={a.difference > 0 ? 'primary' : 'plain'} busy={object.isPending} onClick={() => object.mutate(ids)}>Einspruch schreiben</Button>}
        {a.objection && !a.objection.sentAt && <Button size="sm" look="primary" onClick={() => navigate(`~/post?ansicht=ausgang&id=${a.objection!.postId}`)}>Einspruch öffnen</Button>}
        {a.documentId && <Button size="sm" icon={FileText} href={documentUrl(f.clientId, a.documentId)}>Bescheid öffnen</Button>}
        {mayWrite && open && <Button size="sm" onClick={onEdit}>Ändern</Button>}
      </div>
    </div>
  )
}

interface Start {
  assessment?: Assessment
  documentId?: number
  fileName?: string
  read?: ReadNotice
}
const deliveries: Record<Delivery, string> = { electronic: 'Zum Abruf in Mein ELSTER', post: 'Mit der Post', served: 'Förmlich zugestellt', abroad: 'Ins Ausland' }

function AssessmentDialog({ f, start, onClose }: { f: Filing; start: Start; onClose: () => void }) {
  const { assessment: before, read } = start
  const [date, setDate] = useState<string | null>(before?.date ?? read?.date ?? null)
  const [delivery, setDelivery] = useState<Delivery>(before?.delivery ?? 'electronic')
  const [received, setReceived] = useState<string | null>(before?.received ?? null)
  const [amount, setAmount] = useState<number | null>(before?.amount ?? (read ? read.amount : f.declared))
  const [lines, setLines] = useState<Record<string, number>>(Object.fromEntries((before?.lines ?? read?.lines.filter((l) => l.theirs !== l.ours) ?? []).map((l) => [l.key, l.theirs])))
  const [note, setNote] = useState(before?.note ?? '')
  const save = api.elster.saveAssessment.useMutation({ success: 'Gespeichert. Die Einspruchsfrist steht im Fristenbuch.', onSuccess: onClose })
  const found = read && (read.date || read.amount !== null || read.lines.length > 0)
  const declared = f.lines.flatMap((l) => (l.key && l.cents !== undefined && l.cents !== f.declared ? [{ key: l.key, code: l.code, label: l.label, ours: l.cents }] : []))
  // The office may fill a field the filing left empty.
  const added = (before?.lines ?? read?.lines ?? []).filter((l) => l.theirs !== 0 && !declared.some((d) => d.key === l.key))
  const comparable: Omit<ComparedLine, 'theirs'>[] = [...declared, ...added]
  const other = read?.lines.filter((l) => l.theirs !== l.ours).length ?? 0
  const difference = (amount ?? 0) - (f.declared ?? 0)
  return (
    <Dialog open onClose={onClose} title={before ? 'Bescheid ändern' : 'Bescheid eintragen'} hint={f.title}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="assessment" busy={save.isPending}>Speichern</Button></>}>
      <Form id="assessment" className="grid gap-4" onSubmit={() => (date && amount !== null ? save.mutate({ ...target(f), assessmentId: before?.id, date, delivery, received, amount, lines, documentId: before ? before.documentId : (start.documentId ?? null), note: note || null }) : toast(date ? 'Bitte den festgesetzten Betrag eintragen.' : 'Bitte das Datum des Bescheids eintragen.', 'bad'))}>
        {read && <Callout>{found ? `${start.fileName} ist gespeichert und gelesen. ${read.lines.length ? `${read.lines.length} einzelne Beträge gefunden, ${other === 0 ? 'keiner weicht' : other === 1 ? 'einer weicht' : `${other} weichen`} von der Meldung ab. ` : ''}Bitte mit dem Bescheid vergleichen.` : `${start.fileName} ist gespeichert. Datum und Betrag waren nicht sicher zu erkennen, bitte eintragen.`}</Callout>}
        {read && read.amount === null && <Callout tone="warn" title="Der festgesetzte Betrag fehlt">Er ließ sich nicht sicher lesen. Bitte tragen Sie ihn vom Bescheid ein.</Callout>}
        {read?.interest ? <Callout>Der Bescheid setzt auch Zinsen von {formatEuro(read.interest)} fest. Bitte im <Link className="text-accent hover:underline" href={`~/m/${f.clientId}/steuerkonto`}>Steuerkonto</Link> als einzelnen Betrag erfassen.</Callout> : null}
        {read?.fits === false && <Callout tone="warn" title="Passt der Zeitraum?">In der Datei steht der Zeitraum dieser Meldung nicht. Bitte prüfen, ob es der richtige Bescheid ist.</Callout>}
        <Fields>
          <Field label="Datum des Bescheids" hint={delivery === 'electronic' ? 'Tag, an dem er in Mein ELSTER bereitstand' : undefined}><DateInput value={date} onChange={setDate} /></Field>
          <Field label="Bekanntgabe"><Select value={delivery} onChange={setDelivery} options={deliveries} /></Field>
          <Field label={f.type === 'USt' ? 'Festgesetzte Umsatzsteuer' : 'Festgesetzter Betrag'} hint={`Angemeldet: ${formatEuro(f.declared ?? 0)}`}><MoneyInput value={amount} onChange={setAmount} /></Field>
          <Field label="Unterschied"><p className={cx('h-9 flex items-center font-medium tabular-nums', difference > 0 && 'text-bad', difference < 0 && 'text-good')}>{amount === null ? 'offen' : difference === 0 ? 'keiner' : `${difference > 0 ? '+' : '−'}${formatEuro(Math.abs(difference))}`}</p></Field>
        </Fields>
        {comparable.length > 0 && (
          <Details label="Einzelne Beträge vergleichen" open={Object.keys(lines).length > 0}>
            <p className="text-muted mb-2">Wo nichts gelesen wurde, steht der angemeldete Betrag. Ändern Sie nur, was im Bescheid anders ist.</p>
            {comparable.map((l) => {
              const theirs = lines[l.key] ?? l.ours
              return (
                <label key={l.key} className="grid grid-cols-[minmax(0,1fr)_130px] items-center gap-3 py-1">
                  <span className="min-w-0 leading-snug">{l.code && <span className="text-muted mr-2">{l.code}</span>}{l.label}{theirs !== l.ours && <span className="block text-sm text-muted">angemeldet {formatEuro(l.ours)}</span>}</span>
                  <MoneyInput value={theirs} onChange={(v) => setLines((old) => ({ ...old, [l.key]: v ?? 0 }))} className={cx(theirs !== l.ours && 'text-bad')} />
                </label>
              )
            })}
          </Details>
        )}
        {read && read.unclear.length > 0 && (
          <Details label={`Nicht zugeordnet (${read.unclear.length})`}>
            <p className="text-muted mb-2">Diese Zeilen des Bescheids passen zu keinem Feld, oder ihre Beträge passen nicht zusammen.</p>
            <ul className="grid gap-1">{read.unclear.map((text, i) => <li key={i} className="break-words">{text}</li>)}</ul>
          </Details>
        )}
        <Details label="Weitere Angaben" open={Boolean(received || note)}>
          <Field label="Tatsächlich angekommen" hint="Nur eintragen, wenn später als vier Tage nach dem Datum" className="max-w-60"><DateInput value={received} onChange={setReceived} /></Field>
          <Field label="Notiz"><TextArea rows={2} maxLength={2000} value={note} onChange={setNote} /></Field>
        </Details>
      </Form>
    </Dialog>
  )
}

/** Income, corporation and trade tax: the check with every line lives on the page "Bescheide". */
function FromTaxReturns({ f, mayWrite }: { f: Filing; mayWrite: boolean }) {
  const [, navigate] = useLocation()
  const [busy, setBusy] = useState(false)
  const kinds = taxReturnKinds[f.type] ?? []
  const { data } = api.taxes.assessments.use({ clientId: f.clientId })
  const known = (data ?? []).filter((a: Out<'taxes', 'assessments'>[number]) => kinds.includes(a.kind) && String(a.year) === f.period)
  const send = async (files: File[]) => {
    setBusy(true)
    try {
      const { documentId } = await uploadTo(f, files)
      navigate(`~/m/${f.clientId}/bescheide/neu?art=${kinds[0]}&jahr=${f.period}&dokument=${documentId}`)
    } catch (e) {
      toast((e as Error).message, 'bad')
      setBusy(false)
    }
  }
  return (
    <>
      {known.map((a) => (
        <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 border border-line rounded-lg p-4">
          <div className="min-w-0">
            <div className="font-medium">{a.name} vom {formatDate(a.date)}</div>
            <div className="text-muted">Festgesetzt {formatEuro(a.total)}{a.difference === null ? '' : a.difference === 0 ? ', wie erklärt' : `, ${formatEuro(Math.abs(a.difference))} ${a.difference > 0 ? 'mehr' : 'weniger'} als erklärt`}</div>
          </div>
          <Button size="sm" href={`~/m/${f.clientId}/bescheide/${a.id}`}>Prüfung ansehen</Button>
        </div>
      ))}
      {mayWrite && (
        <>
          <DropZone compact busy={busy} multiple={false} accept={accepts} onFiles={(files) => void send(files)}>Bescheid aus Mein ELSTER oder als Scan hierher ziehen oder auswählen</DropZone>
          <p className="text-sm text-muted">Danach vergleicht die Seite „Bescheide“ jede Zeile mit der Erklärung. Selbst abholen kann OpenKanzlei den Bescheid nicht: Dafür braucht es ELSTER mit eigener Freischaltung.</p>
        </>
      )}
      {!mayWrite && known.length === 0 && <p className="text-muted">Noch kein Bescheid.</p>}
    </>
  )
}
