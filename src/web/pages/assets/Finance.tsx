import { useState } from 'react'
import { FileText, Plus } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Page, Tabs } from '../../kit/index.ts'
import { LeaseForm } from './LeaseForm.tsx'
import { Leases } from './Leases.tsx'
import { LoanForm } from './LoanForm.tsx'
import { Loans } from './Loans.tsx'
import { reportUrl, useMainBook } from './parts.tsx'

export default function Finance() {
  const client = useClient()
  const main = useMainBook()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  const view = params.get('art') === 'leasing' ? 'leasing' : 'darlehen'
  return (
    <Page title="Darlehen und Leasing" actions={<><Button icon={FileText} href={reportUrl(client.id, 'verpflichtungen', year.id, main)}>Restlaufzeiten</Button>{mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>{view === 'leasing' ? 'Neuer Vertrag' : 'Neues Darlehen'}</Button>}</>}>
      <Tabs value={view} onChange={(v) => setParams(v === 'leasing' ? { art: 'leasing' } : {}, { replace: true })} items={[{ value: 'darlehen', label: 'Darlehen' }, { value: 'leasing', label: 'Leasing' }]} />
      {view === 'leasing' ? <Leases onAdd={() => setAdding(true)} /> : <Loans onAdd={() => setAdding(true)} />}
      {adding && (view === 'leasing' ? <LeaseForm onClose={() => setAdding(false)} /> : <LoanForm onClose={() => setAdding(false)} />)}
    </Page>
  )
}
