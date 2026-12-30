import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Badge, Button, Callout, Card, cx, Spinner } from '../../kit/index.ts'

interface Schema {
  type?: string | string[]
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  enum?: unknown[]
  const?: unknown
  anyOf?: Schema[]
  pattern?: string
  description?: string
}
interface Operation {
  summary: string
  description: string
  parameters: { name: string; in: 'path' | 'query' | 'header'; required: boolean; description?: string; schema: Schema }[]
  requestBody?: { content: { 'application/json': { schema: Schema; example?: unknown } } }
  responses: { 200: { content: { 'application/json': { schema: Schema } } } }
  tags: string[]
}

const typeOf = (s: Schema): string => (s.pattern?.startsWith('^\\d{4}-\\d\\d') ? (s.pattern.endsWith('-\\d\\d-\\d\\d$') ? 'Tag, JJJJ-MM-TT' : 'Monat, JJJJ-MM') : s.enum ? s.enum.map(String).join(', ') : s.const !== undefined ? String(s.const) : s.anyOf ? [...new Set(s.anyOf.map(typeOf))].join(' oder ') : s.type === 'array' ? `Liste${s.items?.type === 'object' ? '' : ` ${typeOf(s.items ?? {})}`}` : ([s.type].flat().map((t) => ({ string: 'Text', integer: 'ganze Zahl', number: 'Zahl', boolean: 'ja oder nein', object: 'Objekt', null: 'leer' })[t ?? ''] ?? '').filter(Boolean).join(' oder ')))
/** Fields and those below them, one line each: "partner.name", "lines[].net". */
const flat = (s: Schema, before = ''): { name: string; required: boolean; schema: Schema }[] =>
  Object.entries(s.properties ?? {}).flatMap(([key, value]) => {
    const name = `${before}${key}`
    const inner = value.type === 'array' ? value.items : value
    return [{ name, required: s.required?.includes(key) ?? false, schema: value }, ...(inner?.properties ? flat(inner, `${name}${value.type === 'array' ? '[]' : ''}.`) : [])]
  })

/** How another program talks to this one, made from the same description programmers get as a file. */
export function ConnectGuide() {
  const spec = useQuery({ queryKey: ['connectSpec'], staleTime: Infinity, queryFn: () => fetch('/api/v1/openapi.json').then((r) => r.json() as Promise<{ paths: Record<string, Record<string, Operation>> }>) })
  const [open, setOpen] = useState<string | null>(null)
  return (
    <Card flush title="Für Programmierer" actions={<Button size="sm" icon={ExternalLink} href="/api/v1/openapi.json">OpenAPI-Datei</Button>}>
      <div className="grid gap-3 px-4 pb-4 grid-cols-[minmax(0,1fr)] lg:grid-cols-[repeat(2,minmax(0,1fr))]">
        <ul className="grid gap-1.5 list-disc pl-5 content-start">
          <li>Beträge sind ganze Cent, Tage stehen als JJJJ-MM-TT.</li>
          <li>Der Kopf <code>Idempotency-Key</code> macht Wiederholungen ungefährlich: Derselbe Wert wirkt nur einmal.</li>
          <li>Mit <code>externalId</code> geben Sie Ihre eigene Nummer mit. Auch sie wird nicht zweimal angenommen.</li>
          <li>Fehler kommen als <code className="break-words">{'{ "error": "…", "field": "…" }'}</code>. Über 300 Aufrufe je Minute antwortet der Server mit 429.</li>
        </ul>
        <div><Code>{`curl ${location.origin}/api/v1/client \\\n  -H "Authorization: Bearer okc_…"`}</Code></div>
      </div>
      {spec.isPending && <Spinner />}
      {spec.error && <div className="px-4 pb-4"><Callout tone="bad">Die Beschreibung lässt sich nicht laden.</Callout></div>}
      <ul>
        {Object.entries(spec.data?.paths ?? {}).flatMap(([path, methods]) => Object.entries(methods).map(([method, op]) => {
          const key = `${method} ${path}`
          return (
            <li key={key} className="border-t border-line">
              <button type="button" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)} className={cx('w-full flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2 text-left hover:bg-hover', open === key && 'bg-hover')}>
                <span className="w-11 text-sm font-medium text-muted">{method.toUpperCase()}</span><code className="break-all">{path}</code><span className="sm:ml-auto text-sm text-muted">{op.summary}</span>
              </button>
              {open === key && <Detail path={path} method={method} op={op} />}
            </li>
          )
        }))}
      </ul>
    </Card>
  )
}

function Detail({ path, method, op }: { path: string; method: string; op: Operation }) {
  const body = op.requestBody?.content['application/json']
  const fields = body ? flat(body.schema) : op.parameters.map((p) => ({ name: p.name, required: p.required, schema: { ...p.schema, description: p.description } }))
  const example = body?.example ? ` \\\n  -X POST -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: $(uuidgen)" \\\n  -d '${JSON.stringify(body.example, null, 2)}'` : ''
  return (
    <div className="px-4 pb-4 pt-2 grid gap-3 grid-cols-[minmax(0,1fr)]">
      <p>{op.description} <Badge>{op.tags[0]}</Badge></p>
      {fields.length > 0 && <Fields title={method === 'get' ? 'Angaben in der Adresse' : 'Was hineingeht'} rows={fields} />}
      <Fields title="Was zurückkommt" rows={flat(op.responses[200].content['application/json'].schema)} plain />
      <Code>{`curl ${location.origin}/api/v1${path} \\\n  -H "Authorization: Bearer okc_…"${example}`}</Code>
    </div>
  )
}
const Fields = ({ title, rows, plain }: { title: string; rows: ReturnType<typeof flat>; plain?: boolean }) => (
  <div>
    <h4 className="text-sm font-medium text-muted mb-1">{title}</h4>
    <div className="border border-line rounded-lg overflow-x-auto">
      <table className="grid-table"><thead><tr><th>Feld</th><th>Inhalt</th>{!plain && <th>Pflicht</th>}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.name}><td><code>{r.name}</code></td><td className="text-sm py-1.5! min-w-[24ch]">{[r.schema.description, typeOf(r.schema)].filter(Boolean).join(' · ')}</td>{!plain && <td>{r.required ? 'ja' : ''}</td>}</tr>)}</tbody>
      </table>
    </div>
  </div>
)
const Code = ({ children }: { children: string }) => <pre className="rounded-lg bg-sunken border border-line px-3.5 py-3 text-sm overflow-x-auto">{children}</pre>
