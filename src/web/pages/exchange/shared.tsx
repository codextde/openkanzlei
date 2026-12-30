import type { Out } from '../../api.ts'
import { Badge, Callout } from '../../kit/index.ts'

export type Note = Out<'exchange', 'exportPreview'>['notes'][number]

/** What the preview has to say: problems as a box, the rest as plain lines. */
export function Notes({ notes }: { notes: Note[] }) {
  const loud = notes.filter((n) => n.level !== 'plain')
  const plain = notes.filter((n) => n.level === 'plain')
  return (
    <>
      {loud.map((n) => <Callout key={n.text} tone={n.level === 'bad' ? 'bad' : 'warn'}>{n.text}</Callout>)}
      {plain.length > 0 && <ul className="grid gap-1 text-sm text-muted">{plain.map((n) => <li key={n.text}>{n.text}</li>)}</ul>}
    </>
  )
}
export const size = (bytes: number): string => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000)).toLocaleString('de-DE')} KB` : `${(bytes / 1_000_000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`)
export const count = (n: number, one: string, many: string): string => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`

const states = { new: ['plain', 'Offen'], running: ['accent', 'Läuft'], done: ['good', 'Eingelesen'], failed: ['bad', 'Nicht gebucht'], undone: ['plain', 'Zurückgenommen'] } as const
export const ImportState = ({ status, unknown, unneeded }: { status: keyof typeof states; unknown?: boolean; /** Known, but nothing to take over. */ unneeded?: boolean }) => (unknown && unneeded ? <Badge>Entfällt</Badge> : unknown ? <Badge tone="warn">Nicht erkannt</Badge> : <Badge tone={states[status][0]}>{states[status][1]}</Badge>)

/** The browser takes the file without leaving the page. */
export function startDownload(url: string) {
  const link = Object.assign(document.createElement('a'), { href: url, download: '' })
  link.click()
}

const berlin = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' })
/** Day of a time stamp as the clock on the wall shows it. */
export const dayOf = (at: string): string => berlin.format(new Date(at))
