import { Copy, Download } from 'lucide-react'
import { Button, Callout, Field, TextInput, toast } from '../../kit/index.ts'

export interface Offer {
  secret: string
  uri: string
  qr: string
}

/** QR code and field for the first code; used here and at sign-in when the firm demands it. */
export function ScanCode({ offer, code, onCode, error }: { offer: Offer; code: string; onCode: (code: string) => void; error?: string }) {
  return (
    <div className="grid gap-4">
      <ol className="list-decimal pl-5 grid gap-1">
        <li>Auf dem Telefon die Authenticator-App oder den Passwortmanager öffnen.</li>
        <li>Dieses Bild scannen.</li>
        <li>Den sechsstelligen Code aus der App eintragen.</li>
      </ol>
      <div className="size-48 rounded-md overflow-hidden border border-line" role="img" aria-label="QR-Code für die Authenticator-App" dangerouslySetInnerHTML={{ __html: offer.qr }} />
      <p className="text-sm text-muted">Scannen geht nicht? <a className="text-accent" href={offer.uri}>In der App auf diesem Gerät öffnen</a> oder den Schlüssel abtippen: <span className="font-mono select-all break-all text-text">{offer.secret.match(/.{4}/g)!.join(' ')}</span></p>
      <Field label="Code" error={error}><TextInput autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={onCode} className="max-w-40" /></Field>
    </div>
  )
}

/** Shown once. */
export function RecoveryCodes({ codes }: { codes: string[] }) {
  const text = codes.join('\n')
  const save = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([`OpenKanzlei, Codes für den Notfall\nJeder gilt einmal.\n\n${text}\n`], { type: 'text/plain' }))
    link.download = 'openkanzlei-notfallcodes.txt'
    link.click()
    URL.revokeObjectURL(link.href)
  }
  return (
    <div className="grid gap-4">
      <Callout tone="warn">Bewahren Sie diese Codes getrennt vom Telefon auf. Damit kommen Sie hinein, wenn das Telefon fehlt. Sie werden nur jetzt angezeigt.</Callout>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 font-mono select-all w-fit">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="flex flex-wrap gap-2">
        <Button icon={Download} onClick={save}>Als Datei speichern</Button>
        <Button icon={Copy} onClick={() => void navigator.clipboard.writeText(text).then(() => toast('Kopiert'), () => toast('Kopieren geht hier nicht. Bitte markieren und von Hand kopieren.', 'bad'))}>Kopieren</Button>
      </div>
    </div>
  )
}
