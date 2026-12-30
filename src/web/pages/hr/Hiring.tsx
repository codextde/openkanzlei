import { UserRoundPlus } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { useCan } from '../../context.tsx'
import { Button, Page, Tabs } from '../../kit/index.ts'
import { Applicants } from './Applicants.tsx'
import { Joiners } from './Joiners.tsx'

/** From the application to the first working day. */
export default function Hiring() {
  const write = useCan('lohn:write')
  const [params, setParams] = useSearchParams()
  // Links to a questionnaire carry its id only.
  const tab = params.get('tab') === 'eintritte' || params.get('id') ? 'eintritte' : 'bewerber'
  const [adding, setAdding] = useState(false)
  return (
    <Page title="Bewerber und Eintritte" actions={write && <Button look="primary" icon={UserRoundPlus} onClick={() => setAdding(true)}>{tab === 'bewerber' ? 'Bewerbung erfassen' : 'Mitarbeiter einladen'}</Button>}>
      <Tabs value={tab} onChange={(t) => (setAdding(false), setParams(t === 'bewerber' ? {} : { tab: t }, { replace: true }))} items={[{ value: 'bewerber', label: 'Bewerber' }, { value: 'eintritte', label: 'Eintritte' }]} />
      {tab === 'bewerber' ? <Applicants adding={adding} onAdded={() => setAdding(false)} /> : <Joiners adding={adding} onAdded={() => setAdding(false)} />}
    </Page>
  )
}
