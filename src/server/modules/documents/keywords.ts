import type { ChartName } from '../../../core/ledger/types.ts'

/** First guess for a new supplier. Always marked for checking, never booked on its own. */
const rules: [words: RegExp, skr03: string, skr04: string][] = [
  [/bewirtung|restaurant|gasthaus|gaststätte|speisen und getränke|verzehr/i, '4650', '6640'],
  [/\b(strom|stromlieferung|gas|erdgas|wasser|abwasser|stadtwerke|energieversorg\w*|kwh)\b/i, '4240', '6325'],
  [/heizöl|fernwärme|pellets|heizung/i, '4230', '6320'],
  [/diesel|superbenzin|kraftstoff|tankstelle|adblue|ladestrom|e10\b/i, '4530', '6530'],
  [/leasing\s?rate|fahrzeugleasing|kfz-?leasing/i, '4570', '6560'],
  [/bremsen|ölwechsel|hauptuntersuchung|\btüv\b|reifen|inspektion|kfz-|autohaus|werkstattleistung/i, '4540', '6540'],
  [/telefon|mobilfunk|festnetz|telekom/i, '4920', '6805'],
  [/internet|dsl|glasfaser|breitband/i, '4925', '6810'],
  [/miete|kaltmiete|nebenkosten|büroraum|coworking/i, '4210', '6310'],
  [/gebäudereinigung|unterhaltsreinigung|glasreinigung|reinigungs/i, '4250', '6330'],
  [/versicherung|police|haftpflicht/i, '4360', '6400'],
  [/mitgliedsbeitrag|kammerbeitrag|\bihk\b|handwerkskammer|berufsgenossenschaft|innung/i, '4380', '6420'],
  [/anzeige|werbung|advertis(ing|ement)|google ads|flyer|plakat|marketing|messestand|website/i, '4600', '6600'],
  [/hotel|übernachtung|logis/i, '4666', '6660'],
  [/bahn(ticket|fahrt)?|flug|fahrkarte|taxi|mietwagen|parken|parkhaus/i, '4663', '6663'],
  [/verpackung|karton(age|s)?|versandtasche/i, '4710', '6710'],
  [/fracht|spedition|kurier|paketversand|transportkosten|\bfreight\b|\bcourier\b/i, '4730', '6740'],
  [/porto|briefmarken|deutsche post/i, '4910', '6800'],
  [/toner|druckerpapier|kopierpapier|büromaterial|bürobedarf|ordner|schreibwaren/i, '4930', '6815'],
  [/fachbuch|zeitschrift|abonnement|fachliteratur|buchhandlung/i, '4940', '6820'],
  [/seminar|schulung|fortbildung|weiterbildung|teilnahmegebühr/i, '4945', '6821'],
  [/rechtsanwalt|rechtsberatung|notar|anwaltliche|kanzlei/i, '4950', '6825'],
  [/buchführung|lohnabrechnung|finanzbuchhaltung/i, '4955', '6830'],
  [/jahresabschluss|steuererklärung|steuerberatung/i, '4957', '6827'],
  [/(soft|hard)ware-?wartung|\bedv\b|\bit-service/i, '4806', '6495'],
  [/software|lizenz|licen[cs]e|saas|cloud|hosting|domain|subscription|abo\b/i, '4964', '6837'],
  [/support|servicepauschale/i, '4806', '6495'],
  [/reparatur|wartung|instand(setzung|haltung)|ersatzteil|spare part|\brepair/i, '4805', '6470'],
  [/entsorgung|container|abfall|müll/i, '4969', '6859'],
  [/werkzeug|bohrer|schrauber|kleingerät|\btools?\b|router bit|drill bit/i, '4985', '6845'],
  [/kontoführung|transaktionsentgelt|kartengebühr|disagio/i, '4970', '6855'],
  [/subunternehmer|fremdleistung|werkvertrag|montageleistung/i, '3100', '5900'],
  [/laptop|notebook|monitor|drucker|schreibtisch|bürostuhl/i, '0420', '0650'],
]

export function guessAccount(chart: ChartName, text: string): { account: string; word: string } | null {
  for (const [pattern, skr03, skr04] of rules) {
    const hit = pattern.exec(text)
    if (hit) return { account: chart === 'skr03' ? skr03 : skr04, word: hit[0].trim() }
  }
  return null
}

/** Every account the rules know. */
export const accountsFor = (chart: ChartName): string[] => [...new Set(rules.map(([, skr03, skr04]) => (chart === 'skr03' ? skr03 : skr04)))]

/** Standard accounts whose tax is built in, per case. */
export const goods: Record<ChartName, Record<string, string>> = {
  skr03: { VST19: '3400', VST7: '3300', IGE19: '3425', IGE7: '3420', RC13B19: '3125', none: '3200' },
  skr04: { VST19: '5400', VST7: '5300', IGE19: '5425', IGE7: '5420', RC13B19: '5925', none: '5200' },
}
export const sales: Record<ChartName, Record<string, string>> = {
  skr03: { UST19: '8400', UST7: '8300', EUL: '8125', EUS: '8336', DRITT: '8120', RC13BAUS: '8337', SF: '8100', NSTB: '8338', KU: '8195' },
  skr04: { UST19: '4400', UST7: '4300', EUL: '4125', EUS: '4336', DRITT: '4120', RC13BAUS: '4337', SF: '4100', NSTB: '4338', KU: '4185' },
}
