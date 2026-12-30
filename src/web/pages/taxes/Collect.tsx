import { useState } from 'react'
import { Camera, Check, ChevronRight, FolderCheck, Plus } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { lineKind } from '~/server/modules/taxes/collectLines.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, confirm, cx, Empty, Menu, Page, Progress, Segmented, Spinner } from '../../kit/index.ts'
import { LineSheet } from './CollectLine.tsx'
import { useParam } from './shared.tsx'

export type Collected = NonNullable<Out<'taxes', 'collect'>['current']>
export type Line = Collected['topics'][number]['lines'][number]

/** "Meine Steuern": the client keeps the receipts of a year together, mostly with the phone. */
export default function Collect() {
  const client = useClient()
  const [chosen, setYear] = useParam<string>('jahr', '')
  const { data } = api.taxes.collect.use({ clientId: client.id, year: chosen ? Number(chosen) : undefined })
  const start = api.taxes.startYear.useMutation({ onSuccess: (_, i) => setYear(String(i.year)) })
  if (!data) return <Spinner />
  const { current, allowed, startable } = data
  const begin = startable.map((year, n) => <Button key={year} look={n || current ? 'plain' : 'primary'} busy={start.isPending} onClick={() => start.mutate({ clientId: client.id, year })}>{year} anfangen</Button>)
  if (!current && !allowed) return <Page title="Meine Steuern" narrow><Card><Empty icon={FolderCheck} title="Hier noch nicht freigeschaltet" action={<Button href="/austausch">Zu den Dokumenten</Button>}>Schicken Sie Unterlagen für die Steuer über „Dokumente“. Auf Wunsch schaltet Ihre Kanzlei das Sammeln frei.</Empty></Card></Page>
  if (!current) {
    return (
      <Page title="Meine Steuern" narrow>
        <Card><Empty icon={FolderCheck} title="Belege für die Steuer sammeln" action={begin}>Fotografieren Sie Rechnungen und Bescheinigungen, sobald Sie sie haben. Sie sehen, was noch fehlt, und Ihre Kanzlei kann nach Jahresende gleich anfangen.</Empty></Card>
      </Page>
    )
  }
  return (
    <Page title="Meine Steuern" narrow actions={!data.years.some((y) => y.year >= current.year + 1) && begin.length > 0 ? begin : undefined}>
      {data.years.length > 1 && <div><Segmented label="Jahr" value={String(current.year)} onChange={setYear} items={data.years.slice(0, 4).map((y) => ({ value: String(y.year), label: String(y.year) }))} /></div>}
      <Year key={current.id} current={current} allowed={allowed} />
    </Page>
  )
}

function Year({ current, allowed }: { current: Collected; allowed: boolean }) {
  const client = useClient()
  const [open, setOpen] = useState<string | null>(null)
  const add = api.taxes.addLine.useMutation({ onSuccess: (o) => setOpen(o.key) })
  const finish = api.taxes.finishCollecting.useMutation({ success: 'Danke, Ihre Kanzlei weiß Bescheid' })
  const lines = current.topics.flatMap((t) => t.lines)
  const needed = lines.filter((l) => l.state !== 'waived')
  const here = needed.filter((l) => l.state === 'here').length
  const missing = needed.filter((l) => l.state === 'missing' || l.state === 'asked')
  const asked = lines.filter((l) => l.state === 'asked').length
  const locked = current.closed || !allowed
  const shown = lines.find((l) => l.key === open)
  const done = async () => {
    const text = missing.length ? `Offen ist noch: ${missing.map((l) => l.title).join('; ')}. Was nicht zutrifft, brauchen wir nicht.` : 'Ihre Kanzlei bekommt eine Nachricht und kann anfangen.'
    if (await confirm({ title: `Alles für ${current.year} beisammen?`, text, action: 'An die Kanzlei melden' })) finish.mutate({ clientId: client.id, id: current.id })
  }
  return (
    <>
      <Card>
        <div className="grid gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="font-semibold">{here} von {needed.length} Punkten mit Beleg</span>
            {current.due && !current.closed && <span className="text-sm text-muted">Abgabe bis {formatDate(current.due)}</span>}
          </div>
          <Progress value={needed.length ? here / needed.length : 0} tone={missing.length ? 'accent' : 'good'} />
          {asked > 0 && !locked && <p className="text-warn">{asked === 1 ? 'Auf einen Punkt wartet Ihre Kanzlei, unten gelb markiert.' : `Auf ${asked} Punkte wartet Ihre Kanzlei, unten gelb markiert.`}</p>}
          {current.closed ? <p className="text-muted">Die Erklärung {current.year} ist abgegeben.</p>
            : !allowed ? <p className="text-muted">Das Sammeln ist gerade abgeschaltet. Fragen Sie bitte Ihre Kanzlei.</p>
              : current.finishedAt ? <p className="text-good flex items-center gap-1.5"><Check size={16} />Am {formatDate(current.finishedAt.slice(0, 10))} als vollständig gemeldet. Nachreichen geht weiterhin.</p>
                : <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-muted">{current.over ? 'Sind alle Belege da, sagen Sie bitte Bescheid.' : `Das Jahr ${current.year} läuft noch. Sammeln Sie einfach weiter.`}</p>{current.over && <Button look="primary" busy={finish.isPending} onClick={() => void done()}>Alles da</Button>}</div>}
        </div>
      </Card>
      {current.topics.map((t) => (
        <Card key={t.title} title={t.title} flush>
          {t.lines.map((l) => <Row key={l.key} line={l} year={current.year} locked={locked} onOpen={() => setOpen(l.key)} />)}
        </Card>
      ))}
      {!locked && current.more.length > 0 && <div><Menu align="start" trigger={(p) => <Button icon={Plus} busy={add.isPending} {...p}>Weiterer Punkt</Button>} items={current.more.map((m) => ({ label: m.title, onSelect: () => add.mutate({ clientId: client.id, id: current.id, kind: m.kind }) }))} /></div>}
      {shown && <LineSheet key={shown.key} current={current} line={shown} locked={locked} onClose={() => setOpen(null)} />}
    </>
  )
}

function Row({ line, year, locked, onOpen }: { line: Line; year: number; locked: boolean; onOpen: () => void }) {
  const count = line.receipts.length
  const say = {
    here: count ? `${count === 1 ? 'Ein Beleg' : `${count} Belege`}${line.sum ? `, ${formatEuro(line.sum)}` : ''}` : 'Liegt der Kanzlei vor',
    asked: 'Von der Kanzlei angefordert', missing: lineKind(line.key).purposes ? 'Noch nichts gesammelt' : 'Fehlt noch', later: `Kommt Anfang ${year + 1}`, waived: 'Trifft nicht zu',
  }[line.state]
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 px-4 py-2.5 min-h-14 border-t border-line text-left hover:bg-hover last:rounded-b-lg">
      <span aria-hidden className={cx('flex items-center justify-center size-6 shrink-0 rounded-full', line.state === 'here' ? 'bg-good-soft text-good' : line.state === 'asked' ? 'bg-warn-soft text-warn' : 'bg-sunken text-faint')}>{line.state === 'here' ? <Check size={14} strokeWidth={2.4} /> : !locked && line.state !== 'waived' ? <Camera size={13} /> : null}</span>
      <span className="min-w-0 flex-1"><span className={cx('block', line.state === 'waived' ? 'text-faint' : 'font-medium')}>{line.title}</span><span className={cx('block text-sm', line.state === 'asked' ? 'text-warn' : 'text-muted')}>{say}</span></span>
      <ChevronRight size={16} className="text-faint shrink-0" />
    </button>
  )
}
