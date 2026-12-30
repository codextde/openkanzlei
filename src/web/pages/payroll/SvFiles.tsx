import { type ReactNode, useState } from 'react'
import { Download, FileCheck, FilePlus, Pencil } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { firmReasons } from '~/core/payroll/firmReasons.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Select, Spinner, Table, TextInput } from '../../kit/index.ts'
import { Answers } from './Answers.tsx'
import { file, plural } from './parts.tsx'

type Data = Out<'payroll', 'svFiles'>
type Group = Data['groups'][number]
type Claim = NonNullable<Group['items'][number]['claim']>

/** The records behind the notices, statements, refund claims and certificates, checked with the published field rules. */
export function SvFiles({ month }: { month: string }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.svFiles.use({ clientId: client.id, month })
  const [editing, setEditing] = useState(false)
  const [shown, setShown] = useState<string | null>(null)
  const [declared, setDeclared] = useState(false)
  const [claim, setClaim] = useState<{ who: string; claim: Claim } | null>(null)
  const write = api.payroll.writeSvFile.useMutation({ success: 'Datei geschrieben', onSuccess: () => setShown(null) })
  if (!data) return <Spinner />
  if (!data.companyNumber) return <Card><Empty icon={FileCheck} title="Betriebsnummer fehlt" action={<Button href="/lohn-einstellungen">Eintragen</Button>}>Ohne die Betriebsnummer des Mandanten lässt sich keine Datei erstellen.</Empty></Card>
  const key = (g: Group) => `${g.procedure} ${g.receiver} ${g.id ?? ''}`
  const group = data.groups.find((g) => key(g) === shown)
  const { accident, bank } = data.settings
  return (
    <>
      <Callout tone="warn" title="OpenKanzlei kann diese Dateien nicht senden">
        Die Annahmestellen nehmen sie nur aus Programmen mit der Systemprüfung der ITSG an (§ 95b SGB IV). Die Nummern, die ein Programm danach bekommt, bleiben deshalb leer. Der übrige Inhalt entsteht aus Ihren offenen Vorgängen und ist nach den veröffentlichten Feldregeln geprüft. Bis dahin geben Sie im SV-Meldeportal ab und finden hier vorab, was fehlt.
      </Callout>
      <div className="grid gap-4 lg:grid-cols-[1fr_360px] items-start">
        <div className="flex flex-col gap-4">
          <Card flush title="Bereit">
            <Table rows={data.groups} rowKey={key} onRow={(g) => { setDeclared(false); setShown(key(g)) }} empty={<Empty icon={FileCheck} title="Nichts offen">Offene Meldungen, Beitragsnachweise, Erstattungen des Monats und Bescheinigungen stehen hier als Datei je Empfänger.</Empty>} columns={[
              { key: 'title', label: 'Verfahren', render: (g) => <><div>{g.title}</div><div className="text-sm text-muted">{`an ${g.receiverName}`}</div></> },
              { key: 'items', label: 'Datensätze', width: 110, type: 'number', value: (g) => g.items.length, wide: true },
              { key: 'state', label: 'Prüfung', width: 190, sortable: false, render: (g) => <div className="flex flex-wrap gap-1">{g.findings.length ? <Badge tone="bad">{plural(g.findings.length, 'Fehler', 'Fehler')}</Badge> : <Badge tone="good">bestanden</Badge>}{g.written && <Badge>{`Datei ${g.written.number} vom ${g.written.on}`}</Badge>}</div> },
            ]} />
          </Card>
          {data.waiting.length > 0 && (
            <Card flush title="Es fehlt noch etwas">
              <Table rows={data.waiting} rowKey={(i) => i.id} columns={[
                { key: 'who', label: 'Vorgang', render: (i) => <><div>{i.who}</div><div className="text-sm text-muted">{i.title}</div></> },
                { key: 'gaps', label: 'Fehlt', sortable: false, render: (i) => i.gaps.join(', ') },
                { key: 'x', label: '', width: 110, sortable: false, render: (i) => mayWrite && i.claim && i.claim.kind !== 'maternity' && <Button size="sm" onClick={() => setClaim({ who: i.who, claim: i.claim! })}>Angaben</Button> },
              ]} />
            </Card>
          )}
          <Answers />
          {data.stored.length > 0 && (
            <Card flush title="Geschriebene Dateien">
              <Table rows={data.stored} rowKey={(f) => f.id} columns={[
                { key: 'title', label: 'Datei', render: (f) => <><div>{f.title}</div><div className="text-sm text-muted">{`${f.receiverName}, Nummer ${f.number}, ${f.count === null ? 'Inhalt nicht lesbar' : plural(f.count, 'Datensatz', 'Datensätze')}`}</div></> },
                { key: 'createdAt', label: 'Erstellt', width: 110, wide: true, render: (f) => formatDate(f.createdAt.slice(0, 10)) },
                { key: 'x', label: '', width: 130, sortable: false, render: (f) => <Button size="sm" icon={Download} href={file(client.id, `sv-file/${f.id}`)}>Öffnen</Button> },
              ]} />
            </Card>
          )}
        </div>
        <Card title="Angaben" actions={mayWrite && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Bearbeiten</Button>}>
          <Facts items={[
            ['Absender', data.sender ? `Kanzlei, ${data.sender}` : `Mandant, ${data.companyNumber}`],
            ['Ansprechpartner', [data.contact.name, data.contact.phone, data.contact.email].filter(Boolean).join(', ') || 'fehlt'],
            ['Unfallversicherung', accident.office ? (data.offices[accident.office] ?? accident.office) : 'fehlt'],
            ['Unternehmensnummer', accident.firm || 'fehlt'],
            ['Betriebsdaten', data.settings.firm ? `${firmReasons[data.settings.firm.reason]}${data.settings.firm.date ? ` am ${formatDate(data.settings.firm.date)}` : ''}` : 'nichts zu melden'],
            ['Erstattung', bank.iban ? `Überweisung auf ${bank.iban}` : 'Gutschrift auf das Beitragskonto'],
          ]} />
          <details className="text-sm text-muted mt-3"><summary>Grundlage der Prüfung</summary><ul className="mt-2 flex flex-col gap-1">{data.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></li>)}</ul></details>
        </Card>
      </div>
      {group && (
        <Dialog open size="lg" onClose={() => setShown(null)} title={group.title} hint={`an ${group.receiverName} (${group.receiver})`} footer={<><Button onClick={() => setShown(null)}>Schließen</Button>{mayWrite && <Button look="primary" icon={FilePlus} disabled={group.findings.length > 0 || (group.declarations !== undefined && !declared)} busy={write.isPending} onClick={() => write.mutate({ clientId: client.id, month, procedure: group.procedure, receiver: group.receiver, id: group.id })}>Datei schreiben</Button>}</>}>
          <div className="flex flex-col gap-4">
            {group.findings.length > 0 && <Callout tone="bad" title="Vor dem Schreiben beheben"><ul className="flex flex-col gap-1">{group.findings.map((f, n) => <li key={n}>{`${f.label} ${f.text}`}<span className="text-sm text-muted">{` ${[f.who, f.place && `eintragen: ${f.place}`, f.code || f.record].filter(Boolean).join(', ')}`}</span></li>)}</ul></Callout>}
            {group.declarations && <Callout tone="accent" title="Der Arbeitgeber erklärt mit dem Antrag"><ul className="flex flex-col gap-1 mb-2">{group.declarations.map((d) => <li key={d}>{d}</li>)}</ul><Checkbox checked={declared} onChange={setDeclared} label="Der Arbeitgeber hat das bestätigt" /></Callout>}
            <Table rows={group.items} rowKey={(i) => i.id} columns={[
              { key: 'who', label: plural(group.items.length, 'Datensatz', 'Datensätze'), render: (i) => <><div>{i.who}</div><div className="text-sm text-muted">{i.title}</div></> },
              { key: 'x', label: '', width: 110, sortable: false, render: (i) => mayWrite && i.claim && i.claim.kind !== 'maternity' && <Button size="sm" onClick={() => setClaim({ who: i.who, claim: i.claim! })}>Angaben</Button> },
            ]} />
          </div>
        </Dialog>
      )}
      {claim && <ClaimForm {...claim} onClose={() => setClaim(null)} />}
      {editing && <Settings data={data} onClose={() => setEditing(false)} />}
    </>
  )
}

const causes = { illness: 'Krankheit', thirdParty: 'Schädigung durch Dritte', workAccident: 'Arbeitsunfall oder Berufskrankheit' }
const bans = { doctor: 'Ärztliches Verbot', general: 'Allgemeines Verbot', partDoctor: 'Teilweise, ärztlich', partGeneral: 'Teilweise, allgemein' }
function ClaimForm({ who, claim, onClose }: { who: string; claim: Claim; onClose: () => void }) {
  const client = useClient()
  const [note, setNote] = useState(claim.note)
  const save = api.payroll.saveClaimNote.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Angaben zum Erstattungsantrag" hint={who} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="claim-note" busy={save.isPending}>Speichern</Button></>}>
      <Form id="claim-note" className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, employeeId: claim.employeeId, month: claim.month, kind: claim.kind as 'sick', note })}>
        {claim.kind === 'sick' ? (
          <>
            <Field label="Ursache" hint={note.cause === 'thirdParty' ? 'Mit dem Antrag tritt der Arbeitgeber seinen Anspruch gegen den Schädiger ab (§ 5 AAG).' : undefined}><Select value={note.cause} onChange={(cause) => setNote({ ...note, cause })} options={causes} /></Field>
            <Checkbox checked={note.workedFirstDay} onChange={(workedFirstDay) => setNote({ ...note, workedFirstDay })} label="Am ersten Krankheitstag noch gearbeitet, dieser Tag wird nicht erstattet" />
          </>
        ) : <Field label="Beschäftigungsverbot"><Select value={note.ban} onChange={(ban) => setNote({ ...note, ban })} options={bans} /></Field>}
      </Form>
    </Dialog>
  )
}

function Settings({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState(data.settings)
  const [sender, setSender] = useState(data.sender)
  const [contact, setContact] = useState(data.contact)
  const save = api.payroll.saveSvFileSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const accident = (change: Partial<typeof v.accident>) => setV({ ...v, accident: { ...v.accident, ...change } })
  const bank = (change: Partial<typeof v.bank>) => setV({ ...v, bank: { ...v.bank, ...change } })
  const { firm } = v
  const known = !v.accident.office || v.accident.office in data.offices
  const input = (label: string, value: string, onChange: (v: string) => void, hint?: ReactNode, more: { maxLength?: number; type?: 'email' } = {}) => <Field label={label} hint={hint}><TextInput value={value} onChange={onChange} {...more} /></Field>
  return (
    <Dialog open size="lg" onClose={onClose} title="Angaben für die Dateien" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="sv-settings" busy={save.isPending}>Speichern</Button></>}>
      <Form id="sv-settings" className="flex flex-col gap-5" onSubmit={() => save.mutate({ clientId: client.id, settings: v, sender, contact })}>
        <Fields>
          {input('Betriebsnummer der Kanzlei', sender, setSender, 'Leer: Der Mandant ist selbst Absender.', { maxLength: 8 })}
          {input('Ansprechpartner', contact.name, (name) => setContact({ ...contact, name }), undefined, { maxLength: 30 })}
          <Field label="Anrede"><Select value={contact.sex} onChange={(sex) => setContact({ ...contact, sex })} options={{ W: 'Frau', M: 'Herr' }} /></Field>
          {input('Telefon', contact.phone, (phone) => setContact({ ...contact, phone }), undefined, { maxLength: 20 })}
          {input('E-Mail', contact.email, (email) => setContact({ ...contact, email }), undefined, { type: 'email', maxLength: 70 })}
        </Fields>
        <Fields>
          <Field label="Unfallversicherung"><Select value={known ? v.accident.office : 'other'} onChange={(office) => accident({ office: office === 'other' ? ' ' : office })} options={[{ value: '', label: 'Nicht angegeben' }, ...Object.entries(data.offices).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'de')), { value: 'other', label: 'Andere, mit Betriebsnummer' }]} /></Field>
          {!known && input('Betriebsnummer der Unfallversicherung', v.accident.office.trim(), (office) => accident({ office: office || ' ' }), 'Acht Ziffern, steht im Schreiben mit den Stammdaten', { maxLength: 8 })}
          {input('Unternehmensnummer', v.accident.firm, (firm) => accident({ firm }), 'Fünfzehn Ziffern, seit 2023 statt der Mitgliedsnummer', { maxLength: 20 })}
          {input('Institutionskennzeichen', v.accident.institution, (institution) => accident({ institution }), 'Neun Ziffern, für Verletztengeld', { maxLength: 11 })}
        </Fields>
        <Fields>
          <Field label="Betriebsdaten melden" hint="An die Bundesagentur, wenn sich Name, Anschrift oder Rechtsform ändern oder der Betrieb endet (§ 18i SGB IV)"><Select value={v.firm?.reason ?? ''} onChange={(reason) => setV({ ...v, firm: reason === '' ? null : { ...(v.firm ?? { date: today(), form: '', branch: '' }), reason: reason as keyof typeof firmReasons } })} options={[{ value: '', label: 'Nichts zu melden' }, ...Object.entries(firmReasons).map(([value, label]) => ({ value, label }))]} /></Field>
          {firm && firm.reason !== 'A09' && <Field label="Seit wann"><DateInput value={firm.date} onChange={(date) => setV({ ...v, firm: { ...firm, date } })} /></Field>}
          {firm && firm.reason !== 'A09' && <Field label="Rechtsform"><Select value={firm.form} onChange={(form) => setV({ ...v, firm: { ...firm, form } })} options={data.forms} /></Field>}
          {firm && firm.reason !== 'A09' && input('Wirtschaftsunterklasse', firm.branch, (branch) => setV({ ...v, firm: { ...firm, branch } }), 'Fünf Ziffern der Klassifikation der Wirtschaftszweige', { maxLength: 5 })}
          {data.payer && <Field label="Neue Angaben der Zahlstelle gelten ab" hint="Für die Änderung des Zahlstellenkontos, wenn sich Name, Anschrift oder Ansprechpartner geändert haben"><DateInput value={v.payerChange} onChange={(payerChange) => setV({ ...v, payerChange })} /></Field>}
          {input('Absendernummer der DVKA', v.dvka, (dvka) => setV({ ...v, dvka }), 'Nur für Ausnahmevereinbarungen, sie steht in keiner veröffentlichten Liste', { maxLength: 8 })}
        </Fields>
        <Fields>
          {input('IBAN für Erstattungen', v.bank.iban, (iban) => bank({ iban }), 'Leer: Gutschrift auf das Beitragskonto', { maxLength: 42 })}
          {input('Kontoinhaber, wenn abweichend', v.bank.holder, (holder) => bank({ holder }), undefined, { maxLength: 50 })}
          {!/^\s*(DE.*)?$/i.test(v.bank.iban) && input('BIC', v.bank.bic, (bic) => bank({ bic }), undefined, { maxLength: 11 })}
        </Fields>
      </Form>
    </Dialog>
  )
}
