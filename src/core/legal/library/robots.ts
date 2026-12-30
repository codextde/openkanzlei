/** What a robots.txt says to one program (RFC 9309). */
export interface Robots {
  rules: { allow: boolean; path: string }[]
  /** Seconds between two requests. */
  delay: number
}
export const everything: Robots = { rules: [], delay: 0 }

const longestLine = 2000
/** The groups that name the program count together; without one, those for "*". */
export function readRobots(text: string, agent: string): Robots {
  const groups: { agents: string[]; rules: Robots['rules']; delay: number }[] = []
  let open = false
  for (const line of text.slice(0, 500_000).split(/\r\n?|\n/)) {
    const rule = line.slice(0, longestLine).split('#', 1)[0]!
    const colon = rule.indexOf(':')
    const [name, value] = [rule.slice(0, Math.max(0, colon)).trim().toLowerCase(), rule.slice(colon + 1).trim()]
    if (name === 'user-agent') {
      if (!open) groups.push({ agents: [], rules: [], delay: 0 })
      groups.at(-1)!.agents.push(value.toLowerCase())
      open = true
      continue
    }
    const group = groups.at(-1)
    if (!group || !['allow', 'disallow', 'crawl-delay'].includes(name)) continue
    open = false
    if (name === 'crawl-delay') group.delay = Number(value) || 0
    // A rule cut off at the limit covers more than was meant: fine for a ban, not for a permission.
    else if (value && !(name === 'allow' && line.length > longestLine)) group.rules.push({ allow: name === 'allow', path: value })
  }
  const own = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().includes(a)))
  const mine = own.length ? own : groups.filter((g) => g.agents.includes('*'))
  return { rules: mine.flatMap((g) => g.rules), delay: Math.max(0, ...mine.map((g) => g.delay)) }
}

/** "*" stands for anything, "$" for the end. Walks through the parts, so that no pattern can take long. */
function fits(pattern: string, path: string): boolean {
  const ends = pattern.endsWith('$')
  const parts = (ends ? pattern.slice(0, -1) : pattern).split('*')
  if (!path.startsWith(parts[0]!)) return false
  let at = parts[0]!.length
  for (const [n, part] of parts.slice(1).entries()) {
    const last = n === parts.length - 2
    const found = last && ends ? (path.length - part.length >= at && path.endsWith(part) ? path.length - part.length : -1) : path.indexOf(part, at)
    if (found < 0) return false
    at = found + part.length
  }
  return !ends || at === path.length
}
/** The longest rule decides, and between two of the same length the friendly one. */
export function mayFetch(robots: Robots, path: string): boolean {
  const hits = robots.rules.filter((r) => fits(r.path, path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))
  return hits[0]?.allow ?? true
}
