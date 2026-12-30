import data from '../../data/lohn/sv-verzeichnisse.json' with { type: 'json' }
import { isCompanyNumber, isFirmNumber, isSenderNumber } from './checks.ts'
import type { FieldValues, Say } from './recordFormat.ts'
import { day, num, type RuleCase, text } from './svRules.ts'

/** Annahmestelle of the accident insurance carriers. */
export const proofReceiver = '95783331'

function sharedRules({ r, v, today, say }: RuleCase) {
  const code = (nr: string) => `${r.name}${nr}`
  if (text(v, 'epnr') !== proofReceiver) say('EPNR', code('020'), `muss ${proofReceiver} sein`)
  if (!isSenderNumber(text(v, 'absn'))) say('ABSN', code('010'), 'ist keine Betriebsnummer')
  if (num(v, r.name === 'DSLN' ? 'vernrln' : 'vernras') !== 2) say('VERNR', code('032'), 'muss „02“ sein')
  if (num(v, 'fekz') || num(v, 'fean')) say('FEKZ', code('071'), 'muss 0 sein')
  if (!num(v, 'unrs')) say('UNRS', code('213'), 'fehlt')
  else if (!isFirmNumber(text(v, 'unrs'))) say('UNRS', code('215'), 'ist keine gültige Unternehmensnummer')
  if (num(v, 'pin') <= 9999) say('PIN', code('221'), 'muss fünf Stellen haben')
  const [year, latest] = [num(v, 'jahr'), Number(today.slice(0, 4)) + (today.slice(5) > '10-31' ? 1 : 0)]
  if (year <= 2015) say('JAHR', code('231'), 'ist zu früh')
  if (year > latest) say('JAHR', code('232'), 'liegt in der Zukunft')
  if (!isCompanyNumber(text(v, 'bbnrlb'))) say('BBNRLB', code('240'), 'ist keine Betriebsnummer')
  if (!isCompanyNumber(text(v, 'bbnras'))) say('BBNRAS', code('241'), 'ist keine Betriebsnummer')
}
function proofRules({ v, say }: RuleCase) {
  if (!/^UV0[135678]$/.test(text(v, 'mdgrund'))) say('MDGRUND', 'DSLN250', 'ist nicht zulässig')
  // A cancellation carries no figures.
  if (v.kennzst === 'J') return
  for (const [field, missing, other] of [['zrvon', 'DSLN204', 'DSLN205'], ['zrbis', 'DSLN207', 'DSLN208']] as const) {
    const d = day(v, field)
    if (!d) say(field.toUpperCase(), missing, 'fehlt')
    else if (Number(d.slice(0, 4)) !== num(v, 'jahr')) say(field.toUpperCase(), other, 'liegt nicht im Meldejahr')
  }
  if (!data.accidentOffices[text(v, 'bbnruv') as keyof typeof data.accidentOffices]) say('BBNRUV', v.bbnruv ? 'DSLN201' : 'DSLN200', v.bbnruv ? 'gehört keinem Unfallversicherungsträger' : 'fehlt')
  const reason = text(v, 'uvgrund')
  if (reason && reason !== 'A09') say('UVGRUND', 'DSLN260', 'ist nicht zulässig')
  if (reason && !data.accidentByHead.includes(text(v, 'bbnruv'))) say('BBNRUV', 'DSLN202', 'rechnet nach dem Entgelt ab')
  const rows = (v.list ?? []) as FieldValues[]
  if (!rows.length) say('ANUV', 'DSLN268', 'muss mindestens 1 sein')
  for (const row of rows) rowRules(row, text(v, 'bbnruv'), reason, say)
}
/** BG BAU and BGN also use the classes of other carriers. */
const mixed = ['14066582', '63800761']
function rowRules(row: FieldValues, carrier: string, reason: string, say: Say) {
  if (text(row, 'bbnrgt') !== carrier && !mixed.includes(carrier)) say('BBNRGT', 'DSLN271', 'muss dem Unfallversicherungsträger entsprechen')
  if (!row.gtst) say('GTST', 'DSLN280', 'fehlt')
  if (reason && num(row, 'uvegsumm')) say('UVEGSUMM', 'DSLN285', 'muss bei diesem Grund 0 sein')
}
export const accidentProofRules = { DSAS: [sharedRules], DSLN: [sharedRules, proofRules] }
