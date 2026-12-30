import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button, Callout, Card, cx, SearchInput, Spinner } from '../../kit/index.ts'

interface Schema {
  type?: string | string[]
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  enum?: unknown[]
  anyOf?: Schema[]
  format?: string
  default?: unknown
  minimum?: number
  maximum?: number
  additionalProperties?: Schema | boolean
  const?: unknown
}
interface Operation {
  tags: string[]
  description: string
  security: unknown[]
  requestBody: { content: { 'application/json': { schema: Schema } } }
}
interface Call extends Operation {
  path: string
  name: string
}

const groups: Record<string, string> = {
  system: 'Verwaltung und Anmeldung', clients: 'Mandanten', ledger: 'Konten und Journal', files: 'Dateien', booking: 'Buchen', documents: 'Belege', bank: 'Bank und Zahlungen', opos: 'Offene Posten und Mahnungen', assets: 'Anlagen', reports: 'Auswertungen', vat: 'Umsatzsteuer', elster: 'ELSTER', closing: 'Jahresabschluss',
  payroll: 'Lohn', hr: 'Personal', taxes: 'Steuern', practice: 'Kanzleiorganisation', costing: 'Kostenrechnung', invoicing: 'Rechnungen', cash: 'Kasse', exchange: 'Datenaustausch', audit: 'Prüfung', portal: 'Mandantenportal', advisory: 'Beratung', legal: 'Rechtsberatung', assistant: 'Assistent',
}

function typeOf(s: Schema): string {
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(' | ')
  if (s.const !== undefined) return JSON.stringify(s.const)
  if (s.anyOf) return s.anyOf.map(typeOf).join(' | ')
  if (s.type === 'array') return `${s.items ? typeOf(s.items) : 'any'}[]`
  if (s.type === 'object') return s.properties ? `{ ${Object.entries(s.properties).map(([k, v]) => `${k}${s.required?.includes(k) ? '' : '?'}: ${typeOf(v)}`).join(', ')} }` : 'object'
  return [s.type].flat().join(' | ') || 'any'
}
const sample = (s: Schema): unknown => (s.default !== undefined ? s.default : s.enum ? s.enum[0] : s.anyOf ? sample(s.anyOf[0]!) : s.type === 'integer' || s.type === 'number' ? 1 : s.type === 'boolean' ? true : s.type === 'array' ? [] : s.type === 'object' ? {} : s.type === 'null' ? null : '…')

const access: Record<string, string> = { public: 'ohne Anmeldung', user: 'alle Angemeldeten', admin: 'nur Administration' }
const who = (description: string) => access[description.replace('Zugriff: ', '')] ?? description

/** Every function of the application, from the same description other programs read (/api/openapi.json). */
export function ApiReference() {
  const spec = useQuery({ queryKey: ['openapi'], staleTime: Infinity, queryFn: () => fetch('/api/openapi.json').then((r) => r.json() as Promise<{ paths: Record<string, { post: Operation }> }>) })
  const [text, setText] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const calls = useMemo(() => Object.entries(spec.data?.paths ?? {}).map(([path, { post }]): Call => ({ ...post, path, name: path.slice(5) })), [spec.data])
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  const found = Map.groupBy(calls.filter((c) => words.every((w) => `${c.name} ${groups[c.tags[0]!] ?? ''} ${c.description}`.toLowerCase().includes(w))), (c) => c.tags[0]!)
  return (
    <div className="grid gap-4">
      <Card title="So geht es" actions={<Button size="sm" icon={ExternalLink} href="/api/openapi.json">OpenAPI-Datei</Button>}>
        <div className="grid gap-3 lg:grid-cols-2">
          <ol className="grid gap-1.5 list-decimal pl-5 content-start">
            <li>Unter „Mein Zugang“ einen API-Schlüssel anlegen. Er hat genau die Rechte dieser Person.</li>
            <li>Jede Funktion ist ein POST mit JSON. Beträge sind Cent, Tage stehen als JJJJ-MM-TT.</li>
            <li>Fehler kommen als <code>{'{ "error": "…" }'}</code> mit Status 400, 401, 403 oder 404.</li>
          </ol>
          <Code>{`curl ${location.origin}/api/clients.list \\\n  -H "Authorization: Bearer ok_…" \\\n  -H "Content-Type: application/json" \\\n  -d '{}'`}</Code>
        </div>
      </Card>
      <SearchInput value={text} onChange={setText} placeholder={`${calls.length} Funktionen durchsuchen`} className="max-w-96!" />
      {spec.isPending && <Spinner />}
      {spec.error && <Callout tone="bad">Die Beschreibung lässt sich nicht laden.</Callout>}
      {[...found].map(([group, list]) => (
        <Card key={group} flush title={<>{groups[group] ?? group} <span className="font-normal text-faint">{group}</span></>}>
          <ul>
            {list.map((c) => (
              <li key={c.path} className="border-t border-line first:border-0">
                <button type="button" aria-expanded={open === c.path} onClick={() => setOpen(open === c.path ? null : c.path)} className={cx('w-full flex items-baseline gap-4 px-4 py-2 text-left hover:bg-hover', open === c.path && 'bg-hover')}>
                  <code className="min-w-0 truncate">{c.name}</code>
                  <span className="ml-auto text-sm text-muted whitespace-nowrap">{who(c.description)}</span>
                </button>
                {open === c.path && <Detail call={c} />}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  )
}

function Detail({ call }: { call: Call }) {
  const schema = call.requestBody.content['application/json'].schema
  const fields = Object.entries(schema.properties ?? {})
  const body = Object.fromEntries(fields.filter(([k]) => schema.required?.includes(k)).map(([k, s]) => [k, sample(s)]))
  return (
    <div className="px-4 pb-4 pt-2 grid gap-3">
      {fields.length === 0 ? <p className="text-muted">Braucht keine Angaben.</p> : (
        <div className="border border-line rounded-lg overflow-x-auto">
          <table className="grid-table"><thead><tr><th>Feld</th><th>Typ</th><th>Pflicht</th><th>Vorgabe</th></tr></thead>
            <tbody>{fields.map(([name, s]) => <tr key={name}><td><code>{name}</code></td><td className="text-sm break-words max-w-[60ch] py-1.5!">{typeOf(s)}</td><td>{schema.required?.includes(name) ? 'ja' : ''}</td><td className="text-sm">{s.default === undefined ? '' : JSON.stringify(s.default)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <Code>{`curl ${location.origin}${call.path} \\\n  -H "Authorization: Bearer ok_…" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(body)}'`}</Code>
    </div>
  )
}
const Code = ({ children }: { children: string }) => <pre className="rounded-lg bg-sunken border border-line px-3.5 py-3 text-sm overflow-x-auto">{children}</pre>
