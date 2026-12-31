import { MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro, formatWhole } from '~/core/money.ts'
import { periodLabel } from '~/core/vat/periods.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Button, Callout, Card, confirm, Details, Facts, Menu, Page, Progress, Spinner, Table } from '../../kit/index.ts'
import { FilingSheet } from '../elster/FilingSheet.tsx'
import { EntriesSheet } from './EntriesSheet.tsx'
import { Muted, rhythmOf, Sides, StateBadge, Strip, useCheck, useChosen, useVatYear } from './parts.tsx'
import { PrepareDialog } from './PrepareDialog.tsx'
import { type Period, ReturnForm } from './ReturnForm.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'

type Year = Out<'vat', 'year'>
type Status = Year['periods'][number]

export default function Vat() {
  const client = useClient()
  const year = useVatYear()
  const bar = usePeriod()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const { data } = api.vat.year.use({ clientId: client.id, year })
  const items = data?.periods.map((p) => ({ ...p, amount: p.state === 'changed' || !p.filed ? p.payable : p.filed.payable }))
  const [chosen, choose] = useChosen(items, rhythmOf(items?.[0]?.period))
  // Without regular returns a single month can still be due, e.g. for reverse charge (§ 18 Abs. 4a UStG).
  const single = data && !data.rhythm ? bar.month : null
  const [filing, setFiling] = useState<number | null>(null)
  const [settings, setSettings] = useState(false)
  const extension = api.vat.prepareExtension.useMutation({ onSuccess: (r) => setFiling(r.filingId) })
  if (!data) return <Page title="Umsatzsteuer"><Spinner /></Page>
  const hint = [data.rhythm === 'month' ? 'Monatliche Voranmeldung' : data.rhythm === 'quarter' ? 'Vierteljährliche Voranmeldung' : 'Keine laufenden Voranmeldungen', { soll: 'vereinbarte Entgelte', ist: 'vereinnahmte Entgelte', none: 'Kleinunternehmer' }[client.vatMethod], data.extension.on && 'mit Dauerfristverlängerung'].filter(Boolean).join(', ')
  const period = chosen ?? single
  const status = data.periods.find((p) => p.period === period)
  return (
    <Page title={`Umsatzsteuer ${year}`} hint={hint}
      actions={mayWrite && <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[
        { label: 'Einstellungen', onSelect: () => setSettings(true) },
        { label: 'Stammdaten', href: '/stammdaten' },
        { label: 'Differenzbesteuerung', href: '/differenzbesteuerung' },
        data.rhythm === 'quarter' && { label: `Dauerfristverlängerung ab ${year} beantragen`, onSelect: () => extension.mutate({ clientId: client.id, year }) },
      ]} />}>
      {data.filer && <Callout title={`Die Umsatzsteuer steht in der Erklärung von ${data.filer}`}>Gemeinde und Betriebe sind zusammen ein Unternehmer (§ 2 Abs. 1 UStG). Was Sie hier mit Umsatzsteuer buchen, fließt in deren Voranmeldung ein. Eine eigene gibt es nicht.</Callout>}
      {data.joined.length > 0 && <Muted>Enthält auch die Bücher von {data.joined.join(', ')}. Verrechnen und Zahlung anordnen: <a className="text-accent" href="/kommunal?ansicht=umsatzsteuer">Gemeinde, Umsatzsteuer</a>.</Muted>}
      {items && items.length > 0 && <Strip items={items} value={chosen} onChange={choose} />}
      {mayWrite && data.next && <NextYear next={data.next} />}
      {data.small && <SmallBusiness small={data.small} />}
      {!data.rhythm && !single && !data.filer && <Muted>Für diesen Mandanten sind keine regelmäßigen Voranmeldungen eingetragen. Wählen Sie oben einen Monat, um eine einzelne Voranmeldung zu sehen, zum Beispiel für Leistungen aus dem Ausland (§ 13b UStG).</Muted>}
      {period && !data.filer && <PeriodView key={period} period={period} status={status} mayWrite={mayWrite} onFiling={setFiling} />}
      {data.special.map((s) => <Special key={s.year} special={s} mayWrite={mayWrite} onFiling={setFiling} />)}
      {filing && <FilingSheet clientId={client.id} id={filing} onClose={() => setFiling(null)} />}
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
    </Page>
  )
}

function PeriodView({ period, status, mayWrite, onFiling }: { period: string; status: Status | undefined; mayWrite: boolean; onFiling: (id: number) => void }) {
  const client = useClient()
  const { data } = api.vat.period.use({ clientId: client.id, period }, { keepPrevious: false })
  const [line, setLine] = useState<{ kz: string; label: string } | null>(null)
  const [more, setMore] = useState(false)
  const open = useCheck(client.id, onFiling)
  const prepare = api.vat.prepare.useMutation({ onSuccess: (r) => open(r.filingId) })
  const drop = api.vat.drop.useMutation({ success: 'Der Entwurf ist verworfen.' })
  if (!data) return <Spinner />
  const last = data.versions.at(-1)
  const state = status?.state ?? (last ? (last.status === 'filed' ? (data.changes?.fields.length ? 'changed' : 'filed') : 'prepared') : 'ready')
  const { payable } = data.figures
  const filingId = status?.filingId ?? last?.filingId ?? null
  const ticket = status?.filed?.reference ?? last?.reference
  const start = () => prepare.mutate({ clientId: client.id, period })
  const primary =
    state === 'ready' ? <Button look="primary" busy={prepare.isPending} onClick={start}>Vorbereiten</Button>
    : state === 'changed' ? <Button look="primary" busy={prepare.isPending} onClick={start}>Berichtigen</Button>
    : state === 'prepared' && filingId ? <Button look="primary" onClick={() => onFiling(filingId)}>Prüfen und abgeben</Button>
    : state === 'unclear' && filingId ? <Button look="primary" onClick={() => onFiling(filingId)}>Klären</Button>
    : null
  return (
    <>
      <Sides side={
        <Card title={periodLabel(period)} actions={<StateBadge state={state} due={data.due} />}>
          <div className="grid gap-3">
            <div>
              <div className="text-muted">{payable < 0 ? 'Erstattung' : 'Zahllast'}</div>
              <div className="text-2xl font-semibold tracking-tight tabular-nums">{formatEuro(Math.abs(payable))}</div>
            </div>
            <Facts items={[
              ['Fällig', formatDate(data.due)],
              ['Abgegeben', status?.filed ? formatDate(status.filed.at) : last?.filedAt ? formatDate(last.filedAt) : null],
              ['Ticket', ticket ? <span key="ticket" className="text-sm break-all">{ticket}</span> : null],
              ['Nicht festgeschrieben', status?.openEntries ? `${status.openEntries} Buchungen` : null],
            ]} />
            {last?.note && last.status === 'filed' && <p className="text-muted">{last.note}</p>}
            {state === 'open' && <p className="text-muted">Der Zeitraum läuft noch. Die Zahlen zeigen den Stand der Buchungen.</p>}
            {mayWrite && primary && <div className="flex flex-wrap gap-2">{primary}{(state === 'ready' || state === 'changed') && <Button look="quiet" onClick={() => setMore(true)}>Weitere Angaben</Button>}
              {state === 'prepared' && <Button look="quiet" busy={drop.isPending} onClick={async () => (await confirm({ title: 'Entwurf verwerfen?', text: 'Danach zeigt die Seite wieder die aktuellen Zahlen aus der Buchführung.', action: 'Verwerfen' })) && drop.mutate({ clientId: client.id, kind: 'ustva', period })}>Verwerfen</Button>}</div>}
            {(state === 'filed' || state === 'corrected') && filingId && <Button className="justify-self-start" onClick={() => onFiling(filingId)}>Übermittlung ansehen</Button>}
          </div>
        </Card>
      }>
        <>
          {data.changes && data.changes.fields.length > 0 && <Changes data={data} />}
          <ReturnForm data={data} onLine={setLine} />
          {data.versions.length > 1 && (
            <Details label="Alle Fassungen">
              <ul className="grid gap-1.5">{data.versions.map((v) => <li key={v.id} className="flex flex-wrap gap-x-3"><span className="tabular-nums text-muted w-24">{v.filedAt ? formatDate(v.filedAt) : 'Entwurf'}</span><span className="tabular-nums w-28 text-right">{formatEuro(v.payable)}</span><span>{v.corrected ? 'berichtigt' : 'erste Abgabe'}</span>{v.filingId && <button type="button" className="text-accent" onClick={() => onFiling(v.filingId!)}>ansehen</button>}</li>)}</ul>
            </Details>
          )}
        </>
      </Sides>
      {line && <EntriesSheet period={period} line={line} onClose={() => setLine(null)} />}
      {more && <PrepareDialog period={period} label={periodLabel(period)} refund={payable < 0} onClose={() => setMore(false)} onReady={open} />}
    </>
  )
}

/** What is different from the filed return, field by field. */
function Changes({ data }: { data: Period }) {
  const changes = data.changes!
  const base = new Set(data.fields.filter((f) => f.type === 'base').map((f) => f.kz))
  const show = (kz: string, v: number) => (base.has(kz) ? formatWhole(v) : formatCents(v))
  return (
    <Card flush title={`Seit der Abgabe am ${formatDate(changes.filedAt)} geändert`} className="overflow-hidden">
      <Table rows={changes.fields} rowKey={(f) => f.kz} rowClass={(f) => (f.kz === '83' ? 'font-semibold' : undefined)} columns={[
        { key: 'kz', label: 'Kz', width: 48, sortable: false }, { key: 'label', label: 'Bezeichnung', sortable: false, render: (f) => <span className="line-clamp-1" title={f.label}>{f.kz === '83' ? 'Zahllast oder Erstattung' : f.label.replace(/: Bemessungsgrundlage$/, '')}</span> },
        { key: 'before', label: 'Abgegeben', type: 'money', width: 104, sortable: false, wide: true, render: (f) => show(f.kz, f.before) }, { key: 'after', label: 'Jetzt', type: 'money', width: 104, sortable: false, render: (f) => show(f.kz, f.after) },
        { key: 'd', label: 'Unterschied', type: 'money', width: 110, sortable: false, render: (f) => show(f.kz, f.after - f.before) },
      ]} />
    </Card>
  )
}

function Special({ special: s, mayWrite, onFiling }: { special: Year['special'][number]; mayWrite: boolean; onFiling: (id: number) => void }) {
  const client = useClient()
  const open = useCheck(client.id, onFiling)
  const prepare = api.vat.prepareSpecial.useMutation({ onSuccess: (r) => open(r.filingId) })
  const action = s.filed || !mayWrite || (!s.complete && !s.filingId) ? null : s.filingId ? <Button onClick={() => onFiling(s.filingId!)}>Prüfen und abgeben</Button> : <Button busy={prepare.isPending} onClick={() => prepare.mutate({ clientId: client.id, year: s.year, amount: s.amount })}>Vorbereiten</Button>
  return (
    <Card title={`Sondervorauszahlung ${s.year}`} actions={s.filed && s.filingId ? <Button size="sm" look="quiet" onClick={() => onFiling(s.filingId!)}>Ansehen</Button> : <StateBadge state={s.filingId ? 'prepared' : s.complete ? 'ready' : 'open'} due={s.due} />}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[70ch]"><strong className="tabular-nums">{formatEuro(s.filed?.payable ?? s.amount)}</strong>{s.filed ? `, abgegeben am ${formatDate(s.filed.at)}. Sie wird in der Voranmeldung Dezember ${s.year} abgezogen.` : `, fällig am ${formatDate(s.due)}. Ein Elftel der Vorauszahlungen ${s.year - 1} von ${formatEuro(s.basis)}${s.months < 12 ? `, hochgerechnet aus ${s.months} Monaten` : ''} (§ 47 UStDV).${s.complete ? '' : ' Vorläufig, bis das Jahr vorbei ist.'}`}</p>
        {action}
      </div>
    </Card>
  )
}

const rhythms = { month: 'monatlich', quarter: 'vierteljährlich', year: 'nur noch mit der Jahreserklärung', exempt: 'nur noch mit der Jahreserklärung' } as const
function NextYear({ next }: { next: NonNullable<Year['next']> }) {
  const client = useClient()
  const save = api.vat.setRhythm.useMutation({ success: `Ab ${next.year} umgestellt.` })
  if (!next.change || (!next.complete && today() < `${next.year - 1}-11-01`)) return null
  const target = next.rhythm === 'month' || next.rhythm === 'quarter' ? next.rhythm : 'none'
  const go = async () => (await confirm({ title: `Voranmeldungen ab ${next.year} ${rhythms[next.rhythm]}?`, text: `Die Jahre bis ${next.year - 1} bleiben, wie sie sind.`, action: 'Umstellen' })) && save.mutate({ clientId: client.id, from: next.year, rhythm: target })
  return (
    <Callout title={`Ab ${next.year} ${rhythms[next.rhythm]}`} actions={<Button size="sm" busy={save.isPending} onClick={() => void go()}>Umstellen</Button>}>
      Die Steuer {next.year - 1} beträgt {next.complete ? '' : 'bisher '}{formatEuro(next.tax)}. {next.rhythm === 'month' ? 'Über 9.000 € ist monatlich anzumelden' : next.rhythm === 'quarter' ? 'Bis 9.000 € genügt die vierteljährliche Anmeldung' : 'Bis 2.000 € kann das Finanzamt von Voranmeldungen befreien'} (§ 18 Abs. 2 UStG).
    </Callout>
  )
}

function SmallBusiness({ small: s }: { small: NonNullable<Year['small']> }) {
  const line = (label: string, value: number, limit: number) => (
    <div className="grid gap-1.5">
      <div className="flex justify-between gap-3"><span className="text-muted">{label}</span><span className="tabular-nums">{formatEuro(value)} von {formatWhole(limit)} €</span></div>
      <Progress value={value / limit} tone={value > limit * 0.8 ? 'warn' : 'accent'} />
    </div>
  )
  const over = s.now > s.limitNow || s.before > s.limitBefore
  return (
    <Card title="Grenzen für Kleinunternehmer">
      <div className="grid gap-4 md:grid-cols-2">{line(`Umsatz ${s.year - 1}`, s.before, s.limitBefore)}{line(`Umsatz ${s.year}`, s.now, s.limitNow)}</div>
      {over && <p className="mt-3 text-warn">{s.now > s.limitNow ? 'Die Grenze des laufenden Jahres ist überschritten. Ab dem Umsatz, mit dem das geschah, ist Umsatzsteuer auszuweisen (§ 19 Abs. 1 UStG).' : 'Im Vorjahr lag der Umsatz über der Grenze. Die Befreiung gilt in diesem Jahr nicht mehr (§ 19 Abs. 1 UStG).'}</p>}
      {s.exempt > 0 && <p className="mt-3 text-muted max-w-[90ch]">Nicht mitgezählt sind {formatEuro(s.exempt)} auf Konten für steuerfreie Umsätze aus beiden Jahren (§ 19 Abs. 2 UStG). Sind Kredite, Wertpapiere, Versicherungen oder Grundstücksverkäufe das Hauptgeschäft (§ 4 Nr. 8 a bis h, Nr. 9 a und Nr. 10 UStG), gehören sie auf das Konto {s.mainAccount}. Dann zählen sie mit.</p>}
    </Card>
  )
}
