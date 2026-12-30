import { useState } from 'react'
import { FileText, Pencil } from 'lucide-react'
import { associationReport, type AssociationResult, type Finding } from '~/core/audit/association.ts'
import { isAudit } from '~/core/audit/programme.ts'
import { foundationFacts } from '~/core/audit/special.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, DateInput, Facts, Field, Fields, Form, Segmented, Select, Sheet, TextArea, TextInput } from '../../kit/index.ts'
import type { FileData, TabProps } from './AuditPage.tsx'

type Cooperative = NonNullable<FileData['cooperative']>

/** How far the audit of a cooperative goes, and the facts that decide it. */
export function ScopeCard({ file, cooperative: c, edit }: TabProps & { cooperative: Cooperative }) {
  const client = useClient()
  const save = api.audit.savePlan.useMutation()
  const { scope, facts } = c
  const set = (change: Partial<Cooperative['facts']>) => save.mutate({ clientId: client.id, id: file.id, plan: { cooperative: { ...facts, ...change } } })
  const off = { disabled: !edit || save.isPending }
  return (
    <Card title="Pflichtprüfung nach § 53 GenG">
      <div className="grid gap-3.5">
        <div className="rounded-lg bg-sunken px-4 py-3">
          <Facts items={[
            ['Umfang', <b key="a">{scope.simple ? 'Vereinfachte Prüfung (§ 53a GenG)' : 'Vollständige Prüfung'}</b>],
            ['Wie oft', scope.yearly ? 'jedes Geschäftsjahr, Bilanzsumme über 2 Mio. €' : 'mindestens jedes zweite Geschäftsjahr'],
            ['Jahresabschluss', scope.accounts ? 'gehört dazu (§ 53 Abs. 2 GenG)' : scope.withAccounts ? 'freiwillig einbezogen' : 'gehört nicht dazu'],
            ['Bestätigungsvermerk', scope.opinion ? 'vorgeschrieben (§ 58 Abs. 2 GenG)' : 'nicht vorgeschrieben'],
            ['Bilanzsumme', formatEuro(c.total)], ['Umsatz', formatEuro(c.revenue)],
          ]} />
        </div>
        <Field label="Prüfung davor" hint="Die erste Prüfung ist immer eine vollständige, danach wechseln sich beide ab."><Select value={facts.last} {...off} onChange={(last) => set({ last })} options={{ none: 'Noch keine', full: 'Vollständig', simple: 'Vereinfacht' }} /></Field>
        <div className="grid gap-2">
          <Checkbox {...off} checked={facts.further} onChange={(further) => set({ further })} label="Die Satzung sieht Nachschüsse der Mitglieder vor" />
          <Checkbox {...off} checked={facts.loans} onChange={(loans) => set({ loans })} label="Mitglieder haben im Prüfungszeitraum Darlehen gegeben (§ 21b GenG)" />
          <Checkbox {...off} checked={facts.complete} onChange={(complete) => set({ complete })} label="Vollständige Prüfung beschlossen, oder Unterlagen fehlen (§ 53a Abs. 3 GenG)" />
          <Checkbox {...off} checked={facts.noBoard} onChange={(noBoard) => set({ noBoard })} label="Die Satzung sieht keinen Aufsichtsrat vor" />
          {!scope.accounts && <Checkbox {...off} checked={facts.withAccounts} onChange={(withAccounts) => set({ withAccounts })} label="Den Jahresabschluss freiwillig mitprüfen" />}
        </div>
        <p className="text-sm text-muted">Das Programm richtet sich danach. Schritte, an denen schon gearbeitet wurde, bleiben stehen.</p>
      </div>
    </Card>
  )
}

/** What the supervising authority of the state wants from a foundation, and when. */
export function FoundationCard({ file }: Pick<TabProps, 'file'>) {
  const client = useClient()
  const { year } = usePeriod()
  if (client.legalForm !== 'stiftung' || !isAudit(file.plan.purpose)) return null
  const rule = file.foundation
  return (
    <Card title="Stiftungsaufsicht">
      {!rule ? <Callout tone="warn">Das Bundesland fehlt in den Stammdaten. Davon hängt ab, was die Aufsicht bis wann verlangt.</Callout> : (
        <div className="grid gap-3">
          <Facts items={foundationFacts(rule, year.end)} />
          {rule.checked === false && <Callout tone="warn">Der geltende Gesetzestext lag uns nicht vor. Bitte Frist und Umfang vor dem Auftrag nachsehen.</Callout>}
          {rule.note && <p className="text-sm text-muted">{rule.note}</p>}
        </div>
      )}
    </Card>
  )
}

/** The report of the association after § 58 GenG, instead of an opinion. */
export function AssociationCard({ file, cooperative: c, edit }: TabProps & { cooperative: Cooperative }) {
  const client = useClient()
  const [editing, setEditing] = useState(false)
  const { missing } = c.report
  const draft = !file.finishedAt && file.open.length > 0
  return (
    <Card title="Bericht nach § 58 GenG" actions={c.saved && <>{!missing.length && <Button size="sm" icon={FileText} href={fileUrl(`audit/${client.id}/association/${file.id}`)}>PDF</Button>}{edit && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Ändern</Button>}</>}>
      {c.saved ? (
        <div className="grid gap-2">
          {draft && <div><Badge>Entwurf</Badge></div>}
          <p>{c.report.title}</p>
          <p className="text-muted">Zeitraum {formatDate(c.result.from)} bis {formatDate(c.result.until)}. Das zusammengefasste Ergebnis für die Mitglieder liegt auf einer eigenen Seite bei.</p>
          {missing.length > 0 && <Callout tone="warn">Es fehlt noch: {missing.join(', ')}.</Callout>}
        </div>
      ) : <div className="grid gap-3 justify-items-start"><p className="text-muted">Halten Sie fest, was die Prüfung ergeben hat. Daraus entstehen der Bericht und das zusammengefasste Ergebnis für die Mitglieder.</p>{edit && <Button onClick={() => setEditing(true)}>Bericht schreiben</Button>}</div>}
      {editing && <AssociationSheet file={file} cooperative={c} onClose={() => setEditing(false)} />}
    </Card>
  )
}

const areas = [['management', 'Geschäftsführung'], ['facilities', 'Einrichtungen'], ['assets', 'Vermögenslage'], ['accounts', 'Jahresabschluss']] as const
function AssociationSheet({ file, cooperative: c, onClose }: { file: FileData; cooperative: Cooperative; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const { data: place } = api.audit.opinionPlace.use({ clientId: client.id })
  const [draft, setDraft] = useState<AssociationResult>(c.result)
  const save = api.audit.savePlan.useMutation({ onSuccess: onClose })
  const set = (change: Partial<AssociationResult>) => setDraft({ ...draft, ...change })
  const result = { ...draft, place: draft.place || (c.saved ? '' : place ?? '') }
  const report = associationReport({ result, scope: c.scope, client: client.name, city: client.city ?? '', end: year.end, management: file.accounts?.management ?? false, noBoard: c.facts.noBoard })
  const remarks = (key: (typeof areas)[number][0]) => `${key}Text` as const
  return (
    <Sheet open size="xl" onClose={onClose} title="Bericht nach § 58 GenG" hint="Rechts entsteht der Text" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="association" busy={save.isPending}>Speichern</Button></>}>
      <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)] items-start">
        <Form id="association" className="grid gap-3.5" onSubmit={() => save.mutate({ clientId: client.id, id: file.id, plan: { association: result } })}>
          <Field label="Prüfungsverband" hint="Name und Sitz"><TextInput value={draft.association} onChange={(association) => set({ association })} /></Field>
          <Fields><Field label="Zeitraum von"><DateInput required value={draft.from} onChange={(from) => from && set({ from })} /></Field><Field label="bis"><DateInput required value={draft.until} onChange={(until) => until && set({ until })} /></Field></Fields>
          <Field label="Zulässiger Förderzweck"><Segmented value={draft.purpose} onChange={(purpose) => set({ purpose })} items={[{ value: 'met', label: 'Verfolgt' }, { value: 'not', label: 'Nicht verfolgt' }]} /></Field>
          <Field label={draft.purpose === 'met' ? 'Wie wurden die Mitglieder gefördert?' : 'Was hat die Genossenschaft stattdessen getan?'}><TextArea rows={3} value={draft.how} onChange={(how) => set({ how })} /></Field>
          {c.scope.simple ? <>
            <Checkbox checked={draft.doubts} onChange={(doubts) => set({ doubts })} label="Die Unterlagen lassen an Vermögenslage oder Geschäftsführung zweifeln" />
            {draft.doubts && <Field label="Anhaltspunkte"><TextArea rows={4} value={draft.doubtsText} onChange={(doubtsText) => set({ doubtsText })} /></Field>}
          </> : areas.filter(([key]) => key !== 'accounts' || c.scope.withAccounts).map(([key, label]) => (
            <div key={key} className="grid gap-2">
              <Field label={label}><Segmented<Finding> value={draft[key]} onChange={(value) => set({ [key]: value })} items={[{ value: 'good', label: 'Ohne Beanstandung' }, { value: 'remarks', label: 'Mit Feststellungen' }]} /></Field>
              {draft[key] === 'remarks' && <TextArea aria-label={`Feststellungen: ${label}`} rows={3} value={draft[remarks(key)]} onChange={(text) => set({ [remarks(key)]: text })} />}
            </div>
          ))}
          <Field label="Ort"><TextInput value={result.place} onChange={(value) => set({ place: value })} /></Field>
        </Form>
        <article className="rounded-lg border border-line p-5 grid gap-3">
          <h3 className="font-semibold text-lg">{report.title}</h3>
          <p>{report.to}</p>
          {report.sections.map((s) => <section key={s.title} className="grid gap-1.5"><h4 className="font-semibold">{s.title}</h4>{s.text.map((t) => <p key={t} className="whitespace-pre-line">{t}</p>)}</section>)}
          <section className="grid gap-1.5 border-t border-line pt-3"><h4 className="font-semibold">Zusammengefasstes Ergebnis</h4>{report.summary.map((t) => <p key={t} className="whitespace-pre-line">{t}</p>)}</section>
        </article>
      </div>
    </Sheet>
  )
}
