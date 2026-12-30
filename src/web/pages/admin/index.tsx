import { Activity, Building2, DatabaseBackup, IdCard, Mail, ScrollText, ShieldHalf, UserPlus, Users, Webhook } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'
import { FirstSteps } from './FirstSteps.tsx'

const admin = { scope: 'firm', group: 'verwaltung', only: 'admin' } as const

export const pages: PageDef[] = [
  { path: '/mandanten/neu', title: 'Mandant anlegen', icon: UserPlus, scope: 'firm', group: 'start', order: 90, only: 'staff', hidden: true, permission: 'stammdaten:write', component: lazy(() => import('./NewClient.tsx')), words: 'neuer mandant aufnehmen onboarding' },
  { ...admin, only: 'siteAdmin', path: '/verwaltung/personen', title: 'Personen und Rechte', icon: Users, order: 10, component: lazy(() => import('./PeoplePage.tsx')), words: 'benutzer zugänge mitarbeiter einladen passwort rollen zwei faktor mandantengruppen team standorte niederlassung rechteraum' },
  { ...admin, path: '/verwaltung/kanzlei', title: 'Kanzleidaten', icon: Building2, order: 11, component: lazy(() => import('./FirmPage.tsx')), words: 'briefbogen briefkopf logo anschrift' },
  { ...admin, path: '/verwaltung/email', title: 'E-Mail', icon: Mail, order: 12, component: lazy(() => import('./MailPage.tsx')), words: 'postausgang smtp mailserver' },
  { ...admin, path: '/verwaltung/schnittstellen', title: 'API und Webhooks', icon: Webhook, order: 40, component: lazy(() => import('./InterfacesPage.tsx')), words: 'schnittstelle entwickler openapi token' },
  { ...admin, only: 'siteAdmin', path: '/verwaltung/protokoll', title: 'Protokoll', icon: ScrollText, order: 60, component: lazy(() => import('./AuditPage.tsx')), words: 'audit log änderungen wer hat einsicht gesehen geöffnet' },
  { ...admin, path: '/verwaltung/sicherung', title: 'Sicherung', icon: DatabaseBackup, order: 61, component: lazy(() => import('./BackupPage.tsx')), words: 'backup wiederherstellen restore' },
  { ...admin, path: '/verwaltung/datenschutz', title: 'Datenschutz', icon: ShieldHalf, order: 62, component: lazy(() => import('./PrivacyPage.tsx')), words: 'dsgvo löschen auszug export aufbewahrung verarbeitungsverzeichnis mandant einlesen übernehmen kanzleiübernahme umzug zusammenführen doppelt dublette' },
  { ...admin, path: '/verwaltung/status', title: 'Systemstatus', icon: Activity, order: 63, component: lazy(() => import('./StatusPage.tsx')), words: 'version update lizenz kontakt speicher fehler aufgaben prüfung' },
  { path: '/stammdaten', title: 'Stammdaten', bar: 'none', icon: IdCard, scope: 'client', group: 'stammdaten', order: 1, permission: 'stammdaten:read', component: lazy(() => import('./MasterData.tsx')), words: 'anschrift steuernummer wirtschaftsjahr rechtsform datenauszug export archivieren' },
]

export const cards: CardDef[] = [{ scope: 'firm', order: -10, span: 2, component: FirstSteps }]
