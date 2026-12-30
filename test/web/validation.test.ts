import { expect, test } from 'bun:test'
import { z } from 'zod'
import { testClient, world } from '../helpers.ts'

const { db, call } = await world()
const say = (schema: z.ZodType, value: unknown) => schema.safeParse(value).error!.issues[0]!.message

test('a broken address does not show the text of the validator', async () => {
  await expect(call('ledger.accounts', { clientId: '1kostenstellen' })).rejects.toThrow('Diese Adresse gibt es nicht.')
  await expect(call('ledger.accounts', { clientId: null })).rejects.toThrow('Diese Adresse gibt es nicht.')
  const { id } = testClient(db)
  await expect(call('ledger.nextPartnerAccount', { clientId: id, kind: 'friend' })).rejects.toThrow('Eine Auswahl gibt es nicht.')
})

test('what a value lacks is said in German; a schema with its own sentence keeps it', () => {
  expect(say(z.string(), undefined)).toBe('Eine Angabe fehlt.')
  expect(say(z.number(), Number.NaN)).toBe('Eine Angabe fehlt.')
  expect(say(z.string().min(1), '')).toBe('Eine Angabe fehlt.')
  expect(say(z.string().min(1, 'Der Name fehlt.'), '')).toBe('Der Name fehlt.')
  expect(say(z.string().max(60), 'x'.repeat(61))).toBe('Ein Text ist zu lang, höchstens 60 Zeichen.')
  expect(say(z.number().int(), 2.5)).toBe('Eine Zahl muss ganz sein.')
  expect(say(z.number().positive(), -1)).toBe('Eine Zahl ist zu klein.')
  expect(say(z.array(z.string()).min(1), [])).toBe('Es fehlt mindestens ein Eintrag.')
  expect(say(z.email(), 'post')).toBe('Das ist keine gültige E-Mail-Adresse.')
  expect(say(z.union([z.string(), z.number()]), true)).toBe('Eine Angabe passt nicht.')
})
