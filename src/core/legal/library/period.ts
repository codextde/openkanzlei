import { endOfMonth, isDate, type IsoDate, makeDate, pad } from '../../dates.ts'

export interface Period {
  /** The day whose law counts: the last one of a year or a month. */
  day: IsoDate
  /** As it stands in the text. */
  label: string
}

/** "§ 17 UStG 2024", "VZ 2024", "Stand 1.7.2023", "03/2024": the time a question is about. The date of a judgement ("v. 12.2.2026") is none. */
export function findPeriod(text: string): Period | null {
  for (const m of text.matchAll(/(?<!\d)(\d{1,2})\.\s?(\d{1,2})\.\s?((?:19|20)\d{2})(?!\d)/g)) {
    const before = text.slice(Math.max(0, m.index - 30), m.index)
    const iso = makeDate(Number(m[3]), Number(m[2]), Number(m[1]))
    if (isDate(iso) && (/(?:Stand|Fassung|i\.\s?d\.\s?F\.?)(?:\s+(?:vom|v\.))?\s*$/i.test(before) || !/(?:^|\s)(?:vom|v\.)\s*$/i.test(before))) return { day: iso, label: m[0] }
  }
  const rest = text.replace(/\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4}/g, ' ')
  const month = /(?<![\d/])(0?[1-9]|1[0-2])\/(20\d{2})(?!\d)/.exec(rest)
  if (month) return { day: endOfMonth(`${month[2]}-${pad(Number(month[1]))}-01`), label: month[0] }
  // After the short name of a law or a word that speaks of time: "Rechnung 2024" is a question about a word.
  const year = /(?:(?:^|\s)(?:VZ|EZ|Veranlagungszeitraum|Steuerjahr|Wirtschaftsjahr|Jahr|für|in|ab|seit|Stand|Fassung|i\.\s?d\.\s?F\.?)\s+|(?<!\p{L})\p{L}*[A-ZÄÖÜ]\s+|\()((?:19|20)\d{2})(?![\d./-])/u.exec(rest)
  return year ? { day: `${year[1]}-12-31`, label: year[1]! } : null
}
