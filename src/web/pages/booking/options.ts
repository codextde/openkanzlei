import { useState } from 'react'
import { useMe } from '../../context.tsx'

export interface BookingOptions {
  keepAccount: boolean
  keepContra: boolean
  doc1: 'empty' | 'same' | 'next'
  keepText: boolean
  keepCosts: boolean
  /** Fill key, text and cost centre as with the last entry on the same pair of accounts. */
  autoFill: boolean
  /** Enter jumps over these. Skonto from the start: whoever types blind would put the text there. */
  skip: string[]
}
const defaults: BookingOptions = { keepAccount: true, keepContra: false, doc1: 'empty', keepText: false, keepCosts: false, autoFill: true, skip: ['discount'] }

/** How the entry line behaves for this person, on this computer. */
export function useBookingOptions(): [BookingOptions, (change: Partial<BookingOptions>) => void] {
  const key = `booking:options:${useMe().id}`
  const [options, setOptions] = useState<BookingOptions>(() => ({ ...defaults, ...JSON.parse(localStorage.getItem(key) ?? '{}') }))
  return [
    options,
    (change) => {
      const next = { ...options, ...change }
      localStorage.setItem(key, JSON.stringify(next))
      setOptions(next)
    },
  ]
}
