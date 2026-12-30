import { addMonths, type IsoDate } from '../dates.ts'

/** Day after which the data of an applicant go. With consent they stay for later openings. */
export function applicantUntil(decided: IsoDate, months: number, consent: IsoDate | null): IsoDate {
  const until = addMonths(decided, months)
  return consent && consent > until ? consent : until
}

/** Reasons of § 1 AGG and words that point to them. A hint only: it knows words, not meaning. */
const reasons: [reason: string, words: RegExp][] = [
  ['Alter', /zu (?:alt|jung)|junge[nrsm]? team|(?:älter|jünger)(?:e[nrsm]?)?|(?:hohe[nsrm]?|fortgeschrittene[nsrm]?|ihre[ms]?) alters?|rentenalter|digital native/u],
  ['Geschlecht', /schwanger\p{L}*|kinderwunsch\p{L}*|familienplanung|elternzeit|mutterschutz|(?:eine|einen) (?:frau|mann) (?:suchen|bevorzugen|brauchen)|männerdomäne|frauenberuf/u],
  ['Herkunft', /muttersprach\p{L}*|akzent\p{L}*|herkunft|ausländ\p{L}*|nationalität|staatsangehörigkeit|migration\p{L}*|hautfarbe/u],
  ['Religion', /kopftuch\p{L}*|religi\p{L}*|konfession\p{L}*|weltanschauung/u],
  ['Behinderung', /\p{L}*behinder\p{L}*|krankheit\p{L}*|gesundheitlich\p{L}*|chronisch\p{L}*/u],
  ['Sexuelle Identität', /homosexu\p{L}*|schwul\p{L}*|lesbisch\p{L}*|transgender|transsexu\p{L}*/u],
]
export const riskyWords = (text: string): { reason: string; word: string }[] =>
  reasons.flatMap(([reason, words]) => {
    const hit = new RegExp(`(?<!\\p{L})(?:${words.source})(?!\\p{L})`, 'iu').exec(text)
    return hit ? [{ reason, word: hit[0] }] : []
  })
