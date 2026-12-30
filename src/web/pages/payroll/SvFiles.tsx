import { type ReactNode, useState } from 'react'
import { FileCheck, FilePlus, Pencil } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { refundWays } from '~/core/payroll/aag.ts'
import { institutionNames } from '~/core/payroll/institutions.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, Dialog, Empty, Facts, Field, Fields, Form, Select, Spinner, Table, TextInput } from '../../kit/index.ts'
import { Answers } from './Answers.tsx'
import { ClaimForm } from './ClaimForm.tsx'
import { FirmData } from './FirmData.tsx'
import { byLabel, plural } from './parts.tsx'
import { StoredFiles, TransportCard, TransportNote, UnreadFiles, useTransport } from './Transport.tsx'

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
  const transport = useTransport()
  if (!data || !transport) return <Spinner />
  if (!data.companyNumber && !data.payer) return <Card><Empty icon={FileCheck} title="Betriebsnummer fehlt" action={<Button href="/lohn-einstellungen">Eintragen</Button>}>Ohne die Betriebsnummer des Mandanten lässt sich keine Datei erstellen, für Betriebsrenten ohne die Zahlstellennummer.</Empty></Card>
  const key = (g: Group) => `${g.procedure} ${g.receiver} ${g.id ?? ''}`
  const group = data.groups.find((g) => key(g) === shown)
  const { accident, bank } = data.settings
  return (
    <>
      <TransportNote s={transport} />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px] items-start">
        <div className="flex flex-col gap-4">
          <Card flush title="Bereit">
            <Table rows={data.groups} rowKey={key} onRow={(g) => { setDeclared(false); setShown(key(g)) }} empty={<Empty icon={FileCheck} title="Nichts offen">Offene Meldungen, Beitragsnachweise, Erstattungen des Monats und Bescheinigungen stehen hier als Datei je Empfänger.</Empty>} columns={[
              { key: 'title', label: 'Verfahren', render: (g) => <><div>{g.title}</div><div className="text-sm text-muted">{`an ${g.receiverName}`}</div></> },
              { key: 'items', label: 'Datensätze', width: 110, type: 'number', value: (g) => g.items.length, wide: true },
              { key: 'state', label: 'Prüfung', width: 190, sortable: false, render: (g) => <div className="flex flex-wrap gap-1">{g.findings.length ? <Badge tone="bad">{plural(g.findings.length, 'Fehler', 'Fehler')}</Badge> : <Badge tone="good">bestanden</Badge>}{g.written && <Badge>{`Datei ${g.written.number} vom ${g.written.on}`}</Badge>}{!g.reached && <Badge tone="warn">nicht zu senden</Badge>}</div> },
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
          <UnreadFiles s={transport} />
          {data.stored.length > 0 && <StoredFiles s={transport} files={data.stored.map((f) => ({ ...f, records: true, text: `${f.receiverName}, Nummer ${f.number}, ${f.count === null ? 'Inhalt nicht lesbar' : plural(f.count, 'Datensatz', 'Datensätze')}` }))} />}
        </div>
        <div className="flex flex-col gap-4">
        <Card title="Angaben" actions={mayWrite && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Bearbeiten</Button>}>
          <Facts items={[
            ['Absender', data.sender ? `Kanzlei, ${data.sender}` : data.companyNumber ? `Mandant, ${data.companyNumber}` : 'fehlt'],
            ['Ansprechpartner', [data.contact.name, data.contact.phone, data.contact.email].filter(Boolean).join(', ') || 'fehlt'],
            ['Unfallversicherung', accident.office ? (data.offices[accident.office] ?? accident.office) : 'fehlt'],
            ['Unternehmensnummer', accident.firm || 'fehlt'],
            ['Erstattung', bank.iban && (bank.way ?? 'transfer') === 'transfer' ? `Überweisung auf ${bank.iban}` : bank.way === 'offset' ? refundWays.offset : refundWays.credit],
          ]} />
          <details className="text-sm text-muted mt-3"><summary>Grundlage der Prüfung</summary><ul className="mt-2 flex flex-col gap-1">{data.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></li>)}</ul></details>
        </Card>
        <FirmData data={data} />
        <TransportCard s={transport} />
        </div>
      </div>
      {group && (
        <Dialog open size="lg" onClose={() => setShown(null)} title={group.title} hint={`an ${group.receiverName} (${group.receiver})`} footer={<><Button onClick={() => setShown(null)}>Schließen</Button>{mayWrite && <Button look="primary" icon={FilePlus} disabled={group.findings.length > 0 || (group.declarations !== undefined && !declared)} busy={write.isPending} onClick={() => write.mutate({ clientId: client.id, month, procedure: group.procedure, receiver: group.receiver, id: group.id })}>Datei schreiben</Button>}</>}>
          <div className="flex flex-col gap-4">
            {group.findings.length > 0 && <Callout tone="bad" title="Vor dem Schreiben beheben"><ul className="flex flex-col gap-1">{group.findings.map((f, n) => <li key={n}>{`${f.label} ${f.text}`}<span className="text-sm text-muted">{` ${[f.who, f.place && `eintragen: ${f.place}`, f.code || f.record].filter(Boolean).join(', ')}`}</span></li>)}</ul></Callout>}
            {!group.reached && <Callout tone="warn" title="Diese Stelle ist von hier aus nicht zu erreichen">{`Das Trust Center veröffentlicht kein Zertifikat für die Nummer ${group.receiver}, deshalb lässt sich nichts für sie verschlüsseln. Bitte im SV-Meldeportal abgeben und die geschriebene Datei danach als „Anders übermittelt“ vermerken.`}</Callout>}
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

function Settings({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState(data.settings)
  const [sender, setSender] = useState(data.sender)
  const [contact, setContact] = useState(data.contact)
  const save = api.payroll.saveSvFileSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const accident = (change: Partial<typeof v.accident>) => setV({ ...v, accident: { ...v.accident, ...change } })
  const bank = (change: Partial<typeof v.bank>) => setV({ ...v, bank: { ...v.bank, ...change } })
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
          <Field label="Unfallversicherungsträger" hint="Mit seinem Institutionskennzeichen, für Verletztengeld und Übergangsgeld"><Select value={v.accident.institution || null} onChange={(institution) => accident({ institution })} options={byLabel(institutionNames(today()))} empty="Nicht angegeben" /></Field>
        </Fields>
        <Fields>
          <Field label="Erstattung nach dem AAG" hint={v.bank.way === 'offset' ? 'Die Krankenkasse rechnet den Betrag gegen die Beiträge des nächsten Monats.' : undefined}><Select value={v.bank.way ?? (v.bank.iban ? 'transfer' : 'credit')} onChange={(way) => bank({ way })} options={refundWays} /></Field>
          {(v.bank.way ?? 'transfer') === 'transfer' && <>
          {input('IBAN für Erstattungen', v.bank.iban, (iban) => bank({ iban }), 'Leer: Gutschrift auf das Beitragskonto', { maxLength: 42 })}
          {input('Kontoinhaber, wenn abweichend', v.bank.holder, (holder) => bank({ holder }), undefined, { maxLength: 50 })}
          {!/^\s*(DE.*)?$/i.test(v.bank.iban) && input('BIC', v.bank.bic, (bic) => bank({ bic }), undefined, { maxLength: 11 })}
          </>}
        </Fields>
      </Form>
    </Dialog>
  )
}
