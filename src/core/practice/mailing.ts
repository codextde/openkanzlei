import { fill, unknownPlaceholders } from './letters.ts'

/** News are advertising and need consent (§ 7 Abs. 2 Nr. 2 UWG); what a running mandate needs does not. */
export const purposes = { news: 'Neuigkeiten und Einladungen', mandate: 'Mitteilung zum Mandat' } as const
export type Purpose = keyof typeof purposes
export interface MailingFilter {
  /** Within one group one hit is enough, between the groups all must fit. */
  tags: string[]
  legalForms: string[]
  kinds: string[]
  leadId: number | null
  /** Taken out by hand. */
  without: number[]
}
export const emptyFilter: MailingFilter = { tags: [], legalForms: [], kinds: [], leadId: null, without: [] }

export interface Candidate {
  clientId: number
  contactId: number | null
  name: string
  client: string
  email: string | null
  /** Said yes to news by e-mail, and when. */
  consent: boolean
  consentAt: string | null
  greeting: string
}
export type Skipped = Candidate & { reason: string }
const address = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/

/** Who gets it and who does not, with the reason. One address gets one mail. */
export function recipientsOf(candidates: Candidate[], purpose: Purpose, without: number[]): { to: Candidate[]; out: Skipped[] } {
  const to: Candidate[] = []
  const out: Skipped[] = []
  const known = new Set<string>()
  for (const c of candidates) {
    const email = c.email?.trim().toLowerCase() ?? ''
    const reason = without.includes(c.clientId) ? 'Von Hand herausgenommen' : purpose === 'news' && !c.consent ? 'Keine Einwilligung' : !email ? 'Keine E-Mail-Adresse' : !address.test(email) ? 'E-Mail-Adresse stimmt nicht' : known.has(email) ? 'Adresse schon dabei' : null
    if (reason) out.push({ ...c, reason })
    else {
      known.add(email)
      to.push({ ...c, email })
    }
  }
  return { to, out }
}

export const mailingFields = ['anrede', 'mandant', 'mandant.nummer', 'kanzlei']
export const wrongFields = (text: string): string[] => [...new Set([...unknownPlaceholders(text), ...[...text.matchAll(/\{\{\s*([\p{L}.]+)\s*\}\}/gu)].map((m) => m[1]!).filter((f) => !mailingFields.includes(f))])]

export interface Sender {
  name: string
  address: string
  /** Null when the firm has not entered the address of its installation. */
  unsubscribe: string | null
}
/** The mail as it arrives. News always say why they come and how they stop (§ 7 Abs. 2 Nr. 3 UWG). */
export function mailingText(body: string, purpose: Purpose, values: Record<string, string>, s: Sender): string {
  const text = fill(body, { ...values, kanzlei: s.name }).trim()
  const foot = [s.name, s.address].filter(Boolean).join('\n')
  if (purpose === 'mandate') return `${text}\n\n${foot}`
  return `${text}\n\n--\n${foot}\n\nSie bekommen diese E-Mail, weil Sie Neuigkeiten per E-Mail zugestimmt haben. ${s.unsubscribe ? `Abmelden: ${s.unsubscribe}` : 'Zum Abmelden genügt eine kurze Antwort.'}`
}
