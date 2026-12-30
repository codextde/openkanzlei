import { formatDate, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro } from '../money.ts'

export interface LetterFacts {
  matter: string
  title: string
  client: string
  opponent: string
  court: string | null
  courtRef: string | null
  value: Cents | null
  insurerNumber: string | null
  /** Last calculation in the file; without VAT for a client who deducts it, insurers pay only what the client bears. */
  fees: Cents | null
  deducts: boolean
  claim: Cents | null
  due: IsoDate
}
const about = (f: LetterFacts) => `${f.client} gegen ${f.opponent || 'die Gegenseite'}, ${f.title}`
const netOnly = (f: LetterFacts) => (f.deducts ? ' Unsere Mandantschaft zieht die Umsatzsteuer als Vorsteuer ab; sie ist deshalb nicht enthalten.' : '')
const policy = (f: LetterFacts) => (f.insurerNumber ? `zur Versicherungs- oder Schadennummer ${f.insurerNumber}` : 'zu dem bei Ihnen bestehenden Vertrag')

/** First drafts; every letter is read and changed before it goes out. */
export const letterDrafts: Record<string, { label: string; to: 'insurer' | 'opponent' | 'client'; subject: (f: LetterFacts) => string; body: (f: LetterFacts) => string }> = {
  cover: {
    label: 'Rechtsschutz: Deckungszusage erbitten', to: 'insurer', subject: (f) => `Deckungsanfrage: ${about(f)}`,
    body: (f) => `Sehr geehrte Damen und Herren,\n\nwir vertreten ${f.client} in der oben genannten Sache und bitten ${policy(f)} um Deckungszusage.\n\nDer Sachverhalt ergibt sich aus den beigefügten Unterlagen.${f.value ? ` Den Gegenstandswert setzen wir vorläufig mit ${formatEuro(f.value)} an.` : ''}\n\nBitte bestätigen Sie die Deckung für die außergerichtliche Tätigkeit${f.court ? ' und das Verfahren in erster Instanz' : ''} und nennen Sie uns die Selbstbeteiligung.`,
  },
  advance: {
    label: 'Rechtsschutz: Vorschuss anfordern', to: 'insurer', subject: (f) => `Vorschuss: ${about(f)}`,
    body: (f) => `Sehr geehrte Damen und Herren,\n\nvielen Dank für die Deckungszusage. Nach § 9 RVG bitten wir um einen Vorschuss${f.fees ? ` von ${formatEuro(f.fees)}` : ''}. Die Berechnung liegt bei.${f.fees ? netOnly(f) : ''}\n\nBitte überweisen Sie den Betrag bis zum ${formatDate(f.due)} auf unser unten genanntes Konto und geben Sie das Zeichen ${f.matter} an.`,
  },
  bill: {
    label: 'Rechtsschutz: Abrechnung', to: 'insurer', subject: (f) => `Abrechnung: ${about(f)}`,
    body: (f) => `Sehr geehrte Damen und Herren,\n\ndie Angelegenheit ist beendet. Unsere Rechnung auf den Namen des Versicherungsnehmers liegt bei.${f.fees ? ` Die Vergütung beträgt ${formatEuro(f.fees)}.${netOnly(f)}` : ''} Gezahlte Vorschüsse sind in der Rechnung abgezogen.\n\nBitte gleichen Sie den offenen Betrag bis zum ${formatDate(f.due)} aus. Kosten, die die Gegenseite erstattet, rechnen wir mit Ihnen ab.`,
  },
  demand: {
    label: 'Zahlungsaufforderung an die Gegenseite', to: 'opponent', subject: (f) => `Zahlungsaufforderung: ${about(f)}`,
    body: (f) => `Sehr geehrte Damen und Herren,\n\nwir vertreten ${f.client}. Eine Vollmacht wird versichert.\n\nSie schulden unserer Mandantschaft ${f.claim ? formatEuro(f.claim) : 'den in der Anlage aufgeführten Betrag'}. Die Zusammensetzung entnehmen Sie der beigefügten Forderungsaufstellung.\n\nWir fordern Sie auf, den Betrag bis zum ${formatDate(f.due)} auf unser unten genanntes Konto zu zahlen. Geht bis dahin nichts ein, raten wir unserer Mandantschaft, die Forderung gerichtlich geltend zu machen. Dadurch entstehen Ihnen weitere Kosten.`,
  },
  info: { label: 'Nachricht an den Mandanten', to: 'client', subject: (f) => about(f), body: () => 'Sehr geehrte Damen und Herren,\n\nin der oben genannten Sache geben wir Ihnen den folgenden Stand.' },
}
export const letterKinds = Object.keys(letterDrafts)
