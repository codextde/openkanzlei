import { useState } from 'react'

/** For pages that open with "the first one with something to do": saving changes which one that is, so the page stays with what it showed. */
export function useShown<T>(choose: (shown: T | null) => T | null | undefined): T | null {
  const [shown, setShown] = useState<T | null>(null)
  const now = choose(shown) ?? null
  if (now !== null && now !== shown) setShown(now)
  return now
}
