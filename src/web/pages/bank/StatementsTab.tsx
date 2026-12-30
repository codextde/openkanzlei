import { Archive, ArchiveRestore, FileText, FolderArchive, Trash2, Upload } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Money, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { ArchiveDialog } from './ArchiveDialog.tsx'
import { ImportDialog } from './ImportDialog.tsx'
import { AccountSelect, useAccount } from './parts.tsx'

const sources: Record<string, string> = { upload: 'Datei', ebics: 'von der Bank', demo: 'Datei' }

export function StatementsTab() {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const { accounts, account, choose } = useAccount()
  const { data } = api.bank.statements.use(account ? { clientId: client.id, accountId: account.id } : false)
  const remove = api.bank.removeStatement.useMutation({ success: 'Der Auszug und seine Umsätze sind gelöscht.' })
  const archive = api.bank.archiveStatement.useMutation({ success: (_, i) => (i.archived ? 'Im Archiv. Die Umsätze werden nicht mehr zum Buchen angeboten.' : 'Die Umsätze stehen jetzt unter Bank zum Buchen.') })
  const [dialog, setDialog] = useState<'import' | 'archive' | null>(null)
  if (!accounts) return <Spinner />
  const gaps = data?.filter((s) => s.gap && !s.short) ?? []
  const short = data?.filter((s) => s.short) ?? []
  return (
    <>
      {account && <Toolbar><AccountSelect accounts={accounts} account={account} choose={choose} /><Spacer />{mayWrite && <><Button icon={FolderArchive} onClick={() => setDialog('archive')}>Archiv einlesen</Button><Button icon={Upload} onClick={() => setDialog('import')}>Auszüge einlesen</Button></>}</Toolbar>}
      {gaps.length > 0 && <Callout tone="warn" title={gaps.length === 1 ? 'Eine Lücke in den Auszügen' : `${gaps.length} Lücken in den Auszügen`}>Lesen Sie die fehlenden Auszüge ein, dann schließen sie sich.</Callout>}
      {short.length > 0 && <Callout tone="warn" title={short.length === 1 ? 'Einem Auszug fehlen Umsätze' : `${short.length} Auszügen fehlen Umsätze`}>Löschen Sie den markierten Auszug und lesen Sie seine Datei noch einmal ein.</Callout>}
      <Card flush className="overflow-hidden">
        <Table rows={account ? data : []} rowKey={(s) => s.id} height="calc(100dvh - 250px)" empty={<Empty title="Noch kein Kontoauszug" action={mayWrite && <><Button look="primary" onClick={() => setDialog('import')}>Auszüge einlesen</Button>{!account && <Button onClick={() => setDialog('archive')}>Archiv einlesen</Button>}</>}>{!account && 'Ein Archiv bringt die Auszüge mehrerer Konten auf einmal mit, als ZIP.'}</Empty>} columns={[
          { key: 'number', label: 'Nr.', width: 64, wide: true },
          { key: 'toDate', label: 'Zeitraum', render: (s) => <div><div>{s.fromDate && s.fromDate !== s.toDate && `${formatDate(s.fromDate)} `}<span className="whitespace-nowrap">{s.fromDate && s.fromDate !== s.toDate && 'bis '}{formatDate(s.toDate)}</span>{Boolean(s.archived) && <span className="md:ml-2"><Badge>Archiv</Badge></span>}</div>{s.gap && <div className="text-sm text-warn">{s.gap}</div>}</div> },
          { key: 'lineCount', label: 'Umsätze', type: 'number', width: 92, wide: true },
          { key: 'opening', label: 'Anfang', type: 'money', width: 124, wide: true, render: (s) => <Money cents={s.opening} signed /> },
          { key: 'lineSum', label: 'Veränderung', type: 'money', width: 124, wide: true, render: (s) => <Money cents={s.lineSum} signed /> },
          { key: 'closing', label: 'Ende', type: 'money', width: 124, render: (s) => <Money cents={s.closing} signed /> },
          { key: 'source', label: 'Quelle', width: 110, wide: true, value: (s) => sources[s.source] ?? s.source },
          { key: 'actions', label: '', width: 116, sortable: false, render: (s) => (
            <span className="flex justify-end">
              {s.documentId && <Button size="sm" look="quiet" icon={FileText} aria-label="Datei öffnen" href={documentUrl(client.id, s.documentId)} />}
              {mayWrite && <Button size="sm" look="quiet" icon={s.archived ? ArchiveRestore : Archive} aria-label={s.archived ? 'Zum Buchen anbieten' : 'Ins Archiv legen'} title={s.archived ? 'Zum Buchen anbieten' : 'Ins Archiv legen'} onClick={() => archive.mutate({ clientId: client.id, id: s.id, archived: !s.archived })} />}
              {mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label="Auszug löschen" onClick={async () => (await confirm({ title: 'Auszug löschen?', text: `Seine ${s.lineCount} Umsätze verschwinden mit. Das geht nur, solange keiner davon gebucht ist.`, action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: s.id })} />}
            </span>
          ) },
        ]} />
      </Card>
      {dialog === 'import' && <ImportDialog accountId={account?.id ?? null} onClose={() => setDialog(null)} onDone={choose} />}
      {dialog === 'archive' && <ArchiveDialog onClose={() => setDialog(null)} />}
    </>
  )
}
