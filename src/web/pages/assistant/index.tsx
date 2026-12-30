import { CircleQuestionMark, MailPlus, Sparkles } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'
import { QuestionCard } from './QuestionCard.tsx'

const questions = { path: '/fragen', title: 'Fragen', icon: Sparkles, scope: 'client', group: 'beratung', order: 1, permission: 'stammdaten:read', component: lazy(() => import('./Questions.tsx')) } as const
const help = { path: '/hilfe', title: 'Hilfe', icon: CircleQuestionMark, group: 'start', order: 95, hidden: true, component: lazy(() => import('./Handbook.tsx')), words: 'handbuch anleitung support erklärung wie geht f1' } as const
export const pages: PageDef[] = [
  { ...questions, only: 'staff', words: 'ki assistent künstliche intelligenz chat bwa erklären bescheid erklären eigene assistenten werkstatt' },
  // Clients come here from the card on their overview, which only shows when the firm has allowed it.
  { ...questions, title: 'Fragen zu Ihren Zahlen', only: 'outside', hidden: true },
  { path: '/briefe', title: 'Briefe', bar: 'none', icon: MailPlus, scope: 'client', group: 'stammdaten', order: 7, permission: 'belege:write', only: 'staff', component: lazy(() => import('./Letters.tsx')), words: 'schreiben entwurf finanzamt mandant einspruch anschreiben ki' },
  { path: '/verwaltung/ki', title: 'KI', icon: Sparkles, scope: 'firm', group: 'verwaltung', order: 30, only: 'admin', component: lazy(() => import('./Settings.tsx')), words: 'assistent künstliche intelligenz anthropic claude openai ollama modell schlüssel maskieren' },
  { ...help, scope: 'firm', only: 'staff' }, { ...help, scope: 'firm', only: 'staff', path: '/hilfe/:kapitel' },
  { ...help, scope: 'self' }, { ...help, scope: 'self', path: '/hilfe/:kapitel' },
]
export const cards: CardDef[] = [{ scope: 'client', order: 20, component: QuestionCard }]
