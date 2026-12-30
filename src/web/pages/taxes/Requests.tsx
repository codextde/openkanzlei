import { ChevronRight } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Dialog, Spinner } from '../../kit/index.ts'

const row = 'flex items-center gap-3 w-full py-2.5 text-left hover:bg-hover rounded-md px-2 -mx-2'

/** The forms beside the annual returns that fit this client. */
export function RequestDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const [, navigate] = useLocation()
  const { data } = api.taxes.requests.use({ clientId: client.id })
  const open = api.taxes.openRequest.useMutation({ onSuccess: (o) => navigate(`/steuern/${o.id}`) })
  return (
    <Dialog open onClose={onClose} title="Antrag oder Fragebogen" hint="Was wir schon wissen, ist eingetragen.">
      {!data ? <Spinner /> : (
        <ul className="divide-y divide-line">
          {data.map((r) => (
            <li key={r.form}>
              <button type="button" className={row} disabled={open.isPending} onClick={() => open.mutate({ clientId: client.id, form: r.form, year: r.year })}>
                <span className="min-w-0 flex-1"><span className="block font-medium">{r.title} {r.year}</span><span className="block text-muted">{r.text}</span></span>
                <ChevronRight size={16} className="shrink-0 text-faint" />
              </button>
            </li>
          ))}
          <li>
            <Link href="/steuerplanung" className={row}>
              <span className="min-w-0 flex-1"><span className="block font-medium">Vorauszahlungen herabsetzen</span><span className="block text-muted">Der Brief entsteht in der Steuerplanung aus der Hochrechnung.</span></span>
              <ChevronRight size={16} className="shrink-0 text-faint" />
            </Link>
          </li>
        </ul>
      )}
    </Dialog>
  )
}
