/** What to do about a payment that did not go through. */
export type NextStep = 'again' | 'iban' | 'account' | 'mandate' | 'ask' | 'file'
interface Reason {
  /** Field 34 of MT940, where the ISO code is not written. */
  key?: string
  text: string
  step: NextStep
}

/** Reason codes of the DK: Anlage 3 of the DFÜ-Abkommen, version 3.5, part 6, table 6.1.2.1. */
const reasons: Record<string, Reason> = {
  AC01: { key: '901', text: 'IBAN falsch', step: 'iban' },
  AC04: { key: '902', text: 'Konto aufgelöst', step: 'account' },
  AC06: { key: '903', text: 'Konto gesperrt', step: 'account' },
  AG01: { key: '904', text: 'Zahlungsart auf diesem Konto nicht zugelassen', step: 'account' },
  AG02: { key: '905', text: 'Dateiformat oder Art der Lastschrift falsch', step: 'file' },
  AM04: { key: '906', text: 'Konto nicht gedeckt', step: 'again' },
  AM05: { key: '907', text: 'Doppelt eingereicht', step: 'ask' },
  BE04: { key: '908', text: 'Adresse des Empfängers unvollständig', step: 'iban' },
  MD01: { key: '909', text: 'Kein gültiges Mandat', step: 'mandate' },
  MD02: { key: '910', text: 'Mandatsdaten fehlerhaft', step: 'mandate' },
  FF01: { key: '911', text: 'Dateiformat falsch', step: 'file' },
  MD06: { key: '912', text: 'Der Zahler hat widersprochen', step: 'ask' },
  MD07: { key: '913', text: 'Kontoinhaber verstorben', step: 'ask' },
  MS02: { key: '914', text: 'Ohne Angabe von Gründen', step: 'ask' },
  MS03: { text: 'Ohne Angabe von Gründen', step: 'ask' },
  AM23: { text: 'Betrag zu hoch für die Abwicklung', step: 'ask' },
  RC01: { key: '915', text: 'BIC falsch', step: 'iban' },
  TM01: { key: '916', text: 'Zu spät bei der Bank', step: 'again' },
  RR01: { text: 'Konto des Zahlers fehlt', step: 'file' },
  RR02: { text: 'Name oder Adresse des Zahlers fehlt', step: 'file' },
  RR03: { text: 'Name oder Adresse des Empfängers fehlt', step: 'file' },
  RR04: { key: '917', text: 'Aufsichtsrechtliche Gründe', step: 'ask' },
  SL01: { key: '918', text: 'Die Bank des Zahlers lässt diesen Einzug nicht zu', step: 'ask' },
  FOCR: { key: '919', text: 'Zurückgegeben nach einem Rückruf', step: 'ask' },
  DUPL: { key: '920', text: 'Doppelt gezahlt', step: 'ask' },
  TECH: { key: '921', text: 'Technischer Fehler bei der Zahlung', step: 'ask' },
  FRAD: { key: '922', text: 'Verdacht auf Betrug', step: 'ask' },
  CUST: { key: '925', text: 'Vom Auftraggeber zurückgerufen', step: 'ask' },
  BE05: { key: '928', text: 'Gläubiger-ID ungültig', step: 'mandate' },
  AC13: { key: '930', text: 'Der Zahler ist Verbraucher, Firmenlastschrift geht nicht', step: 'mandate' },
  DNOR: { key: '932', text: 'Die Bank des Zahlers ist nicht erreichbar', step: 'account' },
  DT01: { text: 'Ausführungstag ungültig', step: 'again' },
}
const byKey = new Map(Object.entries(reasons).flatMap(([code, r]) => (r.key ? [[r.key, code]] : [])))

/** ISO code for what stands in a statement; the three digits of MT940 are translated. */
export const reasonCode = (raw: string | null | undefined): string | null => (raw ? (byKey.get(raw) ?? raw) : null)
export const reasonText = (code: string | null): string => (code ? (reasons[code]?.text ?? `Code ${code}`) : 'Ohne Angabe von Gründen')
export const nextStep = (code: string | null): NextStep => (code && reasons[code]?.step) || 'ask'
