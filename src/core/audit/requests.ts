/** Letters to third parties about the balance sheet date, in our own words. */

export const requestKinds = { bank: 'Bank', lawyer: 'Rechtsanwalt', other: 'Andere Stelle' } as const
export type RequestKind = keyof typeof requestKinds

export const questions = (kind: RequestKind, day: string): string[] =>
  kind === 'bank' ? [
    `Alle Konten und Depots, die am ${day} bestanden oder im Jahr davor geschlossen wurden, mit Nummer, Währung und Stand`,
    'Kredite und Kreditlinien: zugesagter und genutzter Betrag, Zinssatz, Laufzeit, Tilgung und Rückstände',
    'Sicherheiten, die das Unternehmen oder andere dafür gestellt haben', 'Bürgschaften, Garantien und Akkreditive', 'Offene Termin-, Options- und Tauschgeschäfte mit ihrem Marktwert', 'Zinsen und Entgelte für die Zeit bis zum Stichtag, die noch nicht belastet sind', 'Alle Personen mit Vollmacht und der Umfang ihrer Vollmacht',
  ] : kind === 'lawyer' ? [
    `Rechtsstreite und außergerichtliche Auseinandersetzungen, die am ${day} bestanden oder seitdem begonnen haben: Gegner, Gegenstand, Streitwert und Stand`,
    'Ihre Einschätzung des Ausgangs und der möglichen Zahlung mit Kosten und Zinsen', 'Ansprüche, die Ihnen bekannt sind und noch nicht erhoben wurden', 'Ihre Honorare für die Zeit bis zum Stichtag, die noch nicht berechnet oder nicht bezahlt sind',
  ] : [`Forderungen, Verbindlichkeiten und andere Rechte oder Pflichten zwischen Ihnen und dem Unternehmen am ${day}`, `Gegenstände des Unternehmens, die am ${day} bei Ihnen lagen, mit Menge und Zustand`]

/** open: waits. late: the day to answer by has passed. agreed, differs: answered. none: no answer, proof found in another way. */
export type RequestState = 'draft' | 'open' | 'late' | 'agreed' | 'differs' | 'none'
export const requestStates: Record<RequestState, string> = { draft: 'Noch nicht verschickt', open: 'Antwort steht aus', late: 'Frist abgelaufen', agreed: 'Stimmt überein', differs: 'Weicht ab', none: 'Anders geprüft' }
export const requestState = (r: { sentAt: string | null; replyBy: string; result: 'agreed' | 'differs' | 'none' | null }, today: string): RequestState => r.result ?? (!r.sentAt ? 'draft' : r.replyBy < today ? 'late' : 'open')
