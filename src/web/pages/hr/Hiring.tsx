import { UserRoundPlus } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { useCan } from '../../context.tsx'
import { Button, Page, Tabs } from '../../kit/index.ts'
import { Applicants } from './Applicants.tsx'
import { Joiners } from './Joiners.tsx'
import { Openings } from './Openings.tsx'

const actions = { stellen: 'Stelle ausschreiben', bewerber: 'Bewerbung erfassen', eintritte: 'Mitarbeiter einladen' }
type Tab = keyof typeof actions

/** From the opening to the first working day. */
export default function Hiring() {
  const write = useCan('lohn:write')
  const [params, setParams] = useSearchParams()
  // Links to a questionnaire carry its id only.
  const tab: Tab = params.get('tab') === 'eintritte' || params.get('id') ? 'eintritte' : params.get('tab') === 'stellen' ? 'stellen' : 'bewerber'
  const [adding, setAdding] = useState(false)
  return (
    <Page title="Bewerber und Eintritte" actions={write && <Button look="primary" icon={UserRoundPlus} onClick={() => setAdding(true)}>{actions[tab]}</Button>}>
      <Tabs value={tab} onChange={(t) => (setAdding(false), setParams(t === 'bewerber' ? {} : { tab: t }, { replace: true }))} items={[{ value: 'stellen', label: 'Stellen' }, { value: 'bewerber', label: 'Bewerber' }, { value: 'eintritte', label: 'Eintritte' }]} />
      {tab === 'stellen' ? <Openings adding={adding} onAdded={() => setAdding(false)} /> : tab === 'bewerber' ? <Applicants adding={adding} onAdded={() => setAdding(false)} /> : <Joiners adding={adding} onAdded={() => setAdding(false)} />}
    </Page>
  )
}
