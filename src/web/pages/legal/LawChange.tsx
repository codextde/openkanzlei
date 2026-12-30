import { type ReactNode, useState } from 'react'
import { Link } from 'wouter'
import type { DiffLine } from '~/core/legal/library/versions.ts'
import { api } from '../../api.ts'
import { Badge, Button, Callout, Card, cx, Empty, Field, Select, Spinner } from '../../kit/index.ts'
import type { LawData } from './Law.tsx'
import { spanLabel } from './LawVersions.tsx'

const kinds = { new: ['neu', 'good'], gone: ['weggefallen', 'bad'], changed: ['geändert', 'warn'] } as const
/** Compares a version with the one before it, or with another one. The choice of both stands above. */
export function LawChange({ law, path, version, onClose }: { law: LawData; path?: string; version: number; onClose: () => void }) {
  const [pair, setPair] = useState<{ version: number; against?: number }>({ version })
  const place = (v: string) => `/gesetze/${law.slug}/${v}?aenderung=${pair.version}`
  const at = law.versions.findIndex((v) => v.id === pair.version)
  const against = pair.against ?? law.versions[at + 1]?.id
  const options = law.versions.map((v) => ({ value: v.id, label: spanLabel(v) }))
  return (
    <>
      <Card>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Von der Fassung"><Select value={against ?? 0} onChange={(v) => setPair({ ...pair, against: v })} options={options.filter((o) => o.value !== pair.version)} /></Field>
          <Field label="Zur Fassung"><Select value={pair.version} onChange={(v) => setPair({ version: v, against: v === against ? undefined : against })} options={options} /></Field>
        </div>
        <div className="mt-4"><Button size="sm" onClick={onClose}>Vergleich schließen</Button></div>
      </Card>
      {!against ? <Card><Empty title="Es gibt nur diese Fassung" /></Card> : path ? <Norm slug={law.slug} path={path} pair={{ version: pair.version, against }} /> : <All slug={law.slug} pair={{ version: pair.version, against }} place={place} />}
    </>
  )
}
type Pair = { version: number; against: number }

function All({ slug, pair, place }: { slug: string; pair: Pair; place: (path: string) => string }) {
  const { data, error } = api.legal.lawChanges.use({ slug, ...pair }, { keepPrevious: false })
  if (error) return <Callout tone="bad">{error.message}</Callout>
  if (!data) return <Spinner label="Vergleicht" />
  return (
    <Card title="Was hat sich geändert" actions={<span className="text-sm text-muted">{data.changes.length === 1 ? 'eine Stelle' : `${data.changes.length} Stellen`}</span>} flush>
      {!data.changes.length && <Empty title="Beide Fassungen lauten gleich" />}
      <ul>{data.changes.map((c) => <li key={c.path} className="border-b border-line last:border-0"><Link href={place(c.path)} className="flex gap-3 px-4 py-2 hover:bg-hover"><span className="w-24 shrink-0 tabular-nums">{c.key}</span><span className="min-w-0 grow">{c.title}</span><Badge tone={kinds[c.kind][1]}>{kinds[c.kind][0]}</Badge></Link></li>)}</ul>
    </Card>
  )
}

const Gone = ({ children }: { children: ReactNode }) => <del className="bg-bad-soft text-bad decoration-1 rounded-sm">{children}</del>
const Added = ({ children }: { children: ReactNode }) => <ins className="bg-good-soft text-good no-underline font-medium rounded-sm">{children}</ins>
function Line({ line }: { line: DiffLine }) {
  const indent = (text: string) => ({ marginLeft: (/^\t+/.exec(text)?.[0].length ?? 0) * 22 })
  if (line.kind === 'changed') return <p style={indent(line.pieces[0]!.text)}>{line.pieces.map((p, i) => (p.kind === 'same' ? p.text : p.kind === 'gone' ? <Gone key={i}>{p.text}</Gone> : <Added key={i}>{p.text}</Added>))}</p>
  const text = line.text.replace(/^(?:\t+|# )/, '')
  return <p className={cx(line.kind === 'same' && 'text-muted')} style={indent(line.text)}>{line.kind === 'gone' ? <Gone>{text}</Gone> : line.kind === 'new' ? <Added>{text}</Added> : text}</p>
}
function Norm({ slug, path, pair }: { slug: string; path: string; pair: Pair }) {
  const { data, error } = api.legal.normChange.use({ slug, path, ...pair }, { keepPrevious: false })
  if (error) return <Callout tone="warn">{error.message}</Callout>
  if (!data) return <Spinner label="Vergleicht" />
  const changed = data.lines.some((l) => l.kind !== 'same')
  return (
    <Card title={`${data.key} ${data.title}`}>
      <p className="text-sm text-muted mb-3">{changed ? 'Weggefallenes ist durchgestrichen, Neues hervorgehoben.' : 'In beiden Fassungen gleich.'}</p>
      {data.oldTitle && <p className="mb-3">Früher: <Gone>{data.oldTitle}</Gone></p>}
      <div className="flex flex-col gap-2 leading-relaxed max-w-[75ch]">{data.lines.map((l, i) => <Line key={i} line={l} />)}</div>
    </Card>
  )
}
