import { Download, Settings2 } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { formatDate, makeDate, month, today, year as yearOf } from '~/core/dates.ts'
import { formatEuro, formatWhole } from '~/core/money.ts'
import { type OssScheme, ossSchemes, smallNoImport } from '~/core/vat/oss.ts'
import { periodLabel, periodRange } from '~/core/vat/periods.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, Card, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Page, Progress, Spinner, Table, Tabs, TextInput } from '../../kit/index.ts'
import { Muted, Sides, StateBadge, Strip, useChosen, useVatYear } from './parts.tsx'

type Period = Out<'vat', 'oss'>
type OldSale = Out<'vat', 'ossOld'>['rows'][number]
type Registration = NonNullable<Out<'vat', 'ossSettings'>['import']>

const schemes = {
  eu: { path: null, tab: 'EU-Regelung', span: 'Quartal', plural: 'Quartale', portal: 'unter „One-Stop-Shop (OSS) - EU-Regelung“', hint: 'Verkäufe an Privatkunden in anderen EU-Staaten' },
  import: { path: 'import', tab: 'Import (IOSS)', span: 'Monat', plural: 'Monate', portal: 'in der Steuererklärung für die Sonderregelung IOSS', hint: 'Waren direkt aus Drittländern an Privatkunden in der EU, bis 150 € je Sendung' },
  nonEu: { path: 'nicht-eu', tab: 'Nicht-EU-Regelung', span: 'Quartal', plural: 'Quartale', portal: 'in der Steuererklärung für die OSS Nicht-EU-Regelung', hint: 'Dienstleistungen von Unternehmen außerhalb der EU an Privatkunden in der EU' },
} as const satisfies Record<OssScheme, object>

/** What was sold with the tax of the customer's country, reported to the BZSt under one of three schemes. */
export default function Oss() {
  const year = useVatYear()
  const [params, setParams] = useSearchParams()
  const scheme = (Object.keys(schemes) as OssScheme[]).find((k) => schemes[k].path === params.get('regelung')) ?? 'eu'
  return (
    <Page title={`One-Stop-Shop ${year}`} hint={schemes[scheme].hint}>
      <Tabs value={scheme} onChange={(s) => setParams(schemes[s].path ? { regelung: schemes[s].path } : {}, { replace: true })} items={(Object.keys(schemes) as OssScheme[]).map((value) => ({ value, label: schemes[value].tab }))} />
      <Scheme key={scheme} scheme={scheme} year={year} />
    </Page>
  )
}

function Scheme({ scheme, year }: { scheme: OssScheme; year: number }) {
  const client = useClient()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const { data } = api.vat.ossYear.use({ clientId: client.id, year, scheme })
  const { data: settings } = api.vat.ossSettings.use({ clientId: client.id })
  const { data: old } = api.vat.ossOld.use(scheme === 'eu' ? { clientId: client.id } : false)
  const { data: advances } = api.vat.ossAdvances.use(scheme === 'nonEu' ? false : { clientId: client.id, scheme })
  const registration = settings?.[scheme]
  const [editing, setEditing] = useState(false)
  const items = data?.map((q) => ({ period: q.period, state: q.state, due: q.due, amount: q.tax }))
  const [chosen, choose] = useChosen(items, ossSchemes[scheme].rhythm)
  const period = data?.find((q) => q.period === chosen)
  const [goods, services] = client.chart === 'skr03' ? ['8320', '8331'] : ['4320', '4331']
  const register = mayWrite && !registration && <Button look="primary" onClick={() => setEditing(true)}>Registrierung eintragen</Button>
  return (
    <>
      {old && old.rows.length > 0 && <OldSales {...old} />}
      {advances && advances.length > 0 && <Advances rows={advances} />}
      {scheme === 'import' && settings?.small && registration && (!registration.until || registration.until >= smallNoImport) && <Callout tone="warn" title="Kleinunternehmer sind ab 2027 ausgeschlossen">Wer nach § 19 UStG keine Umsatzsteuer berechnet, darf am Import-One-Stop-Shop ab dem {formatDate(smallNoImport)} nicht mehr teilnehmen (§ 18k Abs. 1 Satz 4 UStG). Melden Sie den Mandanten ab und tragen Sie das Ende der Registrierung ein.</Callout>}
      {!data || !settings ? <Spinner /> : !data.some((q) => q.state !== 'none') ? (
        <>
        <Card>
          {scheme === 'eu' ? <Empty title="Keine Verkäufe im One-Stop-Shop" action={register}>Buchen Sie Verkäufe an Privatkunden im EU-Ausland auf {goods} (Waren) oder {services} (elektronische Leistungen) mit Land und Steuersatz. Bis 10.000 € im Jahr darf deutsche Umsatzsteuer berechnet werden{year >= 2027 ? ', aber nur ohne Anmeldung zum One-Stop-Shop (§ 3f UStG)' : ''}.</Empty>
            : scheme === 'import' ? <Empty title="Kein Import-One-Stop-Shop" action={register}>Für Waren, die direkt aus einem Drittland an Privatkunden in der EU gehen, bis 150 € je Sendung. Tragen Sie die IOSS-Nummer ein und buchen Sie die Verkäufe auf {goods} mit dem Schlüssel 51, Land und Steuersatz.</Empty>
            : <Empty title="Keine Nicht-EU-Regelung" action={register}>Für Unternehmen ohne Sitz und Betriebsstätte in der EU, die hier Dienstleistungen an Privatkunden erbringen. Buchen Sie die Umsätze auf {services} mit dem Schlüssel 52, Land und Steuersatz.</Empty>}
        </Card>
        {registration && <RegistrationCard scheme={scheme} value={registration} onEdit={mayWrite ? () => setEditing(true) : undefined} />}
        {scheme === 'eu' && !registration && settings.none && <Muted>Angegeben ist: Der Mandant ist nicht zum One-Stop-Shop angemeldet. Hat sich das geändert, tragen Sie die Registrierung ein.</Muted>}
        </>
      ) : (
        <>
          <Strip items={items!} value={chosen} onChange={choose} />
          {period && <PeriodView key={period.period} scheme={scheme} q={period} year={year} registration={registration} filedSince={settings.filedSince[scheme]} old={old?.rows.some((o) => o.period === period.period) ?? false} onEdit={mayWrite ? () => setEditing(true) : undefined} />}
        </>
      )}
      {editing && <RegistrationDialog scheme={scheme} value={registration} filedSince={settings?.filedSince[scheme]} onClose={() => setEditing(false)} />}
    </>
  )
}

/** Up to version 0.4.0 the program worked some reports out wrongly: which sales, why, by how much, and what to do. */
function OldSales({ rows, short, next, due }: Out<'vat', 'ossOld'>) {
  const [net, period] = [rows.some((o) => o.why === 'net'), rows.some((o) => o.why === 'period')]
  const why = (o: OldSale) => (o.why === 'net' ? 'Netto statt brutto gerechnet' : o.belongs ? `Gehört ins ${periodLabel(o.belongs)}` : 'Noch nicht bezahlt')
  return (
    <>
      <Callout tone="warn" title={short > 0 ? `Zu wenig ausländische Steuer gemeldet: ${formatEuro(short)}` : 'Ausländische Steuer falsch gemeldet'}>
        <div className="grid gap-2">
          {net && <p>Bis Version 0.4.0 hat das Programm bei Rechnungen den Nettobetrag für den Preis mit Steuer gehalten. Gemeldet hat es deshalb zu wenig, bei 20 % ein Sechstel. Die Rechnungen an Ihre Kunden waren richtig.</p>}
          {period && <p>Bis Version 0.4.0 zählte der Tag der Rechnung. Richtig ist der Tag der Lieferung, bei Istversteuerung bis Ende 2026 der Zahlungseingang (§ 13 Abs. 1 Nr. 1 Buchst. g UStG).</p>}
          <p><strong>Das ist zu tun:</strong> Geben Sie die Meldung für das {periodLabel(next)} ab, fällig am {formatDate(due)}. Dort steht der Unterschied schon unter „Berichtigungen früherer Quartale“ und in der Datei für das BZSt.{short > 0 && ' Den Betrag zahlen Sie mit dieser Meldung.'} Die abgegebenen Meldungen bleiben, wie sie sind (§ 18j Abs. 4 UStG).</p>
        </div>
      </Callout>
      <Card flush className="overflow-hidden" title="Falsch gemeldete Verkäufe">
        <Table rows={rows} rowKey={(o) => `${o.period}${o.entryId}`} columns={[
          { key: 'doc1', label: 'Rechnung', width: 130, render: (o) => <>{o.doc1 ?? o.text}<span className="block text-sm text-muted">{formatDate(o.date)}</span></> }, { key: 'name', label: 'Land', width: 130, wide: true }, { key: 'period', label: 'Gemeldet für', width: 140, wide: true, render: (o) => periodLabel(o.period) },
          { key: 'why', label: 'Warum', render: why, value: why, wide: true }, { key: 'reported', label: 'Gemeldet', type: 'money', width: 104, total: true }, { key: 'right', label: 'Richtig', type: 'money', width: 104, total: true },
          { key: 'difference', label: 'Unterschied', type: 'money', width: 110, value: (o) => o.right - o.reported, total: true },
        ]} />
      </Card>
    </>
  )
}

/** Money on down payment invoices of older versions that stands in the wrong return, and how to put it right. */
function Advances({ rows }: { rows: Out<'vat', 'ossAdvances'> }) {
  const at = (period: string | null) => (period ? periodLabel(period) : 'noch in keiner Meldung')
  return (
    <>
      <Callout tone="warn" title="Anzahlungen stehen in der falschen Meldung">
        <div className="grid gap-2">
          <p>Abschlagsrechnungen gibt es für Verkäufe im One-Stop-Shop nicht mehr. Bei den früheren zählt das Programm die Anzahlung erst mit der Schlussrechnung. Bei Istversteuerung zählt sie aber mit dem Zahlungseingang, solange die Zahlung oder die Lieferung vor 2027 liegt (§ 13 Abs. 1 Nr. 1 UStG).</p>
          <p><strong>Das ist zu tun:</strong> Stornieren Sie die Schlussrechnung, falls es eine gibt, und danach die Abschlagsrechnung. Schreiben Sie aus dem Auftrag eine Rechnung über den ganzen Preis mit dem Tag der Lieferung und ordnen Sie ihr die Zahlungen zu. War ein Zeitraum schon gemeldet, steht der Unterschied als Berichtigung in der nächsten Meldung.</p>
        </div>
      </Callout>
      <Card flush className="overflow-hidden" title="Abschlagsrechnungen">
        <Table rows={rows} rowKey={(a) => `${a.docId}${a.day}${a.amount}`} columns={[
          { key: 'number', label: 'Rechnung', width: 130, render: (a) => <>{a.number}<span className="block text-sm text-muted">bezahlt am {formatDate(a.day)}</span></> }, { key: 'name', label: 'Land', width: 130, wide: true },
          { key: 'final', label: 'Schlussrechnung', width: 140, wide: true }, { key: 'counted', label: 'Steht in', render: (a) => at(a.counted), value: (a) => at(a.counted) }, { key: 'belongs', label: 'Gehört in', render: (a) => at(a.belongs), value: (a) => at(a.belongs) },
          { key: 'amount', label: 'Betrag', type: 'money', width: 104, total: true },
        ]} />
      </Card>
    </>
  )
}

function PeriodView({ scheme, q, year, registration, filedSince, old, onEdit }: { scheme: OssScheme; q: Period; year: number; registration: Registration | undefined; filedSince: string | null; old: boolean; onEdit?: () => void }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayFile = useCan('steuern:commit') && staff
  const mayWrite = useCan('steuern:write') && staff
  const [filing, setFiling] = useState(false)
  const book = api.vat.ossBook.useMutation({ success: (r) => (r.entries ? 'Die ausländische Steuer ist aus dem Erlös herausgebucht.' : 'Die Steuer ist schon gebucht.') })
  const { span, plural, portal } = schemes[scheme]
  const ended = periodRange(q.period).to < today()
  return (
    <Sides side={
      <>
        <Card title={periodLabel(q.period)} actions={<StateBadge state={q.state} due={q.due} />}>
          <div className="grid gap-3">
            <Facts items={[['Netto', formatEuro(q.net)], ['Steuer', <strong key="t" className="tabular-nums">{formatEuro(q.tax)}</strong>], ['Fällig', formatDate(q.due)], ['Abgegeben', q.filed ? formatDate(q.filed.at) : null], ['Referenz', q.filed?.reference]]} />
            <div className="flex flex-wrap gap-2">
              {mayFile && !q.filed && ended && q.problems.length === 0 && <Button look="primary" onClick={() => setFiling(true)}>Als abgegeben vermerken</Button>}
              {q.problems.length === 0 && (q.lines.length > 0 || q.corrections.length > 0) && <Button icon={Download} href={fileUrl(`vat/${client.id}/oss/${q.period}/csv?scheme=${scheme}`)}>CSV für das BZSt</Button>}
              {mayWrite && !q.filed && ended && q.problems.length === 0 && <Button look="quiet" busy={book.isPending} onClick={() => book.mutate({ clientId: client.id, period: q.period, scheme })}>Steuer jetzt buchen</Button>}
            </div>
            {!q.filed && <p className="text-muted">Die Datei laden Sie im BZSt-Portal {portal} hoch. Eine Schnittstelle zum direkten Senden gibt es nicht.</p>}
          </div>
        </Card>
        {scheme === 'eu' && <Threshold year={year} />}
        <RegistrationCard scheme={scheme} value={registration} filedSince={filedSince} onEdit={onEdit} />
      </>
    }>
      <>
        {q.problems.length > 0 && (
          <Card flush className="overflow-hidden" title={`${q.problems.length} Buchungen ohne Land oder Steuersatz`} actions={<Button size="sm" href="/journal">Zum Journal</Button>}>
            <Table rows={q.problems} rowKey={(p) => p.entryId} columns={[{ key: 'date', label: 'Datum', type: 'date', width: 96 }, { key: 'doc1', label: 'Beleg', width: 110 }, { key: 'text', label: 'Text' }, { key: 'country', label: 'Land', width: 60 }, { key: 'rate', label: 'Satz', width: 60 }, { key: 'gross', label: 'Brutto', type: 'money', width: 110 }]} />
          </Card>
        )}
        {q.undated.length > 0 && (
          <Card flush className="overflow-hidden" title="Rückgaben ohne Tag des Verkaufs" actions={<Button size="sm" href="/journal">Zum Journal</Button>}>
            <p className="px-4 pb-3 text-muted">Sie mindern hier die Umsätze dieses {scheme === 'import' ? 'Monats' : 'Quartals'}. War der Verkauf früher, tragen Sie in der Buchung unter „Leistungsdatum“ seinen Tag ein. Dann berichtigt die Meldung den richtigen Zeitraum.</p>
            <Table rows={q.undated} rowKey={(p) => p.entryId} columns={[{ key: 'date', label: 'Datum', type: 'date', width: 96 }, { key: 'doc1', label: 'Beleg', width: 110 }, { key: 'text', label: 'Text' }, { key: 'country', label: 'Land', width: 60 }, { key: 'gross', label: 'Brutto', type: 'money', width: 110 }]} />
          </Card>
        )}
        <Card flush className="overflow-hidden" title="Umsätze nach Land und Steuersatz">
          <Table rows={q.lines} rowKey={(l) => `${l.country}${l.rate}${l.service}`} empty={<p className="px-4 pb-4 text-muted">Keine Umsätze in diesem {span}. Wer angemeldet ist, gibt trotzdem eine Nullmeldung ab.</p>} columns={[
            { key: 'name', label: 'Land', render: (l) => <><span className="text-muted mr-2">{l.country}</span>{l.name}</> },
            ...(scheme === 'eu' ? [{ key: 'service' as const, label: 'Art', width: 120, wide: true, render: (l: Period['lines'][number]) => (l.service ? 'Leistungen' : 'Waren') }] : []),
            { key: 'rate', label: 'Satz', type: 'number', width: 80, render: (l) => `${String(l.rate).replace('.', ',')} %` },
            { key: 'net', label: 'Netto', type: 'money', width: 120, total: true }, { key: 'tax', label: 'Steuer', type: 'money', width: 120, total: true },
          ]} />
        </Card>
        {q.corrections.length > 0 && (
          <Card flush className="overflow-hidden" title={`Berichtigungen früherer ${plural}`}>
            <Table rows={q.corrections} rowKey={(c) => `${c.period}${c.country}`} columns={[{ key: 'period', label: span, render: (c) => periodLabel(c.period) }, { key: 'name', label: 'Land' }, { key: 'before', label: 'Gemeldet', type: 'money', width: 110 }, { key: 'after', label: 'Richtig', type: 'money', width: 110 }, { key: 'd', label: 'Differenz', type: 'money', width: 110, value: (c) => c.after - c.before, total: true }]} />
          </Card>
        )}
        {q.state === 'changed' && <Callout tone="warn">{old ? 'Diese Meldung war falsch gerechnet. Welche Verkäufe das betrifft und was zu tun ist, steht oben.' : 'Seit der Abgabe haben sich Zahlen geändert. Der Unterschied steht als Berichtigung in der nächsten offenen Meldung.'}</Callout>}
        <Muted>{scheme === 'eu' ? 'In der deutschen Voranmeldung stehen diese Umsätze netto unter Kennzahl 45. Voranmeldungen, die mit Version 0.4.0 abgegeben wurden, enthalten dort bei Rechnungen zu wenig; die Steuer ändert das nicht, und die Jahreserklärung hat den richtigen Betrag.' : scheme === 'import' ? 'Lieferungen an Kunden in Deutschland gehören auch hierher. In der deutschen Voranmeldung stehen nur die in andere Staaten, netto unter Kennzahl 45.' : 'In der deutschen Voranmeldung stehen diese Umsätze nicht.'}</Muted>
        {filing && <FiledDialog scheme={scheme} period={q.period} onClose={() => setFiling(false)} />}
      </>
    </Sides>
  )
}

function FiledDialog({ scheme, period, onClose }: { scheme: OssScheme; period: string; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [reference, setReference] = useState('')
  const save = api.vat.ossFiled.useMutation({ success: 'Als abgegeben vermerkt.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={`${ossSchemes[scheme].title}, abgegeben`} hint={periodLabel(period)} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="oss" disabled={!date} busy={save.isPending}>Als abgegeben vermerken</Button></>}>
      <Form id="oss" className="grid gap-4" onSubmit={() => date && save.mutate({ clientId: client.id, period, scheme, date, reference: reference || null })}>
        <Fields><Field label="Abgegeben am"><DateInput value={date} onChange={setDate} /></Field><Field label="Referenznummer"><TextInput value={reference} onChange={setReference} maxLength={60} /></Field></Fields>
        <p className="text-muted">Dabei wird die ausländische Steuer aus dem Erlös auf das Steuerkonto umgebucht, falls das noch nicht geschehen ist. Die Zahlung geht an die Bundeskasse Trier mit der Referenznummer als Verwendungszweck.</p>
      </Form>
    </Dialog>
  )
}

function Threshold({ year }: { year: number }) {
  const client = useClient()
  const { data } = api.vat.ossSmall.use({ clientId: client.id, year })
  if (!data) return null
  const { net, before, threshold, law, waiver } = data
  const [later, ended] = waiver ? [waiver.from > `${year}-01-01`, waiver.until && waiver.until < `${year}-12-31`] : []
  const whole = waiver !== null && !later && !ended
  const days = waiver && [later && `ab ${formatDate(waiver.from)}`, waiver.until && `bis ${formatDate(waiver.until)}`].filter(Boolean).join(' ')
  return (
    <Card title="Schwelle von 10.000 €">
      <div className="grid gap-2">
        <div className="flex justify-between"><span className="text-muted">Netto in diesem Jahr</span><span className="tabular-nums">{formatEuro(net)}</span></div>
        {!whole && <Progress value={net / threshold} tone={net > threshold * 0.8 ? 'warn' : 'accent'} />}
        {waiver && <p>Die Schwelle zählt {days} nicht: Mit der Anmeldung zum One-Stop-Shop ist darauf verzichtet. Es gilt vom ersten Verkauf an die Umsatzsteuer des Landes, in dem der Kunde wohnt.</p>}
        {!whole && <p className="text-muted">{net > threshold || before > threshold ? 'Überschritten: Es gilt die Umsatzsteuer des Landes, in dem der Kunde wohnt.' : `Vorjahr ${formatWhole(before)} €. Solange beide Jahre darunter liegen, ist deutsche Umsatzsteuer erlaubt.`}</p>}
        {!whole && year >= 2027 && <p className="text-muted">Es zählen nur Waren, die aus dem Land des eigenen Sitzes verschickt werden, und elektronische Leistungen. Wer in einem zweiten EU-Staat eine Betriebsstätte hat, für den gilt die Schwelle nicht.</p>}
        <p className="text-sm text-muted">{law}</p>
      </div>
    </Card>
  )
}

function RegistrationCard({ scheme, value, filedSince, onEdit }: { scheme: OssScheme; value: Registration | undefined; filedSince?: string | null; onEdit?: () => void }) {
  return (
    <Card title="Registrierung" actions={value && onEdit && <Button size="sm" look="quiet" icon={Settings2} className="-mr-2" onClick={onEdit}>Ändern</Button>}>
      {value ? <Facts items={[...(value.number ? [[scheme === 'import' ? 'IOSS-Nummer' : 'Nummer', value.number] as [string, string]] : []), ['Gültig ab', formatDate(value.from)], ['Bis', value.until && formatDate(value.until)], ['Vertreter', value.intermediary]]} />
        : <div className="grid gap-3 justify-items-start"><p className="text-muted">{scheme === 'eu' && filedSince ? `Nicht eingetragen. Nach der ersten abgegebenen Meldung gilt der Mandant ab dem ${formatDate(filedSince)} als angemeldet. War er es früher oder hat er sich abgemeldet, tragen Sie es bitte ein.` : `Noch nicht eingetragen. Erst dann erinnert das Programm auch an ${schemes[scheme].plural} ohne Umsatz.`}</p>{onEdit && <Button size="sm" onClick={onEdit}>Registrierung eintragen</Button>}</div>}
    </Card>
  )
}

export function RegistrationDialog({ scheme, value, filedSince, onClose }: { scheme: OssScheme; value?: Registration; filedSince?: string | null; onClose: () => void }) {
  const client = useClient()
  const [number, setNumber] = useState(value?.number ?? '')
  // For the EU scheme the tax of every sale hangs on this day, so it is not guessed.
  const [from, setFrom] = useState<string | null>(value?.from ?? filedSince ?? (scheme === 'eu' ? null : makeDate(yearOf(today()), scheme === 'import' ? month(today()) : Math.ceil(month(today()) / 3) * 3 - 2, 1)))
  const [until, setUntil] = useState<string | null>(value?.until ?? null)
  const [intermediary, setIntermediary] = useState(value?.intermediary ?? '')
  const save = api.vat.saveOss.useMutation({ success: 'Gespeichert.', onSuccess: onClose })
  const remove = async () => (await confirm({ title: 'Registrierung entfernen?', text: 'Abgegebene Meldungen und Buchungen bleiben. An Zeiträume ohne Umsatz erinnert das Programm nicht mehr.', action: 'Entfernen', danger: true })) && save.mutate({ clientId: client.id, scheme, registration: null })
  return (
    <Dialog open onClose={onClose} title={{ eu: 'Anmeldung zum One-Stop-Shop, EU-Regelung', import: 'Registrierung für den Import-One-Stop-Shop', nonEu: 'Registrierung für die Nicht-EU-Regelung' }[scheme]} footer={<>{value && <Button look="danger" className="mr-auto" onClick={() => void remove()}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="oss-registration" disabled={(scheme !== 'eu' && number.trim().length < 5) || !from} busy={save.isPending}>Speichern</Button></>}>
      <Form id="oss-registration" className="grid gap-4" onSubmit={() => from && save.mutate({ clientId: client.id, scheme, registration: { number: number.trim(), from, until, intermediary: intermediary.trim() || null } })}>
        <Fields>
          {scheme !== 'eu' && <Field label={scheme === 'import' ? 'IOSS-Nummer' : 'Nummer'}><TextInput autoFocus={!value} value={number} onChange={setNumber} maxLength={20} /></Field>}
          {scheme !== 'eu' && <Field label="Vertreter mit Nummer" hint={scheme === 'import' ? 'Für Unternehmen außerhalb der EU meist Pflicht' : undefined}><TextInput value={intermediary} onChange={setIntermediary} maxLength={120} /></Field>}
          <Field label="Gültig ab"><DateInput value={from} onChange={setFrom} /></Field>
          <Field label="Gültig bis"><DateInput value={until} onChange={setUntil} /></Field>
        </Fields>
        {scheme === 'eu' && <p className="text-muted">Der Tag, von dem an der Mandant beim BZSt angemeldet ist, in der Regel der Beginn eines Quartals. Ab 2027 verzichtet er damit auf die Schwelle von 10.000 €: Verkäufe an Privatkunden in anderen EU-Staaten tragen dann vom ersten Euro an die Steuer des Ziellandes (§ 3f Satz 4 UStG).</p>}
        {scheme === 'eu' && until && <p className="text-muted">Der Verzicht bindet für mindestens zwei Kalenderjahre (§ 3f Satz 3 UStG). Ob das auch nach einer Abmeldung gilt, lässt das Gesetz offen. Klären Sie es mit dem Finanzamt, bevor wieder deutsche Steuer berechnet wird.</p>}
        {scheme === 'import' && <p className="text-muted">Mit der Nummer meldet der Spediteur oder die Post die Ware zur steuerfreien Einfuhr an. Verbrauchsteuerpflichtige Waren sind ausgeschlossen (§ 18k Abs. 1 UStG).</p>}
      </Form>
    </Dialog>
  )
}
