import { isIban } from '../checks.ts'
import { addDays, addMonths, endOfMonth } from '../dates.ts'
import { isCompanyNumber } from './checks.ts'
import { block, day, num, numberRules, personRules, plainText, type RuleCase, text } from './svRules.ts'

/** Rules of the Zahlstellen-Meldeverfahren: DSVZ 5.03 and DSZK of 18 August 2026. */
export const isPayerNumber = (nr: string): boolean => /^10[678]\d{5}$/.test(nr)

function pensionRules(c: RuleCase) {
  const { v, first, say } = c
  const at = block(v, 'DBZK')
  const cancels = at?.kennzst === 'J'
  if (text(v, 'vernr') !== '05') say('VERNR', 'DSVZ042', 'muss „05“ sein')
  if (!cancels && v.absn !== first.absn) say('ABSN', 'DSVZv15', 'stimmt nicht mit dem Vorlaufsatz überein')
  if (num(v, 'fekz')) say('FEKZ', 'DSVZ063', 'muss 0 sein')
  if (num(v, 'fean')) say('FEAN', 'DSVZ072', 'muss 0 sein')
  if (!isPayerNumber(text(v, 'bbnrvu'))) say('BBNRVU', 'DSVZ140', 'ist keine Zahlstellennummer')
  if (!plainText(text(v, 'azvu'))) say('AZVU', 'DSVZ150', 'enthält unzulässige Zeichen')
  if (!isCompanyNumber(text(v, 'bbnrkk'))) say('BBNRKK', 'DSVZ170', 'ist keine gültige Betriebsnummer')
  if (v.bbnrkk !== v.epnr) say('BBNRKK', 'DSVZ180', 'muss dem Empfänger entsprechen')
  const office = text(v, 'bbnras')
  if (office && !isPayerNumber(office) && !isCompanyNumber(office)) say('BBNRAS', 'DSVZ190', 'ist keine gültige Betriebsnummer')
  if (text(v, 'gd') !== '01') say('GD', 'DSVZ232', 'muss „01“ sein')
  if (!cancels && !v['prod-id']) say('PROD-ID', 'DSVZ250', 'fehlt')
  if (!cancels && !v['mod-id']) say('MOD-ID', 'DSVZ252', 'fehlt')
  if (!cancels && !v['datensatz-id']) say('DATENSATZ-ID', 'DSVZ256', 'fehlt')
  if (!cancels && !plainText(text(v, 'datensatz-id'))) say('DATENSATZ-ID', 'DSVZ254', 'enthält unzulässige Zeichen')
  if (v.mmzk !== 'J') say('MMZK', 'DSVZ260', 'muss „J“ sein')
  if (v.mmkz !== 'N') say('MMKZ', 'DSVZ300', 'muss „N“ sein')
  if (!cancels && v.mmga !== 'J') say('MMGA', 'DSVZ281', 'muss „J“ sein')
  if (!cancels && v.mman !== 'J') say('MMAN', 'DSVZ322', 'muss „J“ sein')
  if (!v.vsnr && !['1', '5'].includes(text(at ?? {}, 'gd'))) say('VSNR', 'DSVZ400', 'fehlt, das geht nur beim Beginn')
  numberRules(text(v, 'vsnr'), say, { area: 'DSVZ404', digit: 'DSVZ408' })
  const born = block(v, 'DBGA')
  if (born && text(born, 'gbdt') > c.today.replaceAll('-', '')) say('GBDT', 'DBGA106', 'liegt in der Zukunft')
  if (at) amountRules(v, at, say)
  personRules(c)
}

function amountRules(v: RuleCase['v'], at: RuleCase['v'], say: RuleCase['say']) {
  const gd = text(at, 'gd')
  const created = day(v, 'ed')
  const [from, to, changed, paid, spread, spreadEnd] = ['vbbg', 'vben', 'vbaen', 'kapausbg', 'kapzrbg', 'kapzren'].map((f) => day(at, f))
  const [monthly, capital] = [num(at, 'vbbetr'), num(at, 'kapbetr')]
  if (!/^[1235]$/.test(gd)) say('GD', 'DBZK020', 'muss 1, 2, 3 oder 5 sein')
  if ((gd === '1' || gd === '5') && !from) say('VBBG', 'DBZK037', 'fehlt oder ist kein Datum')
  if (gd !== '5' && from && created && from > endOfMonth(addMonths(created, 3))) say('VBBG', 'DBZK038', 'liegt mehr als drei Monate voraus')
  if (gd === '3' && !to) say('VBEN', 'DBZK047', 'fehlt oder ist kein Datum')
  if (to && from && to < from) say('VBEN', 'DBZK048', 'liegt vor dem Beginn')
  if (gd !== '3' && to) say('VBEN', 'DBZK049', 'gibt es nur beim Ende')
  if (gd === '5' && changed) say('VBAEN', 'DBZK060', 'ist hier nicht zulässig')
  if (changed && from && changed <= from) say('VBAEN', 'DBZK068', 'liegt nicht nach dem Beginn')
  if (gd === '2' && !changed) say('VBAEN', 'DBZK069', 'fehlt oder ist kein Datum')
  if ((gd === '1' || gd === '2') && (capital > 0) === (monthly > 0)) say('VBBETR', 'DBZK071', capital > 0 ? 'muss neben einer Kapitalleistung 0 sein' : 'fehlt')
  if ((gd === '3' || gd === '5') && monthly) say('VBBETR', 'DBZK072', 'muss hier 0 sein')
  if (capital && !paid) say('KAPAUSBG', 'DBZK080', 'fehlt bei einer Kapitalleistung')
  if (capital && !spread) say('KAPZRBG', 'DBZK090', 'fehlt bei einer Kapitalleistung')
  if (spread && !spreadEnd) say('KAPZREN', 'DBZK100', 'fehlt bei einer Kapitalleistung')
  if (gd !== '1') for (const [field, code] of [['kapausbg', 'DBZK082'], ['kapzrbg', 'DBZK092'], ['kapzren', 'DBZK102'], ['kapbetr', 'DBZK115']] as const) if (num(at, field)) say(field.toUpperCase(), code, 'gibt es nur beim Beginn')
  if (!monthly && paid && !capital) say('KAPBETR', 'DBZK112', 'fehlt')
  const [kind, own, orphan] = ['art-vb', 'antaus', 'waisenle'].map((f) => num(at, f))
  if (at.kennzst === 'J') return
  if (kind === 5 && own !== 1 && own !== 2) say('ANTAUS', 'DBZK152', 'muss 1 oder 2 sein')
  if (kind === 0 && own) say('ANTAUS', 'DBZK154', 'muss 0 sein')
  if (kind === 5 && orphan) say('WAISENLE', 'DBZK162', 'gibt es bei Betriebsrenten nicht')
}

function accountRules({ v, first, say }: RuleCase) {
  const cancels = v.kennzst === 'J'
  const gd = text(v, 'gd')
  if (text(v, 'vernr') !== '01') say('VERNR', 'DSZK040', 'muss „01“ sein')
  if (v.absn !== first.absn) say('ABSN', 'DSZKv15', 'stimmt nicht mit dem Vorlaufsatz überein')
  if (!isCompanyNumber(text(v, 'epnr'))) say('EPNR', 'DSZK030', 'ist keine gültige Betriebsnummer')
  if (!plainText(text(v, 'ds-id'))) say('DS-ID', 'DSZK062', 'enthält unzulässige Zeichen')
  if (cancels && !v.dsid_ur) say('DSID_UR', 'DSZK070', 'fehlt bei einer Stornierung')
  if (num(v, 'fekz')) say('FEKZ', 'DSZKv60', 'muss 0 sein')
  if (!isPayerNumber(text(v, 'bbnrvu'))) say('BBNRVU', 'DSZK090', 'ist keine Zahlstellennummer')
  if (!plainText(text(v, 'az-vu'))) say('AZ-VU', 'DSZK100', 'enthält unzulässige Zeichen')
  if (v.bbnras && !isCompanyNumber(text(v, 'bbnras'))) say('BBNRAS', 'DSZK110', 'ist keine gültige Betriebsnummer')
  if (gd === '01' && v.mmgd !== 'J') say('MMGD', 'DSZK134', 'muss bei der ersten Meldung „J“ sein')
  const [base, post, helper, debit] = ['DBGD', 'DBKO', 'DBDL', 'DBSL'].map((b) => block(v, b))
  if (base && gd === '01' && day(base, 'dtga')) say('DTGA', 'DBGD012', 'gibt es nur bei einer Änderung')
  for (const [b, codes] of [[post, { first: 'DBKO012', change: 'DBKO014', zip: 'DBKO020' }], [helper, { first: '', change: 'DBDL012', zip: 'DBDL060' }]] as const) {
    if (!b || b.kennzl === 'J') continue
    if (gd === '02' && !day(b, 'dtga')) say('DTGA', codes.change, 'fehlt bei einer Änderung')
    if (gd === '01' && codes.first && day(b, 'dtga')) say('DTGA', codes.first, 'gibt es nur bei einer Änderung')
    if (!b.ldkz && !(/^\d{5}$/.test(text(b, 'plz')) && Number(b.plz) >= 1000)) say('PLZ', codes.zip, 'ist keine deutsche Postleitzahl')
  }
  if (debit) {
    const [creditor, iban, created, from] = [text(debit, 'glid'), text(debit, 'iban'), day(v, 'ed'), day(debit, 'dtga')]
    if (!/^[A-Z]{2}\d\d[A-Za-z0-9]+$/.test(creditor)) say('GLID', 'DBSL022', 'ist keine Gläubiger-Identifikationsnummer')
    else if (creditor.startsWith('DE') && !/^.{7}\d{11}$/.test(creditor)) say('GLID', 'DBSL024', 'ist keine Gläubiger-Identifikationsnummer')
    if (!isIban(iban)) say('IBAN', 'DBSL052', 'stimmt nicht')
    if (debit.kennzw === 'J' && created && (!from || from < addDays(created, 6))) say('DTGA', 'DBSL012', 'liegt weniger als sechs Tage voraus')
    if (!cancels && !/^[JN]$/.test(text(debit, 'kennzw'))) say('KENNZW', 'DBSL062', 'muss J oder N sein')
  }
}
export const pensionNoticeRules = { DSVZ: [pensionRules], DSZK: [accountRules] }
