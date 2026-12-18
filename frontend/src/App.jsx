import { useEffect, useState } from 'react'
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from 'react-router-dom'
import Intro from './pages/intro'
import Auth from './pages/Auth'
import {
  EMPTY_SESSION,
  fetchCurrentSession,
  logoutSession,
} from './services/authService'

function IntroRoute() {
  const navigate = useNavigate()
  return <Intro onStart={() => navigate('/auth')} />
}

function ProtectedRoute({ session, isCheckingSession, children }) {
  if (isCheckingSession) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#03060f] px-6 text-center">
        <p className="font-terminal text-xs uppercase tracking-[0.3em] text-sky-400">
          VÉRIFICATION DE LA SESSION IMPÉRIALE...
        </p>
      </main>
    )
  }

  if (!session.isAuthenticated) {
    return <Navigate to="/auth" replace />
  }

  return children
}

function DashboardPlaceholder({ session, onLogout }) {
  const navigate = useNavigate()
  const [isLoggingOut, setIsLoggingOut] = useState(false)

  const handleLogout = async () => {
    if (isLoggingOut) return
    setIsLoggingOut(true)
    try {
      await onLogout()
      navigate('/auth', { replace: true })
    } finally {
      setIsLoggingOut(false)
    }
  }

  const isGuest = session.role === 'guest'

  return (
    <main className="relative flex min-h-screen w-full flex-col items-center justify-center bg-[#03060f] px-6 py-10 text-slate-100">
      <section className="relative w-full max-w-2xl border border-sky-400/30 bg-[#040814]/85 p-6 shadow-[0_0_50px_rgba(0,0,0,0.85)] sm:p-8">
        <span className="pointer-events-none absolute top-0 left-0 h-3 w-3 border-t-2 border-l-2 border-cyan-400" />
        <span className="pointer-events-none absolute top-0 right-0 h-3 w-3 border-t-2 border-r-2 border-cyan-400" />
        <span className="pointer-events-none absolute bottom-0 left-0 h-3 w-3 border-b-2 border-l-2 border-cyan-400" />
        <span className="pointer-events-none absolute bottom-0 right-0 h-3 w-3 border-b-2 border-r-2 border-cyan-400" />

        <div className="font-terminal mb-4 flex items-center justify-between border-b border-sky-400/20 pb-2 text-[11px] uppercase tracking-[0.22em] text-slate-400">
          <span>TABLEAU DE BORD // PLACEHOLDER</span>
          <span className={isGuest ? 'text-amber-300' : 'text-cyan-400'}>
            RÔLE : {isGuest ? 'INVITÉ (TEMPORAIRE)' : 'STAR CREATOR'}
          </span>
        </div>

        <h1 className="font-display text-2xl font-bold uppercase tracking-[0.2em] text-slate-100">
          Bienvenue, {session.displayName}
        </h1>

        <p className="font-sci mt-3 text-sm leading-relaxed text-slate-300">
          {isGuest
            ? "Vous êtes connecté en mode invité. Votre progression actuelle est temporaire et pourra être rattachée à un compte Star Creator ultérieurement."
            : "Votre accréditation Star Creator est active. Votre progression et votre Star Diary seront synchronisés avec votre compte."}
        </p>

        <div className="font-terminal mt-5 border border-sky-400/20 bg-[#03060f]/75 p-4 text-xs text-sky-300">
          <p>isAuthenticated : {String(session.isAuthenticated)}</p>
          <p>role : {session.role}</p>
          <p>userId : {session.userId ?? 'null'}</p>
          <p>displayName : {session.displayName}</p>
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            disabled={isLoggingOut}
            onClick={handleLogout}
            className="font-display cursor-pointer border border-cyan-400 bg-cyan-400/15 px-5 py-2.5 text-xs font-bold uppercase tracking-[0.2em] text-cyan-300 transition hover:bg-cyan-400 hover:text-[#03060f] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoggingOut ? '[ Déconnexion... ]' : '[ Se déconnecter ]'}
          </button>
        </div>
      </section>
    </main>
  )
}

export default function App() {
  // État de session conservé uniquement en mémoire (jamais dans localStorage/sessionStorage)
  const [session, setSession] = useState(EMPTY_SESSION)
  const [isCheckingSession, setIsCheckingSession] = useState(true)

  useEffect(() => {
    let cancelled = false

    async function hydrateSession() {
      try {
        const current = await fetchCurrentSession()
        if (!cancelled) {
          setSession(current)
        }
      } catch {
        if (!cancelled) {
          setSession(EMPTY_SESSION)
        }
      } finally {
        if (!cancelled) {
          setIsCheckingSession(false)
        }
      }
    }

    hydrateSession()
    return () => {
      cancelled = true
    }
  }, [])

  const handleAuthSuccess = (nextSession) => {
    setSession(nextSession)
  }

  const handleLogout = async () => {
    try {
      await logoutSession()
    } finally {
      setSession(EMPTY_SESSION)
    }
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<IntroRoute />} />
        <Route
          path="/auth"
          element={
            session.isAuthenticated ? (
              <Navigate to="/dashboard" replace />
            ) : (
              <Auth onAuthSuccess={handleAuthSuccess} />
            )
          }
        />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute session={session} isCheckingSession={isCheckingSession}>
              <DashboardPlaceholder session={session} onLogout={handleLogout} />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
