import { Check, ChevronRight, X } from 'lucide-react'
import { Link } from 'wouter'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Card, cx, Progress } from '../../kit/index.ts'

/** What a new firm sets up first. Goes away when all is done or by hand. */
export function FirstSteps() {
  const me = useMe()
  return me.role === 'admin' ? <List twoFactor={me.twoFactor} /> : null
}

function List({ twoFactor }: { twoFactor: boolean }) {
  const settings = api.system.firmSettings.use()
  const backups = api.system.backups.use()
  const clients = api.clients.list.use()
  const users = api.system.users.use()
  const hide = api.system.hideFirstSteps.useMutation()
  if (!settings.data || !backups.data || !clients.data || !users.data || settings.data.stepsHidden) return null
  const { firm, mail } = settings.data
  const steps = [
    { done: Boolean(firm.street && firm.city && firm.taxNumber), title: 'Kanzleidaten und Briefbogen', text: 'Anschrift, Steuernummer und Logo stehen auf jedem Schreiben.', href: '/verwaltung/kanzlei' },
    { done: twoFactor, title: 'Eigenen Zugang absichern', text: 'Zweiter Faktor mit Authenticator-App oder Passkey.', href: '/ich/zugang' },
    { done: backups.data.settings !== null, title: 'Sicherung einrichten', text: 'Jede Nacht eine verschlüsselte Kopie an einen anderen Ort.', href: '/verwaltung/sicherung' },
    { done: mail !== null, title: 'E-Mail anschließen', text: 'Für Einladungen, Mahnungen und Mitteilungen.', href: '/verwaltung/email' },
    { done: clients.data.length > 0, title: 'Ersten Mandanten anlegen', text: 'Von Hand oder mit Daten aus DATEV.', href: '/mandanten/neu' },
    { done: users.data.filter((u) => u.kind === 'staff').length > 1, title: 'Kolleginnen und Kollegen einladen', text: 'Mit Rechten je Bereich und Mandant.', href: '/verwaltung/personen' },
  ]
  const done = steps.filter((s) => s.done).length
  if (done === steps.length) return null
  return (
    <Card title="Erste Schritte" flush actions={<Button look="quiet" size="sm" icon={X} aria-label="Nicht mehr zeigen" onClick={() => hide.mutate({})} />}>
      <div className="px-4 pb-3 flex items-center gap-3"><div className="flex-1"><Progress value={done / steps.length} /></div><span className="text-sm text-muted">{done} von {steps.length}</span></div>
      {steps.map((s) => (
        <Link key={s.href} href={s.href} className="flex items-center gap-3 px-4 py-2.5 border-t border-line hover:bg-hover">
          <span className={cx('grid place-items-center size-5 rounded-full shrink-0', s.done ? 'bg-good-soft text-good' : 'border border-line-strong')}>{s.done && <Check size={13} />}</span>
          <span className="min-w-0 flex-1"><span className={cx('block', s.done ? 'text-muted' : 'font-medium')}>{s.title}</span>{!s.done && <span className="block text-sm text-muted">{s.text}</span>}</span>
          {!s.done && <ChevronRight size={16} className="text-faint shrink-0" />}
        </Link>
      ))}
    </Card>
  )
}
