import { z } from 'zod'
import { isRealDay } from '../../../module.ts'
import { isSha } from '../../files/service.ts'
import type { Row } from '../importRows.ts'

/** What a JSON column must hold, so that the program can read it. A function where it depends on the row. Keys nobody knows are no fault. */
export type Shape = z.ZodType | ((row: Row) => z.ZodType | null)
export type Shapes = Record<string, Shape>

export const text = z.string()
export const num = z.number()
export const cents = z.number().int()
export const yes = z.boolean()
export const day = z.string().refine(isRealDay, 'Ein Datum gibt es nicht.')
/** Checksum of a stored file. It becomes a path. */
export const sha = z.string().refine(isSha, 'Eine Prüfsumme stimmt nicht.')
export const ids = z.array(z.number().int())
export const words = z.array(text)
/** Has to be JSON; whoever reads it takes any. */
export const any = z.unknown()

export const keysOf = <K extends string>(names: Record<K, unknown>) => z.enum(Object.keys(names) as [K])
/** The content depends on another column of the row. */
export const by = (column: string, kinds: Record<string, z.ZodType>, others: z.ZodType = z.never()) => (row: Row) => kinds[String(row[column])] ?? others

/** With optional fields made plain, so that a missing one is noticed. */
type Plain<T> = T extends (infer E)[] ? Plain<E>[] : T extends object ? { [K in keyof T]-?: Plain<T[K]> } : T
type Same<A, B> = [Plain<A>] extends [Plain<B>] ? ([Plain<B>] extends [Plain<A>] ? unknown : 'something is too much here') : 'something is missing or of another kind here'
/**
 * Ties a shape to the type the program reads. When the type gets a field, a kind or a choice, `bun run typecheck` fails here
 * until the shape knows it too: otherwise exports with the new value would be refused, or a broken one taken in.
 */
export const is = <T>() => <S extends z.ZodType>(shape: S & Same<T, z.output<S>>): S => shape
