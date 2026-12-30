import type { ChartName } from '../ledger/types.ts'

/** What nearly every business pays; used only until the firm's own bookings say more. */
interface Hint {
  words: RegExp
  accounts: Record<ChartName, string>
  /** Input tax 19 % when the client may deduct it. */
  taxed?: boolean
  incoming?: boolean
  label: string
  confidence: number
}

export const hints: Hint[] = [
  { words: /kontof(ü|ue)hrung|entgeltabschluss|bankentgelt|abschluss entgelt|kontoabschluss/i, accounts: { skr03: '4970', skr04: '6855' }, label: 'Bankgebühr', confidence: 0.9 },
  { words: /sollzins|zinsabschluss|kontokorrentzins/i, accounts: { skr03: '2110', skr04: '7310' }, label: 'Zinsen', confidence: 0.8 },
  { words: /habenzins|zinsgutschrift/i, accounts: { skr03: '2650', skr04: '7100' }, incoming: true, label: 'Zinsertrag', confidence: 0.8 },
  { words: /(finanzamt|finanzkasse|steuer).*(\bust\b|umsatzst|umsatzsteuer)|\bust-?va\b/i, accounts: { skr03: '1780', skr04: '3820' }, label: 'Umsatzsteuer-Vorauszahlung', confidence: 0.8 },
  { words: /(finanzamt|finanzkasse|steuer).*(lohnst|lohnsteuer|\blst\b)/i, accounts: { skr03: '1741', skr04: '3730' }, label: 'Lohnsteuer', confidence: 0.8 },
  { words: /gewerbesteuer/i, accounts: { skr03: '4320', skr04: '7610' }, label: 'Gewerbesteuer', confidence: 0.75 },
  { words: /\b(aok|barmer|dak|techniker krankenkasse|ikk|bkk|knappschaft|minijob-?zentrale|kkh|hek)\b/i, accounts: { skr03: '1742', skr04: '3740' }, label: 'Krankenkasse', confidence: 0.8 },
  { words: /berufsgenossenschaft|\bbg ?(bau|etem|n|holz|handel|rci|verkehr)\b|\bbghm\b|unfallkasse/i, accounts: { skr03: '4138', skr04: '6120' }, label: 'Berufsgenossenschaft', confidence: 0.8 },
  { words: /telekom|vodafone|telefonica|o2 online|1&1|1und1/i, accounts: { skr03: '4920', skr04: '6805' }, taxed: true, label: 'Telefon', confidence: 0.75 },
  { words: /\b(aral|shell|esso|jet tankstelle|total ?energies|tankstelle|agip|avia)\b/i, accounts: { skr03: '4530', skr04: '6530' }, taxed: true, label: 'Kraftstoff', confidence: 0.75 },
  { words: /versicherung|allianz|\bhuk\b|\bergo\b|\baxa\b|\bvhv\b/i, accounts: { skr03: '4360', skr04: '6400' }, label: 'Versicherung', confidence: 0.65 },
  { words: /rundfunk|beitragsservice|\bihk\b|handwerkskammer|innung/i, accounts: { skr03: '4380', skr04: '6420' }, label: 'Beitrag', confidence: 0.75 },
  { words: /\bmiete\b|\bpacht\b/i, accounts: { skr03: '4210', skr04: '6310' }, label: 'Miete', confidence: 0.6 },
]
