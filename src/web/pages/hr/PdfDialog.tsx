import { useEffect, useState } from 'react'
import { FolderInput, Printer } from 'lucide-react'
import { Button, Dialog, Switch } from '../../kit/index.ts'

/** Looks at a PDF the server has just made; prints it or puts it into the personnel file. */
export function PdfDialog({ title, pdf, onClose, onFile, filing, access }: { title: string; pdf: string; onClose: () => void; onFile?: (visible: boolean) => void; filing?: boolean; /** The person has an own access and can be shown the paper. */ access?: boolean }) {
  const [visible, setVisible] = useState(false)
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], { type: 'application/pdf' }))
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [pdf])
  return (
    <Dialog open size="lg" title={title} onClose={onClose} footer={<>
      <span className="flex-1">{onFile && access && <Switch checked={visible} onChange={setVisible} label="Der Mitarbeiter darf es sehen" />}</span>
      <Button icon={Printer} onClick={() => window.open(url, '_blank')}>Öffnen und drucken</Button>
      {onFile && <Button look="primary" icon={FolderInput} busy={filing} onClick={() => onFile(visible)}>In die Personalakte legen</Button>}
    </>}>
      {url && <iframe title={title} src={`${url}#navpanes=0&view=FitH`} className="w-full h-[66vh] rounded-lg border border-line bg-sunken" />}
    </Dialog>
  )
}
