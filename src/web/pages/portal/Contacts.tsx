import { Mail, MessageSquare, Phone } from 'lucide-react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, Page, Spinner } from '../../kit/index.ts'

export default function Contacts() {
  const client = useClient()
  const data = api.portal.contacts.use({ clientId: client.id })
  if (!data.data) return <Spinner />
  const { firm, people } = data.data
  return (
    <Page title="Kontakt" narrow hint="Wer sich um Sie kümmert" actions={<Button look="primary" icon={MessageSquare} href="/nachrichten">Nachricht schreiben</Button>}>
      <Card title={firm.name}>
        <address className="not-italic text-muted">{[firm.street, [firm.zip, firm.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</address>
        <div className="flex flex-wrap gap-2 mt-3">
          {firm.phone && <a className="inline-flex items-center gap-2 h-9 px-3.5 rounded-md border border-line-strong hover:bg-hover pointer-coarse:h-11" href={`tel:${firm.phone.replace(/[^\d+]/g, '')}`}><Phone size={16} />{firm.phone}</a>}
          {firm.email && <a className="inline-flex items-center gap-2 h-9 px-3.5 rounded-md border border-line-strong hover:bg-hover pointer-coarse:h-11" href={`mailto:${firm.email}`}><Mail size={16} />{firm.email}</a>}
        </div>
        <p className="text-sm text-muted mt-3">Vertrauliches schreiben Sie bitte als Nachricht hier im Portal, nicht als E-Mail.</p>
      </Card>
      <Card title="Ihre Ansprechpersonen">
        <ul className="grid gap-3">
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3">
              <span className="grid place-items-center size-9 rounded-full bg-accent-soft text-accent text-sm font-semibold shrink-0">{p.initials ?? p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')}</span>
              <span className="min-w-0 flex-1"><span className="block font-medium">{p.name}</span><a href={`mailto:${p.email}`} className="block text-sm text-muted truncate hover:text-text">{p.email}</a></span>
              {p.lead && <Badge>Kanzleileitung</Badge>}
            </li>
          ))}
        </ul>
      </Card>
    </Page>
  )
}
