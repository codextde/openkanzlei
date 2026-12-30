import { useState } from 'react'
import { Link } from 'wouter'
import { useCan, useMe } from '../../context.tsx'
import { EntrySheet } from '../booking/EntrySheet.tsx'
import { DocumentSheet } from '../documents/DocumentSheet.tsx'
import { lawPlace } from '../legal/lawPlace.ts'
import { Markdown } from './Markdown.tsx'

/** An answer with its links to accounts, entries, documents, statutes and decisions. */
export function Answer({ text }: { text: string }) {
  const [open, setOpen] = useState<{ kind: 'buchung' | 'beleg'; id: number } | null>(null)
  const maySeeBooks = useCan('rewe:read')
  const maySeeDocuments = useCan('belege:read')
  const staff = useMe().kind === 'staff'
  return (
    <>
      <Markdown text={text} link={({ kind, target, text: label }) => {
        if (kind === 'gesetz' || kind === 'urteil') return staff ? <Link href={`~${lawPlace(kind, target, label)}`} className="text-accent hover:underline">{label}</Link> : label
        if (kind === 'beleg' ? !maySeeDocuments : !maySeeBooks) return label
        if (kind === 'konto') return <Link href={`/konten/${target}`} className="text-accent hover:underline">{label}</Link>
        return <button type="button" className="text-accent hover:underline" onClick={() => setOpen({ kind: kind as 'buchung' | 'beleg', id: Number(target) })}>{label}</button>
      }} />
      {open?.kind === 'buchung' && <EntrySheet id={open.id} onClose={() => setOpen(null)} />}
      {open?.kind === 'beleg' && <DocumentSheet id={open.id} onClose={() => setOpen(null)} />}
    </>
  )
}
