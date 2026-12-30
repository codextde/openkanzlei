import { isDate } from '../dates.ts'
import type { EubpFinding, EubpValues } from './eubpFormat.ts'
import type { Parsed } from './recordFormat.ts'

/** Rules between the fields of one record, from the column "Fehlerprüfung" of Anlage 1 and 2 (3.5.0). */

const signed = (v: EubpValues, field: string, sign = `v${field}`): number => Number(v[field] || 0) * (v[sign] === '-' ? -1 : 1)
const list = (v: EubpValues, field: string): EubpValues[] => (v[field] as EubpValues[] | undefined) ?? []
type Say = (field: string, code: string, text: string) => void

/** Contributions of a Beitragsnachweis up to the Zwischensumme, with the fields of their signs. */
export const statementParts = { kvbeitr1: 'vzkv1', kvbeitr3: 'vzkv3', pvbeitr: 'vzpv', rvbeitr1: 'vzrv1', zbp: 'vzzbp', avbeitr1: 'vzav1', rvbeitr3: 'vzrv3', insgu: 'vzinsg', avbeitr2: 'vzav2', u1: 'vzu1', u2: 'vzu2', kvbeitr6: 'vzkv6', rvbeitr5: 'vzrv5', beitr: 'vzbeitr' } as const
export const voluntaryParts = { kvbeitrf: 'vzkvf', pvbeitrf: 'vzpvf', zbf: 'vzzbf' } as const
const sum = (v: EubpValues, parts: Record<string, string>) => Object.entries(parts).reduce((n, [field, sign]) => n + signed(v, field, sign), 0)

function payLine(l: EubpValues, say: Say) {
  const [use, side] = [String(l.kennzverw ?? ''), l.kennzbruttonetto]
  if (use === '3' && side !== '0') say('KENNZBRUTTONETTO', 'DSLA671', `muss bei der Infolohnart ${l.la} „0“ sein`)
  const flags = [['kennzsv', 'DSLA677'], ['kennzuv', 'DSLA682'], ['kennzsteuer', 'DSLA687']] as const
  for (const [field, code] of flags) {
    const empty = !l[field]
    if (side === '0' && use !== '3' && empty) say(field.toUpperCase(), code, `fehlt bei der Bruttolohnart ${l.la}`)
    if ((side === '1' || use === '3') && !empty) say(field.toUpperCase(), code, `muss bei der Lohnart ${l.la} leer sein`)
  }
  if (use === '3') for (const [field, code] of [['kennzstpfl', 'DSLA691'], ['kennzpauschsteuer', 'DSLA696']] as const) if (l[field]) say(field.toUpperCase(), code, `muss bei der Infolohnart ${l.la} leer sein`)
}

function pay(v: EubpValues, say: Say) {
  const month = `${v.kj}-${v.km}`
  const at = (name: string) => `${name} (${v.km}/${v.kj})`
  if (!isDate(`${month}-${v.tagvon}`)) say('TAGVON', 'DSLA186', at('ergibt kein Datum'))
  if (!isDate(`${month}-${v.tagbis}`) || Number(v.tagbis) < Number(v.tagvon)) say('TAGBIS', 'DSLA188', at('ergibt kein Datum oder liegt vor dem Beginn'))
  if (!v.svtg && !['kvtg', 'rvtg', 'avtg', 'pvtg'].every((k) => v[k])) say('SVTG', 'DSLA217', at('fehlt'))
  const health = Number(v.bygrkv)
  if (health >= 1 && health <= 5 && !v.zbpsatz) say('ZBPSATZ', 'DSLA254', at('fehlt, der Zusatzbeitragssatz der Kasse ist unbekannt'))
  if ((health === 0 || health === 6 || health === 9) && v.zbpsatz) say('ZBPSATZ', 'DSLA254', at('muss leer sein'))
  if (v.kennzpvz === 'J' && v['kinder-unter-25'] !== '0') say('KINDER-UNTER-25', 'DSLA234', at('passt nicht zum Zuschlag für Kinderlose'))
  if (v.bbnrezu2 === 'J' && !v.bbnrezu) say('BBNREZU2', 'DSLA244', at('braucht eine Einzugsstelle'))
  for (const l of list(v, 'anla')) payLine(l, say)
}

export function checkContent(r: Parsed): EubpFinding[] {
  const findings: EubpFinding[] = []
  const who = r.name === 'DSAN' || r.name === 'DSLA' ? String(r.values.azvu || r.values.vsnr || '') : null
  const say: Say = (field, code, text) => void findings.push({ record: r.name, line: r.line, who, field, code, text })
  const v = r.values
  if (r.name === 'DSAN' && !v.azvu && !v.vsnr) say('AZVU', 'DSAN090', 'oder die Versicherungsnummer muss angegeben sein')
  if (r.name === 'DSLA') for (const x of list(v, 'anabrech')) pay(x, say)
  if (r.name === 'DSBN') for (const x of list(v, 'anbnw')) {
    if (String(x.zrend) < String(x.zrbeg)) say('ZREND', 'DSBN184', 'liegt vor dem Beginn')
    const until = sum(x, statementParts)
    if (signed(x, 'zws', 'vzzws') !== until) say('ZWS', 'DSBN270', `stimmt nicht mit den Beiträgen überein (${x.zrbeg})`)
    if (signed(x, 'sum', 'vzsum') !== until + sum(x, voluntaryParts) - signed(x, 'erstaag', 'vzerstu1')) say('SUM', 'DSBN295', `stimmt nicht mit den Beiträgen überein (${x.zrbeg})`)
  }
  if (r.name === 'DSKB') for (const field of ['soll', 'haben']) if (signed(v, field) !== list(v, 'anbuch').reduce((n, b) => n + signed(b, field), 0)) say(field.toUpperCase(), field === 'soll' ? 'DSKB145' : 'DSKB150', `des Kontos ${v.ktonr} ist nicht die Summe seiner Buchungen`)
  return findings
}
