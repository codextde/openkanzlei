import type { z } from 'zod'
import { client, type ClientCtx, type Permission, type Proc, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { requireStaff } from '../../portal/service.ts'
import { requireOpenYear } from '../helpers/frame.ts'

type Shape = z.ZodRawShape
type Sent<S extends Shape> = keyof S extends never ? {} : z.input<z.ZodObject<S>>
export type YearCtx = ClientCtx & { fy: FiscalYear }

/** The workbench of the firm: a year of a client, never for the client's own people. They get the finished papers in the portal. */
export const inYear = <S extends Shape, O>(permission: Permission, shape: S, run: (c: YearCtx, i: z.output<z.ZodObject<S>>) => O | Promise<O>): Proc<Sent<S> & { clientId: number; fiscalYearId: number }, Awaited<O>> =>
  client(permission, { fiscalYearId: zId, ...shape }, (c, i) => {
    requireStaff(c.user)
    const { fiscalYearId } = i as unknown as { fiscalYearId: number }
    return run({ ...c, can: c.can.bind(c), audit: c.audit.bind(c), fy: fiscalYear(c.db, c.clientId, fiscalYearId) }, i as never)
  }) as never

/** Changes figures or texts of the accounts, so the year has to be open. */
export const openYear = <S extends Shape, O>(permission: Permission, shape: S, run: (c: YearCtx, i: z.output<z.ZodObject<S>>) => O | Promise<O>) =>
  inYear(permission, shape, (c, i) => {
    requireOpenYear(c.fy)
    return run(c, i)
  })
