import { useState } from 'react'
import { useLocation, useParams } from 'wouter'
import type { SalesKind } from '~/core/einvoice/sales.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Empty, Spinner } from '../../kit/index.ts'
import { Editor } from './Editor.tsx'
import { pathOf, useQueryParam } from './shared.tsx'
import { View } from './View.tsx'

/** One document: drafts open in the editor, finished ones as they went out. */
export default function Document({ kind: fixed }: { kind?: SalesKind }) {
  const client = useClient()
  const { id } = useParams<{ id: string }>()
  const [, navigate] = useLocation()
  const asked = useQueryParam('art')
  const [kind] = useState<SalesKind>(() => fixed ?? (asked === 'order' || asked === 'delivery' || asked === 'quote' ? asked : 'invoice'))
  // The document made on this page: it stays in the open editor when its address changes from "neu" to its number.
  const [created, setCreated] = useState<number | null>(null)
  const number = id === 'neu' ? created : Number(id)
  const detail = api.invoicing.get.use(number ? { clientId: client.id, id: number } : false, { keepPrevious: false })

  if (id === 'neu' || (number === created && detail.data?.doc.status !== 'final')) {
    return <Editor key="new" kind={kind} detail={undefined} onCreated={(made) => (setCreated(made), navigate(pathOf(kind, made), { replace: true }))} />
  }
  if (detail.error) return <Empty title={detail.error.message} action={<Button href="/rechnungen">Zu den Rechnungen</Button>} />
  if (!detail.data) return <Spinner />
  return detail.data.doc.status === 'draft' ? <Editor key={number} kind={detail.data.doc.kind} detail={detail.data} onCreated={() => undefined} /> : <View detail={detail.data} />
}
