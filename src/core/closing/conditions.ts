/** Answers for the conditions in checklists.json and anhang.json, e.g. "pos(aktiva.A.II) and not flag(gwg_sofort)". */
export type Facts = Record<'pos' | 'value' | 'flag' | 'legal' | 'size', (name: string) => boolean>

/** not binds strongest, then and, then or; a function with several arguments is true when one of them is. */
export function holds(condition: string, facts: Facts): boolean {
  const tokens = condition.match(/\w+\([^()]*\)|[()]|\w+/g) ?? []
  let at = 0
  const factor = (): boolean => {
    const token = tokens[at++]
    if (token === 'not') return !factor()
    if (token === '(') {
      const inner = either()
      if (tokens[at++] !== ')') throw new Error(`Klammer fehlt: ${condition}`)
      return inner
    }
    if (token === 'always') return true
    const [, name, args] = /^(\w+)\((.*)\)$/.exec(token ?? '') ?? []
    if (!name || !(name in facts)) throw new Error(`Unbekannte Bedingung: ${condition}`)
    return args!.split(',').some((arg) => facts[name as keyof Facts](arg.trim()))
  }
  // Both sides are always read, so that the position in the text moves on.
  const both = (): boolean => {
    let result = factor()
    while (tokens[at] === 'and') (at++, (result = factor() && result))
    return result
  }
  const either = (): boolean => {
    let result = both()
    while (tokens[at] === 'or') (at++, (result = both() || result))
    return result
  }
  const result = either()
  if (at !== tokens.length) throw new Error(`Bedingung nicht lesbar: ${condition}`)
  return result
}
