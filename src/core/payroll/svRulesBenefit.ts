import { addDays, addMonths } from '../dates.ts'
import { isCompanyNumber } from './checks.ts'
import type { FieldValues, Say } from './recordFormat.ts'
import { pairRules } from './svRulesPairs.ts'
import { block, day, num, numberRules, personRules, plainText, type RuleCase, text } from './svRules.ts'

/** Blocks of the DSLW in the order of its flags, and which each reason needs (J), may have (m) or must not have (N): Anlage 3 of the description. */
const flags = ['mm-name', 'mm-anschrift', 'mm-allgemein', 'mm-entgelt', 'mm-zeitkg', 'mm-eelende', 'mm-fehlzeit', 'mm-freistell', 'mm-unfall', 'mm-entmu', 'mm-voer', 'mm-hoeent', 'mm-beiein', 'mm-ueglta', 'mm-entsee', 'mm-trakug', 'mm-ansprech', 'mm-id', 'mm-sd'] as const
export const benefitBlocks: Record<string, string> = {
  '01': 'JmJJmNmNNNNNNNmmJmN', '02': 'JmNNNNNJNNNNNNNNJmN', '03': 'JmNmmNmNNJNNNNmmJmN', '04': 'JmJJmNmNNNNNNNmmJmN',
  '11': 'JmJJmNmNNNmNNJmmJmN', '12': 'JmJJmNmNNNmNNJmmJmN', '21': 'JmJJmNmNJNNNNNmmJmN', '22': 'JmJJmNmNJNNNNJmmJmN', '23': 'JmNNNNNJJNNNNNNNJmN',
  '31': 'JmJJmNmNNNNNNJmmJmN', '41': 'JmNNNNNNNNJNNNNNJmN', '42': 'JmNNNJNNmNNNNNNNJmN', '51': 'JmNNNNNNmNNNJNNNJJN', '73': 'JmNNNNNJmNNNNNNNJJN', '99': 'JmNNNNNNmNNNNNNNJmN', '88': 'NNNNNNNNNNNNNNNNNNJ',
}
/** Error numbers for a block that must stand or must not stand. */
const codes: Record<string, [must: string, not: string]> = {
  'mm-name': ['DSLW215', 'DSLW214'], 'mm-anschrift': ['DSLW228', 'DSLW229'], 'mm-allgemein': ['DSLW232', 'DSLW233'], 'mm-entgelt': ['DSLW242', 'DSLW243'], 'mm-zeitkg': ['DSLW256', 'DSLW252'], 'mm-eelende': ['DSLW264', 'DSLW262'],
  'mm-fehlzeit': ['', 'DSLW272'], 'mm-freistell': ['DSLW282', 'DSLW283'], 'mm-unfall': ['DSLW294', 'DSLW292'], 'mm-entmu': ['DSLW302', 'DSLW303'], 'mm-voer': ['DSLW322', 'DSLW323'], 'mm-hoeent': ['DSLW332', 'DSLW333'], 'mm-beiein': ['DSLW342', 'DSLW343'],
  'mm-ueglta': ['DSLW352', 'DSLW353'], 'mm-entsee': ['', 'DSLW362'], 'mm-trakug': ['', 'DSLW372'], 'mm-ansprech': ['DSLW384', 'DSLW381'], 'mm-id': ['DSLW396', 'DSLW398'], 'mm-sd': ['DSLW406', 'DSLW408'],
}
export const pensionOffice = '66667777'
export const accidentOffice = '22672327'
export const farmOffice = '47056789'
export const jobOffice = '76641777'

/** A later period lies before the earlier one and needs its end. */
function spans(b: FieldValues, say: Say, pairs: [from: string, to: string, needs: string, order: string][]) {
  for (const [from, to, needs, order] of pairs) {
    const [a, z] = [day(b, from), day(b, to)]
    if (a && !z) say(to.toUpperCase(), needs, 'fehlt')
    if (a && z && z < a) say(to.toUpperCase(), order, 'liegt vor dem Beginn')
  }
}
function generalRules(b: FieldValues, say: Say) {
  if (!day(b, 'datum-ab')) say('DATUM-AB', 'DBAL021', 'fehlt')
  if (!day(b, 'datum-egzbis')) say('DATUM-EGZBIS', 'DBAL040', 'fehlt')
  const [given, end, reason] = [day(b, 'ende-bv-am'), day(b, 'ende-bv-zum'), num(b, 'grundbeend')]
  if ([1, 2, 4, 5, 6].includes(reason) && !given) say('ENDE-BV-AM', 'DBAL071', 'fehlt zu diesem Grund')
  if (given && end && given > end) say('ENDE-BV-AM', 'DBAL072', 'liegt nach dem Ende')
  if (given && !end) say('ENDE-BV-ZUM', 'DBAL082', 'fehlt')
  if (given && !reason) say('GRUNDBEEND', 'DBAL092', 'fehlt')
  const short = num(b, 'mm-kug')
  if ((short === 1 || short === 2) && !day(b, 'kug-beginn')) say('KUG-BEGINN', 'DBAL131', 'fehlt bei Kurzarbeit')
  if (day(b, 'lag-beginn-2') && day(b, 'lag-beginn-2')! <= (day(b, 'lag-ende-1') ?? '')) say('LAG-BEGINN-2', 'DBAL181', 'muss nach dem ersten Zeitraum liegen')
  spans(b, say, [['kug-beginn', 'kug-ende', 'DBAL142', 'DBAL143'], ['lag-beginn-1', 'lag-ende-1', 'DBAL172', 'DBAL173'], ['lag-beginn-2', 'lag-ende-2', 'DBAL192', 'DBAL193']])
}
/** Both days lie in the same month, or the second in the one after. */
const near = (a: string, z: string) => z.slice(0, 7) === a.slice(0, 7) || z.slice(0, 7) === addMonths(`${a.slice(0, 7)}-01`, 1).slice(0, 7)
/** Pay that goes on beside the benefit: until a day not too far away, or without an end. */
function ongoingRules(b: FieldValues, amount: string, today: string, codes: { none: string; needed: string; day: string; far: string }, say: Say) {
  const raw = text(b, 'datum-ae-bis')
  const until = day(b, 'datum-ae-bis')
  if (!num(b, amount) !== !num(b, 'datum-ae-bis')) say('DATUM-AE-BIS', num(b, amount) ? codes.needed : codes.none, num(b, amount) ? 'fehlt' : 'muss leer bleiben')
  if (!until && !/^(0{8}|9{8})$/.test(raw)) say('DATUM-AE-BIS', codes.day, 'ist kein Datum')
  if (until && (until > addMonths(today, 60) || until < addMonths(today, -60))) say('DATUM-AE-BIS', codes.far, 'liegt mehr als 60 Monate entfernt')
}
function payRules(b: FieldValues, short: number, today: string, say: Say) {
  const kind = text(b, 'entgart')
  const ongoing = num(b, 'waehreel-brutto')
  if (ongoing && ongoing < 50) say('WAEHREEL-BRUTTO', 'DBAE042', 'ist kleiner als 0,50 EUR')
  ongoingRules(b, 'waehreel-brutto', today, { none: 'DBAE047', needed: 'DBAE048', day: 'DBAE045', far: 'DBAE046' }, say)
  const [a, z] = [day(b, 'eaz-beginn-1'), day(b, 'eaz-ende-1')]
  if (a && z && z < a) say('EAZ-ENDE-1', 'DBAE061', 'liegt vor dem Beginn')
  if (a && z && !near(a, z)) say('EAZ-ENDE-1', 'DBAE062', 'liegt nicht im selben oder folgenden Monat')
  if (num(b, 'netto-1') > num(b, 'brutto-1')) say('NETTO-1', 'DBAE081', 'ist größer als das Brutto')
  for (const [field, needed, none] of [['brutto-1', 'DBAE071', 'DBAE072'], ['netto-1', 'DBAE082', 'DBAE083']] as const) {
    if ((short === 1 || short === 2) && !num(b, field)) say(field.toUpperCase(), needed, 'fehlt bei Kurzarbeit')
    if (short === 3 && num(b, field)) say(field.toUpperCase(), none, 'muss bei Transferkurzarbeitergeld 0 sein')
  }
  if ((kind === '1' || kind === '3') && num(b, 'bruttoae')) say('BRUTTOAE', 'DBAE111', 'gibt es nur beim festen Monatsentgelt')
  if (kind === '2' && num(b, 'brutto-2') && !num(b, 'bruttoae')) say('BRUTTOAE', 'DBAE112', 'fehlt')
  if (num(b, 'nettoae') > num(b, 'bruttoae')) say('NETTOAE', 'DBAE121', 'ist größer als das Brutto')
  if (num(b, 'bruttoae') && !num(b, 'nettoae')) say('NETTOAE', 'DBAE122', 'fehlt')
  const second = day(b, 'eaz-beginn-2')
  const third = day(b, 'eaz-beginn-3')
  if (kind === '1' && second) say('EAZ-BEGINN-2', 'DBAE131', 'muss beim Stundenlohn leer bleiben')
  spans(b, say, [['eaz-beginn-2', 'eaz-ende-2', 'DBAE142', 'DBAE143'], ['eaz-beginn-3', 'eaz-ende-3', 'DBAE182', 'DBAE183']])
  const [secondEnd, thirdEnd] = [day(b, 'eaz-ende-2'), day(b, 'eaz-ende-3')]
  if (a && secondEnd && secondEnd >= a) say('EAZ-ENDE-2', 'DBAE144', 'muss vor dem letzten Zeitraum liegen')
  if (second && thirdEnd && thirdEnd >= second) say('EAZ-ENDE-3', 'DBAE184', 'muss vor dem Zeitraum davor liegen')
  if (second && secondEnd && !near(second, secondEnd)) say('EAZ-ENDE-2', 'DBAE145', 'liegt nicht im selben oder folgenden Monat')
  if (third && thirdEnd && !near(third, thirdEnd)) say('EAZ-ENDE-3', 'DBAE185', 'liegt nicht im selben oder folgenden Monat')
  if (!secondEnd && third) say('EAZ-BEGINN-3', 'DBAE171', 'muss leer bleiben')
  for (const [n, none, above, missing] of [[2, 'DBAE151', 'DBAE161', 'DBAE162'], [3, 'DBAE191', 'DBAE201', 'DBAE202']] as const) {
    const [gross, net] = [num(b, `brutto-${n}`), num(b, `netto-${n}`)]
    if (gross && !day(b, `eaz-ende-${n}`)) say(`BRUTTO-${n}`, none, 'steht ohne Zeitraum')
    if (net > gross) say(`NETTO-${n}`, above, 'ist größer als das Brutto')
    if (gross && !net) say(`NETTO-${n}`, missing, 'fehlt')
  }
}
function timeRules(b: FieldValues, last: string | null, say: Say) {
  if (!num(b, 'anzahl-std')) say('ANZAHL-STD', 'DBZA020', 'muss größer als 0 sein')
  spans(b, say, [['azbeginn-2', 'azende-2', '', 'DBZA082'], ['azbeginn-3', 'azende-3', '', 'DBZA112']])
  if (last && day(b, 'azende-2') && day(b, 'azende-2')! >= last) say('AZENDE-2', 'DBZA083', 'muss vor dem letzten Abrechnungszeitraum liegen')
  if (day(b, 'azbeginn-2') && day(b, 'azende-3') && day(b, 'azende-3')! >= day(b, 'azbeginn-2')!) say('AZENDE-3', 'DBZA113', 'muss vor dem zweiten Zeitraum liegen')
  if (!day(b, 'azbeginn-2') !== !num(b, 'mazr-2')) say('MAZR-2', num(b, 'mazr-2') ? 'DBZA091' : 'DBZA092', num(b, 'mazr-2') ? 'steht ohne Zeitraum' : 'fehlt')
  if (!day(b, 'azbeginn-3') !== !num(b, 'mazr-3')) say('MAZR-3', num(b, 'mazr-3') ? 'DBZA121' : 'DBZA122', num(b, 'mazr-3') ? 'steht ohne Zeitraum' : 'fehlt')
}
function childRules(b: FieldValues, made: string, reason: string, say: Say) {
  if (day(b, 'freist-bis') && day(b, 'freist-vom') && day(b, 'freist-bis')! < day(b, 'freist-vom')!) say('FREIST-BIS', 'DBFR042', 'liegt vor dem Beginn')
  // The answer about the days off names the days and nothing else.
  if (reason === '73') {
    if (num(b, 'keinefreist') !== 5) say('KEINEFREIST', 'DBFR074', 'muss 5 sein')
    for (const [field, code] of [['begrzfreist', 'DBFR082'], ['bezfreist-vom', 'DBFR094'], ['bezfreist-jahr', 'DBFR112'], ['freistbrutto', 'DBFR122'], ['freistnetto', 'DBFR132'], ['freistez', 'DBFR142']] as const) if (text(b, field) && !/^0+$/.test(text(b, field))) say(field.toUpperCase(), code, 'muss leer bleiben')
    return
  }
  if (!/^[JN]$/.test(text(b, 'vae-ersttag'))) say('VAE-ERSTTAG', b['vae-ersttag'] ? 'DBFR050' : 'DBFR052', 'muss „J“ oder „N“ sein')
  const created = day(b, 'freist-vom')
  if (created && created >= made) say('FREIST-VOM', 'DBFR030', 'muss vor der Erstellung liegen')
  const claim = num(b, 'keinefreist')
  if (claim > 4) say('KEINEFREIST', claim === 5 ? 'DBFR072' : 'DBFR070', 'ist hier nicht zulässig')
  const paid = claim === 0 || claim === 4
  if (num(b, 'begrzfreist') > 50) say('BEGRZFREIST', 'DBFR080', 'ist größer als 50')
  if (paid !== num(b, 'begrzfreist') > 0) say('BEGRZFREIST', paid ? 'DBFR084' : 'DBFR082', paid ? 'fehlt' : 'muss 0 sein')
  if (paid !== Boolean(day(b, 'bezfreist-vom'))) say('BEZFREIST-VOM', paid ? 'DBFR096' : 'DBFR094', paid ? 'fehlt' : 'muss leer bleiben')
  if (day(b, 'bezfreist-bis') && day(b, 'bezfreist-vom') && day(b, 'bezfreist-bis')! < day(b, 'bezfreist-vom')!) say('BEZFREIST-BIS', 'DBFR104', 'liegt vor dem Beginn')
  for (const [field, none, needed] of [['freistbrutto', 'DBFR124', 'DBFR126'], ['freistnetto', 'DBFR134', 'DBFR136']] as const) if ((claim === 4) === num(b, field) > 0) say(field.toUpperCase(), claim === 4 ? none : needed, claim === 4 ? 'muss 0 sein' : 'fehlt')
  if (!/^[JN]$/.test(text(b, 'freistez'))) say('FREISTEZ', b.freistez ? 'DBFR140' : 'DBFR144', 'muss „J“ oder „N“ sein')
}
function accidentRules(b: FieldValues, v: FieldValues, reason: string, say: Say) {
  const official = [accidentOffice, farmOffice].includes(text(v, 'empfaengernummer'))
  if (official && !b.unfallaz) say('UNFALLAZ', 'DBUN011', 'fehlt')
  const at = day(b, 'v-tag')
  const made = text(v, 'datum-erstellung')
  if (at && at.replaceAll('-', '') > made.slice(0, 8)) say('V-TAG', 'DBUN021', 'liegt nach der Erstellung')
  if (!b.ikuv && (reason === '21' || reason === '22')) say('IKUV', 'DBUN031', 'fehlt')
  if (!b.ikuv && reason === '23' && official) say('IKUV', 'DBUN030', 'fehlt')
  if (b.ikuv && !/^\d{9}$/.test(text(b, 'ikuv'))) say('IKUV', 'DBUNv10', 'hat keine neun Ziffern')
  if (reason === '23' || reason === '42') for (const [field, code] of [['zuschl-1', 'DBUN042'], ['zuschl-2', 'DBUN053'], ['zuschl-3', 'DBUN063']] as const) if (num(b, field)) say(field.toUpperCase(), code, 'muss 0 sein')
  if (reason !== '23' && num(b, 'freistzuschl')) say('FREISTZUSCHL', 'DBUN072', 'gibt es nur beim Kinderverletztengeld')
  if (reason === '23' && num(b, 'ezuv')) say('EZUV', 'DBUN082', 'muss 0 sein')
}
function maternityRules(b: FieldValues, today: string, say: Say) {
  const [birth, start, end] = [day(b, 'schutzfr-beginn'), day(b, 'bv-beginn'), day(b, 'ende-bv-zum')]
  if (birth && start && start > birth) say('BV-BEGINN', 'DBMU031', 'liegt nach dem Beginn der Schutzfrist')
  if (!day(b, 'letzttag')) say('LETZTTAG', 'DBMU040', 'fehlt')
  if (num(b, 'bv-gekuend') && !end) say('ENDE-BV-ZUM', 'DBMU063', 'fehlt')
  ongoingRules(b, 'waehreel-netto', today, { none: 'DBMU101', needed: 'DBMU102', day: 'DBMU100', far: 'DBMU103' }, say)
  const [given, cause] = [day(b, 'ende-bv-am'), num(b, 'bv-gekuend')]
  if ([1, 2, 4, 5, 6].includes(cause) && !given) say('ENDE-BV-AM', 'DBMU051', 'fehlt zu diesem Grund')
  if (given && end && given > end) say('ENDE-BV-AM', 'DBMU052', 'liegt nach dem Ende')
  if (birth && end && end > addDays(birth, 150)) say('ENDE-BV-ZUM', 'DBMU065', 'liegt mehr als 150 Tage nach dem Beginn der Schutzfrist')
  const [kind, more] = [text(b, 'entgart'), b['ae-ueber'] === 'J']
  if (!more && kind === '0') say('ENTGART', 'DBMU134', 'fehlt')
  if (cause === 6 && kind === '0') say('ENTGART', 'DBMU136', 'fehlt')
  if (!day(b, 'beginn-1') && (!more || cause === 6)) say('BEGINN-1', more ? 'DBMU143' : 'DBMU141', 'fehlt')
  if (!more && kind === '1' && !num(b, 'bezaz-1')) say('BEZAZ-1', 'DBMU166', 'fehlt beim Stundenlohn')
  let next: string | null = null
  for (const [n, order, before] of [[1, 'DBMU153', ''], [2, 'DBMU224', ''], [3, 'DBMU294', 'DBMU293']] as const) {
    const [from, to] = [day(b, `beginn-${n}`), day(b, `ende-${n}`)]
    if (from && to && to < from) say(`ENDE-${n}`, order, 'liegt vor dem Beginn')
    if (next && to && to >= next) say(`ENDE-${n}`, before, 'muss vor dem Zeitraum davor liegen')
    if (from && !num(b, `netto-${n}`)) say(`NETTO-${n}`, { 1: 'DBMU202', 2: 'DBMU272', 3: 'DBMU342' }[n], 'fehlt')
    if (num(b, `mastd-${n}`) > num(b, `bezaz-${n}`)) say(`MASTD-${n}`, { 1: 'DBMU171', 2: 'DBMU241', 3: 'DBMU311' }[n], 'ist größer als die bezahlten Stunden')
    next = from
  }
}
function rehabRules(b: FieldValues, reason: string, say: Say) {
  const needed = reason !== '22'
  if (needed && !day(b, 'bv-seit')) say('BV-SEIT', 'DBLT022', 'fehlt')
  if (!needed && day(b, 'bv-seit')) say('BV-SEIT', 'DBLT021', 'muss leer bleiben')
  if (!needed && day(b, 'bv-bis')) say('BV-BIS', 'DBLT031', 'muss leer bleiben')
  if (['12', '31'].includes(reason) && !b['bv-als']) say('BV-ALS', 'DBLT035', 'fehlt')
  if (!needed && b['bv-als']) say('BV-ALS', 'DBLT036', 'muss leer bleiben')
  const pension = reason === '11' || reason === '12'
  if (pension !== Boolean(b.vorer)) say('VORER', pension ? 'DBLT054' : 'DBLT052', pension ? 'fehlt' : 'muss leer bleiben')
  if (pension !== Boolean(b['ae-uebergangsbereich'])) say('AE-UEBERGANGSBEREICH', pension ? 'DBLT232' : 'DBLT231', pension ? 'fehlt' : 'muss leer bleiben')
  if (b.rechtskreis && !/^[WO]$/.test(text(b, 'rechtskreis'))) say('RECHTSKREIS', 'DBLT250', 'muss W oder O sein')
  if (num(b, 'netto-sb') > num(b, 'brutto-sb')) say('NETTO-SB', 'DBLT212', 'ist größer als das Brutto')
}
function earlierRules(b: FieldValues, v: FieldValues, reason: string, say: Say) {
  if (text(b, 'grundav') === '3' && reason !== '11' && reason !== '12') say('GRUNDAV', 'DBVO022', 'gibt es nur gegenüber der Rentenversicherung')
  if (!num(b, 'anzahl-au')) say('ANZAHL-AU', 'DBVO060', 'muss größer als 0 sein')
  const sick = day(b, 'au-ab-ag')
  for (const x of (b.list as FieldValues[] | undefined) ?? []) {
    const [from, to] = [day(x, 'beginn-au'), day(x, 'ende-au')]
    if (sick && from && from >= sick) say('BEGINN-AU', 'DBVO072', 'muss vor der jetzigen Arbeitsunfähigkeit liegen')
    if (sick && to && to >= sick) say('ENDE-AU', 'DBVO078', 'muss vor der jetzigen Arbeitsunfähigkeit liegen')
    if (from && to && to < from) say('ENDE-AU', 'DBVO079', 'liegt vor dem Beginn')
    if (text(v, 'empfaengernummer') === pensionOffice && text(x, 'kz-au') !== '1' && (reason === '11' || reason === '12')) say('KZ-AU', 'DBVO095', 'muss gegenüber der Rentenversicherung 1 sein')
  }
}

function benefitRulesOf({ v, today, say }: RuleCase) {
  const [reason, to] = [text(v, 'abgabegrund'), text(v, 'empfaengernummer')]
  const asked = benefitBlocks[reason]
  if (text(v, 'versions-nr') !== '13') say('VERSIONS-NR', 'DSLW041', 'muss „13“ sein')
  if (!asked) return say('ABGABEGRUND', 'DSLW190', 'kennt dieses Programm nicht')
  if ((reason === '11' || reason === '12') && to !== pensionOffice) say('EMPFAENGERNUMMER', 'DSLW031', 'muss die Rentenversicherung sein')
  if (reason === '22' && ![accidentOffice, farmOffice].includes(to)) say('EMPFAENGERNUMMER', 'DSLW032', 'muss die Unfallversicherung sein')
  if (reason === '31' && to !== jobOffice) say('EMPFAENGERNUMMER', 'DSLW033', 'muss die Bundesagentur für Arbeit sein')
  if (num(v, 'fehler-kennz')) say('FEHLER-KENNZ', 'DSLW063', 'muss 0 sein')
  if (num(v, 'fehler-anzahl')) say('FEHLER-ANZAHL', 'DSLW071', 'muss 0 sein')
  numberRules(text(v, 'vsnr'), say, { area: 'DSLW082', digit: 'DSLW084' })
  if (!v.vsnr && (reason === '11' || reason === '12')) say('VSNR', 'DSLW086', 'fehlt')
  const born = day(v, 'geburtsdat')
  if (born && born > today) say('GEBURTSDAT', 'DSLW094', 'liegt in der Zukunft')
  if (!isCompanyNumber(text(v, 'bbnr-vu'))) say('BBNR-VU', 'DSLW100', 'ist keine gültige Betriebsnummer')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text(v, 'datensatz-id'))) say('DATENSATZ-ID', 'DSLW102', 'ist keine UUID')
  if (!v['produkt-identifier']) say('PRODUKT-IDENTIFIER', 'DSLW104', 'fehlt')
  if (!v['modifikations-identifier']) say('MODIFIKATIONS-IDENTIFIER', 'DSLW105', 'fehlt')
  const fund = text(v, 'bbnr-kk')
  if (!fund && to !== accidentOffice) say('BBNR-KK', 'DSLW112', 'fehlt')
  if (fund && !isCompanyNumber(fund)) say('BBNR-KK', 'DSLW110', 'ist keine gültige Betriebsnummer')
  const answer = text(v, 'rueckmeldung')
  if (!/^[JN]$/.test(answer)) say('RUECKMELDUNG', 'DSLW170', 'muss „J“ oder „N“ sein')
  if (answer === 'J' && (reason === '41' || reason === '42')) say('RUECKMELDUNG', 'DSLW172', 'muss „N“ sein')
  if (!/^[123]$/.test(text(v, 'abrechnungsprogramm'))) say('ABRECHNUNGSPROGRAMM', 'DSLW200', 'muss 1, 2 oder 3 sein')
  if (num(v, 'korr-abgabegrund')) say('KORR-ABGABEGRUND', 'DSLW198', 'muss leer bleiben')
  flags.forEach((flag, i) => {
    const want = asked[i]
    if (want === 'J' && v[flag] !== 'J') say(flag.toUpperCase(), codes[flag]![0], 'muss „J“ sein')
    if (want === 'N' && v[flag] === 'J') say(flag.toUpperCase(), codes[flag]![1], 'muss „N“ sein')
  })
  if (reason !== '88' && Boolean(v.vsnr) === (v['mm-anschrift'] === 'J')) say('MM-ANSCHRIFT', v.vsnr ? 'DSLW226' : 'DSLW228', v.vsnr ? 'muss mit Versicherungsnummer „N“ sein' : 'muss ohne Versicherungsnummer „J“ sein')
  const [general, pay, hours, maternity, rehab] = ['DBAL', 'DBAE', 'DBZA', 'DBMU', 'DBLT'].map((b) => block(v, b))
  if (pay && num(pay, 'waehreel-brutto') && answer !== 'J') say('RUECKMELDUNG', 'DSLW174', 'muss bei weitergezahltem Entgelt „J“ sein')
  if (maternity && num(maternity, 'waehreel-netto') && answer !== 'J') say('RUECKMELDUNG', 'DSLW176', 'muss bei weitergezahltem Entgelt „J“ sein')
  if (pay && (text(pay, 'entgart') === '1') !== Boolean(hours)) say('MM-ZEITKG', hours ? 'DSLW258' : 'DSLW256', hours ? 'gibt es nur beim Stundenlohn' : 'muss beim Stundenlohn „J“ sein')
  if (rehab?.vorer === 'J' && v['mm-voer'] !== 'J') say('MM-VOER', 'DSLW326', 'muss bei Vorerkrankungen „J“ sein')
  if (general) generalRules(general, say)
  if (pay) payRules(pay, general ? num(general, 'mm-kug') : 0, today, say)
  if (hours) timeRules(hours, pay ? day(pay, 'eaz-beginn-1') : null, say)
  if (maternity) maternityRules(maternity, today, say)
  if (rehab) rehabRules(rehab, reason, say)
  const [child, accident, earlier] = ['DBFR', 'DBUN', 'DBVO'].map((b) => block(v, b))
  const stamp = text(v, 'datum-erstellung')
  if (child) childRules(child, `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`, reason, say)
  const [ended, charged, withdrawn] = ['DBEE', 'DBBE', 'DBSD'].map((b) => block(v, b))
  if (ended && !day(ended, 'eel-abag')) say('EEL-ABAG', 'DBEE022', 'fehlt')
  if (ended && reason === '42') for (const [field, code] of [['eel-absv', 'DBEE032'], ['eel-ende', 'DBEE042'], ['eel-ende-grund', 'DBEE056']] as const) if (num(ended, field)) say(field.toUpperCase(), code, 'muss leer bleiben')
  if (charged && num(charged, 'beitrpfl-netto') > num(charged, 'beitrpfl-brutto')) say('BEITRPFL-NETTO', 'DBBE041', 'ist größer als das Brutto')
  if (withdrawn) {
    const first = text(withdrawn, 'datensatz-id-ursprungsmeldung')
    if (!/^([0-9a-z]{1,32}|[0-9a-z]{8}(-[0-9a-z]{4}){3}-[0-9a-z]{12})$/i.test(first)) say('DATENSATZ-ID-URSPRUNGSMELDUNG', 'DBSD020', 'ist keine Datensatz-ID')
  }
  if (accident) accidentRules(accident, v, reason, say)
  if (earlier) earlierRules(earlier, v, reason, say)
  pairRules(Object.fromEntries(['DBAL', 'DBAE', 'DBZA', 'DBAW', 'DBFR', 'DBUN', 'DBMU', 'DBLT', 'DBSF', 'DBTK', 'DBAP'].map((b) => [b, block(v, b)])), say)
  const id = block(v, 'DBID')
  if (reason === '73' && !text(id ?? {}, 'referenz-id')) say('REFERENZ-ID', '', 'fehlt')
  if (id && !plainText(text(id, 'aktenzeichen-verursacher'))) say('AKTENZEICHEN-VERURSACHER', '', 'enthält unzulässige Zeichen')
}
export const benefitRules = { DSLW: [benefitRulesOf, personRules] }
