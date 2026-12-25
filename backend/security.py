"""
Primitives de sécurité côté serveur pour Star Creator :
- Validation stricte d'e-mail sans regex vulnérable au ReDoS
- Hachage Argon2id (sans troncature ni altération du mot de passe)
- Vérification en temps quasi constant (protection anti-énumération)
- Génération et hachage SHA-256 des jetons de session opaques
- Limitation de débit (rate limiting) avec clé client hachée (aucune IP en clair stockée)
"""

from __future__ import annotations

import hashlib
import secrets
import time
from collections import deque
from threading import Lock

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

MIN_PASSWORD_LENGTH = 12
MAX_PASSWORD_LENGTH = 1024  # Plafond anti-DoS mémoire sans tronquer silencieusement

# Paramètres OWASP Argon2id (64 MiB, 3 itérations, 1 thread)
_password_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=1,
    hash_len=32,
    salt_len=16,
)

# Hash factice généré une fois au démarrage pour égaliser le temps de réponse en cas d'e-mail inconnu
_DUMMY_PASSWORD_HASH = _password_hasher.hash("dummy-star-creator-timing-pad-6026")


def normalize_email(raw_email: str) -> str:
    return raw_email.strip().lower() if isinstance(raw_email, str) else ""


def is_valid_email_format(raw_email: str) -> bool:
    """Validation linéaire O(n) sans backtracking ReDoS."""
    email = normalize_email(raw_email)
    if not email or len(email) > 254:
        return False

    for ch in email:
        code = ord(ch)
        if code <= 32 or code == 127:
            return False

    at_index = email.find("@")
    if at_index <= 0 or at_index != email.rfind("@"):
        return False

    local_part = email[:at_index]
    domain_part = email[at_index + 1 :]

    if len(local_part) > 64 or len(domain_part) < 3 or len(domain_part) > 253:
        return False
    if local_part.startswith(".") or local_part.endswith(".") or ".." in local_part:
        return False
    if domain_part.startswith(".") or domain_part.endswith(".") or ".." in domain_part:
        return False

    labels = domain_part.split(".")
    if len(labels) < 2:
        return False

    for label in labels:
        if not label or len(label) > 63:
            return False
        if label.startswith("-") or label.endswith("-"):
            return False

    return len(labels[-1]) >= 2


def validate_new_password(password: str) -> str | None:
    """Valide un mot de passe à l'inscription sans jamais le tronquer ni le modifier."""
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        return f"Le mot de passe doit contenir au moins {MIN_PASSWORD_LENGTH} caractères."
    if len(password) > MAX_PASSWORD_LENGTH:
        return "Le mot de passe dépasse la taille maximale autorisée."
    return None


def hash_password(password: str) -> str:
    return _password_hasher.hash(password)


def verify_password(password_hash: str | None, candidate_password: str) -> tuple[bool, bool]:
    """
    Vérifie un mot de passe contre son hash Argon2id.
    Retourne (is_valid, needs_rehash).
    Si `password_hash` est None (compte inexistant), exécute quand même Argon2id
    contre un hash factice pour limiter l'énumération par canal temporel.
    """
    target_hash = password_hash or _DUMMY_PASSWORD_HASH
    try:
        valid = _password_hasher.verify(target_hash, candidate_password)
        if password_hash is None:
            return False, False
        return bool(valid), _password_hasher.check_needs_rehash(password_hash)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False, False


def generate_session_token() -> str:
    """Génère un jeton opaque aléatoire de 256 bits d'entropie."""
    return secrets.token_urlsafe(32)


def hash_session_token(raw_token: str) -> str:
    """Condensat SHA-256 stocké en base de données (jamais le jeton brut)."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def derive_safe_display_name(normalized_email: str) -> str:
    """Dérive un pseudo par défaut court sans exposer le domaine de l'e-mail."""
    prefix = normalized_email.split("@", 1)[0].strip()
    cleaned = "".join(ch for ch in prefix if ch.isalnum() or ch in ("_", "-", "."))
    return (cleaned or "Star Creator")[:24]


class SlidingWindowRateLimiter:
    """
    Limiteur de débit en mémoire à fenêtre glissante.
    L'identifiant client (IP) est haché avec un sel éphémère de processus afin de ne
    conserver aucune adresse IP en clair (privacy by design).
    """

    def __init__(self) -> None:
        self._lock = Lock()
        self._buckets: dict[str, deque[float]] = {}
        self._process_salt = secrets.token_bytes(16)

    def _anonymize_key(self, raw_key: str) -> str:
        return hashlib.blake2b(
            raw_key.encode("utf-8"),
            key=self._process_salt,
            digest_size=16,
        ).hexdigest()

    def check_and_record(
        self,
        scope: str,
        raw_client_id: str,
        *,
        max_attempts: int,
        window_seconds: int,
    ) -> tuple[bool, int]:
        """
        Retourne (allowed, retry_after_seconds).
        """
        now = time.monotonic()
        bucket_key = f"{scope}:{self._anonymize_key(raw_client_id)}"

        with self._lock:
            entries = self._buckets.setdefault(bucket_key, deque())
            cutoff = now - window_seconds
            while entries and entries[0] <= cutoff:
                entries.popleft()

            if len(entries) >= max_attempts:
                retry_after = max(1, int(entries[0] + window_seconds - now) + 1)
                return False, retry_after

            entries.append(now)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()
