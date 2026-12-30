import { addDays, addMonths, isDate } from '../dates.ts'
import { isCompanyNumber } from './checks.ts'
import type { FieldValues, Say } from './recordFormat.ts'
import { voluntaryParts, statementParts } from './eubpRules.ts'
import { block, day, num, numberRules, personRules, plainText, reasonOf, type RuleCase, text } from './svRules.ts'

/** Betriebsnummern under which the Minijob-Zentrale takes statements. */
const minijobOffices = ['98000006', '98000001', '98094037', '98094032', '99086875']
const signed = (v: FieldValues, field: string, sign: string) => num(v, field) * (v[sign] === '-' ? -1 : 1)
const total = (v: FieldValues, parts: Record<string, string>) => Object.entries(parts).reduce((n, [field, sign]) => n + signed(v, field, sign), 0)

/** Contribution statement: BW02 of the firm, BW03 of a payer of company pensions. */
function statementRules({ r, v, first, say }: RuleCase) {
  const firm = r.name === 'BW02'
  const at = (nr: string) => `${r.name}${nr}`
  const version = firm ? '13' : '12'
  if (text(v, 'vernr') !== version) say('VERNR', at('052'), `muss „${version}“ sein`)
  if (v.absn !== first.absn) say('ABSN', at('034'), 'stimmt nicht mit dem Vorlaufsatz überein')
  if (num(v, 'fekz')) say('FEKZ', at('074'), 'muss 0 sein')
  if (num(v, 'fean')) say('FEAN', at('082'), 'muss 0 sein')
  const payer = text(v, firm ? 'habbnr' : 'bbnrza')
  if (!isCompanyNumber(payer) && (firm || !/^10[678]\d{5}$/.test(payer))) say(firm ? 'HABBNR' : 'BBNRZA', at('120'), 'ist keine gültige Betriebsnummer')
  const [from, to] = [day(v, 'zrbeg'), day(v, 'zrend')]
  const created = text(v, 'ed')
  if (from && from.slice(0, 7) > addMonths(`${created.slice(0, 4)}-${created.slice(4, 6)}-01`, 1).slice(0, 7)) say('ZRBEG', at('136'), 'liegt mehr als einen Monat nach der Erstellung')
  if (from && to && from.slice(0, 7) !== to.slice(0, 7)) say('ZREND', at('146'), 'liegt in einem anderen Monat')
  if (from && to && to < from) say('ZREND', at('144'), 'liegt vor dem Beginn')
  if (firm) {
    if (num(v, 'kvbeitr2')) say('KVBEITR2', 'BW02182', 'gibt es seit 2009 nicht mehr')
    if (num(v, 'beitrse')) say('BEITRSE', 'BW02732', 'gibt es seit 2009 nicht mehr')
    if (!minijobOffices.includes(text(v, 'epnr'))) for (const [field, code] of [['kvbeitr6', 'BW02402'], ['rvbeitr5', 'BW02422'], ['beitr', 'BW02802']] as const) if (num(v, field)) say(field.toUpperCase(), code, 'gibt es nur bei der Minijob-Zentrale')
  }
  const land = text(v, 'ldkz')
  if ((!land || land === 'D') && (!/^\d{5}$/.test(text(v, 'plz')) || num(v, 'plz') < 1000)) say('PLZ', at('692'), 'ist keine deutsche Postleitzahl')
  if (!/^S?$/.test(text(v, 'vamm'))) say('VAMM', at('710'), 'darf nur „S“ sein')
  if (!plainText(text(v, 'ds-id'))) say('DS-ID', at('610'), 'enthält unzulässige Zeichen')
  // The description defines the sums, but gives a wrong one no number.
  const part = total(v, firm ? statementParts : { kvbeitr1: 'vzkv1', pvbeitr: 'vzpv', zbp: 'vzzbp' })
  if (signed(v, 'zws', 'vzzws') !== part) say('ZWS', '', 'ist nicht die Summe der Beiträge')
  const extra = firm ? total(v, voluntaryParts) + total(v, { erstaag: 'vzerstu1', beitr2: 'vzbeitr2', beitr3: 'vzbeitr3' }) : 0
  if (signed(v, 'sum', 'vzsum') !== part + extra) say('SUM', '', 'ist nicht die Summe aller Beträge')
}

/** Period of a refund: inside one year, not before the job began, not long after today. */
function periodRules(b: FieldValues, name: string, since: string | null, created: string, say: Say) {
  const [from, to] = [day(b, 'ezeit-vom'), day(b, 'ezeit-bis')]
  if (!from || !to) return
  if (since && from < since) say('EZEIT-VOM', `${name}024`, 'liegt vor dem Beginn der Beschäftigung')
  const latest = addDays(created, name === 'DBAU' ? 1 : 31)
  if (from > latest) say('EZEIT-VOM', { DBAU: 'DBAU026', DBBT: 'DBBT026', DBZU: 'DBZU028' }[name]!, 'liegt zu weit nach der Erstellung')
  if (to < from) say('EZEIT-BIS', `${name}034`, 'liegt vor dem Beginn')
  if (to.slice(0, 4) !== from.slice(0, 4)) say('EZEIT-BIS', name === 'DBZU' ? 'DBZU038' : `${name}036`, 'liegt in einem anderen Jahr als der Beginn')
}
/** Refund of continued pay and of the costs of maternity. */
function claimRules({ v, first, today, say }: RuleCase) {
  const gd = reasonOf(v)
  const [kind, id] = [text(v, 'art-vers'), text(v, 'bbnrkk')]
  if (text(v, 'vernr') !== '06') say('VERNR', 'DSER041', 'muss „06“ sein')
  if (v.absn !== first.absn) say('ABSN', 'DSERv15', 'stimmt nicht mit dem Vorlaufsatz überein')
  if (num(v, 'fekz')) say('FEKZ', 'DSERv35', 'muss 0 sein')
  if (num(v, 'fean')) say('FEAN', 'DSER071', 'muss 0 sein')
  numberRules(text(v, 'vsnr'), say, { area: 'DSER082', digit: 'DSER084' })
  const born = day(v, 'gebda')
  if (born && born > today) say('GEBDA', 'DSER094', 'liegt in der Zukunft')
  if (!isCompanyNumber(text(v, 'bbnrvu'))) say('BBNRVU', 'DSER100', 'ist keine gültige Betriebsnummer')
  if (!plainText(text(v, 'az-vu'))) say('AZ-VU', 'DSER240', 'enthält unzulässige Zeichen')
  // A cancellation repeats what went out: most rules hold only for a claim.
  const cancels = ['DBAU', 'DBBT', 'DBZU'].some((b) => text(block(v, b) ?? {}, 'kennzv') === '1')
  if (kind === '1' && id) say('BBNRKK', 'DSER113', 'muss bei privat Versicherten leer bleiben')
  if (id && !isCompanyNumber(id)) say('BBNRKK', 'DSER110', 'ist keine gültige Betriebsnummer')
  if (!/^0[123]$/.test(gd)) say('GD', 'DSER131', 'muss 01, 02 oder 03 sein')
  const since = day(v, 'besch-seit')
  if (since && since > today) say('BESCH-SEIT', 'DSER142', 'liegt in der Zukunft')
  if (!/^[0-3]$/.test(kind)) say('ART-VERS', 'DSER151', 'ist nicht zulässig')
  if (gd !== '01' && v.ge === 'M') say('GE', 'DSER161', 'passt nicht zu diesem Abgabegrund')
  if (!/^[12]$/.test(text(v, 'apro'))) say('APRO', 'DSER251', 'muss 1 oder 2 sein')
  if (!v['prod-id']) say('PROD-ID', 'DSERv82', 'fehlt')
  if (!v['mod-id']) say('MOD-ID', 'DSERv84', 'fehlt')
  if (!plainText(text(v, 'ds-id'))) say('DS-ID', 'DSER260', 'enthält unzulässige Zeichen')
  const has = (flag: string, b: string) => v[flag] === 'J' && block(v, b)
  for (const [reason, flag, b, code] of [['01', 'mmdbau', 'DBAU', 'DSER182'], ['02', 'mmdbbt', 'DBBT', 'DSER192'], ['03', 'mmdbzu', 'DBZU', 'DSER202']] as const) {
    if (gd === reason && !has(flag, b)) say(flag.toUpperCase(), code, 'muss „J“ sein')
    if (gd !== reason && v[flag] === 'J') say(flag.toUpperCase(), 'DSER132', 'passt nicht zum Abgabegrund')
  }
  if (cancels ? v.mmdbaa !== 'N' : v.mmdbaa !== 'J') say('MMDBAA', cancels ? 'DSER234' : 'DSER233', `muss „${cancels ? 'N' : 'J'}“ sein`)
  if (cancels && !plainText(text(v, 'dsid_ur'))) say('DSID_UR', 'DSER300', 'enthält unzulässige Zeichen')
  if (cancels) {
    if (!v.dsid_ur) say('DSID_UR', '', 'fehlt bei einer Stornierung')
    return
  }
  const stamp = text(v, 'ed')
  const created = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`
  const above = (b: FieldValues, name: string, fields: Record<string, string>) => { for (const [f, nr] of Object.entries(fields)) if (!num(b, f)) say(f.toUpperCase(), `${name}${nr}`, 'muss größer als 0 sein') }
  const paid = (b: FieldValues, name: string, nr: string) => { if (num(b, 'fagant') && !num(b, 'svae')) say('SVAE', `${name}${nr}`, 'fehlt neben den Arbeitgeberanteilen') }
  const sick = block(v, 'DBAU')
  const ban = block(v, 'DBBT')
  const birth = block(v, 'DBZU')
  if (isDate(created)) for (const [b, name] of [[sick, 'DBAU'], [ban, 'DBBT'], [birth, 'DBZU']] as const) if (b) periodRules(b, name, since, created, say)
  if (sick) {
    above(sick, 'DBAU', { eg: '052', ausfallz: '082', fbrutau: '122', esatz: '142', 'eb-u': '152' })
    paid(sick, 'DBAU', '222')
    if (!/^[123]$/.test(text(sick, 'arteg'))) say('ARTEG', 'DBAU062', 'muss 1, 2 oder 3 sein')
    if (sick.urau === '1' && sick.abtg !== 'J') say('ABTG', 'DBAU071', 'muss bei einer Schädigung durch Dritte „J“ sein')
    if (sick.artausfallz === '3' && !num(sick, 'azwoech')) say('AZWOECH', 'DBAU102', 'fehlt bei Arbeitsstunden')
    if (sick.artausfallz === '3' && (num(sick, 'aztgl') < 1 || num(sick, 'aztgl') > 2400)) say('AZTGL', 'DBAU112', 'muss zwischen 0 und 24 Stunden liegen')
    const [last, from] = [day(sick, 'lat'), day(sick, 'ezeit-vom')]
    if (last && from && last >= from) say('LAT', 'DBAU194', 'muss vor dem Beginn der Erstattung liegen')
  }
  if (ban) {
    above(ban, 'DBBT', { fbrutau: '062', 'eb-u': '092' })
    paid(ban, 'DBBT', '142')
    if (num(ban, 'esatz') !== 10000) say('ESATZ', 'DBBT082', 'muss 100 Prozent sein')
    if (!day(ban, 'muten')) say('MUTEN', 'DBBT112', 'fehlt')
  }
  if (birth) {
    above(birth, 'DBZU', { brutmon: '072', nettg: '082', netmon: '092', zumug: '102' })
    const [from, to, first, last] = ['ezeit-vom', 'ezeit-bis', 'sfrist-vom', 'sfrist-bis'].map((f) => day(birth, f))
    if (from && first && from < first) say('EZEIT-VOM', 'DBZU026', 'liegt vor der Schutzfrist')
    if (to && last && to > last) say('EZEIT-BIS', 'DBZU036', 'liegt nach der Schutzfrist')
    if (num(birth, 'netmon') > num(birth, 'brutmon')) say('NETMON', 'DBZU094', 'ist größer als das Brutto')
    if (num(birth, 'netmon') < num(birth, 'nettg')) say('NETMON', 'DBZU096', 'ist kleiner als das Netto je Tag')
    if (!day(birth, 'muten')) say('MUTEN', 'DBZU122', 'fehlt')
  }
  const bank = block(v, 'DBBV')
  if (bank?.übver === '1' && !num(bank, 'vermo')) say('VERMO', 'DBBV024', 'fehlt bei einer Verrechnung')
  if (bank?.übver === '0') {
    const iban = text(bank, 'iban')
    if (!iban) say('IBAN', 'DBBV050', 'fehlt')
    else if (!/^[A-Z]{2}/.test(iban)) say('IBAN', 'DBBV052', 'beginnt nicht mit einem Land')
    else if (iban.startsWith('DE') && !/^DE\d{20}$/.test(iban)) say('IBAN', 'DBBV054', 'enthält unzulässige Zeichen')
    if (iban && !iban.startsWith('DE') && !bank.bic) say('BIC', 'DBBV062', 'fehlt bei einem Konto im Ausland')
    if (!bank['kto-inh']) say('KTO-INH', 'DBBV070', 'fehlt')
  }
}
export const refundRules = { BW02: [statementRules], BW03: [statementRules], DSER: [claimRules, personRules] }
