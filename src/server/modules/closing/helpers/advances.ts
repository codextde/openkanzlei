import { z } from 'zod'
import { advanceClearing } from '../../../../core/ledger/expand.ts'
import { balanceWithout, type Helper } from './frame.ts'

/** "Gegenkonto zu sonstigen Vermögensgegenständen bei Buchungen über Debitorenkonto": takes the claim out of the receivables, the open items stay. */
const contra = { skr03: '1498', skr04: '1258' } as const

/** Down payments that are billed but not paid are a pending transaction: neither a receivable nor a liability. */
export const advances: Helper<Record<string, never>> = {
  title: 'Unbezahlte Abschlagsrechnungen',
  law: '§ 252 Abs. 1 Nr. 4 HGB',
  applies: (client) => client.profitMethod === 'bilanz',
  input: z.object({}),
  plan: (s) => {
    const clearing = s.chart.std(advanceClearing[s.client.chart])
    const amount = -balanceWithout(s, 'advances', clearing)
    if (amount === 0) return { steps: [], drafts: [], notes: [] }
    return {
      steps: [{ label: `Saldo ${clearing} am Jahresende`, amount }],
      drafts: [{ key: 'open', debit: clearing, credit: s.chart.std(contra[s.client.chart]), amount, text: 'Unbezahlte Abschlagsrechnungen verrechnet' }],
      notes: ['Eine berechnete, aber nicht bezahlte Anzahlung ist ein schwebendes Geschäft. Forderung und Gegenposten fallen in der Bilanz weg, unter Offene Posten bleibt die Rechnung stehen.'],
    }
  },
}
