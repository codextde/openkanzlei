import { CalendarDays, CalendarOff, CarFront, Clock, FolderClosed, House, Network, Plane, UserRound, UserRoundPlus, UsersRound, Wallet } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'
import { TodayCard } from './cards.tsx'

const client = { scope: 'client', group: 'personal', permission: 'lohn:read' } as const
const self = { scope: 'self', group: 'start', only: 'employee' } as const
export const pages: PageDef[] = [
  { ...client, path: '/personal', title: 'Personal heute', bar: 'none', icon: UsersRound, order: 20, component: lazy(() => import('./Today.tsx')), words: 'anträge genehmigen anwesenheit erinnerungen probezeit geburtstag wer ist da' },
  { ...client, path: '/abwesenheiten', title: 'Urlaub und Krankheit', icon: CalendarOff, order: 21, component: lazy(() => import('./Absences.tsx')), words: 'abwesenheit kalender krankmeldung eau elternzeit mutterschutz resturlaub urlaubskonto sonderurlaub' },
  { ...client, path: '/zeiten', title: 'Arbeitszeiten', icon: Clock, order: 22, component: lazy(() => import('./Times.tsx')), words: 'zeiterfassung stundenzettel überstunden zeitkonto milog mindestlohn stempeln arbzg' },
  { ...client, path: '/reisekosten', title: 'Reisekosten', icon: Plane, order: 23, component: lazy(() => import('./Trips.tsx')), words: 'spesen verpflegungspauschale kilometergeld bewirtung auslagen dienstreise' },
  { ...client, path: '/fahrtenbuch', title: 'Fahrtenbuch', icon: CarFront, order: 24, component: lazy(() => import('./Logbook.tsx')), words: 'firmenwagen dienstwagen kilometer privatfahrten' },
  { ...client, path: '/personalakte', title: 'Personalakten', bar: 'none', icon: FolderClosed, order: 25, component: lazy(() => import('./Files.tsx')), words: 'schulung unterweisung ersthelfer zertifikat löschfrist aufbewahrung löschen dsgvo arbeitsvertrag zeugnis abmahnung kündigung vorlagen dokumente zugang mitarbeiter' },
  { ...client, path: '/personalakte/:id', title: 'Personalakte', bar: 'none', icon: FolderClosed, hidden: true, component: lazy(() => import('./FilePage.tsx')) },
  { ...client, path: '/eintritte', title: 'Bewerber und Eintritte', bar: 'none', icon: UserRoundPlus, order: 26, component: lazy(() => import('./Hiring.tsx')), words: 'bewerbung absage agg stelle personalfragebogen neuer mitarbeiter einstellen onboarding einladen minijob befreiung' },
  { ...client, path: '/personalplanung', title: 'Personalplanung', bar: 'year', icon: Network, order: 27, component: lazy(() => import('./Planning.tsx')), words: 'stellenplan soll ist personalkosten organigramm vorgesetzte jahresgespräch mitarbeitergespräch zielvereinbarung bonus' },

  { ...self, path: '', title: 'Start', icon: House, order: 1, component: lazy(() => import('./self/Start.tsx')), words: 'stempeln kommen gehen' },
  { ...self, path: '/urlaub', title: 'Urlaub und Krankheit', icon: CalendarDays, order: 2, component: lazy(() => import('./self/Leave.tsx')), words: 'krank melden antrag resturlaub' },
  { ...self, path: '/zeiten', title: 'Arbeitszeit', icon: Clock, order: 3, component: lazy(() => import('./self/Times.tsx')), words: 'stundenzettel überstunden nachtragen' },
  { ...self, path: '/reisen', title: 'Reisekosten', icon: Plane, order: 4, component: lazy(() => import('./self/Trips.tsx')), words: 'spesen belege fahrtenbuch' },
  { ...self, path: '/lohn', title: 'Lohn und Dokumente', icon: Wallet, order: 4, component: lazy(() => import('./self/Pay.tsx')), words: 'gehalt abrechnung lohnsteuerbescheinigung' },
  { ...self, path: '/daten', title: 'Meine Daten', icon: UserRound, order: 5, component: lazy(() => import('./self/Data.tsx')), words: 'adresse iban umzug kinder' },
]
export const cards: CardDef[] = [{ scope: 'client', order: 30, permission: 'lohn:read', component: TodayCard }]
