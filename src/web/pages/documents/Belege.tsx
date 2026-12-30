import { useMe } from '../../context.tsx'
import { ClientInbox } from './ClientInbox.tsx'
import { StaffInbox } from './StaffInbox.tsx'

export default function Belege() {
  return useMe().kind === 'staff' ? <StaffInbox /> : <ClientInbox />
}
