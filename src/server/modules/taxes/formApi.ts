import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { getClient } from '../../access.ts'
import { AppError, client, type LegalForm, legalForms, zDate } from '../../module.ts'
import { fiscalYears, saveClientSetting } from '../clients/index.ts'
import { requireStaff } from '../portal/service.ts'
import { formHistory } from './formChange.ts'
import { refreshTotals } from './returns.ts'

export const formApi = {
  /** Legal forms the client had before; `open` as long as nobody has said since when the new one counts. */
  forms: client('steuern:read', {}, (c) => {
    const { list, open } = formHistory(c.db, c.client)
    return { list: list.map((f) => ({ ...f, label: legalForms[f.legalForm] })), open: open !== null, changedAt: open?.at ?? null, now: legalForms[c.client.legalForm] }
  }),
  /** An empty list says that the change only corrected a mistake. */
  saveForms: client('steuern:write', { list: z.array(z.object({ legalForm: z.enum(Object.keys(legalForms) as [LegalForm]), until: zDate })).max(10) }, (c, i) => {
    requireStaff(c.user)
    const list = [...i.list].sort((a, b) => a.until.localeCompare(b.until))
    if (list.some((f) => f.until > today())) throw new AppError('Der Tag liegt in der Zukunft.', 'until')
    if (list.some((f, n) => f.legalForm === (list[n + 1]?.legalForm ?? c.client.legalForm))) throw new AppError('Vorher und nachher ist es dieselbe Rechtsform.', 'legalForm')
    const ends = fiscalYears(c.db, c.clientId).map((y) => y.end)
    if (list.some((f) => !f.until.endsWith('-12-31') && !ends.includes(f.until))) throw new AppError('Der Wechsel zählt für die Steuern zum Ende eines Wirtschaftsjahres. Bitte zuerst das Wirtschaftsjahr zu diesem Tag beenden.', 'until')
    saveClientSetting(c.db, c.clientId, 'taxes.forms', { list })
    c.audit('save', 'client', c.clientId, { list })
    const now = getClient(c.db, c.clientId)
    for (const r of c.db.all<{ id: number }>("SELECT id FROM taxReturns WHERE clientId = ? AND kind <> 'other' AND status NOT IN ('filed','assessed')", [c.clientId])) refreshTotals(c.db, now, r.id)
    return true
  }),
}
