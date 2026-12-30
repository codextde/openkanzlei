export interface Option {
  value: string
  label: string
  /** Shown right, muted. */
  note?: string
}
const longest = 60
const isNumber = (text: string) => /^\d+$/.test(text)

/**
 * The list below a combobox, best first, and the line that Enter takes. -1 is none of them: typed text that counts as it is,
 * or a whole number that is not in the list and must not turn into a longer one or one that merely contains it.
 */
export function matchOptions(options: Option[], typed: string, free: (text: string) => boolean): { list: Option[]; first: number } {
  const text = typed.trim().toLowerCase()
  if (!text) return { list: options.slice(0, longest), first: -1 }
  const words = text.split(/\s+/)
  const exact: Option[] = []
  const named: Option[] = []
  const starts: Option[] = []
  const begins: Option[] = []
  const others: Option[] = []
  let shortest = Infinity
  for (const option of options) {
    const value = option.value.toLowerCase()
    const label = option.label.toLowerCase()
    if (isNumber(value)) shortest = Math.min(shortest, value.length)
    if (value === text) exact.push(option)
    else if (label === text) named.push(option)
    else if (value.startsWith(text)) starts.push(option)
    else if (label.startsWith(text)) begins.push(option)
    else if (words.every((w) => value.includes(w) || label.includes(w))) others.push(option)
  }
  const list = [...exact, ...named, ...starts, ...begins, ...others].slice(0, longest)
  const missing = isNumber(text) && (text.length >= shortest || (starts.length === 0 && shortest < Infinity))
  return { list, first: exact.length || named.length ? 0 : free(typed.trim()) || missing || !list.length ? -1 : 0 }
}

/** The value that Enter or leaving the field takes; null when the text leads nowhere. */
export const chosen = (list: Option[], index: number, typed: string, free: (text: string) => boolean): string | null =>
  list[index]?.value ?? (typed.trim() === '' || free(typed.trim()) ? typed.trim() : null)
