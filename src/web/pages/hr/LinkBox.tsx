import { Copy, Mail } from 'lucide-react'
import { Button, toast } from '../../kit/index.ts'

export const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast('Kopiert'), () => toast('Kopieren geht hier nicht. Bitte markieren und von Hand kopieren.', 'bad'))

/** A link that is shown once. */
export const LinkBox = ({ link, hint, onMail, mailing }: { link: string; hint: string; onMail?: () => void; mailing?: boolean }) => (
  <div className="grid grid-cols-1 gap-2">
    <input readOnly aria-label="Link" className="control" value={link} onFocus={(e) => e.target.select()} />
    <p className="text-sm text-muted">{hint}</p>
    <div className="flex gap-2"><Button look="primary" icon={Copy} onClick={() => copy(link)}>Kopieren</Button>{onMail && <Button icon={Mail} busy={mailing} onClick={onMail}>Per E-Mail schicken</Button>}</div>
  </div>
)
