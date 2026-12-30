import { states as stateNames } from '../../../core/advisory/calc/types.ts'
import { extendsName, sameName, type Word, wordsOf } from '../../../core/tax/notices/town.ts'
import { stateKeys } from '../../../core/tax/property/municipal.ts'
import list from '../../../data/steuer/hebesaetze.json'
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'

interface Municipality {
  /** Amtlicher Gemeindeschlüssel */
  ags: string
  /** Some have the very same name; then with the state and the key. */
  name: string
  words: Word[]
  /** The name with state and key. */
  twin?: Word[]
}
const states = Object.fromEntries(Object.entries(stateKeys).map(([state, key]) => [key, stateNames[state as keyof typeof stateKeys]]))
let loaded: Municipality[] | undefined
const municipalities = () => (loaded ??= [...Map.groupBy(list.rates.split(';').map((line) => {
  const [ags, long] = line.split('|') as [string, string]
  return { ags, name: long.split(',')[0]!.trim() }
}), (m) => m.name).values()].flatMap((same) => same.map(({ ags, name }): Municipality => {
  const words = wordsOf(name)
  if (same.length === 1) return { ags, name, words }
  const whole = `${name} (${states[ags.slice(0, 2)]}, ${ags})`
  return { ags, name: whole, words, twin: wordsOf(whole) }
})))
const exactly = (name: Word[]) => municipalities().filter((m) => sameName(m.words, name))
/** Every municipality a name can mean: those it is short for, otherwise the one it says more about than the list. */
function meant(name: Word[]): Municipality[] {
  const chosen = municipalities().filter((m) => m.twin && sameName(m.twin, name))
  if (chosen.length) return chosen
  const whole = municipalities().filter((m) => extendsName(name, m.words))
  return whole.length ? whole : municipalities().filter((m) => extendsName(m.words, name))
}

/** Whether two whole names are those of one town. In doubt: no. */
export function isTown(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)]
  if (sameName(x, y)) return true
  if (!extendsName(x, y) && !extendsName(y, x)) return false
  const [m, n] = [meant(x), meant(y)]
  return m.length === 1 && n.length === 1 && m[0]!.ags === n[0]!.ags
}

export interface Town {
  /** Its name on the tax account: the one it has there already, however a notice spells it. */
  town: string
  /** More than one town can be meant. Then somebody has to choose. */
  choices: string[]
}
/**
 * Which town a name means. It rests on the names on the account and the list of all municipalities, never on where the client is or has a business today:
 * the same notice means the same town in a year. `ags`: the key a digital notice brings along; it decides unless the letterhead names another town.
 */
export function findTown(db: Db, clientId: number, given: string | null | undefined, ags?: string | null): Town {
  const read = given?.trim() ?? ''
  const keyed = municipalities().find((m) => m.ags === ags && (!read || extendsName(wordsOf(read), m.words) || extendsName(m.words, wordsOf(read))))
  const name = keyed?.name ?? read
  if (!name) return { town: '', choices: [] }
  const words = wordsOf(name)
  const towns = db.all<{ town: string }>("SELECT DISTINCT town FROM taxDues WHERE clientId = $id AND town <> '' UNION SELECT DISTINCT town FROM taxAssessments WHERE clientId = $id AND town <> ''", { id: clientId }).map((r) => ({ ...r, words: wordsOf(r.town) }))
  const known = towns.find((t) => sameName(t.words, words))
  if (known) return { town: known.town, choices: [] }
  const fitting = keyed ? [keyed] : meant(words)
  const near = towns.filter((t) => extendsName(words, t.words) || extendsName(t.words, words)).flatMap(({ town, words: ours }) => {
    const exact = exactly(ours)
    const own = exact.length === 1 ? exact : meant(ours)
    const apart = own.length > 0 && fitting.length > 0 && !own.some((m) => fitting.some((f) => f.ags === m.ags))
    return apart ? [] : [{ town, own, sure: own.length === 1 && fitting.length === 1 }]
  })
  if (near.length === 1 && near[0]!.sure) return { town: near[0]!.town, choices: [] }
  if (!near.length && (fitting.length < 2 || exactly(words).length === 1)) return { town: name, choices: [] }
  const others = fitting.filter((f) => !near.some(({ own }) => own.length === 1 && own[0]!.ags === f.ags)).map((m) => m.name)
  return { town: name, choices: [...new Set([...near.map((n) => n.town), ...(fitting.length < 2 ? [name] : others)])] }
}

/** The town a paper is entered for. `sure`: somebody chose it, so that a name that is short for another one stands for itself. */
export function townOf(db: Db, clientId: number, name: string | null | undefined, sure = false): string {
  const { town, choices } = findTown(db, clientId, name)
  if (!sure && choices.length) throw new AppError(`„${town}“ kann mehrere Gemeinden meinen: ${choices.slice(0, 4).join(', ')}${choices.length > 4 ? ' und andere' : ''}. Bitte wählen Sie die richtige.`, 'town')
  return town
}
