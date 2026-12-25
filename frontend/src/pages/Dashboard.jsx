import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AuthError,
  deleteAccount,
  exportAccountData,
  fetchPlayerProfile,
} from '../services/authService'

function StarForgeIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
      className="h-6 w-6"
    >
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M19.07 4.93l-2.12 2.12M7.05 16.95l-2.12 2.12" />
    </svg>
  )
}

function QuizIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
      className="h-6 w-6"
    >
      <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4" />
      <circle cx="12" cy="17.5" r="0.7" fill="currentColor" />
      <rect x="3" y="3" width="18" height="18" />
    </svg>
  )
}

function DiaryIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
      className="h-6 w-6"
    >
      <path d="M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 0-3 3V4Z" />
      <path d="M18 6h2v14h-2" />
      <path d="M8 9h6M8 13h6" />
    </svg>
  )
}

function TrophyIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
      className="h-4 w-4"
    >
      <path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />
      <path d="M12 14v5M8 20h8" />
    </svg>
  )
}

function DabloonIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
      className="h-4 w-4"
    >
      <polygon points="12 2 20 7 20 17 12 22 4 17 4 7 12 2" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

function LevelIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      aria-hidden="true"
      className="h-4 w-4"
    >
      <path d="M4 18h4v-5H4v5Zm6 0h4V9h-4v9Zm6 0h4V4h-4v14Z" />
    </svg>
  )
}

export default function Dashboard({ session, onLogout, onAccountDeleted }) {
  const navigate = useNavigate()
  const isGuest = session.role === 'guest'

  const [profile, setProfile] = useState({
    currentLevel: 1,
    maxLevel: 20,
    dabloons: 0,
    trophiesCount: 0,
    starsForgedCount: 0,
  })
  const [isLoadingProfile, setIsLoadingProfile] = useState(true)
  const [isLoggingOut, setIsLoggingOut] = useState(false)

  // Panneau discret de gestion RGPD (compte joueur)
  const [showRgpdPanel, setShowRgpdPanel] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const [showDeleteForm, setShowDeleteForm] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [rgpdFeedback, setRgpdFeedback] = useState('')
  const [rgpdError, setRgpdError] = useState('')

  useEffect(() => {
    let cancelled = false

    async function loadProfile() {
      try {
        const data = await fetchPlayerProfile()
        if (!cancelled) {
          setProfile({
            currentLevel: data.currentLevel,
            maxLevel: data.maxLevel,
            dabloons: data.dabloons,
            trophiesCount: data.trophiesCount,
            starsForgedCount: data.starsForgedCount,
          })
        }
      } catch {
        // Conserve les valeurs par défaut en cas d'indisponibilité temporaire
      } finally {
        if (!cancelled) {
          setIsLoadingProfile(false)
        }
      }
    }

    loadProfile()
    return () => {
      cancelled = true
    }
  }, [])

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

  const handleExportRgpd = async () => {
    if (isExporting) return
    setIsExporting(true)
    setRgpdError('')
    setRgpdFeedback('')
    try {
      const data = await exportAccountData()
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'star-creator-mes-donnees-rgpd.json'
      link.click()
      URL.revokeObjectURL(url)
      setRgpdFeedback('Export RGPD téléchargé avec succès.')
    } catch (error) {
      setRgpdError(
        error instanceof AuthError
          ? error.message
          : "Impossible d'exporter vos données pour le moment."
      )
    } finally {
      setIsExporting(false)
    }
  }

  const handleDeleteAccount = async (event) => {
    event.preventDefault()
    if (isDeleting) return
    setIsDeleting(true)
    setRgpdError('')
    setRgpdFeedback('')
    try {
      await deleteAccount({ password: deletePassword })
      setDeletePassword('')
      onAccountDeleted()
      navigate('/auth', { replace: true })
    } catch (error) {
      setRgpdError(
        error instanceof AuthError
          ? error.message
          : 'Impossible de supprimer le compte pour le moment.'
      )
    } finally {
      setIsDeleting(false)
    }
  }

  const levelProgressPercent = Math.min(
    100,
    Math.max(5, Math.round((profile.currentLevel / profile.maxLevel) * 100))
  )

  return (
    <main className="relative flex min-h-screen w-full flex-col justify-between overflow-hidden bg-[#03060f] px-4 py-6 text-slate-100 sm:px-6 sm:py-8">
      {/* Vidéo d'arrière-plan en boucle */}
      <video
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
      >
        <source src="/video/rotating_earth.mp4" type="video/mp4" />
      </video>

      {/* Dégradé périphérique : laisse voir la Terre en rotation au centre tout en protégeant la lisibilité du HUD */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#03060f]/85 via-[#03060f]/35 via-45% to-[#03060f]/95"
      />

      {/* Barre HUD supérieure : Identité pilote + Statistiques (Niveau, Dabloons, Trophées) */}
      <header className="relative z-10 mx-auto w-full max-w-6xl">
        <div className="relative border border-sky-400/30 bg-[#040814]/80 px-4 py-4 shadow-[0_0_40px_rgba(0,0,0,0.8)] backdrop-blur-xs sm:px-6">
          <span className="pointer-events-none absolute top-0 left-0 h-3 w-3 border-t-2 border-l-2 border-cyan-400" />
          <span className="pointer-events-none absolute top-0 right-0 h-3 w-3 border-t-2 border-r-2 border-cyan-400" />
          <span className="pointer-events-none absolute bottom-0 left-0 h-3 w-3 border-b-2 border-l-2 border-cyan-400" />
          <span className="pointer-events-none absolute bottom-0 right-0 h-3 w-3 border-b-2 border-r-2 border-cyan-400" />

          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            {/* Identité et statut */}
            <div>
              <p className="font-terminal text-[11px] uppercase tracking-[0.3em] text-sky-400/90">
                PASSERELLE DE COMMANDEMENT // AN 6026
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <h1 className="font-display text-xl font-black uppercase tracking-[0.2em] text-slate-100 drop-shadow-[0_0_20px_rgba(56,189,248,0.4)] sm:text-2xl">
                  STAR CREATOR
                </h1>
                <span
                  className={`font-terminal border px-2 py-0.5 text-[11px] uppercase tracking-[0.18em] ${
                    isGuest
                      ? 'border-amber-400/50 bg-amber-400/10 text-amber-300'
                      : 'border-cyan-400/40 bg-cyan-400/10 text-cyan-300'
                  }`}
                >
                  {isGuest ? 'INVITÉ // TEMPORAIRE' : `PILOTE : ${session.displayName}`}
                </span>
              </div>
            </div>

            {/* Indicateurs HUD : Niveau, Dabloons, Trophées */}
            <div
              aria-label="Statistiques du joueur"
              className="grid grid-cols-3 gap-2.5 sm:gap-3"
            >
              {/* Niveau actuel */}
              <div className="border border-sky-400/30 bg-[#03060f]/80 px-3 py-2 sm:min-w-[132px]">
                <div className="font-terminal flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-sky-400">
                  <LevelIcon />
                  <span>Niveau</span>
                </div>
                <p className="font-display mt-1 text-base font-bold text-slate-100 sm:text-lg">
                  {isLoadingProfile ? '--' : profile.currentLevel}
                  <span className="font-terminal ml-1 text-xs font-normal text-slate-400">
                    / {profile.maxLevel}
                  </span>
                </p>
                <div
                  aria-hidden="true"
                  className="mt-1.5 h-1 w-full bg-slate-800"
                >
                  <div
                    className="h-full bg-cyan-400 transition-all duration-500"
                    style={{ width: `${levelProgressPercent}%` }}
                  />
                </div>
              </div>

              {/* Solde Dabloons */}
              <div className="border border-sky-400/30 bg-[#03060f]/80 px-3 py-2 sm:min-w-[132px]">
                <div className="font-terminal flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-amber-300">
                  <DabloonIcon />
                  <span>Dabloons</span>
                </div>
                <p className="font-display mt-1 text-base font-bold text-amber-200 sm:text-lg">
                  {isLoadingProfile ? '--' : profile.dabloons.toLocaleString('fr-FR')}
                </p>
                <p className="font-terminal mt-0.5 text-[10px] tracking-wider text-slate-400">
                  SOLDE DISPO
                </p>
              </div>

              {/* Trophées (cliquable vers /trophies) */}
              <button
                type="button"
                onClick={() => navigate('/trophies')}
                aria-label={`Consulter vos trophées (${profile.trophiesCount})`}
                className="cursor-pointer border border-sky-400/30 bg-[#03060f]/80 px-3 py-2 text-left transition hover:border-cyan-400 hover:bg-cyan-400/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 sm:min-w-[132px]"
              >
                <div className="font-terminal flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-cyan-300">
                  <TrophyIcon />
                  <span>Trophées</span>
                </div>
                <p className="font-display mt-1 text-base font-bold text-slate-100 sm:text-lg">
                  {isLoadingProfile ? '--' : profile.trophiesCount}
                </p>
                <p className="font-terminal mt-0.5 text-[10px] tracking-wider text-sky-400/80">
                  VOIR &rarr;
                </p>
              </button>
            </div>

            {/* Actions compte / déconnexion */}
            <div className="flex flex-wrap items-center gap-2">
              {isGuest ? (
                <button
                  type="button"
                  onClick={() => navigate('/auth')}
                  className="font-terminal cursor-pointer border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-[11px] uppercase tracking-[0.18em] text-amber-200 transition hover:bg-amber-400 hover:text-[#03060f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
                >
                  Sauvegarder ma partie
                </button>
              ) : (
                <button
                  type="button"
                  aria-expanded={showRgpdPanel}
                  onClick={() => {
                    setShowRgpdPanel((prev) => !prev)
                    setRgpdError('')
                    setRgpdFeedback('')
                  }}
                  className="font-terminal cursor-pointer border border-sky-400/40 bg-[#03060f]/70 px-3 py-2 text-[11px] uppercase tracking-[0.18em] text-sky-300 transition hover:border-cyan-400 hover:text-cyan-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
                >
                  {showRgpdPanel ? 'Fermer RGPD' : 'Compte & RGPD'}
                </button>
              )}

              <button
                type="button"
                disabled={isLoggingOut}
                onClick={handleLogout}
                className="font-terminal cursor-pointer border border-sky-400/30 bg-[#03060f]/70 px-3 py-2 text-[11px] uppercase tracking-[0.18em] text-slate-300 transition hover:border-red-400/70 hover:text-red-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isLoggingOut ? 'Déconnexion...' : 'Déconnexion'}
              </button>
            </div>
          </div>

          {/* Tiroir RGPD discret pour les joueurs enregistrés */}
          {!isGuest && showRgpdPanel && (
            <div className="mt-4 border-t border-sky-400/20 pt-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="font-terminal text-[11px] uppercase tracking-[0.2em] text-sky-400">
                  GESTION DES DONNÉES PERSONNELLES (RGPD ART. 15, 17 &amp; 20)
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isExporting || isDeleting}
                    onClick={handleExportRgpd}
                    className="font-terminal cursor-pointer border border-sky-400/50 bg-sky-400/10 px-3.5 py-1.5 text-xs uppercase tracking-[0.15em] text-sky-200 transition hover:border-cyan-300 hover:bg-sky-400/20 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isExporting ? 'Export...' : 'Exporter mes données (JSON)'}
                  </button>
                  <button
                    type="button"
                    disabled={isExporting || isDeleting}
                    onClick={() => {
                      setShowDeleteForm((prev) => !prev)
                      setDeletePassword('')
                      setRgpdError('')
                    }}
                    className="font-terminal cursor-pointer border border-red-400/50 bg-red-950/30 px-3.5 py-1.5 text-xs uppercase tracking-[0.15em] text-red-300 transition hover:border-red-400 hover:bg-red-950/60 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {showDeleteForm ? 'Annuler' : 'Supprimer mon compte'}
                  </button>
                </div>
              </div>

              {rgpdFeedback && (
                <p role="status" className="font-terminal mt-2 text-xs text-emerald-300">
                  {rgpdFeedback}
                </p>
              )}
              {rgpdError && (
                <p role="alert" className="font-terminal mt-2 text-xs text-red-400">
                  {rgpdError}
                </p>
              )}

              {showDeleteForm && (
                <form
                  onSubmit={handleDeleteAccount}
                  className="mt-3 flex flex-col gap-2 border border-red-400/30 bg-[#03060f]/80 p-3 sm:flex-row sm:items-center"
                >
                  <label htmlFor="dashboard-delete-pw" className="sr-only">
                    Mot de passe actuel pour confirmer la suppression du compte
                  </label>
                  <input
                    id="dashboard-delete-pw"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={deletePassword}
                    onChange={(e) => setDeletePassword(e.target.value)}
                    placeholder="Confirmez votre mot de passe actuel"
                    className="font-sci flex-1 border border-red-400/40 bg-[#03060f] px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:border-red-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isDeleting || !deletePassword}
                    className="font-display cursor-pointer border border-red-400 bg-red-500/20 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.18em] text-red-200 transition hover:bg-red-500 hover:text-[#03060f] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isDeleting ? '[ Suppression... ]' : '[ Confirmer ]'}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Fenêtre centrale ouverte pour laisser apparaître la Terre en rotation */}
      <div className="min-h-[22vh] flex-1" aria-hidden="true" />

      {/* Console de sélection des missions (Bas d'écran HUD) */}
      <section
        aria-label="Console d'actions principales"
        className="relative z-10 mx-auto w-full max-w-6xl border border-sky-400/30 bg-[#040814]/80 px-5 py-6 shadow-[0_0_50px_rgba(0,0,0,0.85)] backdrop-blur-xs sm:px-7 sm:py-7"
      >
        {/* Crochets HUD cyan */}
        <span className="pointer-events-none absolute top-0 left-0 h-3 w-3 border-t-2 border-l-2 border-cyan-400" />
        <span className="pointer-events-none absolute top-0 right-0 h-3 w-3 border-t-2 border-r-2 border-cyan-400" />
        <span className="pointer-events-none absolute bottom-0 left-0 h-3 w-3 border-b-2 border-l-2 border-cyan-400" />
        <span className="pointer-events-none absolute bottom-0 right-0 h-3 w-3 border-b-2 border-r-2 border-cyan-400" />

        <div className="font-terminal mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-sky-400/20 pb-2 text-[11px] uppercase tracking-[0.24em] text-slate-400">
          <span>CONSOLE DE NAVIGATION // CHOIX DU MODULE</span>
          <span className="text-cyan-400/90">
            FORGE STELLAIRE : OPÉRATIONNELLE
          </span>
        </div>

        <nav
          aria-label="Actions principales Star Creator"
          className="grid grid-cols-1 gap-4 md:grid-cols-3"
        >
          {/* 1. Action phare : Forger un soleil (Start Creating) */}
          <button
            type="button"
            onClick={() => navigate('/forge')}
            className="group relative flex cursor-pointer flex-col justify-between border border-cyan-400/70 bg-cyan-400/10 p-5 text-left shadow-[0_0_25px_rgba(34,211,238,0.12)] transition duration-200 hover:-translate-y-0.5 hover:border-cyan-300 hover:bg-cyan-400/20 hover:shadow-[0_0_35px_rgba(34,211,238,0.35)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 active:scale-[0.99]"
          >
            <div>
              <div className="flex items-center justify-between text-cyan-300">
                <span className="font-terminal text-[11px] uppercase tracking-[0.22em]">
                  01 // MISSION PRIORITAIRE
                </span>
                <StarForgeIcon />
              </div>

              <h2 className="font-display mt-3 text-lg font-black uppercase tracking-[0.16em] text-white sm:text-xl">
                Forger un soleil
              </h2>

              <p className="font-sci mt-2 text-sm leading-relaxed text-slate-200">
                Entrez dans la console de simulation, calibrez vos jauges astrophysiques et
                allumez une nouvelle étoile pour sauver un monde.
              </p>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-cyan-400/25 pt-3">
              <span className="font-terminal text-[11px] uppercase tracking-[0.16em] text-sky-300">
                20 NIVEAUX · 6 SESSIONS
              </span>
              <span className="font-display text-xs font-bold uppercase tracking-[0.18em] text-cyan-300 transition group-hover:translate-x-1">
                [ Lancer ] &rarr;
              </span>
            </div>
          </button>

          {/* 2. Action : Quizz Stellaire (Gagner des Dabloons) */}
          <button
            type="button"
            onClick={() => navigate('/quiz')}
            className="group relative flex cursor-pointer flex-col justify-between border border-sky-400/35 bg-[#03060f]/75 p-5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-amber-300/80 hover:bg-amber-400/10 hover:shadow-[0_0_28px_rgba(251,191,36,0.2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 active:scale-[0.99]"
          >
            <div>
              <div className="flex items-center justify-between text-amber-300">
                <span className="font-terminal text-[11px] uppercase tracking-[0.22em]">
                  02 // GAIN DE DABLOONS
                </span>
                <QuizIcon />
              </div>

              <h2 className="font-display mt-3 text-lg font-bold uppercase tracking-[0.16em] text-slate-100 sm:text-xl">
                Quizz Stellaire
              </h2>

              <p className="font-sci mt-2 text-sm leading-relaxed text-slate-300">
                Testez vos connaissances en astrophysique sur une série de 5 questions pour
                renflouer votre réserve de Dabloons.
              </p>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-sky-400/20 pt-3">
              <span className="font-terminal text-[11px] uppercase tracking-[0.16em] text-amber-300/90">
                +10 / -10 DABLOONS
              </span>
              <span className="font-display text-xs font-bold uppercase tracking-[0.18em] text-amber-200 transition group-hover:translate-x-1">
                [ Jouer ] &rarr;
              </span>
            </div>
          </button>

          {/* 3. Action : Star Diary (Historique des étoiles fabriquées) */}
          <button
            type="button"
            onClick={() => navigate('/diary')}
            className="group relative flex cursor-pointer flex-col justify-between border border-sky-400/35 bg-[#03060f]/75 p-5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-cyan-400 hover:bg-sky-400/10 hover:shadow-[0_0_28px_rgba(56,189,248,0.22)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 active:scale-[0.99]"
          >
            <div>
              <div className="flex items-center justify-between text-sky-300">
                <span className="font-terminal text-[11px] uppercase tracking-[0.22em]">
                  03 // ARCHIVES PERSONNELLES
                </span>
                <DiaryIcon />
              </div>

              <h2 className="font-display mt-3 text-lg font-bold uppercase tracking-[0.16em] text-slate-100 sm:text-xl">
                Star Diary
              </h2>

              <p className="font-sci mt-2 text-sm leading-relaxed text-slate-300">
                Consultez l&apos;ensemble des étoiles que vous avez forgées, leurs spectres
                thermiques et leurs rapports scientifiques.
              </p>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-sky-400/20 pt-3">
              <span className="font-terminal text-[11px] uppercase tracking-[0.16em] text-sky-300/90">
                {isLoadingProfile
                  ? 'CHARGEMENT...'
                  : `${profile.starsForgedCount} ÉTOILE${profile.starsForgedCount > 1 ? 'S' : ''} FORGÉE${profile.starsForgedCount > 1 ? 'S' : ''}`}
              </span>
              <span className="font-display text-xs font-bold uppercase tracking-[0.18em] text-sky-200 transition group-hover:translate-x-1">
                [ Consulter ] &rarr;
              </span>
            </div>
          </button>
        </nav>

        {isGuest && (
          <p className="font-terminal mt-4 border-t border-sky-400/15 pt-3 text-[11px] tracking-wider text-amber-300/85">
            SESSION INVITÉ ACTIVE : Vos Dabloons, trophées et étoiles du Star Diary sont
            temporaires. Cliquez sur « Sauvegarder ma partie » en haut pour créer un compte et
            conserver votre progression.
          </p>
        )}
      </section>
    </main>
  )
}
