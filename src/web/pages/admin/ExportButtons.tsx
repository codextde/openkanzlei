import { Download } from 'lucide-react'
import { api } from '../../api.ts'
import { Button, Spinner } from '../../kit/index.ts'
import { fileSize, when } from '../portal/parts.tsx'

/** Download of everything about a client; large archives come in parts. */
export function ExportButtons({ clientId }: { clientId: number }) {
  const info = api.system.exportInfo.use({ clientId })
  if (info.error) return <p className="text-muted">{info.error.message}</p>
  if (!info.data) return <Spinner />
  const { parts, documents, size, missing, checks } = info.data
  // The number is known as soon as the first part is on its way.
  const refresh = () => [2000, 10_000].forEach((ms) => setTimeout(() => void info.refetch(), ms))
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2" onClick={refresh}>{Array.from({ length: parts }, (_, i) => <Button key={i} icon={Download} href={`/api/system/export/${clientId}?part=${i + 1}`}>{parts === 1 ? 'Datenauszug herunterladen' : `Teil ${i + 1} von ${parts}`}</Button>)}</div>
      <p className="text-sm text-muted">ZIP mit {info.data.tables} Tabellen und {documents.toLocaleString('de-DE')} Belegen{size > 0 && `, etwa ${fileSize(size)}`}.{missing.length > 0 && ` Nicht enthalten, weil Ihnen das Recht fehlt: ${missing.join(', ')}.`}</p>
      {checks.length > 0 && (
        <div className="mt-2 grid gap-1 text-sm">
          <h4 className="font-semibold">Prüfzahl</h4>
          {checks.map((c) => <p key={c.at}>{when(c.at, true)}: <span className="tabular-nums whitespace-nowrap">{c.check}</span></p>)}
          <p className="text-muted max-w-[70ch]">Eine Kanzlei, die den Auszug einliest, sieht dieselbe Zahl. Stimmt sie überein, ist er unverändert.</p>
        </div>
      )}
    </div>
  )
}
