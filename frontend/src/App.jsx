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
import Dashboard from './pages/Dashboard'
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

function ModulePlaceholder({ code, title, description }) {
  const navigate = useNavigate()

  return (
    <main className="relative flex min-h-screen w-full items-center justify-center bg-[#03060f] px-6 py-10 text-slate-100">
      <section className="relative w-full max-w-xl border border-sky-400/30 bg-[#040814]/85 p-6 shadow-[0_0_50px_rgba(0,0,0,0.85)] sm:p-8">
        <span className="pointer-events-none absolute top-0 left-0 h-3 w-3 border-t-2 border-l-2 border-cyan-400" />
        <span className="pointer-events-none absolute top-0 right-0 h-3 w-3 border-t-2 border-r-2 border-cyan-400" />
        <span className="pointer-events-none absolute bottom-0 left-0 h-3 w-3 border-b-2 border-l-2 border-cyan-400" />
        <span className="pointer-events-none absolute bottom-0 right-0 h-3 w-3 border-b-2 border-r-2 border-cyan-400" />

        <p className="font-terminal text-[11px] uppercase tracking-[0.24em] text-sky-400">
          MODULE // {code}
        </p>
        <h1 className="font-display mt-2 text-2xl font-bold uppercase tracking-[0.18em] text-slate-100">
          {title}
        </h1>
        <p className="font-sci mt-3 text-sm leading-relaxed text-slate-300">
          {description}
        </p>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="font-display cursor-pointer border border-cyan-400 bg-cyan-400/15 px-5 py-2.5 text-xs font-bold uppercase tracking-[0.2em] text-cyan-300 transition hover:bg-cyan-400 hover:text-[#03060f]"
          >
            &larr; Retour au tableau de bord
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

  const handleAccountDeleted = () => {
    setSession(EMPTY_SESSION)
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<IntroRoute />} />
        <Route
          path="/auth"
          element={
            session.isAuthenticated && session.role === 'player' ? (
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
              <Dashboard
                session={session}
                onLogout={handleLogout}
                onAccountDeleted={handleAccountDeleted}
              />
            </ProtectedRoute>
          }
        />
        <Route
          path="/forge"
          element={
            <ProtectedRoute session={session} isCheckingSession={isCheckingSession}>
              <ModulePlaceholder
                code="FORGE STELLAIRE"
                title="Forger un soleil"
                description="Console de simulation (jauges Masse, Métallicité, Rotation, Spectre thermique + étoile 3D) en cours de préparation."
              />
            </ProtectedRoute>
          }
        />
        <Route
          path="/quiz"
          element={
            <ProtectedRoute session={session} isCheckingSession={isCheckingSession}>
              <ModulePlaceholder
                code="QUIZZ STELLAIRE"
                title="Quizz d'astrophysique"
                description="Série de 5 questions générées par Le Bienfaiteur pour remporter des Dabloons (+10 / -10) en cours de préparation."
              />
            </ProtectedRoute>
          }
        />
        <Route
          path="/diary"
          element={
            <ProtectedRoute session={session} isCheckingSession={isCheckingSession}>
              <ModulePlaceholder
                code="STAR DIARY"
                title="Star Diary"
                description="Archives complètes et rapports scientifiques des étoiles que vous avez forgées en cours de préparation."
              />
            </ProtectedRoute>
          }
        />
        <Route
          path="/trophies"
          element={
            <ProtectedRoute session={session} isCheckingSession={isCheckingSession}>
              <ModulePlaceholder
                code="DISTINCTIONS IMPÉRIALES"
                title="Trophées"
                description="Salle des trophées et accomplissements stellaires en cours de préparation."
              />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
