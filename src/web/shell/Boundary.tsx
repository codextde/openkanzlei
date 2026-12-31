import { Component, type ReactNode } from 'react'
import { Button, Empty } from '../kit/index.ts'

/** Words of the browsers for a part of the program that is no longer there: the server was updated while this tab stayed open. */
export const isGone = (error: unknown) => /dynamically imported module|importing a module script|error loading dynamically|preload CSS/i.test(error instanceof Error ? error.message : String(error))
/** Loading again brings the new version. A second time in a row it would only go in circles. */
export const mayReload = (now: number, last: string | null) => now - Number(last ?? 0) > 30_000

function reload(): boolean {
  if (!navigator.onLine || !mayReload(Date.now(), sessionStorage.getItem('reloadedAt'))) return false
  sessionStorage.setItem('reloadedAt', String(Date.now()))
  location.reload()
  return true
}

interface Props {
  /** Another page gets a fresh start. */
  at: string
  /** Shown instead; the message with a button when missing. */
  fallback?: ReactNode
  children: ReactNode
}
/** An error in one page leaves the menu and everything around it alone. */
export class Boundary extends Component<Props, { error: unknown; reloading: boolean }> {
  override state = { error: null as unknown, reloading: false }
  static getDerivedStateFromError = (error: unknown) => ({ error: error ?? new Error() })
  override componentDidCatch(error: unknown) {
    if (isGone(error) && this.props.fallback === undefined && reload()) this.setState({ reloading: true })
  }
  override componentDidUpdate(before: Props) {
    if (this.state.error && before.at !== this.props.at) this.setState({ error: null })
  }
  override render() {
    if (!this.state.error) return this.props.children
    if (this.props.fallback !== undefined || this.state.reloading) return this.props.fallback ?? null
    const gone = isGone(this.state.error)
    return (
      <Empty title={gone ? 'Diese Seite ließ sich nicht laden.' : 'Auf dieser Seite ist ein Fehler aufgetreten.'} action={<Button look="primary" onClick={() => location.reload()}>Neu laden</Button>}>
        {gone ? 'Die Verbindung war kurz weg, oder OpenKanzlei wurde gerade aktualisiert.' : 'Gespeicherte Angaben sind nicht betroffen. Bleibt es dabei, sagen Sie bitte Ihrem Administrator, welche Seite es ist.'}
      </Empty>
    )
  }
}
