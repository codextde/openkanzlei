import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { Button, Card, Facts, Spinner } from '../../kit/index.ts'

const link = (href: string) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline break-all">{href.replace(/^https:\/\//, '')}</a>

/** For everybody: which program this is, under which licence, and whom to ask. */
export function About() {
  const { data } = api.system.info.use()
  if (!data) return <Spinner />
  const mail = data.contact && /^\S+@\S+\.\S+$/.test(data.contact)
  const facts = [
    ['Daten zuletzt geprüft', data.checked && `${formatDate(data.checked.at.slice(0, 10))}, ${data.checked.ok ? 'alles in Ordnung' : 'mit Fehlern, die Kanzlei weiß Bescheid'}`],
    ['Kontakt', data.contact && (mail ? <a href={`mailto:${data.contact}`} className="text-accent hover:underline">{data.contact}</a> : data.contact)],
    ['Fehler melden', data.tracker && link(data.tracker)],
    ['Quellcode', data.source && link(data.source)],
  ].filter((f): f is [string, NonNullable<(typeof f)[1]>] => Boolean(f[1]))
  return (
    <Card title={`OpenKanzlei ${data.version}`}>
      <div className="grid gap-4">
        <p>Freie Software unter der Lizenz AGPL, Version 3. Sie dürfen das Programm nutzen, ansehen, ändern und weitergeben. Eine Gewährleistung gibt es nicht.</p>
        {facts.length > 0 && <Facts items={facts} />}
        <div><Button size="sm" href="https://www.gnu.org/licenses/agpl-3.0.html">Lizenz lesen</Button></div>
      </div>
    </Card>
  )
}
