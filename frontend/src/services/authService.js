/**
 * Service d'authentification Star Creator (contrat API backend-ready).
 *
 * SÉCURITÉ :
 * - Aucun mot de passe, hash ou jeton n'est stocké dans localStorage, sessionStorage
 *   ou un fichier statique côté client.
 * - Tous les appels utilisent `credentials: "include"` pour s'appuyer sur des cookies
 *   de session HttpOnly, Secure et SameSite=Lax gérés exclusivement par le serveur.
 * - RAPPEL SERVEUR : toutes les validations de format/longueur, le hachage de mot de
 *   passe (Argon2id ou bcrypt), la vérification RGPD et la limitation de débit
 *   (rate limiting / verrouillage sur /login et /register) DOIVENT impérativement être
 *   réappliqués côté backend.
 */

// Interrupteur de mode maquette : passer à `true` uniquement si le backend est arrêté.
export const USE_MOCK_AUTH = false

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')

export const AUTH_ENDPOINTS = Object.freeze({
  login: `${API_BASE_URL}/api/auth/login`,
  register: `${API_BASE_URL}/api/auth/register`,
  guest: `${API_BASE_URL}/api/auth/guest`,
  logout: `${API_BASE_URL}/api/auth/logout`,
  me: `${API_BASE_URL}/api/auth/me`,
  playerProfile: `${API_BASE_URL}/api/player/profile`,
  exportData: `${API_BASE_URL}/api/account/export`,
  deleteAccount: `${API_BASE_URL}/api/account`,
})

export const EMPTY_SESSION = Object.freeze({
  isAuthenticated: false,
  role: null,
  userId: null,
  displayName: '',
})

export const MIN_PASSWORD_LENGTH = 12
const DEFAULT_RETRY_AFTER_SECONDS = 30

export const GENERIC_LOGIN_ERROR =
  'Identifiants incorrects. Veuillez vérifier votre e-mail et votre mot de passe.'

export const NEUTRAL_REGISTER_CONFLICT_ERROR =
  "Impossible de finaliser l'inscription avec cette adresse. Si vous disposez déjà d'un compte, essayez de vous connecter ou réinitialisez votre mot de passe."

export const NETWORK_ERROR_MESSAGE =
  'Connexion aux serveurs impériaux impossible. Vérifiez votre réseau et réessayez.'

export const GENERIC_SERVER_ERROR =
  'Une anomalie temporaire empêche la validation. Veuillez réessayer dans quelques instants.'

export class AuthError extends Error {
  constructor(message, { code = 'AUTH_ERROR', status = 0, retryAfter = 0 } = {}) {
    super(message)
    this.name = 'AuthError'
    this.code = code
    this.status = status
    this.retryAfter = retryAfter
  }
}

/**
 * Normalise une adresse e-mail avant validation et envoi.
 * Ne jamais appeler trim() ou modifier un mot de passe.
 */
export function normalizeEmail(rawEmail) {
  return typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : ''
}

/**
 * Validation linéaire O(n) du format d'e-mail, sans regex vulnérable au ReDoS.
 * Rappel serveur : revalider l'e-mail côté backend (RFC 5322 / bibliothèque dédiée).
 */
export function isValidEmailFormat(rawEmail) {
  const email = normalizeEmail(rawEmail)
  if (!email || email.length > 254) return false

  // Aucun espace ou caractère de contrôle autorisé
  for (let i = 0; i < email.length; i += 1) {
    const code = email.charCodeAt(i)
    if (code <= 32 || code === 127) return false
  }

  const atIndex = email.indexOf('@')
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) return false

  const localPart = email.slice(0, atIndex)
  const domainPart = email.slice(atIndex + 1)

  if (localPart.length > 64 || domainPart.length < 3 || domainPart.length > 253) {
    return false
  }
  if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
    return false
  }
  if (domainPart.startsWith('.') || domainPart.endsWith('.') || domainPart.includes('..')) {
    return false
  }

  const labels = domainPart.split('.')
  if (labels.length < 2) return false

  for (const label of labels) {
    if (!label || label.length > 63) return false
    if (label.startsWith('-') || label.endsWith('-')) return false
  }

  const tld = labels[labels.length - 1]
  return tld.length >= 2
}

/**
 * Évalue la robustesse indicative d'un mot de passe en privilégiant la longueur
 * (min. 12 caractères) sans imposer de règles opaques ni modifier la saisie.
 */
export function evaluatePasswordStrength(password) {
  const value = typeof password === 'string' ? password : ''
  const length = value.length

  if (length === 0) {
    return { score: 0, label: 'En attente', tone: 'slate' }
  }
  if (length < MIN_PASSWORD_LENGTH) {
    return { score: 1, label: 'Insuffisant (min. 12 caractères)', tone: 'red' }
  }

  let classes = 0
  if (/[a-z]/.test(value)) classes += 1
  if (/[A-Z]/.test(value)) classes += 1
  if (/[0-9]/.test(value)) classes += 1
  if (/[^a-zA-Z0-9]/.test(value)) classes += 1

  if (length >= 20 || (length >= 16 && classes >= 3)) {
    return { score: 4, label: 'Robuste (niveau optimal)', tone: 'cyan' }
  }
  if (length >= 16 || (length >= 14 && classes >= 3)) {
    return { score: 3, label: 'Solide', tone: 'emerald' }
  }
  return { score: 2, label: 'Valide (allongez pour renforcer)', tone: 'amber' }
}

function parseRetryAfter(headerValue) {
  if (!headerValue) return DEFAULT_RETRY_AFTER_SECONDS
  const numericSeconds = Number.parseInt(headerValue, 10)
  if (Number.isFinite(numericSeconds) && numericSeconds > 0) {
    return Math.min(numericSeconds, 900)
  }
  const retryDate = Date.parse(headerValue)
  if (Number.isFinite(retryDate)) {
    const diffSeconds = Math.ceil((retryDate - Date.now()) / 1000)
    if (diffSeconds > 0) return Math.min(diffSeconds, 900)
  }
  return DEFAULT_RETRY_AFTER_SECONDS
}

function sanitizeSessionPayload(payload) {
  if (!payload || typeof payload !== 'object' || !payload.isAuthenticated) {
    return { ...EMPTY_SESSION }
  }

  const role = payload.role === 'player' || payload.role === 'guest' ? payload.role : null
  if (!role) return { ...EMPTY_SESSION }

  return {
    isAuthenticated: true,
    role,
    userId: typeof payload.userId === 'string' && payload.userId.length > 0 ? payload.userId : null,
    displayName:
      typeof payload.displayName === 'string' && payload.displayName.trim().length > 0
        ? payload.displayName.trim()
        : role === 'guest'
          ? 'Invité'
          : 'Star Creator',
  }
}

async function requestJson(url, { method = 'GET', body } = {}) {
  const options = {
    method,
    credentials: 'include', // Requis pour envoyer/recevoir les cookies HttpOnly, Secure, SameSite=Lax
    headers: {
      Accept: 'application/json',
    },
  }

  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(body)
  }

  let response
  try {
    response = await fetch(url, options)
  } catch {
    throw new AuthError(NETWORK_ERROR_MESSAGE, { code: 'NETWORK_ERROR', status: 0 })
  }

  if (response.status === 429) {
    const retryAfter = parseRetryAfter(response.headers.get('Retry-After'))
    throw new AuthError(
      `Trop de tentatives détectées. Patientez ${retryAfter} secondes avant de réessayer.`,
      { code: 'RATE_LIMITED', status: 429, retryAfter }
    )
  }

  let data = null
  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    try {
      data = await response.json()
    } catch {
      data = null
    }
  }

  return { response, data }
}

function simulateMockLatency(ms = 450) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

function deriveSafeDisplayName(normalizedEmail) {
  const prefix = normalizedEmail.split('@')[0] || 'Star Creator'
  return prefix.slice(0, 24)
}

/**
 * Connexion d'un compte joueur existant.
 * Rappel serveur : vérifier le hash Argon2id/bcrypt en temps constant + rate limiting par IP/compte.
 */
export async function loginWithEmail({ email, password }) {
  const normalizedEmail = normalizeEmail(email)

  if (!isValidEmailFormat(normalizedEmail) || typeof password !== 'string' || password.length === 0) {
    throw new AuthError(GENERIC_LOGIN_ERROR, { code: 'INVALID_CREDENTIALS', status: 400 })
  }

  if (USE_MOCK_AUTH) {
    await simulateMockLatency()
    // Mode maquette : aucun identifiant/mot de passe en dur ni stockage client.
    return {
      isAuthenticated: true,
      role: 'player',
      userId: 'mock-player-session',
      displayName: deriveSafeDisplayName(normalizedEmail),
    }
  }

  const { response, data } = await requestJson(AUTH_ENDPOINTS.login, {
    method: 'POST',
    body: {
      email: normalizedEmail,
      password, // Transmis tel quel sans troncature ni modification
    },
  })

  if (response.status === 401 || response.status === 403 || response.status === 404) {
    // Anti-énumération : message strictement identique quel que soit le motif
    throw new AuthError(GENERIC_LOGIN_ERROR, { code: 'INVALID_CREDENTIALS', status: response.status })
  }

  if (!response.ok) {
    throw new AuthError(GENERIC_SERVER_ERROR, { code: 'SERVER_ERROR', status: response.status })
  }

  return sanitizeSessionPayload(data)
}

/**
 * Création d'un compte joueur (minimisation : e-mail + mot de passe + preuve de consentement RGPD).
 * Rappel serveur : revalider >= 12 caractères, hacher avec Argon2id/bcrypt, journaliser consentTimestamp.
 */
export async function registerWithEmail({ email, password, gdprConsent }) {
  const normalizedEmail = normalizeEmail(email)

  if (!isValidEmailFormat(normalizedEmail)) {
    throw new AuthError("Veuillez saisir une adresse e-mail valide.", {
      code: 'INVALID_EMAIL',
      status: 400,
    })
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new AuthError(`Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`, {
      code: 'WEAK_PASSWORD',
      status: 400,
    })
  }
  if (gdprConsent !== true) {
    throw new AuthError('Le consentement RGPD est requis pour créer un compte.', {
      code: 'CONSENT_REQUIRED',
      status: 400,
    })
  }

  if (USE_MOCK_AUTH) {
    await simulateMockLatency()
    // Mode maquette : session en mémoire uniquement, sans persistance navigateur.
    return {
      isAuthenticated: true,
      role: 'player',
      userId: 'mock-player-session',
      displayName: deriveSafeDisplayName(normalizedEmail),
    }
  }

  const { response, data } = await requestJson(AUTH_ENDPOINTS.register, {
    method: 'POST',
    body: {
      email: normalizedEmail,
      password, // Transmis intact, jamais tronqué ni altéré
      gdprConsent: true,
    },
  })

  if (response.status === 409) {
    // Anti-énumération : ne pas affirmer explicitement l'existence du compte
    throw new AuthError(NEUTRAL_REGISTER_CONFLICT_ERROR, {
      code: 'REGISTER_CONFLICT',
      status: 409,
    })
  }

  if (response.status === 400 || response.status === 422) {
    throw new AuthError(
      'Les informations saisies ne respectent pas les critères de sécurité requis.',
      { code: 'VALIDATION_ERROR', status: response.status }
    )
  }

  if (!response.ok) {
    throw new AuthError(GENERIC_SERVER_ERROR, { code: 'SERVER_ERROR', status: response.status })
  }

  return sanitizeSessionPayload(data)
}

/**
 * Démarre une session invité sans collecte de données personnelles.
 */
export async function startGuestSession() {
  if (USE_MOCK_AUTH) {
    await simulateMockLatency(250)
    return {
      isAuthenticated: true,
      role: 'guest',
      userId: null,
      displayName: 'Invité',
    }
  }

  const { response, data } = await requestJson(AUTH_ENDPOINTS.guest, {
    method: 'POST',
  })

  if (!response.ok) {
    throw new AuthError(GENERIC_SERVER_ERROR, { code: 'SERVER_ERROR', status: response.status })
  }

  return sanitizeSessionPayload(data)
}

/**
 * Récupère la session active depuis le cookie HttpOnly côté serveur.
 */
export async function fetchCurrentSession() {
  if (USE_MOCK_AUTH) {
    return { ...EMPTY_SESSION }
  }

  const { response, data } = await requestJson(AUTH_ENDPOINTS.me, {
    method: 'GET',
  })

  if (response.status === 401 || response.status === 403) {
    return { ...EMPTY_SESSION }
  }

  if (!response.ok) {
    throw new AuthError(GENERIC_SERVER_ERROR, { code: 'SERVER_ERROR', status: response.status })
  }

  return sanitizeSessionPayload(data)
}

/**
 * Révoque la session serveur et efface le cookie HttpOnly.
 */
export async function logoutSession() {
  if (USE_MOCK_AUTH) {
    await simulateMockLatency(200)
    return { ...EMPTY_SESSION }
  }

  const { response } = await requestJson(AUTH_ENDPOINTS.logout, {
    method: 'POST',
  })

  if (!response.ok && response.status !== 401) {
    throw new AuthError(GENERIC_SERVER_ERROR, { code: 'SERVER_ERROR', status: response.status })
  }

  return { ...EMPTY_SESSION }
}

/**
 * Récupère les statistiques de jeu du joueur ou de l'invité (niveau, Dabloons, trophées, étoiles).
 */
export async function fetchPlayerProfile() {
  if (USE_MOCK_AUTH) {
    await simulateMockLatency(150)
    return {
      role: 'player',
      displayName: 'Star Creator',
      currentLevel: 1,
      maxLevel: 20,
      dabloons: 0,
      trophiesCount: 0,
      starsForgedCount: 0,
    }
  }

  const { response, data } = await requestJson(AUTH_ENDPOINTS.playerProfile, {
    method: 'GET',
  })

  if (response.status === 401) {
    throw new AuthError('Session expirée. Veuillez vous reconnecter.', {
      code: 'UNAUTHORIZED',
      status: 401,
    })
  }

  if (!response.ok || !data) {
    throw new AuthError(GENERIC_SERVER_ERROR, { code: 'SERVER_ERROR', status: response.status })
  }

  return {
    role: data.role === 'guest' ? 'guest' : 'player',
    displayName: typeof data.displayName === 'string' ? data.displayName : 'Star Creator',
    currentLevel: Number.isFinite(data.currentLevel) ? data.currentLevel : 1,
    maxLevel: Number.isFinite(data.maxLevel) ? data.maxLevel : 20,
    dabloons: Number.isFinite(data.dabloons) ? data.dabloons : 0,
    trophiesCount: Number.isFinite(data.trophiesCount) ? data.trophiesCount : 0,
    starsForgedCount: Number.isFinite(data.starsForgedCount) ? data.starsForgedCount : 0,
  }
}

/**
 * RGPD Art. 15 & Art. 20 : exporte les données personnelles du compte connecté (JSON).
 */
export async function exportAccountData() {
  if (USE_MOCK_AUTH) {
    await simulateMockLatency(200)
    return {
      exportedAt: new Date().toISOString(),
      account: { userId: 'mock-player-session', displayName: 'Star Creator' },
      gameplay: { dabloons: 0, currentLevel: 1, starDiary: [] },
    }
  }

  const { response, data } = await requestJson(AUTH_ENDPOINTS.exportData, {
    method: 'GET',
  })

  if (response.status === 401) {
    throw new AuthError('Session expirée. Veuillez vous reconnecter.', {
      code: 'UNAUTHORIZED',
      status: 401,
    })
  }

  if (!response.ok || !data) {
    throw new AuthError(GENERIC_SERVER_ERROR, { code: 'SERVER_ERROR', status: response.status })
  }

  return data
}

/**
 * RGPD Art. 17 (Droit à l'effacement) : supprime définitivement le compte et ses sessions.
 */
export async function deleteAccount({ password }) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new AuthError('Veuillez saisir votre mot de passe pour confirmer la suppression.', {
      code: 'PASSWORD_REQUIRED',
      status: 400,
    })
  }

  if (USE_MOCK_AUTH) {
    await simulateMockLatency(250)
    return { ...EMPTY_SESSION }
  }

  const { response } = await requestJson(AUTH_ENDPOINTS.deleteAccount, {
    method: 'DELETE',
    body: { password },
  })

  if (response.status === 401) {
    throw new AuthError('Mot de passe incorrect. La suppression du compte a été annulée.', {
      code: 'INVALID_CREDENTIALS',
      status: 401,
    })
  }

  if (!response.ok) {
    throw new AuthError(GENERIC_SERVER_ERROR, { code: 'SERVER_ERROR', status: response.status })
  }

  return { ...EMPTY_SESSION }
}
