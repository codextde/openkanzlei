import { useSyncExternalStore } from 'react'
import type { Out } from '../../api.ts'

export type Book = Out<'cash', 'books'>[number]
export type Line = Out<'cash', 'lines'>['lines'][number]
export type Template = Out<'cash', 'templates'>[number]
export type Report = Out<'cash', 'reports'>['rows'][number]
export type Till = Out<'cash', 'tills'>[number]
export type TillFile = Out<'cash', 'archive'>['files'][number]
export type Finding = Out<'cash', 'findings'>[number]

export const formats = { dsfinvk: 'DSFinV-K', dfka: 'DFKA-Taxonomie', tse: 'TSE-Export' } as const

const narrow = matchMedia('(max-width: 767px)')
/** A phone gets one amount column instead of two. */
export const useNarrow = () => useSyncExternalStore((change) => (narrow.addEventListener('change', change), () => narrow.removeEventListener('change', change)), () => narrow.matches)
