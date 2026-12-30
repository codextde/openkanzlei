import { addDays, addMonths, diffDays } from '../dates.ts'
import { isActivityKey, isCompanyNumber } from './checks.ts'
import type { FieldValues, Say } from './recordFormat.ts'
import { block, day, firmAddress, num, numberRules, personRules, type RuleCase, text } from './svRules.ts'

/** Rules for the certificates of the Bundesagentur (DSAB, DSEU and DSNE, ASCII 4.6). */
const list = (v: FieldValues, name: string) => (v[name] as FieldValues[] | undefined) ?? []
const yesNo = (v: FieldValues, field: string) => /^[JN]$/.test(text(v, field))

function common({ r, v, first, today, say }: RuleCase) {
  const code = (n: string) => `${r.name}${n}`
  if (text(v, 'vernr') !== '04') say('VERNR', code('044'), 'muss „04“ sein')
  if (text(v, 'vf') !== 'ALG') say('VF', code('007'), 'muss „ALG“ sein')
  if (v.absn !== first.absn) say('ABSN', code('020'), 'stimmt nicht mit dem Vorlaufsatz überein')
  if (text(first, 'epnr') !== '76665732') say('EPNR', 'VOSZv30', 'muss 76665732 sein')
  if ((day(v, 'ed') ?? '') > today) say('ED', code('054'), 'liegt in der Zukunft')
  if (num(v, 'fekz')) say('FEKZ', code('065'), 'muss 0 sein')
  if (num(v, 'fean')) say('FEAN', code('073'), 'muss 0 sein')
  numberRules(text(v, 'vsnr'), say, { area: code('084'), digit: code('088') })
  if (!v.vsnr) say('VSNR', code('082'), 'fehlt')
  if (!isCompanyNumber(text(v, 'bbnrvu'))) say('BBNRVU', code('142'), 'ist keine gültige Betriebsnummer')
  if (v.bbnras && !isCompanyNumber(text(v, 'bbnras'))) say('BBNRAS', code('190'), 'ist keine gültige Betriebsnummer')
  if (!v.dsid) say('DSID', code('004'), 'fehlt')
  const began = day(v, 'avbeg')
  if (!began) say('AVBEG', code('012'), 'ist kein Datum')
  else if (began < addMonths(today, -1200)) say('AVBEG', code('014'), 'liegt mehr als hundert Jahre zurück')
  const firm = block(v, 'DBAG')
  if (firm) {
    if (!firm.name1ag) say('NAME1AG', 'DBAG010', 'fehlt')
    if (text(firm, 'agldkz') === 'D' && (!/^\d{5}$/.test(text(firm, 'agplz')) || num(firm, 'agplz') < 1000)) say('AGPLZ', 'DBAG020', 'ist keine deutsche Postleitzahl')
    if (!firm.agort) say('AGORT', 'DBAG130', 'fehlt')
    if (!firm.agstr) say('AGSTR', 'DBAG158', 'fehlt')
    firmAddress(firm, say)
    for (const [name, phone, mail, codes] of [['agape', 'agtele', 'agemaile', ['DBAG228', 'DBAG210', 'DBAG232']], ['agapp', 'agtelp', 'agemailp', ['DBAG230', 'DBAG216', 'DBAG234']]] as const) {
      if (firm[name] && !firm[phone]) say(phone.toUpperCase(), codes[0], 'fehlt')
      if (firm[mail] && !/^[^@\s]+@[^@\s]+$/.test(text(firm, mail))) say(mail.toUpperCase(), codes[1], 'ist keine E-Mail-Adresse')
      if (firm[mail] && !firm[name]) say(mail.toUpperCase(), codes[2], 'steht ohne Namen')
    }
    if (!firm.agape && !firm.agapp) say('AGAPP', 'DBAG240', 'fehlt, wenn kein anderer Ansprechpartner genannt ist')
  }
  const place = block(v, 'DBAB')
  if (place) {
    const home = !place.bortldkz || place.bortldkz === 'D'
    if (home && !/^\d{5}$/.test(text(place, 'bplz'))) say('BPLZ', 'DBAB020', 'ist keine deutsche Postleitzahl')
    if (!place.bort) say('BORT', 'DBAB120', 'fehlt')
  }
  const insured = block(v, 'DBSA')
  if (insured && !isActivityKey(text(insured, 'ttsc'))) say('TTSC', 'DBSA040', 'ist kein Tätigkeitsschlüssel')
  if (insured && !/^\d{4}$/.test(text(insured, 'bygra'))) say('BYGRA', 'DBSA010', 'ist keine Beitragsgruppe')
}

/** Insurance and tax class of both Arbeitsbescheinigungen. */
function statusRules({ r, v, say }: RuleCase) {
  const began = day(v, 'avbeg') ?? ''
  const insured = block(v, 'DBSA')
  if (insured) {
    if (!num(insured, 'persgra')) say('PERSGRA', 'DBSA020', 'fehlt')
    if (r.name === 'DSEU' && insured.knapprv) say('KNAPPRV', 'DBSA027', 'muss leer bleiben')
    if (r.name === 'DSAB' && !yesNo(insured, 'knapprv')) say('KNAPPRV', 'DBSA025', 'muss J oder N sein')
    if (insured.knapprv === 'J' && !day(insured, 'knapprvbeg')) say('KNAPPRVBEG', 'DBSA035', 'fehlt')
  }
  const tax = list(v, 'DBSE')
  if (!tax.length) say('MMSE', `${r.name}665`, 'muss mindestens 1 sein')
  if (tax.filter((t) => !day(t, 'aestedatbeg')).length !== 1) say('AESTEDATBEG', 'DBSE040', 'muss genau einmal leer sein')
  for (const t of tax) {
    if (!/^[0-6]$/.test(text(t, 'stkl'))) say('STKL', 'DBSE022', 'muss 0 bis 6 sein')
    if (num(t, 'fkt') >= 1000) say('FKT', 'DBSE027', 'muss kleiner als 1 sein')
    if (num(t, 'fkt') && t.stkl !== '4') say('FKT', 'DBSE029', 'gibt es nur mit Steuerklasse IV')
    if (num(t, 'kindfrb') % 5) say('KINDFRB', 'DBSE032', 'muss auf 0 oder 5 enden')
  }
  for (const s of list(v, 'DBSB')) {
    if ((day(s, 'persbygrbeg') ?? '') < began) say('PERSBYGRBEG', 'DBSB010', 'liegt vor dem Beginn des Arbeitsverhältnisses')
    if (!/^\d{4}$/.test(text(s, 'bygrb'))) say('BYGRB', 'DBSB020', 'ist keine Beitragsgruppe')
    if (!/^\d{3}$/.test(text(s, 'persgrb'))) say('PERSGRB', 'DBSB025', 'ist keine Personengruppe')
  }
}

function workRules({ v, say }: RuleCase) {
  const began = day(v, 'avbeg') ?? ''
  const end = block(v, 'DBKE')
  const last = end && `${text(end, 'avletztrl').slice(0, 4)}-${text(end, 'avletztrl').slice(4)}`
  const hours = list(v, 'DBAZ')
  if (!hours.length) say('MMAZ', 'DSAB667', 'muss mindestens 1 sein')
  if (hours.filter((h) => !num(h, 'azaegr')).length !== 1) say('AZAEGR', 'DBAZ217', 'muss genau einmal leer sein')
  for (const h of hours) {
    const reason = num(h, 'azaegr')
    if (!num(h, 'azwoech') && reason !== 2 && reason !== 11) say('AZWOECH', 'DBAZ071', 'fehlt')
    if (!num(h, 'azvg') && [1, 2, 5, 6, 8].includes(reason)) say('AZVG', 'DBAZ212', 'fehlt')
    if (!reason && num(h, 'azvg')) say('AZAEGR', 'DBAZ216', 'fehlt neben den Stunden vergleichbarer Mitarbeiter')
    if (reason > 12) say('AZAEGR', 'DBAZ219', 'muss 1 bis 12 sein')
    if (reason && !day(h, 'azaebeg')) say('AZAEBEG', 'DBAZ220', 'fehlt')
  }
  const pays = list(v, 'DBEN')
  if (!pays.length) say('MMEN', 'DSAB668', 'muss mindestens 1 sein')
  for (const p of pays) payRules(p, { began, ended: (end && day(end, 'avend')) ?? null, last }, say)
  gapRules(v, began, (end && day(end, 'avend')) ?? null, say)
  if (end) endRules(end, list(v, 'DBFZ').some((g) => num(g, 'fehlart') === 11), say)
}

function payRules(p: FieldValues, job: { began: string; ended: string | null; last: string | null }, say: Say) {
  const [from, to] = [day(p, 'monatbeg'), day(p, 'monatend')]
  if (from && from < job.began) say('MONATBEG', 'DBEN614', 'liegt vor dem Beginn des Arbeitsverhältnisses')
  if (from && job.ended && from > job.ended) say('MONATBEG', 'DBEN616', 'liegt nach dem Ende des Arbeitsverhältnisses')
  if (to && to < job.began) say('MONATEND', 'DBEN624', 'liegt vor dem Beginn des Arbeitsverhältnisses')
  if (to && job.last && to.slice(0, 7) > job.last) say('MONATEND', 'DBEN625', 'liegt nach der letzten Abrechnung')
  if (from && to && to < from) say('MONATEND', 'DBEN630', 'liegt vor dem Beginn')
  if (from && to && to > addMonths(from, 1)) say('MONATEND', 'DBEN632', 'liegt mehr als einen Monat nach dem Beginn')
  if (from && from < '2025-01-01' ? !/^[WO]$/.test(text(p, 'kennzrk')) : p.kennzrk) say('KENNZRK', from && from < '2025-01-01' ? 'DBEN045' : 'DBEN046', from && from < '2025-01-01' ? 'muss W oder O sein' : 'ist seit 2025 leer')
  const why = num(p, 'fibgr')
  if (num(p, 'fibr') ? ![1, 2, 3, 5, 6].includes(why) : why) say('FIBGR', num(p, 'fibr') ? 'DBEN761' : 'DBEN762', num(p, 'fibr') ? 'fehlt oder ist nicht zulässig' : 'steht ohne fiktives Brutto')
  if (!yesNo(p, 'mia')) say('MIA', 'DBEN725', 'muss J oder N sein')
  if (p.mia === 'J' && !day(p, 'miabeg')) say('MIABEG', 'DBEN730', 'fehlt')
  if (day(p, 'miabeg') && !day(p, 'miaend')) say('MIAEND', 'DBEN760', 'fehlt')
  if (day(p, 'miabeg') && day(p, 'miaend') && day(p, 'miabeg')! > day(p, 'miaend')!) say('MIABEG', 'DBEN745', 'liegt nach dem Ende')
}

function gapRules(v: FieldValues, began: string, ended: string | null, say: Say) {
  const gaps = list(v, 'DBFZ').map((g) => ({ from: day(g, 'fehlbeg'), to: day(g, 'fehlend'), kind: num(g, 'fehlart') })).sort((a, b) => (a.from ?? '').localeCompare(b.from ?? ''))
  gaps.forEach((g, n) => {
    if (g.kind < 1 || g.kind > 16) say('FEHLART', 'DBFZ074', 'muss 1 bis 16 sein')
    if (g.from && g.from < began) say('FEHLBEG', 'DBFZ046', 'liegt vor dem Beginn des Arbeitsverhältnisses')
    if (!g.to && g.kind !== 11) say('FEHLEND', 'DBFZ140', 'fehlt')
    if (g.from && g.to && g.to < g.from) say('FEHLEND', 'DBFZ110', 'liegt vor dem Beginn')
    if (g.to && ended && g.to > ended) say('FEHLEND', 'DBFZ120', 'liegt nach dem Ende des Arbeitsverhältnisses')
    if (g.kind === 15 && (g.from ?? '') < '2020-01-01') say('FEHLBEG', 'DBFZ077', 'gibt es für diese Art erst ab 2020')
    if (g.kind === 16 && (g.from ?? '') < '2020-03-30') say('FEHLBEG', 'DBFZ078', 'gibt es für diese Art erst ab dem 30.03.2020')
    if (g.kind === 16 && g.from && g.to && diffDays(g.from, g.to) > 140) say('FEHLEND', 'DBFZ150', 'liegt mehr als 140 Tage nach dem Beginn')
    const before = gaps[n - 1]
    if (before && g.from && (!before.to || before.to >= g.from)) say('FEHLBEG', 'DBFZ042', 'überschneidet sich mit einer anderen Fehlzeit')
  })
}

/** Field, error number, and when it may not be empty. */
type Needed = [string, string, boolean]
function endRules(k: FieldValues, exhausted: boolean, say: Say) {
  const by = num(k, 'avkuedu')
  const is = (field: string, value = 'J') => k[field] === value
  const date = (field: string) => day(k, field)
  const has = (field: string) => /[^ 0]/.test(text(k, field))
  const [limited, ordered] = [is('avbfr') || is('avbfr', 'Z'), by >= 1 && by <= 5]
  const given = date('avkueam') !== null
  const needed: Needed[] = [
    ['avend', 'DBKE023', !date('avuwfwzbeg') && !exhausted], ['bvend', 'DBKE025', true], ['avbfschr', 'DBKE011', limited], ['avbfursp', 'DBKE042', limited], ['avbfabschl', 'DBKE052', limited], ['vlbav', 'DBKE056', limited], ['avbfabvl', 'DBKE065', is('vlbav')], ['avbfrl', 'DBKE075', limited], ['bfhg', 'DBKE357', date('avbfabvl') !== null],
    ['avkueam', 'DBKE082', !limited && by !== 6 && !exhausted], ['avkuedu', 'DBKE104', given], ['avuwfwzbeg', 'DBKE087', is('avuwfwz')], ['avkuesch', 'DBKE112', by === 1], ['avkuebetr', 'DBKE122', [1, 3, 5].includes(by)], ['avkueschukl', 'DBKE132', by === 1], ['avkuezust', 'DBKE140', by === 1], ['avkueal', 'DBKE152', [1, 3, 5].includes(by)], ['avkuealam', 'DBKE162', is('avkueal')], ['avamdat', 'DBKE172', is('avkuealam')],
    ['avkuezvb', 'DBKE192', ordered], ['saw', 'DBKE202', [1, 4, 5].includes(by)], ['agkueam', 'DBKE222', by === 3 || by === 5], ['agkuezu', 'DBKE235', date('agkueam') !== null], ['ka', 'DBKE272', ordered], ['kau', 'DBKE281', is('ka')], ['kauaug', 'DBKE284', is('kau')], ['okgl', 'DBKE291', ordered], ['okglfg', 'DBKE293', is('okgl')],
    ['kf', is('kau') ? 'DBKE244' : 'DBKE242', given && (!is('kau') || is('kauaug'))], ['kfze', 'DBKE250', has('kf')], ['kfbz', 'DBKE264', has('kf')],
    ['avenlzg', 'DBKE305', ['avenlz', 'bvegen', 'avenuag', 'avenvl'].some((f) => is(f, 'U'))], ['abfhoe', 'DBKE307', is('abf')], ['betzu', 'DBKE308', is('abf')], ['bvegenb', 'DBKE316', is('bvegen')], ['bvenur', 'DBKE323', is('avenuag')], ['avenvgb', 'DBKE334', is('avenvl')], ['avenvg', 'DBKE341', is('avenvl')], ['abfgez', 'DBKE355', is('abf') && by >= 2 && by <= 5],
  ]
  for (const [field, code, when] of needed) if (when && !has(field)) say(field.toUpperCase(), code, 'fehlt')
  for (const [field, code] of [['avbfschr', 'DBKE012'], ['vlbav', 'DBKE054'], ['avbfrl', 'DBKE070'], ['avuwfwz', 'DBKE085'], ['avkuesch', 'DBKE110'], ['avkuebetr', 'DBKE120'], ['avkueal', 'DBKE150'], ['avkuealam', 'DBKE160'], ['avkuezvb', 'DBKE190'], ['ka', 'DBKE270'], ['kau', 'DBKE280'], ['kauaug', 'DBKE282'], ['okgl', 'DBKE290'], ['okglfg', 'DBKE292'], ['abfmonat', 'DBKE350'], ['abfgez', 'DBKE352']] as const) if (k[field] && !yesNo(k, field)) say(field.toUpperCase(), code, 'muss J oder N sein')
  if (!/^[JNZ]$/.test(text(k, 'avbfr'))) say('AVBFR', 'DBKE010', 'muss J, N oder Z sein')
  if (k.saw && !/^[JNE]$/.test(text(k, 'saw'))) say('SAW', 'DBKE200', 'muss J, N oder E sein')
  if (k.avkueschukl && !/^[JNU]$/.test(text(k, 'avkueschukl'))) say('AVKUESCHUKL', 'DBKE130', 'muss J, N oder U sein')
  if (by > 6) say('AVKUEDU', 'DBKE102', 'muss 1 bis 6 sein')
  if (num(k, 'avkuezust') > 2) say('AVKUEZUST', 'DBKE142', 'muss 1 oder 2 sein')
  if (num(k, 'kfze') > 4) say('KFZE', 'DBKE252', 'muss 1 bis 4 sein')
  if (num(k, 'kfbz') > 7) say('KFBZ', 'DBKE262', 'muss 1 bis 7 sein')
  if (num(k, 'avenlzg') > 4) say('AVENLZG', 'DBKE304', 'muss 1 bis 4 sein')
  if (k.sawprsc && k.saw !== 'J') say('SAWPRSC', 'DBKE214', 'steht ohne Sozialauswahl')
  for (const [field, code] of [['abf', 'DBKE314'], ['bvegen', 'DBKE318'], ['avenuag', 'DBKE319'], ['avenvl', 'DBKE322']] as const) if (is(field) && !is('avenlz')) say(field.toUpperCase(), code, 'passt nicht zur Angabe, ob Leistungen gezahlt werden')
  if (num(k, 'abfhoe') && !is('abf')) say('ABFHOE', 'DBKE309', 'steht ohne Abfindung')
  const [left, ended, paidTo] = [date('bvend'), date('avend'), date('bvegenb')]
  if (paidTo && left && paidTo <= left) say('BVEGENB', 'DBKE315', 'muss nach dem Ende der Beschäftigung liegen')
  if (date('bvenur') && ended && date('bvenur')! <= ended) say('BVENUR', 'DBKE321', 'muss nach dem Ende des Arbeitsverhältnisses liegen')
  const last = text(k, 'avletztrl')
  if (!/^\d{4}(0[1-9]|1[0-2])$/.test(last)) say('AVLETZTRL', 'DBKE092', 'ist kein Monat')
  else {
    const free = date('avuwfwzbeg')
    const limit = free && left && addDays(left, 1) === free ? ended : left
    if (limit && last > limit.slice(0, 7).replace('-', '')) say('AVLETZTRL', 'DBKE096', 'liegt nach dem Ende der Beschäftigung')
  }
}

function abroadRules({ v, say }: RuleCase) {
  const began = day(v, 'avbeg') ?? ''
  const end = block(v, 'DBKU')
  const ended = (end && day(end, 'avend')) ?? null
  const hours = list(v, 'DBEZ')
  if (!hours.length) say('MMZU', 'DSEU667', 'muss mindestens 1 sein')
  if (hours.filter((h) => !num(h, 'azaegr')).length !== 1) say('AZAEGR', 'DBEZ217', 'muss genau einmal leer sein')
  if (hours.filter((h) => num(h, 'azduwoech')).length !== 1) say('AZDUWOECH', 'DBEZ245', 'muss genau einmal gefüllt sein')
  if (hours.filter((h) => num(h, 'atduwoe')).length !== 1) say('ATDUWOE', 'DBEZ255', 'muss genau einmal gefüllt sein')
  for (const h of hours) {
    if (!num(h, 'azwoech')) say('AZWOECH', 'DBEZ070', 'fehlt')
    if (num(h, 'azaegr') > 12) say('AZAEGR', 'DBEZ219', 'muss 1 bis 12 sein')
    if (num(h, 'azaegr') && !day(h, 'azaebeg')) say('AZAEBEG', 'DBEZ220', 'fehlt')
    if (num(h, 'atduwoe') > 700) say('ATDUWOE', 'DBEZ250', 'muss 0,01 bis 7,00 sein')
  }
  const pays = list(v, 'DBEE')
  if (!pays.length) say('MMEE', 'DSEU668', 'muss mindestens 1 sein')
  for (const p of pays) {
    const [from, to] = [day(p, 'monatbegeu'), day(p, 'monatendeu')]
    if (from && from < began) say('MONATBEGEU', 'DBEE614', 'liegt vor dem Beginn des Arbeitsverhältnisses')
    if (from && ended && from > ended) say('MONATBEGEU', 'DBEE616', 'liegt nach dem Ende des Arbeitsverhältnisses')
    if (to && ended && to > ended) say('MONATENDEU', 'DBEE625', 'liegt nach dem Ende des Arbeitsverhältnisses')
    if (from && to && to < from) say('MONATENDEU', 'DBEE630', 'liegt vor dem Beginn')
    if (from && to && to > addMonths(from, 1)) say('MONATENDEU', 'DBEE632', 'liegt mehr als einen Monat nach dem Beginn')
  }
  gapRules(v, began, ended, say)
  if (end) abroadEndRules(end, list(v, 'DBFZ').some((g) => num(g, 'fehlart') === 11), say)
}
function abroadEndRules(k: FieldValues, exhausted: boolean, say: Say) {
  const by = num(k, 'avkuedu')
  const is = (field: string, value = 'J') => k[field] === value
  const date = (field: string) => day(k, field)
  const limited = is('avbfr') || is('avbfr', 'Z')
  const needed: Needed[] = [
    ['avend', 'DBKU023', !date('avuwfwzbeg') && !exhausted], ['bvend', 'DBKU025', true], ['avbfursp', 'DBKU012', limited], ['avuwfwzbeg', 'DBKU087', is('avuwfwz')], ['avkueam', 'DBKU094', !limited && by !== 6 && !exhausted], ['avkuedu', 'DBKU104', date('avkueam') !== null],
    ['avkuebetr', 'DBKU122', [1, 3, 5].includes(by)], ['avkueschukl', 'DBKU132', by === 1], ['avkueal', 'DBKU152', [1, 3, 5].includes(by)], ['avenlzg', 'DBKU305', ['avenlz', 'bvegen', 'avenuag'].some((f) => is(f, 'U'))], ['abfhoe', 'DBKU308', is('abf')], ['betzu', 'DBKU307', is('abf')], ['bvegenb', 'DBKU316', is('bvegen')],
    ['urltageav', 'DBKU325', is('avenuag')], ['avenur', 'DBKU336', is('avenuag')], ['uaghoe', 'DBKU340', is('avenuag')], ['kf', 'DBKU351', date('avkueam') !== null], ['kfze', 'DBKU352', num(k, 'kf') > 0], ['kfbz', 'DBKU358', num(k, 'kf') > 0],
  ]
  for (const [field, code, when] of needed) if (when && !/[^ 0]/.test(text(k, field))) say(field.toUpperCase(), code, 'fehlt')
  if (!/^[JNZ]$/.test(text(k, 'avbfr'))) say('AVBFR', 'DBKU010', 'muss J, N oder Z sein')
  if (by > 6) say('AVKUEDU', 'DBKU103', 'muss 1 bis 6 sein')
  for (const [field, code] of [['abf', 'DBKU314'], ['bvegen', 'DBKU318'], ['avenuag', 'DBKU319']] as const) if (is(field) && !is('avenlz')) say(field.toUpperCase(), code, 'passt nicht zur Angabe, ob Leistungen gezahlt werden')
  if (num(k, 'abfhoe') && !is('abf')) say('ABFHOE', 'DBKU309', 'steht ohne Abfindung')
  if (num(k, 'avverz') > 7) say('AVVERZ', 'DBKU332', 'muss 0 bis 7 sein')
  const [left, ended] = [date('bvend'), date('avend')]
  if (date('bvegenb') && left && date('bvegenb')! <= left) say('BVEGENB', 'DBKU315', 'muss nach dem Ende der Beschäftigung liegen')
  if (date('avenur') && ended && date('avenur')! <= ended) say('AVENUR', 'DBKU338', 'muss nach dem Ende des Arbeitsverhältnisses liegen')
}

function sideRules({ v, say }: RuleCase) {
  const began = day(v, 'avbeg') ?? ''
  const insured = block(v, 'DBSA')
  if (insured && num(insured, 'persgra')) say('PERSGRA', 'DBSA022', 'muss leer bleiben')
  if (insured?.knapprv) say('KNAPPRV', 'DBSA027', 'muss leer bleiben')
  const n = block(v, 'DBNE')
  if (!n) return
  const [from, to, ended] = [day(n, 'monatbeg'), day(n, 'monatend'), day(n, 'avend')]
  if (ended && ended < began) say('AVEND', 'DBNE012', 'liegt vor dem Beginn des Arbeitsverhältnisses')
  if (from && from < began) say('MONATBEG', 'DBNE020', 'liegt vor dem Beginn des Arbeitsverhältnisses')
  if (to && to < began) say('MONATEND', 'DBNE030', 'liegt vor dem Beginn des Arbeitsverhältnisses')
  if (to && ended && to > ended) say('MONATEND', 'DBNE032', 'liegt nach dem Ende des Arbeitsverhältnisses')
  if (from && to && to < from) say('MONATEND', 'DBNE034', 'liegt vor dem Beginn')
  if (from && to && to.slice(0, 7) !== from.slice(0, 7)) say('MONATEND', 'DBNE036', 'liegt in einem anderen Monat')
  const [onceFrom, onceTo] = [day(n, 'svbregebeg'), day(n, 'svbregeend')]
  if (num(n, 'nettoeinmal') && !onceFrom) say('SVBREGEBEG', 'DBNE103', 'fehlt')
  if (onceFrom && !onceTo) say('SVBREGEEND', 'DBNE104', 'fehlt')
  if (onceFrom && onceTo && onceTo < onceFrom) say('SVBREGEEND', 'DBNE107', 'liegt vor dem Beginn')
  if (!num(n, 'nettoeinmal') && (num(n, 'svbrege') || onceFrom)) say('NETTOEINMAL', num(n, 'svbrege') ? 'DBNE120' : 'DBNE122', 'fehlt')
  if (!num(n, 'azwoech')) say('AZWOECH', 'DBNE130', 'fehlt')
  if (num(n, 'ttaufent') > 1) say('TTAUFENT', 'DBNE131', 'muss 0 oder 1 sein')
  for (const [field, code] of [['mifa', 'DBNE040'], ['bvunfort', 'DBNE141'], ['bvunfortu', 'DBNE142']] as const) if (!yesNo(n, field)) say(field.toUpperCase(), code, 'muss J oder N sein')
  if (n.bvunfort === 'J' && n.bvunfortu === 'J') say('BVUNFORT', 'DBNE143', 'passt nicht zur anderen Angabe über die Fortdauer')
}

export const agencyRules: Record<string, ((c: RuleCase) => void)[]> = { DSAB: [common, statusRules, workRules, personRules], DSEU: [common, statusRules, abroadRules, personRules], DSNE: [common, sideRules, personRules] }
