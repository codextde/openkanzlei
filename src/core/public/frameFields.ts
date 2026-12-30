import { formatDate, isDate } from '../dates.ts'
import type { VatAccounts } from './vat.ts'

/** Everything a state's rules say outside of chart, products and forms, one line each, so that a town can type it or read it from a sheet. */
export type FieldType = 'account' | 'starts' | 'row' | 'rows' | 'position' | 'positions' | 'pairs' | 'triples' | 'lines' | 'settling' | 'steps' | 'list' | 'text' | 'number' | 'cents' | 'choice' | 'date'
export interface Field {
  key: string
  path: string[]
  part: 'keys' | 'texts'
  group: string
  label: string
  type: FieldType
  /** Without it the books cannot be kept. */
  need?: boolean
  /** Law of one state: never taken over from the template of another. */
  law?: boolean
  /** Rows of which statement. */
  form?: 'result' | 'finance'
  choices?: Record<string, string>
  hint?: string
}

const fields: Field[] = []
const add = (part: Field['part'], group: string, type: FieldType, rows: Record<string, string>, more: Partial<Field> = {}) => {
  for (const [key, label] of Object.entries(rows)) fields.push({ key, path: key.startsWith('levies.') || key.startsWith('noticeLaws.') ? [key.split('.')[0]!, key.slice(key.indexOf('.') + 1)] : key.split('.'), part, group, label, type, ...more })
}

add('keys', 'Kontengruppen', 'starts', {
  'classes.asset': 'Aktiva', 'classes.liability': 'Passiva', 'classes.income': 'Erträge', 'classes.expense': 'Aufwendungen', 'classes.receipt': 'Einzahlungen', 'classes.payment': 'Auszahlungen',
}, { need: true, hint: 'Anfänge der Kontonummern, mit Komma getrennt' })
add('keys', 'Kontengruppen', 'starts', {
  liquid: 'Bank, Kasse und andere Zahlungsmittel', register: 'Anlagen, die ins Anlagenverzeichnis gehören', invested: 'Bilanzkonten, deren Zugang eine Investition ist', loans: 'Kredite', owed: 'Verbindlichkeiten',
  counters: 'Konten, die nur das Programm bebucht', 'invest.in': 'Einzahlungen für Investitionen', 'invest.out': 'Auszahlungen für Investitionen', 'budget.checked': 'Konten, für die Mittel geprüft werden',
}, { need: true })
add('keys', 'Kontengruppen', 'starts', {
  twins: 'Erträge und Aufwendungen, deren Zahlungskonto dieselben hinteren Ziffern hat', building: 'Anlagen im Bau', penalised: 'Erträge, die Säumniszuschläge tragen (Steuern und Abgaben)', 'budget.exempt': 'Ausnahmen von der Prüfung der Mittel',
  'foreign.in': 'Einzahlungen für andere', 'foreign.out': 'Auszahlungen für andere', 'unclear.in': 'Ungeklärte Einzahlungen', 'unclear.out': 'Ungeklärte Auszahlungen',
})
add('keys', 'Konten mit fester Aufgabe', 'account', {
  'accounts.bank': 'Bank', 'accounts.cash': 'Barkasse', 'accounts.opening': 'Eröffnungsbilanzkonto', 'accounts.flowContra': 'Gegenkonto der Finanzrechnung', 'accounts.result': 'Jahresergebnis in der Bilanz', 'accounts.generalReserve': 'Allgemeine Rücklage',
  'accounts.equalisation': 'Ausgleichsrücklage', 'accounts.lossCarried': 'Verlustvortrag', 'accounts.unclearIn': 'Ungeklärte Einzahlungen', 'accounts.unclearOut': 'Ungeklärte Auszahlungen', 'accounts.foreign': 'Verwahrgeld, Schuld in der Bilanz',
  'accounts.foreignIn': 'Verwahrgeld, Einzahlung', 'accounts.foreignOut': 'Verwahrgeld, Auszahlung', 'accounts.payable': 'Verbindlichkeiten aus Lieferungen und Leistungen', 'accounts.transferPayable': 'Verbindlichkeiten aus Transferleistungen',
  'accounts.receivableTax': 'Forderungen aus Steuern', 'accounts.receivableFee': 'Forderungen aus Gebühren', 'accounts.receivableContribution': 'Forderungen aus Beiträgen', 'accounts.receivableTransfer': 'Forderungen aus Transferleistungen',
  'accounts.receivablePublic': 'Übrige öffentlich-rechtliche Forderungen', 'accounts.receivablePrivate': 'Privatrechtliche Forderungen', 'accounts.surcharge': 'Ertrag aus Säumniszuschlägen und Mahngebühren', 'accounts.allowance': 'Aufwand aus Wertberichtigungen',
  'accounts.allowancePublic': 'Wertberichtigung öffentlich-rechtlicher Forderungen', 'accounts.allowancePrivate': 'Wertberichtigung privatrechtlicher Forderungen', 'accounts.depreciation': 'Abschreibungen', 'accounts.retirement': 'Verlust aus dem Abgang von Vermögen',
  'accounts.disposalIncome': 'Ertrag aus dem Verkauf von Vermögen', 'accounts.feeReserve': 'Sonderposten für den Gebührenausgleich', 'accounts.feeReserveIncome': 'Auflösung des Sonderpostens für den Gebührenausgleich', 'accounts.feeReserveCost': 'Zuführung zum Sonderposten für den Gebührenausgleich',
  'accounts.grantIncome': 'Auflösung von Sonderposten für Zuwendungen', 'accounts.contributionIncome': 'Auflösung von Sonderposten für Beiträge', 'accounts.otherGrantIncome': 'Auflösung sonstiger Sonderposten',
}, { need: true })
add('keys', 'Konten der Abgaben', 'account', {
  'levies.grundsteuer.a': 'Grundsteuer A', 'levies.grundsteuer.b': 'Grundsteuer B', 'levies.grundsteuer.b.wohn': 'Grundsteuer B, Wohngrundstücke', 'levies.grundsteuer.b.nichtwohn': 'Grundsteuer B, andere Grundstücke', 'levies.grundsteuer.c': 'Grundsteuer C', 'levies.gewerbesteuer': 'Gewerbesteuer',
  'levies.hundesteuer': 'Hundesteuer', 'levies.wasser': 'Wassergebühren', 'levies.abwasser': 'Abwassergebühren', 'levies.abfall': 'Abfallgebühren', 'levies.strassenreinigung': 'Straßenreinigung', 'levies.zinsen': 'Zinsen nach § 233a AO',
}, { need: true })
add('keys', 'Zuordnung nach Kontengruppe', 'pairs', {
  flows: 'Zahlungskonten zu Bilanzkonten: Einzahlung / Auszahlung', claims: 'Forderungskonto zu Erträgen', debts: 'Verbindlichkeitskonto zu Aufwendungen', grantIncome: 'Ertragskonto zur Auflösung von Sonderposten', reclassNegative: 'Bilanzposten für überzogene Konten',
}, { hint: 'Anfang der Kontonummer = Konto, mit Semikolon getrennt' })
add('keys', 'Zuordnung nach Kontengruppe', 'triples', { byAsset: 'Je Anlagengruppe: Abschreibung / Ertrag beim Verkauf / Verlust beim Abgang' }, { hint: 'Leer lassen, wenn es je nur ein Konto gibt' })
add('keys', 'Zeilen der Ergebnisrechnung', 'rows', { 'rows.income': 'Alle Erträge', 'rows.expenses': 'Alle Aufwendungen', 'rows.runningIncome': 'Erträge ohne außerordentliche', 'rows.runningExpenses': 'Aufwendungen ohne außerordentliche' }, { need: true, form: 'result' })
add('keys', 'Zeilen der Ergebnisrechnung', 'row', { 'rows.ordinaryExpenses': 'Ordentliche Aufwendungen', 'rows.result': 'Jahresergebnis' }, { need: true, form: 'result' })
add('keys', 'Zeilen der Ergebnisrechnung', 'row', { 'rows.ordinary': 'Ordentliches Ergebnis', 'rows.extraordinary': 'Außerordentliches Ergebnis', 'rows.direct': 'Saldo der Verrechnungen mit der Rücklage' }, { form: 'result', hint: 'Nur, wenn es eigene Rücklagen dafür gibt' })
add('keys', 'Zeilen der Finanzrechnung', 'row', { 'rows.currentIn': 'Einzahlungen aus laufender Verwaltungstätigkeit', 'rows.currentOut': 'Auszahlungen aus laufender Verwaltungstätigkeit', 'rows.investIn': 'Einzahlungen aus Investitionstätigkeit', 'rows.investOut': 'Auszahlungen aus Investitionstätigkeit' }, { need: true, form: 'finance' })
add('keys', 'Zeilen der Finanzrechnung', 'rows', { 'rows.loansIn': 'Einzahlungen aus Krediten', 'rows.loansOut': 'Tilgung', 'rows.loans': 'Aufnahme von Krediten für Investitionen (für die Satzung)', 'rows.change': 'Änderung der eigenen Zahlungsmittel' }, { need: true, form: 'finance' })
add('keys', 'Zeilen der Finanzrechnung', 'rows', { 'rows.currentBeside': 'Laufende Zahlungen außerhalb der beiden Summen, zum Beispiel Zinsen' }, { form: 'finance' })
add('keys', 'Posten der Bilanz', 'position', { 'places.equity': 'Eigenkapital', 'places.debts': 'Verbindlichkeiten' }, { need: true })
add('keys', 'Posten der Bilanz', 'positions', { 'places.fixed': 'Anlagevermögen', 'places.claims': 'Forderungen' }, { need: true })
add('keys', 'Posten der Bilanz', 'position', { 'places.deficit': 'Nicht durch Eigenkapital gedeckter Fehlbetrag (Aktivseite)' })
add('keys', 'Jahresergebnis', 'choice', { 'resultRule.kind': 'Was mit dem Ergebnis geschieht' }, { need: true, choices: { waits: 'Es wartet auf den Beschluss', direct: 'Es geht beim Abschluss sofort in Rücklage oder Verlustvortrag' } })
add('keys', 'Jahresergebnis', 'choice', { 'resultRule.split': 'Eigene Rücklagen für ordentliches und außerordentliches Ergebnis', 'resultRule.carries': 'Ein Verlust über die Rücklage hinaus wird vorgetragen' }, { choices: { ja: 'Ja', nein: 'Nein' } })
add('keys', 'Jahresergebnis', 'settling', { 'resultRule.ordinary': 'Ordentliches Ergebnis: Rücklagen > Verlustvortrag', 'resultRule.extraordinary': 'Außerordentliches Ergebnis: Rücklagen > Verlustvortrag', 'resultRule.total': 'Gesamtergebnis, ab Jahr: Rücklagen > Verlustvortrag' }, { hint: 'Zum Beispiel 2021, 2022 > 2031. Nur, wenn das Ergebnis sofort verteilt wird' })
add('keys', 'Umsatzsteuer', 'account', {
  'vat.input': 'Vorsteuer', 'vat.output': 'Umsatzsteuer', 'vat.office': 'Abrechnung mit dem Finanzamt', 'vat.pending': 'Umsatzsteuer, noch nicht fällig', 'vat.adjust': 'Berichtigung nach § 15a UStG', 'vat.cost': 'Aufwand aus Umsatzsteuer', 'vat.capital': 'Aufwand aus Kapitalertragsteuer',
  'vat.received': 'Umsatzsteuer aus Einnahmen (Einzahlung)', 'vat.refunded': 'Erstattung vom Finanzamt (Einzahlung)', 'vat.paid': 'Vorsteuer aus Rechnungen (Auszahlung)', 'vat.remitted': 'Zahlung an das Finanzamt (Auszahlung)',
}, { hint: 'Fehlt das Konto im Rahmen, nennen Sie eine freie Nummer der Bilanz. Das Programm legt es an' })
add('keys', 'Lohn und Gehalt', 'account', {
  'payroll.pay': 'Vergütung der Beschäftigten', 'payroll.insurance': 'Sozialversicherung der Beschäftigten', 'payroll.pension': 'Zusatzversorgung', 'payroll.officialPay': 'Bezüge der Beamten', 'payroll.officialPension': 'Versorgungsumlage', 'payroll.officialAid': 'Beihilfen',
  'payroll.other': 'Sonstige Personalaufwendungen', 'payroll.travel': 'Reisekosten', 'payroll.wages': 'Verbindlichkeiten aus Lohn', 'payroll.tax': 'Verbindlichkeiten aus Lohnsteuer', 'payroll.social': 'Verbindlichkeiten gegenüber Krankenkassen', 'payroll.claims': 'Zusatzversorgung und Einbehalte',
  'payroll.people': 'Forderungen an Beschäftigte', 'payroll.agency': 'Forderungen an die Agentur für Arbeit',
}, { hint: 'Nur, wenn Sie Löhne in diesem Mandanten abrechnen' })

const text = (group: string, rows: Record<string, string>, more: Partial<Field> = {}) => add('texts', group, 'text', rows, more)
text('Herkunft', { law: 'Haushaltsrecht des Landes, mit Stand' }, { law: true })
add('texts', 'Herkunft', 'date', { asOf: 'Stand' }, { law: true })
add('texts', 'Herkunft', 'list', { sources: 'Quellen' }, { law: true, hint: 'Eine Zeile je Quelle: Name | Adresse' })
text('Herkunft', { system: 'Name des Rechnungswesens' }, { need: true, hint: 'Zum Beispiel Doppik' })
add('texts', 'Fristen', 'list', { deadlines: 'Fristen des Landes' }, { law: true, hint: 'Eine Zeile je Frist: Was | Bis wann | Grundlage' })
text('Bezeichnungen', {
  'texts.council': 'Vertretung', 'texts.councilOf': 'Vertretung im Genitiv', 'texts.statute': 'Haushaltssatzung', 'texts.supplement': 'Nachtragssatzung', 'texts.resultPlan': 'Ergebnisplan', 'texts.financePlan': 'Finanzplan', 'texts.resultSheet': 'Ergebnisrechnung',
  'texts.financeSheet': 'Finanzrechnung', 'texts.balance': 'Bilanz', 'texts.report': 'Lagebericht', 'texts.treasury': 'Kämmerei', 'reserves.general': 'Allgemeine Rücklage',
}, { need: true })
text('Bezeichnungen', { 'reserves.equalisation': 'Ausgleichsrücklage', 'reserves.lossCarried': 'Verlustvortrag', deficit: 'Nicht gedeckter Fehlbetrag' }, { hint: 'Leer, wenn das Land diesen Posten nicht kennt' })
text('Vorschriften', {
  'texts.provisional': 'Vorläufige Haushaltsführung', 'texts.carryLaw': 'Übertragung von Mitteln', 'texts.overLaw': 'Über- und außerplanmäßige Ausgaben', 'texts.lockLaw': 'Haushaltssperre', 'texts.poolLaw': 'Budgets und Deckung', 'texts.commitmentLaw': 'Verpflichtungsermächtigungen',
  'texts.separationLaw': 'Trennung von Anordnung und Kasse', 'texts.dailyLaw': 'Tagesabschluss', 'texts.reliefLaw': 'Stundung, Niederschlagung, Erlass', 'texts.feeLaw': 'Kalkulation von Gebühren', 'texts.livesLaw': 'Nutzungsdauern', 'texts.supplementLaw': 'Nachtragssatzung',
}, { law: true, hint: 'Paragraf und Gesetz, zum Beispiel § 12 GemHVO' })
text('Haushaltssatzung', { 'statuteForm.intro': 'Eingangsformel', 'statuteForm.supplementIntro': 'Eingangsformel des Nachtrags' }, { law: true, hint: '{{gemeinde}} und {{tag}} füllt das Programm aus' })
text('Haushaltssatzung', { 'statuteForm.plan': 'Einleitung der Festsetzungen', 'statuteForm.supplement': 'Einleitung im Nachtrag', 'statuteForm.resultHead': 'Überschrift der Beträge aus dem Ergebnisplan', 'statuteForm.financeHead': 'Überschrift der Beträge aus dem Finanzplan', 'statuteForm.publication': 'Bekanntmachung' }, { need: true, hint: '{{jahr}}, {{satzung}} und {{anzeige}} füllt das Programm aus' })
add('texts', 'Haushaltssatzung', 'lines', { 'statuteForm.result': 'Beträge aus dem Ergebnisplan' }, { need: true, form: 'result', hint: 'Eine Zeile je Betrag: Bezeichnung = Zeilen' })
add('texts', 'Haushaltssatzung', 'lines', { 'statuteForm.finance': 'Beträge aus dem Finanzplan' }, { need: true, form: 'finance', hint: 'Eine Zeile je Betrag: Bezeichnung = Zeilen' })
add('texts', 'Haushaltssatzung', 'choice', { 'statuteForm.signatures': 'Wer unterschreibt' }, { need: true, choices: { mayor: 'Bürgermeisterin oder Bürgermeister', 'treasurer,mayor': 'Kämmerei und Bürgermeisterin oder Bürgermeister' } })
export const articleNames = { loans: 'Kredite', commitments: 'Verpflichtungsermächtigungen', equity: 'Eigenkapital', equityState: 'Stand des Eigenkapitals', liquidity: 'Liquiditätskredite', rates: 'Steuersätze', concept: 'Haushaltskonzept', text: 'Weitere Festsetzung' } as const
text('Haushaltssatzung', { articleOrder: 'Paragrafen nach § 1 in ihrer Reihenfolge' }, { need: true, hint: `Mit Komma getrennt: ${Object.values(articleNames).join(', ')}` })
for (const [kind, name] of Object.entries(articleNames)) text('Haushaltssatzung', { [`article.${kind}.what`]: `${name}: Satz bis zum Betrag`, ...(kind === 'text' ? {} : { [`article.${kind}.none`]: `${name}: Satz, wenn es keine gibt` }) })
add('texts', 'Haushalt', 'number', { 'budget.years': 'Jahre der mittelfristigen Planung' }, { need: true })
add('texts', 'Haushalt', 'number', { 'budget.cutPercent': 'Globaler Minderaufwand, höchstens Prozent der ordentlichen Aufwendungen' }, { law: true, hint: 'Leer, wenn das Land ihn nicht kennt' })
add('texts', 'Haushalt', 'cents', { 'budget.materiality': 'Ab diesem Betrag stimmt die Vertretung über- und außerplanmäßigen Ausgaben zu' }, { law: true, hint: 'Leer, wenn die Vertretung den Betrag selbst festlegt' })
add('texts', 'Mahnung', 'choice', { 'fee.kind': 'Mahngebühr' }, { law: true, choices: { own: 'Setzt die Gemeinde fest', table: 'Stufen', share: 'Grundbetrag und Anteil' } })
add('texts', 'Mahnung', 'cents', { 'fee.min': 'Rahmen: mindestens', 'fee.maxOwn': 'Rahmen: höchstens' }, { law: true, hint: 'Wenn die Gemeinde die Gebühr festsetzt' })
add('texts', 'Mahnung', 'steps', { 'fee.steps': 'Stufen' }, { law: true, hint: 'Zum Beispiel 50 = 5; 500 = 10; darüber = 20 (Forderung in Euro bis einschließlich = Gebühr)' })
add('texts', 'Mahnung', 'cents', { 'fee.upTo': 'Grundbetrag gilt bis zu einer Forderung von', 'fee.fee': 'Grundbetrag', 'fee.step': 'Forderung vorher abrunden auf volle', 'fee.max': 'Höchstbetrag', 'fee.withPenalty': 'Höchstbetrag neben Säumniszuschlägen' }, { law: true, hint: 'Bei Grundbetrag und Anteil' })
add('texts', 'Mahnung', 'number', { 'fee.percent': 'Prozent vom Mehrbetrag' }, { law: true })
add('texts', 'Mahnung', 'choice', { 'fee.round': 'Runden' }, { law: true, choices: { cent: 'Auf den Cent', down: 'Auf volle Euro abrunden', up: 'Auf volle Euro aufrunden' } })
add('texts', 'Mahnung', 'number', { 'dunning.deadlineDays': 'Tage zum Zahlen nach der Mahnung' }, { law: true })
add('texts', 'Mahnung', 'cents', { 'dunning.small': 'Kleinere Forderungen werden nicht gemahnt' }, { law: true })
text('Mahnung', { 'dunning.law': 'Vorschrift zur Mahnung' }, { law: true })
add('texts', 'Stundung', 'choice', { 'deferral.kind': 'Zinsen auf gestundete örtliche Abgaben' }, { law: true, choices: { ao: 'Wie in der Abgabenordnung', above: 'Prozentpunkte über dem Basiszinssatz' } })
add('texts', 'Stundung', 'number', { 'deferral.aboveBase': 'Prozentpunkte über dem Basiszinssatz' }, { law: true })
text('Stundung', { 'deferral.law': 'Vorschrift zu den Zinsen' }, { law: true })
add('texts', 'Gebühren', 'number', { 'feePeriod.years': 'Längster Zeitraum einer Kalkulation in Jahren' }, { law: true })
text('Gebühren', { 'feePeriod.back': 'Wann ein Überschuss zurückgeht' }, { law: true, hint: 'Zum Beispiel: innerhalb der folgenden drei Jahre' })
add('texts', 'Gebühren', 'choice', { 'feePeriod.shortfall': 'Eine Unterdeckung' }, { law: true, choices: { sollen: 'soll ausgeglichen werden', können: 'kann ausgeglichen werden' } })
text('Bescheide', { 'remedy.text': 'Rechtsbehelfsbelehrung', 'remedy.law': 'Vorschrift zum Rechtsbehelf' }, { law: true, hint: 'Ohne Belehrung lassen sich keine Bescheide freigeben' })
text('Bescheide', {
  'noticeLaws.grundsteuer': 'Grundsteuer', 'noticeLaws.gewerbesteuer': 'Gewerbesteuer', 'noticeLaws.hundesteuer': 'Hundesteuer', 'noticeLaws.wasser': 'Wasser', 'noticeLaws.abwasser': 'Abwasser', 'noticeLaws.abfall': 'Abfall', 'noticeLaws.strassenreinigung': 'Straßenreinigung', 'noticeLaws.zinsen': 'Zinsen',
}, { law: true, hint: 'Rechtsgrundlage auf dem Bescheid' })

export const frameFields: readonly Field[] = fields
export const fieldOf = new Map(fields.map((f) => [f.key, f]))
export const vatKeys = fields.filter((f) => f.path[0] === 'vat').map((f) => f.path[1] as keyof VatAccounts)

const parts = (value: string, by: RegExp) => value.split(by).map((s) => s.trim()).filter(Boolean)
const cents = (value: string): number => Math.round(Number(value.replace(/[€\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) * 100)
const euros = (n: number) => (n % 100 ? (n / 100).toFixed(2).replace('.', ',') : String(n / 100))

/** What a line says, or null when it is empty. Throws a sentence when it cannot be read. */
export function readField(field: Field, typed: string): unknown {
  const value = typed.trim()
  if (!value) return null
  const wrong = () => new Error(`${field.group}, ${field.label}: „${value.slice(0, 60)}“ ist nicht lesbar.`)
  const pairs = (text: string) => parts(text, /[;\n]/).map((p): [string, string] => {
    const [left, right] = p.split('=').map((s) => s.trim())
    if (!left || !right) throw wrong()
    return [left, right]
  })
  const settling = (text: string) => {
    const [reserves, loss] = text.split('>').map((s) => s.trim())
    if (!reserves || !loss) throw wrong()
    return [parts(reserves, /[,;]/), loss]
  }
  switch (field.type) {
    case 'starts': case 'rows': case 'positions': return parts(value, /[,;\n]/)
    case 'pairs': return Object.fromEntries(pairs(value).map(([k, v]) => [k, field.key === 'flows' ? (v.includes('/') ? v.split('/').map((s) => s.trim()) : [v, v]) : v]))
    case 'triples': return Object.fromEntries(pairs(value).map(([k, v]) => {
      const [depreciation, disposalIncome, retirement] = v.split('/').map((s) => s.trim())
      if (!depreciation || !disposalIncome || !retirement) throw wrong()
      return [k, { depreciation, disposalIncome, retirement }]
    }))
    case 'lines': return parts(value, /\n/).map((line) => {
      const at = line.lastIndexOf('=')
      if (at < 1) throw wrong()
      return [line.slice(0, at).trim(), parts(line.slice(at + 1), /[,;]/)]
    })
    case 'settling': {
      if (field.key !== 'resultRule.total') return settling(value)
      const from = /^(20\d\d)\s*:/.exec(value)
      if (!from) throw wrong()
      return { from: Number(from[1]), accounts: settling(value.slice(from[0].length)) }
    }
    case 'steps': {
      const steps = pairs(value).map(([upTo, fee]) => {
        const step = { upTo: /^(darüber|sonst|mehr)$/i.test(upTo) ? null : cents(upTo), fee: cents(fee) }
        if (Number.isNaN(step.upTo ?? 0) || Number.isNaN(step.fee)) throw wrong()
        return step
      }).sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity) || 0)
      if (steps.at(-1)!.upTo !== null) throw new Error(`${field.group}, ${field.label}: Die letzte Stufe fehlt. Schreiben Sie dazu, was für höhere Forderungen gilt, zum Beispiel „darüber = 20“.`)
      const twice = steps.find((s, i) => i > 0 && s.upTo === steps[i - 1]!.upTo)
      if (twice) throw new Error(`${field.group}, ${field.label}: Die Stufe „${twice.upTo === null ? 'darüber' : euros(twice.upTo)}“ steht zweimal da.`)
      return steps
    }
    case 'list': return parts(value, /\n/).map((line) => line.split('|').map((s) => s.trim()))
    case 'number': case 'cents': {
      const n = field.type === 'cents' ? cents(value) : cents(value) / 100
      if (Number.isNaN(n) || n < 0) throw wrong()
      return n
    }
    case 'choice': {
      const found = Object.entries(field.choices!).find(([k, label]) => k === value || label.toLowerCase() === value.toLowerCase())
      if (!found) throw new Error(`${field.group}, ${field.label}: Möglich sind ${Object.values(field.choices!).join(' oder ')}.`)
      return found[0]
    }
    case 'date': {
      const day = isDate(value) ? value : value.split('.').reverse().join('-')
      if (!isDate(day)) throw wrong()
      return day
    }
    default: return value
  }
}
/** The line for a value; the way back of `readField`. */
export function writeField(field: Field, value: unknown): string {
  if (value === null || value === undefined) return ''
  const settling = ([reserves, loss]: [string[], string]) => `${reserves.join(', ')} > ${loss}`
  switch (field.type) {
    case 'starts': case 'rows': case 'positions': return (value as string[]).join(', ')
    case 'pairs': return Object.entries(value as Record<string, string | string[]>).map(([k, v]) => `${k} = ${Array.isArray(v) ? v.join(' / ') : v}`).join('; ')
    case 'triples': return Object.entries(value as Record<string, Record<string, string>>).map(([k, v]) => `${k} = ${v.depreciation} / ${v.disposalIncome} / ${v.retirement}`).join('; ')
    case 'lines': return (value as [string, string[]][]).map(([label, rows]) => `${label} = ${rows.join(', ')}`).join('\n')
    case 'settling': return field.key === 'resultRule.total' ? `${(value as { from: number }).from}: ${settling((value as { accounts: [string[], string] }).accounts)}` : settling(value as [string[], string])
    case 'steps': return (value as { upTo: number | null; fee: number }[]).map((s) => `${s.upTo === null ? 'darüber' : euros(s.upTo)} = ${euros(s.fee)}`).join('; ')
    case 'list': return (value as string[][]).map((row) => row.join(' | ')).join('\n')
    case 'number': return String(value).replace('.', ',')
    case 'cents': return euros(value as number)
    case 'choice': return field.choices![value as string] ?? ''
    case 'date': return formatDate(value as string)
    default: return String(value)
  }
}
