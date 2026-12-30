import { addDays, addMonths, endOfMonth, isDate } from '../dates.ts'
import { isActivityKey, isCompanyNumber, isFirmNumber, isSenderNumber, isAreaNumber, isSvNumber } from './checks.ts'
import type { FieldValues, Parsed, Say } from './recordFormat.ts'
import { benefitRules } from './svRulesBenefit.ts'
import { agencyRules } from './svRulesAgency.ts'
import { accidentProofRules } from './svRulesProof.ts'
import { employerAccountRules } from './employerAccount.ts'
import { fundOf, isMemberNumber } from './professionalFunds.ts'
import { schemePayRules } from './schemeRecord.ts'
import { pensionNoticeRules } from './svRulesPension.ts'
import { refundRules } from './svRulesRefund.ts'

/** Rules between the fields of one record, with the error numbers of the published catalogues. Rules only the receiver
    can check (its own numbers, earlier messages, official addresses) are left out. */
export interface RuleCase {
  r: Parsed
  v: FieldValues
  /** Head of the file. */
  first: FieldValues
  today: string
  say: Say
}
/** Values of a block that may stand once. */
export const block = (v: FieldValues, name: string): FieldValues | null => (v[name] as FieldValues[] | undefined)?.[0] ?? null
export const text = (v: FieldValues, field: string): string => String(v[field] ?? '')
export const num = (v: FieldValues, field: string): number => Number(v[field] || 0)
/** Day as ISO, null for zeros and for days that do not exist. */
export const day = (v: FieldValues, field: string): string | null => {
  const raw = text(v, field)
  const iso = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
  return raw.length === 8 && isDate(iso) ? iso : null
}
export const reasonOf = (v: FieldValues): string => text(v, 'gd')

/** Insurance number: area, check digit. */
export function numberRules(nr: string, say: Say, codes: { area: string; digit: string }) {
  if (!nr) return
  if (!isAreaNumber(nr)) say('VSNR', codes.area, `hat die unbekannte Bereichsnummer ${nr.slice(0, 2)}`)
  if (!isSvNumber(nr)) say('VSNR', codes.digit, 'hat eine falsche Prüfziffer oder ein falsches Geburtsdatum')
}
/** Day of birth inside an insurance number, for somebody who worked on `at`. */
function bornOf(nr: string, at: string | null): string | null {
  const [, d, m, y] = /^\d\d(\d\d)(\d\d)(\d\d)/.exec(nr) ?? []
  const born = `${Number(y) + 2000 > Number(at?.slice(0, 4)) - 10 ? 19 : 20}${y}-${m}-${d}`
  return at && isDate(born) ? born : null
}
/** Only letters without umlauts, digits, blanks, dots, hyphens and slashes. */
export const plainText = (value: string): boolean => /^[A-Za-z0-9 .\-/]*$/.test(value)

interface NameRule { twice: string; start: string; hyphen?: string; signs: [string, RegExp]; first: [string, RegExp]; last?: [string, RegExp]; digits?: [string, string] }
const letter = 'A-Za-zÀ-ÖØ-öø-ÿ'
const re = (s: string) => new RegExp(s)
const nameRules: Record<string, Record<string, NameRule>> = {
  DBNA: {
    fmna: { twice: 'DBNA010', start: 'DBNA011', hyphen: 'DBNA012', signs: ['DBNA014', re(`^[${letter} \\-'0-9().]*$`)], digits: ['DBNA015', 'DBNA018'], first: ['DBNA020', re(`^(?!ß)[${letter}]|^'[${letter}]`)], last: ['DBNA022', re(`[${letter}0-9).']$`)] },
    vona: { twice: 'DBNA030', start: 'DBNA031', hyphen: 'DBNA032', signs: ['DBNA034', re(`^[${letter} \\-'.]*$`)], first: ['DBNA036', re(`^(?!ß)[${letter}]`)], last: ['DBNA036', re(`[${letter}'.]$`)] },
    vosa: { twice: 'DBNA040', start: '', signs: ['DBNA044', re(`^[${letter} '.]*$`)], first: ['DBNA046', re(`^[${letter}]`)] },
    nazu: { twice: 'DBNA060', start: '', signs: ['DBNA064', re(`^[${letter} '.]*$`)], first: ['DBNA066', re(`^[${letter}]`)] },
    titel: { twice: 'DBNA080', start: 'DBNA081', hyphen: 'DBNA082', signs: ['DBNA084', re(`^[${letter} .\\-()]*$`)], first: ['DBNA086', re(`^[${letter}]`)], last: ['DBNA089', re(`[${letter}.)]$`)] },
  },
  DBGB: {
    gbna: { twice: 'DBGB010', start: 'DBGB011', hyphen: 'DBGB012', signs: ['DBGB014', re(`^[${letter} \\-'0-9().]*$`)], digits: ['DBGB015', 'DBGB018'], first: ['DBGB020', re(`^(?!ß)[${letter}]|^'[${letter}]`)], last: ['DBGB022', re(`[${letter}0-9).']$`)] },
    gbot: { twice: 'DBGB130', start: 'DBGB131', signs: ['DBGB134', re(`^[${letter}0-9 .,\\-/'()]*$`)], first: ['DBGB136', re(`^[${letter}]`)], last: ['DBGB142', re(`[${letter}.)0-9]$`)] },
  },
  DBAN: {
    ort: { twice: 'DBAN120', start: 'DBAN121', signs: ['DBAN126', re(`^[${letter}0-9., \\-/()']*$`)], first: ['DBAN124', re(`^[${letter}]`)], last: ['DBAN144', re(`[${letter}0-9.)]$`)] },
    str: { twice: 'DBAN150', start: '', signs: ['DBAN156', re(`^[${letter}0-9 .,\\-/'()&"]*$`)], first: ['DBAN160', re(`^[${letter}0-9'"]`)], last: ['DBAN168', re(`[${letter}0-9.)"'\\-]$`)] },
    nr: { twice: 'DBAN170', start: '', signs: ['DBAN174', re(`^[${letter}0-9, \\-/.]*$`)], first: ['DBAN176', re(`^[${letter}0-9]`)], last: ['DBAN176', re(`[${letter}0-9]$`)] },
  },
}
function nameText(value: string, rule: NameRule, bad: (code: string, words: string) => void) {
  if (!value) return
  if (/([^A-Za-z0-9À-ÿ])\1/.test(value)) bad(rule.twice, 'hat zwei gleiche Zeichen hintereinander')
  if (rule.start && /^([A-Za-zÀ-ÿ])\1\1/i.test(value)) bad(rule.start, 'beginnt mit drei gleichen Buchstaben')
  if (rule.hyphen && /\s-|-\s/.test(value)) bad(rule.hyphen, 'hat ein Leerzeichen am Bindestrich')
  if (!rule.signs[1].test(value)) bad(rule.signs[0], 'enthält unzulässige Zeichen')
  if (!rule.first[1].test(value)) bad(rule.first[0], 'beginnt mit einem unzulässigen Zeichen')
  if (rule.last && !rule.last[1].test(value)) bad(rule.last[0], 'endet mit einem unzulässigen Zeichen')
  const digits = value.match(/\d/g)?.length ?? 0
  if (rule.digits && (digits > 2 || (digits === 2 && !/\d\d/.test(value)))) bad(rule.digits[0], 'enthält zu viele Ziffern')
  if (rule.digits && /\S(?<!\d)\d/.test(value)) bad(rule.digits[1], 'braucht ein Leerzeichen vor der Ziffer')
}

/** Name, birth and address look the same in all procedures. */
const firmRules: Record<string, NameRule> = {
  agort: { twice: 'DBAG120', start: 'DBAG121', signs: ['DBAG126', re(`^[${letter}0-9., \\-/()]*$`)], first: ['DBAG124', re(`^[${letter}]`)], last: ['DBAG144', re(`[${letter}0-9.)]$`)] },
  agstr: { twice: 'DBAG150', start: '', signs: ['DBAG156', re(`^[${letter}0-9 .,\\-/'()"]*$`)], first: ['DBAG160', re(`^[${letter}0-9'"]`)], last: ['DBAG168', re(`[${letter}0-9.)"'\\-]$`)] },
  aghausnr: { twice: 'DBAG170', start: '', signs: ['DBAG174', re(`^[${letter}0-9, \\-/.]*$`)], first: ['DBAG176', re(`^[${letter}0-9]`)], last: ['DBAG176', re(`[${letter}0-9]$`)] },
}
/** Address of the employer in the certificates for the Bundesagentur. */
export function firmAddress(firm: FieldValues, say: Say) {
  for (const [field, rule] of Object.entries(firmRules)) nameText(text(firm, field), rule, (code, words) => say(field.toUpperCase(), code, words))
}
export function personRules({ v, say, today }: RuleCase) {
  for (const [name, fields] of Object.entries(nameRules)) {
    const b = block(v, name)
    if (b) for (const [field, rule] of Object.entries(fields)) nameText(text(b, field), rule, (code, words) => say(field.toUpperCase(), code, words))
  }
  const born = block(v, 'DBGB')
  if (born) {
    const d = day(born, 'gbdt')
    if (d && d > today) say('GBDT', 'DBGB107', 'liegt in der Zukunft')
    if (d && d < addMonths(today, -150 * 12)) say('GBDT', 'DBGB106', 'liegt mehr als 150 Jahre zurück')
    if ((text(born, 'gbot').match(/[A-Za-zÀ-ÿ]/g)?.length ?? 0) < 2 && text(born, 'gbot')) say('GBOT', 'DBGB138', 'braucht mindestens zwei Buchstaben')
  }
  const home = block(v, 'DBAN')
  if (home) {
    const [land, zip] = [text(home, 'ldkz'), text(home, 'plz')]
    const inland = land === '' || land === 'D'
    if (inland && !zip) say('PLZ', 'DBAN018', 'fehlt')
    else if (inland && (!/^\d{5}$/.test(zip) || Number(zip) < 1000)) say('PLZ', 'DBAN020', 'ist keine deutsche Postleitzahl')
    if (!inland && !/^[A-Za-z0-9 -]*$/.test(zip)) say('PLZ', 'DBAN022', 'enthält unzulässige Zeichen')
    if (/--/.test(zip)) say('PLZ', 'DBAN024', 'hat zwei Bindestriche hintereinander')
    if (land === 'OFW' && home.adrzu) say('LDKZ', 'DBAN012', 'passt nicht zu einem Adresszusatz')
  }
}

const isStart = (gd: string) => ['10', '11', '12', '13'].includes(gd)
/** Blocks of a notice by its reason (Anlage 4 of the Gemeinsames Rundschreiben). Name and address may go along with some. */
function blocksOf(gd: string, known: boolean): Record<string, boolean> {
  const own = { mmme: gd !== '20' && gd !== '58', mmso: gd === '20', mmkv: gd === '58', mmuv: gd === '92' }
  if (gd === '92') return { ...own, mmna: false, mmgb: false, mman: false }
  if (isStart(gd) || gd === '40') return { ...own, mmna: true, mmgb: !known, mman: true }
  return gd === '20' ? { ...own, mmna: true, mmgb: !known, mman: !known } : { ...own, ...(gd === '58' ? {} : { mmna: true }), ...(known ? { mmgb: false } : { mmgb: true, mman: true }) }
}
/** Notices after the DEÜV. */
function noticeRules({ v, first, say }: RuleCase) {
  const [gd, group, mark] = [reasonOf(v), text(v, 'persgr'), text(first, 'vfmm')]
  // The professional schemes have rules of their own beside these (ABV-Rundschreiben Meldeverfahren, 3.7 to 3.10).
  const scheme = mark === 'AGBVD'
  const dummy = scheme && text(v, 'az-kk').startsWith('?')
  const at = block(v, 'DBME')
  const instant = block(v, 'DBSO')
  const health = block(v, 'DBKV')
  const cancels = [at?.kennzst, instant?.kennzstso, health?.kennzst].includes('J')
  if (text(v, 'vernr') !== '11') say('VERNR', 'DSME042', 'muss „11“ sein')
  if (v.absn !== first.absn) say('ABSN', 'DSMEv18', 'stimmt nicht mit dem Vorlaufsatz überein')
  if (v.absnrv !== v.absn) say('ABSNRV', 'DSMEv65', 'stimmt nicht mit der Absendernummer überein')
  if (num(v, 'fekz')) say('FEKZ', 'DSMEv35', 'muss 0 sein')
  if (num(v, 'fean')) say('FEAN', 'DSME072', 'muss 0 sein')
  if (!isCompanyNumber(text(v, 'bbnrvu'))) say('BBNRVU', 'DSME142', 'ist keine gültige Betriebsnummer')
  if (!isCompanyNumber(text(v, 'habbnr'))) say('HABBNR', 'DSME700', 'ist keine gültige Betriebsnummer')
  if ((mark === 'AGDEU' || scheme) && v.bbnrkk !== v.epnr) say('BBNRKK', 'DSME176', 'muss dem Empfänger entsprechen')
  if (!v.vsnr && !isStart(gd) && gd !== '20') say('VSNR', 'DSME246', 'fehlt')
  numberRules(text(v, 'vsnr'), say, { area: 'DSME084', digit: 'DSME088' })
  if (v.vsnr && isSvNumber(text(v, 'vsnr')) && block(v, 'DBGB')) {
    const male = text(block(v, 'DBGB')!, 'ge') === 'M'
    if ((Number(text(v, 'vsnr').slice(9, 11)) < 50) !== male) say('VSNR', 'DSMEv80', 'passt nicht zum Geschlecht')
  }
  if (!plainText(text(v, 'az-vu'))) say('AZ-VU', 'DSME161', 'enthält unzulässige Zeichen')
  if (group === '000' ? gd !== '20' && gd !== '92' : group[0] !== '1') say('PERSGR', group === '000' ? 'DSME244' : 'DSME202', 'ist für diese Meldung nicht zulässig')
  if (gd === '92' && group !== '000') say('PERSGR', 'DSME205', 'muss bei dieser Meldung „000“ sein')
  if (gd === '17' || gd === '37') say('GD', 'DSME255', 'wird mit dem Datensatz Fehlzeiten gemeldet')
  if (gd === '20' && mark !== 'AGTRV') say('GD', 'DSME233', 'geht nur an die Rentenversicherung')
  if (gd !== '20' && mark === 'AGTRV') say('GD', 'DSME237', 'geht nicht an die Rentenversicherung')
  if (gd === '58' && ['109', '110', '117', '190'].includes(group)) say('GD', 'DSME231', `ist für die Personengruppe ${group} nicht zulässig`)
  const national = text(v, 'sasc')
  if (gd === '92' || (gd === '20' && v.vsnr) ? national : !/^\d{3}$/.test(national)) say('SASC', gd === '92' || gd === '20' ? 'DSME250' : 'DSME252', national ? 'muss leer bleiben' : 'fehlt')
  if (Object.entries(blocksOf(gd, Boolean(v.vsnr) && !dummy)).some(([flag, needed]) => (v[flag] === 'J') !== needed)) say('GD', 'DSME248', 'passt nicht zu den Datenbausteinen')
  if (v.mmso === 'J' && mark !== 'AGTRV') say('MMSO', 'DSME388', 'ist hier nicht zulässig')
  if (/[12]/.test(text(v, 'kennzsta')) && gd !== '10' && gd !== '40') say('KENNZSTA', 'DSME401', 'gibt es nur bei der Anmeldung')
  if (v.mmst === 'J' && (!['109', '190'].includes(group) || !['98000006', '98094032'].includes(text(v, 'epnr')))) say('MMST', 'DSME628', 'gibt es nur für geringfügig Beschäftigte bei der Minijob-Zentrale')
  if (v.mmst === 'J' && ['20', '56', '58', '59', '92'].includes(gd)) say('MMST', 'DSME629', 'ist bei diesem Abgabegrund nicht zulässig')
  const sea = ['140', '141', '142', '143', '144', '149', '150'].includes(group)
  if (sea && !scheme && v.mmks !== 'J') say('MMKS', 'DSME325', 'muss bei Seeleuten „J“ sein')
  if (sea && !/^(099|99[012])/.test(text(v, 'bbnrvu'))) say('PERSGR', 'DSME209', 'gibt es nur unter einer Betriebsnummer der See-Sozialversicherung')
  if (v.mmks === 'J' && !/^(09[89]|98[01]|99[012])/.test(text(v, 'bbnrvu'))) say('MMKS', 'DSME324', 'passt nicht zur Betriebsnummer')
  if (!cancels && !v['prod-id']) say('PROD-ID', 'DSME635', 'fehlt')
  if (!cancels && !v['mod-id']) say('MOD-ID', 'DSME640', 'fehlt')
  if (!v['ds-id']) say('DS-ID', 'DSME644', 'fehlt')
  if (!plainText(text(v, 'ds-id'))) say('DS-ID', 'DSME645', 'enthält unzulässige Zeichen')
  if (cancels && !v.dsid_ur) say('DSID_UR', 'DSME682', 'fehlt bei einer Stornierung')
  const cover = num(v, 'kennzkv')
  if (group === '110' && (gd === '10' || gd === '40') ? cover < 1 : cover > 0) say('KENNZKV', cover ? 'DSME714' : 'DSME712', cover ? 'gibt es nur bei der Anmeldung kurzfristig Beschäftigter' : 'fehlt bei der Anmeldung kurzfristig Beschäftigter')
  if (scheme) schemeRules(v, at, say)
  if (at) payRules(v, at, say, scheme)
  const accident = block(v, 'DBUV')
  if (accident) for (const u of accident.list as FieldValues[]) accidentRules(u, say)
  if (health) healthRules(health, say)
}

function schemeRules(v: FieldValues, at: FieldValues | null, say: Say) {
  const number = text(v, 'az-kk')
  const fund = fundOf(text(v, 'bbnrkk'))
  if (!fund || fund.off) say('BBNRKK', fund ? 'DSMEX23' : 'DSMEX22', fund ? 'nimmt an diesem Verfahren nicht teil' : 'ist kein Versorgungswerk')
  if (!number) say('AZ-KK', 'DSMEX81', 'fehlt')
  else if (fund && !isMemberNumber(fund, number)) say('AZ-KK', 'DSMEX82', `passt nicht zum Versorgungswerk (${fund.name}): In der Mitgliedsnummer steht vor der letzten Ziffer die ${fund.nr}`)
  if (number.startsWith('?') && !isStart(reasonOf(v)) && reasonOf(v) !== '40') say('AZ-KK', 'DSMEX87', 'ist bei dieser Meldung nötig, eine Ersatznummer reicht nur zur Anmeldung')
  if (at && text(at, 'bygr')[1] !== '0') say('BYGR', '', 'muss in der Rentenversicherung 0 sein')
}

function payRules(v: FieldValues, at: FieldValues, say: Say, scheme = false) {
  const [gd, group, bygr, midi] = [reasonOf(v), text(v, 'persgr'), text(at, 'bygr'), text(at, 'kennzmidi')]
  const [from, to] = [day(at, 'zrbg'), day(at, 'zren')]
  const [pay, pension] = [num(at, 'eg'), num(at, 'egrb')]
  const cancels = at.kennzst === 'J'
  const start = isStart(gd)
  if (start ? midi !== '' : gd === '92' ? midi !== '0' : !/^[012]$/.test(midi)) say('KENNZMIDI', start ? 'DBME021' : gd === '92' ? 'DBME019' : 'DBME022', start ? 'muss bei der Anmeldung leer bleiben' : 'ist bei dieser Meldung nicht zulässig')
  if (!start && ['102', '103', '105', '106', '107', '108', '109', '110', '111', '119', '121', '122', '144', '190'].includes(group) && /[12]/.test(midi)) say('KENNZMIDI', 'DBME024', `ist für die Personengruppe ${group} nicht zulässig`)
  if (start && to) say('ZREN', 'DBME054', 'muss bei der Anmeldung leer bleiben')
  if (!start && !to) say('ZREN', 'DBME052', 'fehlt')
  if (from && to) {
    if (to < from) say('ZREN', 'DBME056', 'liegt vor dem Beginn')
    if (to.slice(0, 4) !== from.slice(0, 4)) say('ZREN', 'DBME057', 'liegt in einem anderen Jahr als der Beginn')
    if ((gd === '50' || gd === '92') && to.slice(5) !== '12-31') say('ZREN', 'DBME061', 'muss der 31. Dezember sein')
    if (gd === '92' && from.slice(5) !== '01-01') say('ZRBG', 'DBME017', 'muss der 1. Januar sein')
    if (gd === '54' || gd === '55') {
      if (from.slice(8) !== '01') say('ZRBG', 'DBME044', 'muss der erste Tag eines Monats sein')
      if (from.slice(0, 7) !== to.slice(0, 7)) say('ZREN', 'DBME062', 'muss im Monat des Beginns liegen')
      else if (addDays(to, 1).slice(8) !== '01') say('ZREN', 'DBME063', 'muss der letzte Tag des Monats sein')
    }
    if (gd === '34' && !pay && !['110', '190'].includes(group) && addDays(addMonths(from, 2), -1) < to && !cancels) say('EG', 'DBME101', 'ohne Entgelt darf der Zeitraum höchstens zwei Monate haben')
  }
  const none = start || gd === '92' || group === '110' || (group === '190' && !scheme)
  if (none && pay) say('EG', 'DBME092', 'muss 0 sein')
  if (pay && at.wg !== 'E') say('WG', 'DBME095', 'fehlt')
  if (gd === '92' ? bygr !== '0000' : bygr === '0000' && !['110', '190', '140'].includes(group)) say('BYGR', gd === '92' ? 'DBME112' : 'DBME107', 'ist bei dieser Meldung nicht zulässig')
  const [kv, rv] = [bygr[0], bygr[1]]
  if (/[56]/.test(rv ?? '') && /[12]/.test(midi)) say('BYGR', 'DBME109', 'passt nicht zum Übergangsbereich')
  if (/[246]/.test(rv ?? '')) say('BYGR', 'DBME106', 'gibt es seit 2005 nicht mehr')
  if (rv === '5' && group !== '109') say('BYGR', 'DBME115', 'gibt es nur für geringfügig Beschäftigte')
  if (kv === '6' && rv === '1' && group !== '109') say('BYGR', 'DBME113', 'gibt es nur für geringfügig Beschäftigte')
  if (group === '119' && !/[03]/.test(rv ?? '')) say('BYGR', 'DBME120', 'ist für die Personengruppe 119 nicht zulässig')
  if (kv === '2') say('BYGR', 'DBME125', 'gibt es seit 2009 nicht mehr')
  if (gd === '92') {
    if (at.ttsc) say('TTSC', 'DBME148', 'muss leer bleiben')
  } else if (!at.ttsc) say('TTSC', 'DBME153', 'fehlt')
  else if (!isActivityKey(text(at, 'ttsc'))) say('TTSC', 'DBME150', 'ist kein Tätigkeitsschlüssel')
  const born = day(block(v, 'DBGB') ?? {}, 'gbdt') ?? bornOf(text(v, 'vsnr'), to ?? from)
  if (bygr[2] === '1' && born && (to ?? from ?? '') > endOfMonth(addMonths(born, 67 * 12))) say('BYGR', 'DBME126', 'passt nicht zum Alter: Beiträge zur Arbeitsförderung enden mit dem Monat des 67. Geburtstags')
  if (from && from >= '2025-01-01' && at.kennzrk) say('KENNZRK', 'DBME166', 'ist seit 2025 leer')
  const season = text(at, 'kennzsan')
  if (gd !== '10' && gd !== '40' ? season : /[123]/.test(kv ?? '') && !season) say('KENNZSAN', season ? 'DBME194' : 'DBME196', season ? 'gibt es nur bei der Anmeldung' : 'fehlt bei der Anmeldung')
  if (none && pension) say('EGRB', 'DBME202', 'muss 0 sein')
  if (!none && (midi === '0' || rv === '0') && pension) say('EGRB', 'DBME204', 'muss ohne Übergangsbereich 0 sein')
  if (/[12]/.test(midi) && rv !== '0' && !pension && pay) say('EGRB', 'DBME208', 'fehlt im Übergangsbereich')
  if (pension && pay > pension) say('EGRB', 'DBME214', 'ist kleiner als das Entgelt')
}

function accidentRules(u: FieldValues, say: Say) {
  const reason = text(u, 'uvgd')
  const outside = ['A07', 'A08', 'A09'].includes(reason)
  if (reason && !['A07', 'A08', 'A09', 'B01', 'B06', 'B09', 'C01'].includes(reason)) say('UVGD', 'DBUV080', 'ist nicht zulässig')
  if (!isCompanyNumber(text(u, 'bbnruv'))) say('BBNRUV', u.bbnruv ? 'DBUV100' : 'DBUV102', u.bbnruv ? 'ist keine Betriebsnummer eines Unfallversicherungsträgers' : 'fehlt')
  if (u.mnr) say('MNR', 'DBUV121', 'ist seit 2023 leer, es gilt die Unternehmensnummer')
  const firm = text(u, 'unrs')
  if (!num(u, 'unrs') && !outside) say('UNRS', 'DBUV132', 'fehlt')
  if (num(u, 'unrs') && firm.slice(12) === '000') say('UNRS', 'DBUV136', 'endet mit 000')
  else if (num(u, 'unrs') && !isFirmNumber(firm)) say('UNRS', 'DBUV134', 'hat eine falsche Prüfziffer')
  if (!outside && !u.bbnrgt) say('BBNRGT', 'DBUV142', 'fehlt')
  if (u.bbnrgt && !u.gtst) say('GTST', 'DBUV160', 'fehlt')
  if (u.gtst && !u.bbnrgt) say('BBNRGT', 'DBUV161', 'fehlt')
  if (!num(u, 'uveg') && !reason) say('UVEG', 'DBUV184', 'ist 0, dann fehlt der Grund')
  if (num(u, 'uveg') && reason) say('UVEG', 'DBUV183', 'muss bei diesem Grund 0 sein')
}

function healthRules(h: FieldValues, say: Say) {
  const [from, to] = [day(h, 'zrbg-kv'), day(h, 'zren-kv')]
  const days = num(h, 'svtg')
  if (days > 30) say('SVTG', 'DBKV032', 'ist größer als 30')
  if (!days && (num(h, 'lfdkv') || num(h, 'lfdrv') || num(h, 'lfdav'))) say('SVTG', 'DBKV036', 'fehlt bei laufendem Entgelt')
  if (from && to && to < from) say('ZREN-KV', 'DBKV054', 'liegt vor dem Beginn')
  if (from && to && from.slice(0, 7) !== to.slice(0, 7)) say('ZREN-KV', 'DBKV056', 'liegt in einem anderen Monat')
  if (from && from >= '2025-01-01' && h.kennzrk) say('KENNZRK', 'DBKV152', 'ist seit 2025 leer')
}

/** Beginning and end of parental leave. */
function leaveRules({ v, first, say }: RuleCase) {
  const gd = reasonOf(v)
  if (text(v, 'vernr') !== '01') say('VERNR', 'DSFZ040', 'muss „01“ sein')
  if (v.absn !== first.absn) say('ABSN', '', 'stimmt nicht mit dem Vorlaufsatz überein')
  if (num(v, 'fekz')) say('FEKZ', 'DSFZv60', 'muss 0 sein')
  if (!isCompanyNumber(text(v, 'bbnrvu'))) say('BBNRVU', 'DSFZ090', 'ist keine gültige Betriebsnummer')
  if (!plainText(text(v, 'az-vu'))) say('AZ-VU', 'DSFZ100', 'enthält unzulässige Zeichen')
  if (!plainText(text(v, 'ds-id'))) say('DS-ID', 'DSFZ062', 'enthält unzulässige Zeichen')
  if (gd !== '17' && gd !== '37') say('GD', 'DSFZ120', 'muss 17 oder 37 sein')
  numberRules(text(v, 'vsnr'), say, { area: '', digit: '' })
  const [from, to] = [day(v, 'be'), day(v, 'ee')]
  if (!from) say('BE', 'DSFZ130', 'fehlt')
  else if (from < '2024-01-01') say('BE', 'DSFZ132', 'liegt vor dem 01.01.2024')
  if (gd === '17' && to) say('EE', 'DSFZ140', 'muss beim Beginn leer bleiben')
  if (gd === '37' && !to) say('EE', 'DSFZ142', 'fehlt')
  if (from && to && to < from) say('EE', 'DSFZ144', 'liegt vor dem Beginn')
  if (v.mmna !== 'J') say('MMNA', 'DSFZ154', 'muss „J“ sein')
  if (!v.vsnr && v.mmgb !== 'J') say('MMGB', 'DSFZ164', 'muss ohne Versicherungsnummer „J“ sein')
  if (v.mman !== 'J') say('MMAN', 'DSFZ174', 'muss „J“ sein')
  if (v.kennzst === 'J' && !v.dsid_ur) say('DSID_UR', 'DSFZ070', 'fehlt bei einer Stornierung')
  if (!v['prod-id']) say('PROD-ID', 'DSFZv40', 'fehlt')
}

function headRules({ r, v, today, say }: RuleCase) {
  const created = day(v, 'ed')
  if (text(v, 'vernr') !== '01') say('VERNR', r.name === 'VOSZ' ? 'VOSZv72' : 'NCSZv70', 'muss „01“ sein')
  if (r.name === 'VOSZ' && !isSenderNumber(text(v, 'absn'))) say('ABSN', 'VOSZv20', 'ist keine gültige Betriebsnummer')
  if (r.name === 'VOSZ' && created && (created > today || created < addMonths(today, -6))) say('ED', 'VOSZv44', 'liegt in der Zukunft oder mehr als sechs Monate zurück')
}
function contactRules({ v, first, say }: RuleCase) {
  if (text(v, 'vernr') !== '04') say('VERNR', 'DSKO042', 'muss „04“ sein')
  if (v.absn !== first.absn) say('ABSN', 'DSKOv15', 'stimmt nicht mit dem Vorlaufsatz überein')
  if (!/^[MW]$/.test(text(v, 'anr-ap'))) say('ANR-AP', 'DSKO570', 'muss M oder W sein')
  if (!v['prod-id']) say('PROD-ID', 'DSKOv82', 'fehlt')
  if (!v['mod-id']) say('MOD-ID', 'DSKOv84', 'fehlt')
  const mail = text(v, 'email-ap')
  if (mail && !/^[^@\s]+@[^@\s]+$/.test(mail)) say('EMAIL-AP', 'DSKO612', 'ist keine E-Mail-Adresse')
}

const rules: Record<string, ((c: RuleCase) => void)[]> = {
  VOSZ: [headRules], NCSZ: [headRules], DSKO: [contactRules],
  DSME: [noticeRules, personRules], DSFZ: [leaveRules, personRules], ...refundRules, ...benefitRules, ...agencyRules, ...accidentProofRules, ...pensionNoticeRules, DSAK: [employerAccountRules], DSBE: [schemePayRules],
}
export function checkRecord(r: Parsed, first: FieldValues, today: string, say: Say): void {
  for (const rule of rules[r.name] ?? []) rule({ r, v: r.values, first, today, say })
}
