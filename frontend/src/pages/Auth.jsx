import { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AuthError,
  MIN_PASSWORD_LENGTH,
  USE_MOCK_AUTH,
  evaluatePasswordStrength,
  isValidEmailFormat,
  loginWithEmail,
  normalizeEmail,
  registerWithEmail,
  startGuestSession,
} from '../services/authService'

const STRENGTH_BAR_STYLES = {
  slate: 'bg-slate-700',
  red: 'bg-red-500',
  amber: 'bg-amber-400',
  emerald: 'bg-emerald-400',
  cyan: 'bg-cyan-400',
}

const STRENGTH_TEXT_STYLES = {
  slate: 'text-slate-400',
  red: 'text-red-400',
  amber: 'text-amber-300',
  emerald: 'text-emerald-300',
  cyan: 'text-cyan-300',
}

function EyeIcon({ visible }) {
  if (visible) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        aria-hidden="true"
        className="h-4 w-4"
      >
        <path d="M3 3l18 18" />
        <path d="M10.58 10.58a2 2 0 0 0 2.83 2.83" />
        <path d="M9.88 5.09A9.77 9.77 0 0 1 12 4.85c5.05 0 9.27 3.11 10.5 7.15a10.6 10.6 0 0 1-4.17 5.37" />
        <path d="M6.61 6.61A10.62 10.62 0 0 0 1.5 12c1.23 4.04 5.45 7.15 10.5 7.15 1.72 0 3.34-.38 4.78-1.06" />
      </svg>
    )
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      aria-hidden="true"
      className="h-4 w-4"
    >
      <path d="M1.5 12C2.73 7.96 6.95 4.85 12 4.85s9.27 3.11 10.5 7.15c-1.23 4.04-5.45 7.15-10.5 7.15S2.73 16.04 1.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

export default function Auth({ onAuthSuccess }) {
  const navigate = useNavigate()
  const baseId = useId()

  const [mode, setMode] = useState('login') // 'login' | 'register'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [gdprConsent, setGdprConsent] = useState(false)

  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [activeAction, setActiveAction] = useState(null) // 'login' | 'register' | 'guest' | null
  const [cooldownSeconds, setCooldownSeconds] = useState(0)

  const loginTabRef = useRef(null)
  const registerTabRef = useRef(null)

  const isRegister = mode === 'register'
  const isRateLimited = cooldownSeconds > 0
  const strength = evaluatePasswordStrength(password)

  useEffect(() => {
    if (cooldownSeconds <= 0) return undefined

    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)

    return () => window.clearInterval(timer)
  }, [cooldownSeconds])

  const ids = {
    loginTab: `${baseId}-tab-login`,
    registerTab: `${baseId}-tab-register`,
    panel: `${baseId}-panel`,
    email: `${baseId}-email`,
    emailError: `${baseId}-email-error`,
    password: `${baseId}-password`,
    passwordHelp: `${baseId}-password-help`,
    passwordError: `${baseId}-password-error`,
    confirm: `${baseId}-confirm`,
    confirmError: `${baseId}-confirm-error`,
    gdpr: `${baseId}-gdpr`,
    gdprError: `${baseId}-gdpr-error`,
    guestNote: `${baseId}-guest-note`,
  }

  const switchMode = (nextMode) => {
    if (isLoading || nextMode === mode) return
    setMode(nextMode)
    // Réinitialise les secrets saisis et erreurs lors du changement de flux
    setPassword('')
    setConfirmPassword('')
    setShowPassword(false)
    setShowConfirmPassword(false)
    setFieldErrors({})
    setFormError('')
  }

  const handleTabKeyDown = (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      const nextMode = mode === 'login' ? 'register' : 'login'
      switchMode(nextMode)
      if (nextMode === 'login') {
        loginTabRef.current?.focus()
      } else {
        registerTabRef.current?.focus()
      }
    }
  }

  const clearFieldError = (fieldName) => {
    setFieldErrors((prev) => {
      if (!prev[fieldName]) return prev
      const next = { ...prev }
      delete next[fieldName]
      return next
    })
  }

  const validateForm = () => {
    const errors = {}
    const normalized = normalizeEmail(email)

    if (!normalized) {
      errors.email = "L'adresse e-mail est requise."
    } else if (!isValidEmailFormat(normalized)) {
      errors.email = "Format d'adresse e-mail invalide."
    }

    if (!password) {
      errors.password = 'Le mot de passe est requis.'
    } else if (isRegister && password.length < MIN_PASSWORD_LENGTH) {
      errors.password = `Minimum ${MIN_PASSWORD_LENGTH} caractères requis pour sécuriser votre accès.`
    }

    if (isRegister) {
      if (!confirmPassword) {
        errors.confirmPassword = 'Veuillez confirmer votre mot de passe.'
      } else if (password !== confirmPassword) {
        errors.confirmPassword = 'Les mots de passe ne correspondent pas.'
      }

      if (!gdprConsent) {
        errors.gdprConsent =
          'Vous devez accepter le traitement de votre e-mail pour créer un compte.'
      }
    }

    return errors
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (isLoading || isRateLimited) return

    setFormError('')
    const validationErrors = validateForm()
    setFieldErrors(validationErrors)
    if (Object.keys(validationErrors).length > 0) return

    const normalizedEmail = normalizeEmail(email)
    setEmail(normalizedEmail)
    setIsLoading(true)
    setActiveAction(mode)

    try {
      const session = isRegister
        ? await registerWithEmail({
            email: normalizedEmail,
            password,
            gdprConsent,
          })
        : await loginWithEmail({
            email: normalizedEmail,
            password,
          })

      // Efface les mots de passe de l'état local avant redirection
      setPassword('')
      setConfirmPassword('')
      onAuthSuccess?.(session)
      navigate('/dashboard', { replace: true })
    } catch (error) {
      if (error instanceof AuthError) {
        if (error.status === 429 && error.retryAfter > 0) {
          setCooldownSeconds(error.retryAfter)
        }
        setFormError(error.message)
      } else {
        setFormError(
          'Une erreur inattendue est survenue. Veuillez réessayer ultérieurement.'
        )
      }
    } finally {
      setIsLoading(false)
      setActiveAction(null)
    }
  }

  const handleGuestAccess = async () => {
    if (isLoading || isRateLimited) return

    setFormError('')
    setFieldErrors({})
    setIsLoading(true)
    setActiveAction('guest')

    try {
      const guestSession = await startGuestSession()
      setPassword('')
      setConfirmPassword('')
      onAuthSuccess?.(guestSession)
      navigate('/dashboard', { replace: true })
    } catch (error) {
      if (error instanceof AuthError) {
        if (error.status === 429 && error.retryAfter > 0) {
          setCooldownSeconds(error.retryAfter)
        }
        setFormError(error.message)
      } else {
        setFormError(
          "Impossible d'initialiser la session invité. Veuillez réessayer."
        )
      }
    } finally {
      setIsLoading(false)
      setActiveAction(null)
    }
  }

  return (
    <main className="relative flex min-h-screen w-full flex-col justify-between overflow-hidden bg-[#03060f] px-4 py-8 text-slate-100 sm:px-6 sm:py-10">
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
        <source src="/video/black_hole.mp4" type="video/mp4" />
      </video>

      {/* Voile sombre + halo atmosphérique pour préserver le contraste du formulaire */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#03060f]/80 via-[#03060f]/55 to-[#03060f]/90"
      />

      {/* En-tête */}
      <header className="relative z-10 mx-auto flex w-full max-w-2xl flex-col items-center text-center">
        <p className="font-terminal mb-2 text-xs uppercase tracking-[0.35em] text-sky-400/90">
          TERMINAL D&apos;ACCRÉDITATION // AN 6026
        </p>
        <h1 className="font-display text-3xl font-black uppercase tracking-[0.22em] text-slate-100 drop-shadow-[0_0_25px_rgba(56,189,248,0.45)] sm:text-5xl">
          STAR CREATOR
        </h1>
      </header>

      {/* Panneau HUD principal */}
      <section
        aria-labelledby={`${baseId}-heading`}
        className="relative z-10 mx-auto my-8 w-full max-w-xl border border-sky-400/30 bg-[#040814]/75 px-5 py-6 shadow-[0_0_50px_rgba(0,0,0,0.85)] backdrop-blur-xs sm:px-8 sm:py-8"
      >
        {/* Crochets HUD cyan */}
        <span className="pointer-events-none absolute top-0 left-0 h-3 w-3 border-t-2 border-l-2 border-cyan-400" />
        <span className="pointer-events-none absolute top-0 right-0 h-3 w-3 border-t-2 border-r-2 border-cyan-400" />
        <span className="pointer-events-none absolute bottom-0 left-0 h-3 w-3 border-b-2 border-l-2 border-cyan-400" />
        <span className="pointer-events-none absolute bottom-0 right-0 h-3 w-3 border-b-2 border-r-2 border-cyan-400" />

        {/* Barre de statut HUD */}
        <div className="font-terminal mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-sky-400/20 pb-2 text-[11px] uppercase tracking-[0.22em] text-slate-400">
          <span id={`${baseId}-heading`}>SAS D&apos;IDENTIFICATION // FORGE STELLAIRE</span>
          <span className={USE_MOCK_AUTH ? 'text-amber-300/90' : 'text-cyan-400/90'}>
            {USE_MOCK_AUTH ? 'MODE MAQUETTE LOCAL' : 'PROTOCOLE SÉCURISÉ'}
          </span>
        </div>

        {/* Sélecteur d'onglets : Connexion | Créer un compte */}
        <div
          role="tablist"
          aria-label="Mode d'accès au compte"
          onKeyDown={handleTabKeyDown}
          className="mb-6 grid grid-cols-2 border border-sky-400/30 bg-[#03060f]/80"
        >
          <button
            ref={loginTabRef}
            id={ids.loginTab}
            type="button"
            role="tab"
            aria-selected={!isRegister}
            aria-controls={ids.panel}
            tabIndex={!isRegister ? 0 : -1}
            disabled={isLoading}
            onClick={() => switchMode('login')}
            className={`font-display cursor-pointer px-4 py-3 text-xs font-bold uppercase tracking-[0.2em] transition focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-50 ${
              !isRegister
                ? 'border-b-2 border-cyan-400 bg-cyan-400/15 text-cyan-300'
                : 'text-slate-400 hover:bg-sky-400/5 hover:text-slate-200'
            }`}
          >
            Connexion
          </button>
          <button
            ref={registerTabRef}
            id={ids.registerTab}
            type="button"
            role="tab"
            aria-selected={isRegister}
            aria-controls={ids.panel}
            tabIndex={isRegister ? 0 : -1}
            disabled={isLoading}
            onClick={() => switchMode('register')}
            className={`font-display cursor-pointer border-l border-sky-400/30 px-4 py-3 text-xs font-bold uppercase tracking-[0.2em] transition focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-50 ${
              isRegister
                ? 'border-b-2 border-cyan-400 bg-cyan-400/15 text-cyan-300'
                : 'text-slate-400 hover:bg-sky-400/5 hover:text-slate-200'
            }`}
          >
            Créer un compte
          </button>
        </div>

        {/* Alerte globale (erreurs neutres / 429 / réseau) */}
        {(formError || isRateLimited) && (
          <div
            role="alert"
            aria-live="assertive"
            className="font-terminal mb-5 border border-red-400/50 bg-red-950/40 px-4 py-3 text-xs leading-relaxed tracking-wider text-red-200"
          >
            <p className="font-bold uppercase tracking-[0.2em] text-red-400">
              {isRateLimited ? 'VERROUILLAGE TEMPORAIRE (429)' : 'ALERTE ACCRÉDITATION'}
            </p>
            <p className="mt-1">
              {formError}
              {isRateLimited && ` Nouvelle tentative possible dans ${cooldownSeconds}s.`}
            </p>
          </div>
        )}

        {/* Formulaire principal (Connexion ou Inscription) */}
        <form
          id={ids.panel}
          role="tabpanel"
          aria-labelledby={isRegister ? ids.registerTab : ids.loginTab}
          onSubmit={handleSubmit}
          noValidate
          className="space-y-5"
        >
          {/* Champ E-mail */}
          <div>
            <label
              htmlFor={ids.email}
              className="font-terminal mb-1.5 block text-xs uppercase tracking-[0.22em] text-sky-300"
            >
              Adresse e-mail
            </label>
            <input
              id={ids.email}
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              disabled={isLoading || isRateLimited}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                clearFieldError('email')
                setFormError('')
              }}
              onBlur={() => setEmail((prev) => normalizeEmail(prev))}
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? ids.emailError : undefined}
              placeholder="pilote@empire-stellaire.org"
              className="font-sci w-full border border-sky-400/30 bg-[#03060f]/90 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 transition focus:border-cyan-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
            />
            {fieldErrors.email && (
              <p
                id={ids.emailError}
                role="alert"
                className="font-terminal mt-1.5 text-xs tracking-wide text-red-400"
              >
                {fieldErrors.email}
              </p>
            )}
          </div>

          {/* Champ Mot de passe */}
          <div>
            <label
              htmlFor={ids.password}
              className="font-terminal mb-1.5 block text-xs uppercase tracking-[0.22em] text-sky-300"
            >
              Mot de passe
            </label>
            <div className="relative">
              <input
                id={ids.password}
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                required
                minLength={isRegister ? MIN_PASSWORD_LENGTH : undefined}
                disabled={isLoading || isRateLimited}
                value={password}
                onChange={(e) => {
                  // Aucune troncature ni modification silencieuse du mot de passe
                  setPassword(e.target.value)
                  clearFieldError('password')
                  if (fieldErrors.confirmPassword) clearFieldError('confirmPassword')
                  setFormError('')
                }}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={
                  [
                    isRegister ? ids.passwordHelp : null,
                    fieldErrors.password ? ids.passwordError : null,
                  ]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
                placeholder={
                  isRegister ? 'Minimum 12 caractères (phrase secrète conseillée)' : '••••••••••••'
                }
                className="font-sci w-full border border-sky-400/30 bg-[#03060f]/90 py-2.5 pr-11 pl-3.5 text-sm text-slate-100 placeholder-slate-500 transition focus:border-cyan-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
              />
              <button
                type="button"
                disabled={isLoading}
                onClick={() => setShowPassword((prev) => !prev)}
                aria-pressed={showPassword}
                aria-label={
                  showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'
                }
                className="absolute inset-y-0 right-0 flex cursor-pointer items-center px-3 text-slate-400 transition hover:text-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <EyeIcon visible={showPassword} />
              </button>
            </div>

            {/* Indicateur de robustesse à l'inscription */}
            {isRegister && (
              <div id={ids.passwordHelp} className="mt-2 space-y-1.5">
                <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                  {[1, 2, 3, 4].map((step) => (
                    <span
                      key={step}
                      className={`h-1.5 transition-colors ${
                        strength.score >= step
                          ? STRENGTH_BAR_STYLES[strength.tone]
                          : 'bg-slate-800'
                      }`}
                    />
                  ))}
                </div>
                <div className="font-terminal flex items-center justify-between text-[11px] tracking-wider">
                  <span className={STRENGTH_TEXT_STYLES[strength.tone]}>
                    ROBUSTESSE : {strength.label}
                  </span>
                  <span className="text-slate-400">{password.length} CAR.</span>
                </div>
              </div>
            )}

            {fieldErrors.password && (
              <p
                id={ids.passwordError}
                role="alert"
                className="font-terminal mt-1.5 text-xs tracking-wide text-red-400"
              >
                {fieldErrors.password}
              </p>
            )}
          </div>

          {/* Champs supplémentaires uniquement pour la création de compte */}
          {isRegister && (
            <>
              <div>
                <label
                  htmlFor={ids.confirm}
                  className="font-terminal mb-1.5 block text-xs uppercase tracking-[0.22em] text-sky-300"
                >
                  Confirmer le mot de passe
                </label>
                <div className="relative">
                  <input
                    id={ids.confirm}
                    name="confirmPassword"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    disabled={isLoading || isRateLimited}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value)
                      clearFieldError('confirmPassword')
                      setFormError('')
                    }}
                    aria-invalid={Boolean(fieldErrors.confirmPassword)}
                    aria-describedby={fieldErrors.confirmPassword ? ids.confirmError : undefined}
                    placeholder="Ressaisissez votre mot de passe"
                    className="font-sci w-full border border-sky-400/30 bg-[#03060f]/90 py-2.5 pr-11 pl-3.5 text-sm text-slate-100 placeholder-slate-500 transition focus:border-cyan-400 focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-pressed={showConfirmPassword}
                    aria-label={
                      showConfirmPassword
                        ? 'Masquer la confirmation du mot de passe'
                        : 'Afficher la confirmation du mot de passe'
                    }
                    className="absolute inset-y-0 right-0 flex cursor-pointer items-center px-3 text-slate-400 transition hover:text-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <EyeIcon visible={showConfirmPassword} />
                  </button>
                </div>
                {fieldErrors.confirmPassword && (
                  <p
                    id={ids.confirmError}
                    role="alert"
                    className="font-terminal mt-1.5 text-xs tracking-wide text-red-400"
                  >
                    {fieldErrors.confirmPassword}
                  </p>
                )}
              </div>

              {/* Consentement RGPD explicite (jamais pré-coché) */}
              <div className="border border-sky-400/20 bg-[#03060f]/60 p-3.5">
                <div className="flex items-start gap-3">
                  <input
                    id={ids.gdpr}
                    name="gdprConsent"
                    type="checkbox"
                    checked={gdprConsent}
                    disabled={isLoading || isRateLimited}
                    onChange={(e) => {
                      setGdprConsent(e.target.checked)
                      clearFieldError('gdprConsent')
                    }}
                    aria-invalid={Boolean(fieldErrors.gdprConsent)}
                    aria-describedby={fieldErrors.gdprConsent ? ids.gdprError : undefined}
                    className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-cyan-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
                  />
                  <label
                    htmlFor={ids.gdpr}
                    className="font-sci cursor-pointer text-xs leading-relaxed text-slate-300"
                  >
                    J&apos;accepte que mon adresse e-mail soit enregistrée uniquement pour
                    gérer mon authentification, sauvegarder ma progression (niveaux, Dabloons)
                    et conserver mon <span className="text-cyan-300">Star Diary</span>,
                    conformément au RGPD. Aucune donnée supplémentaire n&apos;est collectée.
                  </label>
                </div>
                {fieldErrors.gdprConsent && (
                  <p
                    id={ids.gdprError}
                    role="alert"
                    className="font-terminal mt-2 text-xs tracking-wide text-red-400"
                  >
                    {fieldErrors.gdprConsent}
                  </p>
                )}
              </div>
            </>
          )}

          {/* Bouton de soumission */}
          <button
            type="submit"
            disabled={isLoading || isRateLimited}
            className="font-display w-full cursor-pointer border border-cyan-400 bg-cyan-400/15 px-6 py-3.5 text-xs font-bold uppercase tracking-[0.24em] text-cyan-300 shadow-[0_0_20px_rgba(34,211,238,0.2)] transition duration-200 hover:bg-cyan-400 hover:text-[#03060f] hover:shadow-[0_0_30px_rgba(34,211,238,0.55)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            {isLoading && activeAction !== 'guest'
              ? '[ Vérification en cours... ]'
              : isRateLimited
                ? `[ Accès verrouillé (${cooldownSeconds}s) ]`
                : isRegister
                  ? '[ Créer mon compte ]'
                  : '[ Se connecter ]'}
          </button>
        </form>

        {/* Séparateur vers le mode Invité */}
        <div className="my-6 flex items-center gap-3" aria-hidden="true">
          <span className="h-px flex-1 bg-sky-400/20" />
          <span className="font-terminal text-[11px] uppercase tracking-[0.25em] text-slate-400">
            ACCÈS SANS COMPTE
          </span>
          <span className="h-px flex-1 bg-sky-400/20" />
        </div>

        {/* Bloc Mode Invité distinct */}
        <div className="border border-sky-400/30 bg-[#03060f]/70 p-4">
          <button
            type="button"
            disabled={isLoading || isRateLimited}
            onClick={handleGuestAccess}
            aria-describedby={ids.guestNote}
            className="font-display w-full cursor-pointer border border-sky-400/60 bg-sky-400/10 px-5 py-3 text-xs font-bold uppercase tracking-[0.22em] text-sky-200 transition duration-200 hover:border-cyan-300 hover:bg-sky-400/20 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoading && activeAction === 'guest'
              ? '[ Initialisation invité... ]'
              : "[ Jouer en tant qu'invité ]"}
          </button>

          <p
            id={ids.guestNote}
            className="font-terminal mt-3 text-[11px] leading-relaxed tracking-wider text-slate-400"
          >
            <span className="text-amber-300/90">NOTE INVITÉ :</span> Accès immédiat sans
            collecte de données personnelles (ni e-mail, ni mot de passe). Votre session est
            locale et temporaire : la progression risque d&apos;être perdue à la fermeture du
            navigateur ou au vidage du cache. Vous pourrez la rattacher à un compte
            ultérieurement.
          </p>
        </div>
      </section>

      {/* Pied de page */}
      <footer className="relative z-10 mx-auto flex w-full max-w-xl items-center justify-between text-xs">
        <Link
          to="/"
          className="font-terminal uppercase tracking-[0.2em] text-sky-400/80 transition hover:text-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-400"
        >
          &larr; Retour au briefing
        </Link>
        <span className="font-terminal uppercase tracking-[0.2em] text-slate-500">
          MINIMISATION DES DONNÉES // RGPD
        </span>
      </footer>
    </main>
  )
}
