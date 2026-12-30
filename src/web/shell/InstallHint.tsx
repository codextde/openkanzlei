import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '../kit/index.ts'
import { useInstall } from '../lib/install.ts'

const key = 'installHint'
const phone = matchMedia('(pointer: coarse)')

/** How to put the app on the home screen: a button where the browser offers it, a sentence on iPhones. */
export function InstallSteps() {
  const { way, install } = useInstall()
  if (way === 'button') return <Button size="sm" onClick={install}>Installieren</Button>
  if (way === 'byHand') return <p className="text-sm">Im Browser auf „Teilen“ tippen, dann auf „Zum Home-Bildschirm“.</p>
  return null
}

/** Shown on phones until it is installed or put away. */
export function InstallHint() {
  const { way } = useInstall()
  const [away, setAway] = useState(() => localStorage.getItem(key) !== null)
  if (away || !phone.matches || way === 'installed' || way === 'none') return null
  return (
    <section aria-label="Als App" className="flex items-start gap-3 bg-surface border border-line rounded-lg pl-4 pr-2 py-3">
      <img src="/icon.svg" alt="" className="size-9 mt-0.5" />
      <div className="min-w-0 flex-1 grid gap-2 justify-items-start">
        <p>Mit OpenKanzlei auf dem Startbildschirm geht es schneller, und Mitteilungen kommen auf das Telefon.</p>
        <InstallSteps />
      </div>
      <Button look="quiet" icon={X} aria-label="Hinweis schließen" onClick={() => (localStorage.setItem(key, 'away'), setAway(true))} />
    </section>
  )
}
