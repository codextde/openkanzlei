import { z } from 'zod'
import { type DocumentKind, documentKinds } from '../files/service.ts'

export const zKind = z.enum(Object.keys(documentKinds) as [DocumentKind, ...DocumentKind[]])
export const short = (max: number) => z.string().trim().max(max)
