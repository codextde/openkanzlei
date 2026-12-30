// VALIDATORS=<folder> OFFICIAL=<folder> [LIMIT=5000] bun test/invoicing/official.ts
// Compares validate() with the KoSIT validator. Needs Java and:
//   VALIDATORS: validator-*-standalone.jar and xrechnung-*-validator-configuration-* (KoSIT), only read
//   OFFICIAL:   testsuite/ = github.com/itplr-kosit/xrechnung-testsuite, cen/ = github.com/ConnectingEurope/eInvoicing-EN16931, unpacked
// LIMIT is the number of broken invoices per syntax. Working files go to $TMPDIR/openkanzlei-official.
import { join } from 'node:path'
import { type Finding, profileOf, validate } from '../../src/core/einvoice/validate.ts'
import { type Case, groups } from './official/cases.ts'
import { kosit, type Verdict } from './official/kosit.ts'

const { VALIDATORS: tools, OFFICIAL: official, LIMIT, ONLY } = process.env
if (!tools || !official) throw new Error('VALIDATORS und OFFICIAL angeben')
const work = join(process.env.TMPDIR ?? '/tmp', 'openkanzlei-official')

/** Left out on purpose, see the header of validate.ts: they warn only, and none of them is an error to KoSIT. */
const covered = ['UBL-CR-646', 'CII-SR-452', 'CII-SR-453', 'CII-SR-454', 'CII-SR-465', 'CII-SR-466']
const leftOut = (rule: string, weight: string) => weight !== 'error' && /^(UBL-CR|CII-SR|UBL-DT)-/.test(rule) && !covered.includes(rule)
/** Ours alone: the file itself, its schema and its profile. */
const ours = (rule: string) => ['XML', 'XSD', 'PROFIL'].includes(rule)

interface Result {
  c: Case
  mine: Finding[]
  official: Verdict
}
const accepted = (mine: Finding[]) => !mine.some((f) => f.severity === 'error')
/** ZUGFeRD with several earlier invoices, see the header of validate.ts. */
const onPurpose = (mine: Finding[]) => mine.some((f) => f.rule === 'XSD' && f.severity === 'warning')
const set = (list: Iterable<string>) => [...new Set(list)].sort()
function difference({ mine, official: v }: Result): { missing: string[]; extra: string[] } {
  const own = set(mine.filter((f) => !ours(f.rule)).map((f) => `${f.rule} ${f.severity}`))
  const theirs = set([...v.rules].filter(([rule, weight]) => !leftOut(rule, weight)).map(([rule, weight]) => `${rule} ${weight}`))
  return { missing: theirs.filter((r) => !own.includes(r)), extra: own.filter((r) => !theirs.includes(r)) }
}

function print(title: string, results: Result[], note: (r: Result) => string): void {
  if (!results.length) return
  const byNote = Map.groupBy(results, note)
  console.log(`  ${title}: ${results.length}`)
  for (const [key, list] of [...byNote].sort((a, b) => b[1].length - a[1].length).slice(0, 25)) console.log(`    ${String(list.length).padStart(5)}  ${key.slice(0, 230)}\n             z. B. ${list[0]!.c.name}`)
}

let failed = 0
let total = 0
const times: number[] = []
for (const { title, cases: list, rulesOnly } of (await groups(official, Number(LIMIT ?? 5000))).filter((g) => !ONLY || g.title.includes(ONLY))) {
  const cases = list()
  if (!cases.length) throw new Error(`${title}: keine Dateien gefunden`)
  const verdicts = await kosit(tools, work, cases.map((c) => c.xml), rulesOnly)
  const results = cases.map((c, i): Result => {
    const start = performance.now()
    const mine = validate(c.xml)
    times.push(performance.now() - start)
    return { c, mine, official: verdicts[i]! }
  })
  const running = results.filter((r) => r.official.stopped === null)
  const stopped = (why: Verdict['stopped']) => results.filter((r) => r.official.stopped === why)
  const verdict = (r: Result) => accepted(rulesOnly ? r.mine.filter((f) => !ours(f.rule)) : r.mine) === r.official.accepted
  const same = running.filter((r) => verdict(r) && !difference(r).missing.length && !difference(r).extra.length)
  const known = stopped('schema').filter((r) => accepted(r.mine) && onPurpose(r.mine))
  const [wrong, schemaPassed, abortedPassed, noScenario] = [running.filter((r) => !verdict(r)), stopped('schema').filter((r) => accepted(r.mine) && !known.includes(r)), stopped('aborted').filter((r) => accepted(r.mine)), stopped('scenario')]
  total += results.length
  failed += wrong.length + schemaPassed.length + abortedPassed.length + (running.length - same.length)
  console.log(`\n${title}: ${results.length} Dateien`)
  console.log(`  Regeln gelaufen: ${running.length}, Urteil gleich: ${running.length - wrong.length}, Regelnummern gleich: ${same.length}`)
  if (stopped('schema').length) console.log(`  KoSIT endet am XML-Schema: ${stopped('schema').length}, davon nehmen wir an: ${schemaPassed.length}, mit Absicht: ${known.length}`)
  if (stopped('aborted').length) console.log(`  KoSIT bricht mit einem Fehler ab: ${stopped('aborted').length}, davon nehmen wir an: ${abortedPassed.length}`)
  if (noScenario.length) console.log(`  KoSIT kennt das Profil nicht: ${noScenario.length}, davon nehmen wir an: ${noScenario.filter((r) => accepted(r.mine)).length}`)
  print('Urteil verschieden', wrong, (r) => `KoSIT ${r.official.accepted ? 'nimmt an' : 'weist ab'}; ${JSON.stringify(difference(r))}`)
  print('Schema lehnt ab, wir nicht', schemaPassed, (r) => r.official.detail)
  print('KoSIT bricht ab, wir nehmen an', abortedPassed, (r) => r.official.detail)
  print('Schema lässt durch, wir nicht', running.filter((r) => !rulesOnly && r.mine.some((f) => ours(f.rule) && f.severity === 'error')), (r) => r.mine.find((f) => ours(f.rule))!.message)
  print('Profil ohne amtliche Prüfung, wir nehmen an', noScenario.filter((r) => accepted(r.mine)), (r) => profileOf(r.c.xml).name)
  print('Regelnummern verschieden', running.filter((r) => verdict(r) && !same.includes(r)), (r) => `fehlt ${difference(r).missing.join(', ') || '-'}; zu viel ${difference(r).extra.join(', ') || '-'}`)
}
times.sort((a, b) => a - b)
console.log(`\n${total} Dateien, ${failed} Unterschiede. validate(): Median ${times[times.length >> 1]!.toFixed(2)} ms, 99 % unter ${times[Math.floor(times.length * 0.99)]!.toFixed(1)} ms, längste ${times.at(-1)!.toFixed(1)} ms`)
process.exit(failed ? 1 : 0)
