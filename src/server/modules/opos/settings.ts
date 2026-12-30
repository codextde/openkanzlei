export interface DunningLevel {
  title: string
  /** {frist} and {summe} are filled in. */
  text: string
  /** Level 1: days after the due date. Above: days after the letter before. */
  days: number
  /** Days the customer gets to pay. */
  payWithin: number
  /** For all letters so far together, not per letter. */
  fee: number
  interest: boolean
}
export interface OposSettings {
  /** Days to pay when neither invoice nor partner say otherwise. */
  termDays: number
  levels: [DunningLevel, DunningLevel, DunningLevel]
  /** law: 30 days after the due date or with the first reminder (§ 286 BGB). due: from the due date, when it was agreed. */
  interestFrom: 'law' | 'due'
  /** From this level on the flat fee of § 288 Abs. 5 BGB is claimed, 0 = never. */
  flatFeeLevel: number
  /** No letter below this sum. */
  minAmount: number
  /** General allowance on receivables without a single one, in percent. */
  generalPercent: number
}

export const defaults: OposSettings = {
  termDays: 14,
  interestFrom: 'law',
  flatFeeLevel: 0,
  minAmount: 500,
  generalPercent: 1,
  levels: [
    { title: 'Zahlungserinnerung', days: 7, payWithin: 10, fee: 0, interest: false, text: 'Guten Tag,\n\nsicher ist es Ihnen im Alltag entgangen: Die folgenden Rechnungen sind noch offen. Bitte überweisen Sie {summe} bis zum {frist}. Falls sich Ihre Zahlung mit diesem Schreiben überschnitten hat, ist es für Sie erledigt.' },
    { title: 'Mahnung', days: 14, payWithin: 10, fee: 250, interest: true, text: 'Guten Tag,\n\nauf unsere Zahlungserinnerung ist bisher kein Geld bei uns eingegangen. Bitte überweisen Sie {summe} bis zum {frist}.' },
    { title: 'Letzte Mahnung', days: 14, payWithin: 7, fee: 500, interest: true, text: 'Guten Tag,\n\ntrotz unserer Mahnungen sind die folgenden Rechnungen nicht bezahlt. Bitte überweisen Sie {summe} bis zum {frist}. Danach übergeben wir die Forderung ohne weitere Ankündigung einem Rechtsanwalt oder Inkassounternehmen. Die Kosten dafür tragen Sie.' },
  ],
}
