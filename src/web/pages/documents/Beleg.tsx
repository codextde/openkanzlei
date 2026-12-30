import { useParams } from 'wouter'
import { useMe } from '../../context.tsx'
import { ClientDocument } from './ClientDocument.tsx'
import { Review } from './Review.tsx'

export default function Beleg() {
  const id = Number(useParams<{ id: string }>().id)
  return useMe().kind === 'staff' ? <Review key={id} id={id} /> : <ClientDocument id={id} />
}
