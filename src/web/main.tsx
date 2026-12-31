import './style.css'
import { QueryClientProvider } from '@tanstack/react-query'
import { lazy, StrictMode, Suspense, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { api, queryClient } from './api.ts'
import { MeContext } from './context.tsx'
import { Spinner } from './kit/index.ts'
import { Toasts } from './kit/toast.tsx'
import './lib/install.ts'
import { forget } from './lib/offline.ts'
import { startWorker } from './lib/push.ts'
import { Boundary } from './shell/Boundary.tsx'
import { Shell } from './shell/Shell.tsx'
import { SignIn } from './shell/SignIn.tsx'
import { applyTheme } from './shell/theme.ts'

applyTheme()
startWorker()

/** The forms for new employees, new clients and applicants open with a link and need no account. */
const Guest = location.pathname.startsWith('/stelle/') ? lazy(() => import('./pages/hr/Job.tsx')) : location.pathname === '/eintritt' ? lazy(() => import('./pages/hr/Joiner.tsx')) : location.pathname === '/aufnahme' ? lazy(() => import('./pages/portal/Intake.tsx')) : null

const Offline = lazy(() => import('./shell/Offline.tsx'))

function App() {
  const me = api.system.me.use()
  const signedOut = me.error?.status === 401
  useEffect(() => void (signedOut && forget()), [signedOut])
  if (signedOut) return <SignIn />
  // A lost connection does not close the page somebody is working on.
  if (!me.data) return me.error || me.isPaused ? <Offline onRetry={() => void me.refetch()} /> : <Spinner />
  return (
    <MeContext value={me.data}>
      <Shell />
    </MeContext>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Boundary at="">
        <Suspense fallback={<Spinner />}>
          {Guest ? <Guest /> : <App />}
        </Suspense>
      </Boundary>
      <Toasts />
    </QueryClientProvider>
  </StrictMode>,
)
