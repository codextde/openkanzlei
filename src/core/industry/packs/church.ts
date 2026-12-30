import rates from '../../../data/industry/church.json' with { type: 'json' }
import { churchAccounts } from '../church/accounts.ts'
import type { Pack, Rate } from '../types.ts'

export const church: Pack = {
  id: 'church',
  name: 'Kirche und Stiftung',
  text: 'Grundstockvermögen, Kapitalerhalt, Umschichtungen, Vermögensübersicht und Betriebe gewerblicher Art.',
  words: /kirch|pfarr|diakon|caritas|stiftung/i,
  legalForms: ['stiftung'],
  accounts: { skr03: churchAccounts('skr03'), skr04: churchAccounts('skr04') },
  rates: rates as Rate[],
}
