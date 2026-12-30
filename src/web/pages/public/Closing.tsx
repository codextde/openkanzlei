import { CheckCircle2, CircleAlert, FileText, Lock, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'wouter'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Field, MoneyInput, Spacer, Spinner, Stat, Stats, TextArea, Toolbar } from '../../kit/index.ts'
import { OpeningDialog } from './OpeningDialog.tsx'
import { FormDialog, hasRole, type TownScope } from './shared.tsx'

type Data = Out<'public', 'closing'>
type TextKey = keyof Data['textNames']
const textHints: Record<TextKey, string> = {
  notes: 'Bilanzierungs- und Bewertungsmethoden, Abweichungen, Haftungsverhältnisse. Zahlen, Übersichten und abweichende Nutzungsdauern setzt das Programm dazu.',
  report: 'Überblick über Lage und Entwicklung, Chancen und Risiken.',
  people: 'Bürgermeisterin oder Bürgermeister, Kämmerei und Ratsmitglieder mit Beruf und Mandaten.',
}
const icons = { ok: <CheckCircle2 size={16} className="text-good shrink-0 mt-0.5" aria-label="In Ordnung" />, warn: <TriangleAlert size={16} className="text-warn shrink-0 mt-0.5" aria-label="Bitte ansehen" />, error: <CircleAlert size={16} className="text-bad shrink-0 mt-0.5" aria-label="Zu klären" /> }

export function Closing(scope: TownScope) {
  const { clientId, year, info } = scope
  const { data } = api.public.closing.use({ clientId, year })
  const [asking, setAsking] = useState<'opening' | 'use' | null>(null)
  const [text, setText] = useState<TextKey | null>(null)
  const mayWrite = useCan('abschluss:write')
  const mayCommit = useCan('abschluss:commit')
  const carry = api.public.carryForward.useMutation({ success: (r) => (r.count ? `${r.count} Salden vorgetragen` : 'Die Vorträge stimmen schon') })
  const close = api.public.closeYear.useMutation({ success: `Haushaltsjahr ${year} abgeschlossen` })
  if (!data) return <Spinner />
  const bad = data.checks.filter((c) => c.state === 'error').length
  const open = data.status !== 'closed'
  const finish = async () => {
    if (await confirm({ title: `Haushaltsjahr ${year} abschließen?`, text: 'Danach lässt sich in diesem Jahr nichts mehr buchen. Die Salden werden in das neue Jahr vorgetragen.', action: 'Abschließen' })) close.mutate({ clientId, year })
  }
  return (
    <>
      <Toolbar>
        {open ? <Badge tone="warn">Offen</Badge> : <Badge tone="good">Abgeschlossen</Badge>}
        <Spacer />
        <Button onClick={() => setAsking('opening')}>Eröffnungsbilanz</Button>
        <Button icon={FileText} href={`/api/public/${clientId}/annual/${year}`}>Jahresabschluss als PDF</Button>
        {open && mayCommit && <Button look="primary" icon={Lock} busy={close.isPending} disabled={bad > 0 || data.openBatches > 0} onClick={() => void finish()}>Jahr abschließen</Button>}
      </Toolbar>
      <Stats>
        <Stat label={`Jahresergebnis ${year}`} value={formatEuro(data.result)} tone={data.result < 0 ? 'warn' : 'good'} />
        {data.direct !== null && <Stat label="Direkt mit der Rücklage verrechnet" value={formatEuro(data.direct)} delta="Abgänge und Finanzanlagen" />}
        {data.settles ? <Stat label="Verwendung des Ergebnisses" value="Beim Vortrag" delta="Rücklagen und Fehlbeträge nach Landesrecht" /> : <Stat label="Ergebnis des Vorjahres ohne Beschluss" value={formatEuro(data.waiting)} tone={data.waiting ? 'warn' : undefined} />}
      </Stats>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Card title="Prüfungen">
          <ul className="flex flex-col gap-3">
            {data.checks.map((c) => <li key={c.key} className="flex gap-2">{icons[c.state]}<span>{c.label}{c.detail && <span className="block text-sm text-muted">{c.detail} {c.href && <Link className="text-accent" href={`/${c.href}`}>Ansehen</Link>}</span>}</span></li>)}
            {open && data.openBatches > 0 && <li className="flex gap-2">{icons.error}<span>Alle Stapel sind festgeschrieben<span className="block text-sm text-muted">{data.openBatches} {data.openBatches === 1 ? 'Stapel ist' : 'Stapel sind'} noch offen. <Link className="text-accent" href="/buchen">Zu den Stapeln</Link></span></span></li>}
          </ul>
        </Card>
        <div className="flex flex-col gap-4">
          <Card title="Vortrag und Ergebnis">
            <div className="flex flex-col gap-3 items-start">
              {!data.next && <Callout tone="warn">Das Haushaltsjahr {year + 1} ist noch nicht angelegt. Neue Jahre legen Sie in den Stammdaten an.</Callout>}
              {data.next && <p>{data.next.current ? `Die Salden sind in das Jahr ${data.next.year} vorgetragen.` : data.next.carried ? `Seit dem letzten Vortrag nach ${data.next.year} hat sich etwas geändert.` : `Die Salden sind noch nicht in das Jahr ${data.next.year} vorgetragen.`}</p>}
              {data.next && !data.next.current && mayWrite && <Button busy={carry.isPending} onClick={() => carry.mutate({ clientId, year })}>Salden vortragen</Button>}
              {data.waiting !== 0 && <p>Das Vorjahr endete mit {formatEuro(data.waiting)}. Über die Verwendung beschließt {info.texts.council === 'Gemeindevertretung' ? 'die' : 'der'} {info.texts.council}.</p>}
              {data.waiting !== 0 && mayWrite && (hasRole(info, 'order') ? <Button onClick={() => setAsking('use')}>Beschluss buchen</Button> : <p className="text-sm text-muted">Buchen kann ihn eine Person mit Anordnungsbefugnis.</p>)}
            </div>
          </Card>
          <Card title="Texte zum Abschluss">
            <ul className="flex flex-col gap-3">
              {(Object.keys(data.textNames) as TextKey[]).map((key) => <li key={key} className="flex items-start gap-3"><span className="flex-1">{data.textNames[key]}<span className="block text-sm text-muted">{data.texts[key] ? `${data.texts[key].slice(0, 90)}${data.texts[key].length > 90 ? ' …' : ''}` : 'Noch leer'}</span></span>{mayWrite && <Button size="sm" onClick={() => setText(key)}>{data.texts[key] ? 'Bearbeiten' : 'Schreiben'}</Button>}</li>)}
            </ul>
          </Card>
        </div>
      </div>
      {asking === 'opening' && <OpeningDialog scope={scope} onClose={() => setAsking(null)} />}
      {asking === 'use' && <UseDialog scope={scope} data={data} onClose={() => setAsking(null)} />}
      {text && <TextDialog clientId={clientId} year={year} name={data.textNames[text]} textKey={text} text={data.texts[text] ?? ''} onClose={() => setText(null)} />}
    </>
  )
}

function TextDialog({ clientId, year, name, textKey, text, onClose }: { clientId: number; year: number; name: string; textKey: TextKey; text: string; onClose: () => void }) {
  const [value, setValue] = useState(text)
  const save = api.public.saveText.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return <FormDialog size="lg" title={name} hint={textHints[textKey]} action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, year, key: textKey, text: value })}><TextArea rows={16} value={value} onChange={setValue} aria-label={name} /></FormDialog>
}

const upper = (text: string) => text[0]!.toUpperCase() + text.slice(1)
function UseDialog({ scope: { clientId, day, info }, data, onClose }: { scope: TownScope; data: Data; onClose: () => void }) {
  const [date, setDate] = useState<string | null>(day)
  const [form, setForm] = useState<Record<'equalisation' | 'general' | 'lossCarried', number | null>>(data.suggestion)
  const use = api.public.useResult.useMutation({ success: 'Ergebnisverwendung gebucht', onSuccess: onClose })
  const left = data.waiting - (form.equalisation ?? 0) - (form.general ?? 0) - (form.lossCarried ?? 0)
  const loss = data.waiting < 0
  return (
    <FormDialog title={loss ? 'Fehlbetrag decken' : 'Überschuss verwenden'} hint={`Jahresergebnis des Vorjahres: ${formatEuro(data.waiting)}`} action="Buchen" busy={use.isPending} disabled={!date || left !== 0} onClose={onClose} onSubmit={() => use.mutate({ clientId, date: date!, equalisation: form.equalisation ?? 0, general: form.general ?? 0, lossCarried: form.lossCarried ?? 0 })}>
      <Field label={`Beschluss ${info.texts.councilOf} vom`}><DateInput value={date} onChange={setDate} /></Field>
      {info.reserves.equalisation && <Field label={info.reserves.equalisation}><MoneyInput value={form.equalisation} onChange={(equalisation) => setForm({ ...form, equalisation })} /></Field>}
      <Field label={upper(info.reserves.general)}><MoneyInput value={form.general} onChange={(general) => setForm({ ...form, general })} /></Field>
      {info.reserves.lossCarried && (loss || Boolean(form.lossCarried)) && <Field label={info.reserves.lossCarried}><MoneyInput value={form.lossCarried} onChange={(lossCarried) => setForm({ ...form, lossCarried })} /></Field>}
      {left !== 0 && <Callout tone="warn">Noch {formatEuro(left)} zu verteilen.</Callout>}
    </FormDialog>
  )
}
