import type { ReactNode } from 'react'
import { FileText } from 'lucide-react'
import { cx } from './cx.ts'
import { Button } from './basics.tsx'

/** Frame of every page: title left, actions right. `fill` lets one child take the remaining height. */
export const Page = ({ title, hint, actions, children, fill, narrow }: { title: ReactNode; hint?: ReactNode; actions?: ReactNode; children: ReactNode; fill?: boolean; /** For forms and text. */ narrow?: boolean }) => (
  <main className={cx('px-4 md:px-7 pt-5 pb-10 flex flex-col gap-4 min-w-0', fill && 'h-full pb-4', narrow && 'max-w-[860px]')}>
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 shrink-0">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {hint && <p className="text-muted">{hint}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 no-print">{actions}</div>}
    </header>
    {children}
  </main>
)

/** Filters above a table. */
export const Toolbar = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2 no-print">{children}</div>
export const Spacer = () => <div className="flex-1" />

/** Two panes that stack on small screens; the right one keeps its width. */
export const Split = ({ children, side, wide }: { children: ReactNode; side: ReactNode; wide?: boolean }) => (
  <div className={cx('grid gap-4 min-h-0 flex-1', wide ? 'lg:grid-cols-2' : 'lg:grid-cols-[minmax(0,1fr)_340px]')}>
    <div className="min-w-0 min-h-0 flex flex-col gap-4">{children}</div>
    <div className="min-w-0 min-h-0 flex flex-col gap-4">{side}</div>
  </div>
)

/** Shows a stored PDF or picture. */
export function Preview({ url, mime, name, className }: { url: string; mime: string; name: string; className?: string }) {
  const frame = cx('w-full h-full min-h-[420px] rounded-lg border border-line bg-sunken', className)
  if (mime.startsWith('image/')) return <div className={cx(frame, 'overflow-auto')}><img src={url} alt={name} className="w-full" /></div>
  if (mime === 'application/pdf') return <iframe title={name} src={`${url}#navpanes=0&view=FitH`} className={frame} />
  return (
    <div className={cx(frame, 'flex flex-col items-center justify-center gap-3 text-muted')}>
      <FileText size={28} strokeWidth={1.5} />
      {name}
      <Button href={`${url}${url.includes('?') ? '&' : '?'}download=1`}>Herunterladen</Button>
    </div>
  )
}
