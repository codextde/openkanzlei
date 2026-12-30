import { useContext } from 'react'
import { api } from '../api.ts'
import { ClientContext, useMe, useRights } from '../context.tsx'
import type { PageDef } from '../registry.ts'

/** Counts of the receipts. A new one is read first; until then the numbers are fetched often. */
export function useReceiptCounts(clientId: number | false) {
  const input = clientId !== false && { clientId }
  const counts = api.documents.counts.use(input, { refetchInterval: 60_000 })
  api.documents.counts.use(counts.data?.reading ? input : false, { refetchInterval: 2500 })
  return counts
}

/** What waits for the people of the client, by page: the numbers in the menu. */
export function useWaiting(): Partial<Record<PageDef['path'], number>> {
  const client = useContext(ClientContext)?.client
  const outside = useMe().kind === 'client'
  const may = useRights()
  const id = outside && client !== undefined && client.id
  const { data: start } = api.portal.start.use(id && may('stammdaten:read') ? { clientId: id } : false, { refetchInterval: 60_000 })
  const { data: receipts } = useReceiptCounts(may('belege:read') && id)
  return {
    '/anfragen': start && start.questions.length + start.documents.length,
    '/freigaben': start?.approvals.length,
    '/nachrichten': start?.messages.length,
    '/belege': receipts && receipts.toCheck + receipts.questions,
    '/rechnungsfreigabe': receipts?.mine,
  }
}
