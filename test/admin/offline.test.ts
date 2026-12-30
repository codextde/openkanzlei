import { expect, test } from 'bun:test'
import { getDocument, getOutside } from '../../src/server/modules/system/outside.ts'

// Names that exist: only the lock of test/offline.ts keeps these from being asked.
test('no test reaches the internet: not by fetch, not by name, not by address', async () => {
  await expect(fetch('https://www.esteuer.de/')).rejects.toThrow('Im Test ist')
  await expect(getOutside(new URL('https://www.gesetze-im-internet.de/robots.txt'))).rejects.toThrow('Im Test ist')
  await expect(getDocument('https://www.gesetze-im-internet.de/')).rejects.toThrow('robots.txt nicht erreichbar')
  await expect(getOutside(new URL('https://93.184.215.14/'))).rejects.toThrow('Im Test ist')
})
