"""
Backend FastAPI d'authentification et de gestion de compte conforme au RGPD
pour Star Creator.

Lancement en développement :
    uvicorn backend.main:app --reload --port 8000
"""

from __future__ import annotations

import json
import os
import sqlite3
import uuid
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

try:
    from .database import (
        DEFAULT_DB_PATH,
        GDPR_POLICY_VERSION,
        GUEST_SESSION_TTL_HOURS,
        USER_SESSION_TTL_DAYS,
        db_session,
        init_db,
        purge_expired_sessions,
        to_iso_utc,
        utc_now,
    )
    from .security import (
        SlidingWindowRateLimiter,
        derive_safe_display_name,
        generate_session_token,
        hash_password,
        hash_session_token,
        is_valid_email_format,
        normalize_email,
        validate_new_password,
        verify_password,
    )
except ImportError:  # Permet aussi `uvicorn main:app` depuis backend/
    from database import (
        DEFAULT_DB_PATH,
        GDPR_POLICY_VERSION,
        GUEST_SESSION_TTL_HOURS,
        USER_SESSION_TTL_DAYS,
        db_session,
        init_db,
        purge_expired_sessions,
        to_iso_utc,
        utc_now,
    )
    from security import (
        SlidingWindowRateLimiter,
        derive_safe_display_name,
        generate_session_token,
        hash_password,
        hash_session_token,
        is_valid_email_format,
        normalize_email,
        validate_new_password,
        verify_password,
    )

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

SESSION_COOKIE_NAME = "star_creator_session"
GENERIC_LOGIN_ERROR = (
    "Identifiants incorrects. Veuillez vérifier votre e-mail et votre mot de passe."
)
NEUTRAL_REGISTER_CONFLICT_ERROR = (
    "Impossible de finaliser l'inscription avec cette adresse. "
    "Si vous disposez déjà d'un compte, connectez-vous ou réinitialisez votre mot de passe."
)

# En production HTTPS, laisser COOKIE_SECURE=true (valeur par défaut).
# En développement local HTTP (localhost), mettre COOKIE_SECURE=false dans backend/.env si nécessaire.
COOKIE_SECURE = os.environ.get("COOKIE_SECURE", "false").strip().lower() == "true"

ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.environ.get(
        "FRONTEND_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173",
    ).split(",")
    if origin.strip()
]


class RegisterPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str
    password: str
    gdprConsent: bool


class LoginPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str
    password: str


class DeleteAccountPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str


def _client_identifier(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _set_session_cookie(response: Response, raw_token: str, max_age_seconds: int) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        max_age=max_age_seconds,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        path="/",
    )


def _clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
    )


def _resolve_session(conn: sqlite3.Connection, raw_token: str | None) -> dict[str, Any] | None:
    if not raw_token:
        return None

    token_hash = hash_session_token(raw_token)
    now_iso = to_iso_utc(utc_now())

    user_row = conn.execute(
        """
        SELECT u.id, u.display_name, s.expires_at
        FROM user_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.session_token_hash = ? AND s.expires_at > ?
        """,
        (token_hash, now_iso),
    ).fetchone()

    if user_row:
        return {
            "isAuthenticated": True,
            "role": "player",
            "userId": user_row["id"],
            "displayName": user_row["display_name"],
        }

    guest_row = conn.execute(
        """
        SELECT id, dabloons, current_level, star_diary_json, trophies_json
        FROM guest_sessions
        WHERE session_token_hash = ? AND expires_at > ?
        """,
        (token_hash, now_iso),
    ).fetchone()

    if guest_row:
        return {
            "isAuthenticated": True,
            "role": "guest",
            "userId": None,
            "displayName": "Invité",
            "_guest_id": guest_row["id"],
            "_guest_progress": {
                "dabloons": guest_row["dabloons"],
                "current_level": guest_row["current_level"],
                "star_diary_json": guest_row["star_diary_json"],
                "trophies_json": guest_row["trophies_json"],
            },
        }

    return None


def _public_session_view(session_obj: dict[str, Any]) -> dict[str, Any]:
    return {
        "isAuthenticated": bool(session_obj["isAuthenticated"]),
        "role": session_obj["role"],
        "userId": session_obj["userId"],
        "displayName": session_obj["displayName"],
    }


def create_app(db_path: Path = DEFAULT_DB_PATH) -> FastAPI:
    rate_limiter = SlidingWindowRateLimiter()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        init_db(db_path)
        purge_expired_sessions(db_path)
        yield

    app = FastAPI(
        title="Star Creator Auth API (RGPD)",
        version="1.0.0",
        lifespan=lifespan,
    )
    app.state.db_path = db_path
    app.state.rate_limiter = rate_limiter

    app.add_middleware(
        CORSMiddleware,
        allow_origins=ALLOWED_ORIGINS,
        allow_credentials=True,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Accept"],
    )

    @app.middleware("http")
    async def security_headers_and_csrf_origin_check(request: Request, call_next):
        # Protection CSRF complémentaire à SameSite=Lax sur les requêtes mutantes
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            origin = request.headers.get("origin")
            if origin and origin not in ALLOWED_ORIGINS:
                return JSONResponse(
                    status_code=status.HTTP_403_FORBIDDEN,
                    content={"detail": "Origine non autorisée."},
                )

        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if request.url.path.startswith("/api/auth") or request.url.path.startswith("/api/account"):
            response.headers["Cache-Control"] = "no-store"
        return response

    def enforce_rate_limit(
        request: Request,
        scope: str,
        *,
        max_attempts: int,
        window_seconds: int,
    ) -> None:
        allowed, retry_after = rate_limiter.check_and_record(
            scope,
            _client_identifier(request),
            max_attempts=max_attempts,
            window_seconds=window_seconds,
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Trop de tentatives. Veuillez patienter avant de réessayer.",
                headers={"Retry-After": str(retry_after)},
            )

    @app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
    def register(payload: RegisterPayload, request: Request, response: Response):
        enforce_rate_limit(request, "register", max_attempts=5, window_seconds=300)

        normalized_email = normalize_email(payload.email)
        if not is_valid_email_format(normalized_email):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Format d'adresse e-mail invalide.",
            )

        password_error = validate_new_password(payload.password)
        if password_error:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=password_error,
            )

        if payload.gdprConsent is not True:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Le consentement explicite RGPD est requis.",
            )

        now = utc_now()
        now_iso = to_iso_utc(now)
        user_id = str(uuid.uuid4())
        display_name = derive_safe_display_name(normalized_email)
        password_hash = hash_password(payload.password)

        raw_token = generate_session_token()
        token_hash = hash_session_token(raw_token)
        expires_at = to_iso_utc(now + timedelta(days=USER_SESSION_TTL_DAYS))

        existing_cookie = request.cookies.get(SESSION_COOKIE_NAME)

        with db_session(db_path) as conn:
            # Rattachement éventuel d'une session invité active (continuité de progression)
            inherited_dabloons = 0
            inherited_level = 1
            inherited_diary = "[]"
            inherited_trophies = "[]"
            guest_token_hash_to_delete: str | None = None

            if existing_cookie:
                resolved = _resolve_session(conn, existing_cookie)
                if resolved and resolved["role"] == "guest":
                    progress = resolved["_guest_progress"]
                    inherited_dabloons = int(progress["dabloons"])
                    inherited_level = int(progress["current_level"])
                    inherited_diary = progress["star_diary_json"]
                    inherited_trophies = progress["trophies_json"]
                    guest_token_hash_to_delete = hash_session_token(existing_cookie)

            try:
                conn.execute(
                    """
                    INSERT INTO users (
                        id, email_normalized, password_hash, display_name,
                        gdpr_consent_at, gdpr_consent_version,
                        dabloons, current_level, star_diary_json, trophies_json,
                        created_at, updated_at, last_login_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        user_id,
                        normalized_email,
                        password_hash,
                        display_name,
                        now_iso,
                        GDPR_POLICY_VERSION,
                        inherited_dabloons,
                        inherited_level,
                        inherited_diary,
                        inherited_trophies,
                        now_iso,
                        now_iso,
                        now_iso,
                    ),
                )
            except sqlite3.IntegrityError:
                # Anti-énumération : message neutre en cas de doublon
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=NEUTRAL_REGISTER_CONFLICT_ERROR,
                )

            conn.execute(
                """
                INSERT INTO user_sessions (session_token_hash, user_id, created_at, expires_at)
                VALUES (?, ?, ?, ?)
                """,
                (token_hash, user_id, now_iso, expires_at),
            )

            if guest_token_hash_to_delete:
                conn.execute(
                    "DELETE FROM guest_sessions WHERE session_token_hash = ?",
                    (guest_token_hash_to_delete,),
                )

        _set_session_cookie(response, raw_token, USER_SESSION_TTL_DAYS * 86400)
        return {
            "isAuthenticated": True,
            "role": "player",
            "userId": user_id,
            "displayName": display_name,
        }

    @app.post("/api/auth/login")
    def login(payload: LoginPayload, request: Request, response: Response):
        enforce_rate_limit(request, "login", max_attempts=8, window_seconds=300)

        normalized_email = normalize_email(payload.email)
        if not is_valid_email_format(normalized_email) or not payload.password:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=GENERIC_LOGIN_ERROR,
            )

        with db_session(db_path) as conn:
            user_row = conn.execute(
                """
                SELECT id, password_hash, display_name
                FROM users
                WHERE email_normalized = ?
                """,
                (normalized_email,),
            ).fetchone()

            is_valid, needs_rehash = verify_password(
                user_row["password_hash"] if user_row else None,
                payload.password,
            )

            if not is_valid or not user_row:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail=GENERIC_LOGIN_ERROR,
                )

            now = utc_now()
            now_iso = to_iso_utc(now)

            if needs_rehash:
                conn.execute(
                    "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
                    (hash_password(payload.password), now_iso, user_row["id"]),
                )

            conn.execute(
                "UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?",
                (now_iso, now_iso, user_row["id"]),
            )

            # Rotation systématique du jeton de session (anti-fixation de session)
            old_cookie = request.cookies.get(SESSION_COOKIE_NAME)
            if old_cookie:
                old_hash = hash_session_token(old_cookie)
                conn.execute("DELETE FROM user_sessions WHERE session_token_hash = ?", (old_hash,))
                conn.execute("DELETE FROM guest_sessions WHERE session_token_hash = ?", (old_hash,))

            raw_token = generate_session_token()
            token_hash = hash_session_token(raw_token)
            expires_at = to_iso_utc(now + timedelta(days=USER_SESSION_TTL_DAYS))

            conn.execute(
                """
                INSERT INTO user_sessions (session_token_hash, user_id, created_at, expires_at)
                VALUES (?, ?, ?, ?)
                """,
                (token_hash, user_row["id"], now_iso, expires_at),
            )

        _set_session_cookie(response, raw_token, USER_SESSION_TTL_DAYS * 86400)
        return {
            "isAuthenticated": True,
            "role": "player",
            "userId": user_row["id"],
            "displayName": user_row["display_name"],
        }

    @app.post("/api/auth/guest")
    def start_guest(request: Request, response: Response):
        enforce_rate_limit(request, "guest", max_attempts=15, window_seconds=300)

        purge_expired_sessions(db_path)

        now = utc_now()
        now_iso = to_iso_utc(now)
        expires_at = to_iso_utc(now + timedelta(hours=GUEST_SESSION_TTL_HOURS))
        guest_id = str(uuid.uuid4())
        raw_token = generate_session_token()
        token_hash = hash_session_token(raw_token)

        with db_session(db_path) as conn:
            old_cookie = request.cookies.get(SESSION_COOKIE_NAME)
            if old_cookie:
                old_hash = hash_session_token(old_cookie)
                conn.execute("DELETE FROM guest_sessions WHERE session_token_hash = ?", (old_hash,))

            conn.execute(
                """
                INSERT INTO guest_sessions (
                    id, session_token_hash, dabloons, current_level,
                    star_diary_json, trophies_json, linked_user_id, created_at, expires_at
                )
                VALUES (?, ?, 0, 1, '[]', '[]', NULL, ?, ?)
                """,
                (guest_id, token_hash, now_iso, expires_at),
            )

        _set_session_cookie(response, raw_token, GUEST_SESSION_TTL_HOURS * 3600)
        return {
            "isAuthenticated": True,
            "role": "guest",
            "userId": None,
            "displayName": "Invité",
        }

    @app.get("/api/auth/me")
    def get_me(request: Request):
        raw_token = request.cookies.get(SESSION_COOKIE_NAME)
        with db_session(db_path) as conn:
            resolved = _resolve_session(conn, raw_token)
            if not resolved:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Aucune session active.",
                )
            return _public_session_view(resolved)

    @app.get("/api/player/profile")
    def get_player_profile(request: Request):
        """
        Retourne les statistiques de jeu minimales pour le tableau de bord
        (niveau actuel, solde Dabloons, trophées, étoiles forgées), sans aucune PII.
        """
        raw_token = request.cookies.get(SESSION_COOKIE_NAME)
        with db_session(db_path) as conn:
            resolved = _resolve_session(conn, raw_token)
            if not resolved:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentification requise.",
                )

            if resolved["role"] == "guest":
                progress = resolved["_guest_progress"]
                diary = json.loads(progress["star_diary_json"] or "[]")
                trophies = json.loads(progress["trophies_json"] or "[]")
                return {
                    "role": "guest",
                    "displayName": resolved["displayName"],
                    "currentLevel": int(progress["current_level"]),
                    "maxLevel": 20,
                    "dabloons": int(progress["dabloons"]),
                    "trophiesCount": len(trophies),
                    "starsForgedCount": len(diary),
                }

            row = conn.execute(
                """
                SELECT display_name, dabloons, current_level, star_diary_json, trophies_json
                FROM users
                WHERE id = ?
                """,
                (resolved["userId"],),
            ).fetchone()

            if not row:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Profil joueur introuvable.",
                )

            diary = json.loads(row["star_diary_json"] or "[]")
            trophies = json.loads(row["trophies_json"] or "[]")
            return {
                "role": "player",
                "displayName": row["display_name"],
                "currentLevel": int(row["current_level"]),
                "maxLevel": 20,
                "dabloons": int(row["dabloons"]),
                "trophiesCount": len(trophies),
                "starsForgedCount": len(diary),
            }

    @app.post("/api/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
    def logout(request: Request, response: Response):
        raw_token = request.cookies.get(SESSION_COOKIE_NAME)
        if raw_token:
            token_hash = hash_session_token(raw_token)
            with db_session(db_path) as conn:
                conn.execute("DELETE FROM user_sessions WHERE session_token_hash = ?", (token_hash,))
                conn.execute("DELETE FROM guest_sessions WHERE session_token_hash = ?", (token_hash,))

        _clear_session_cookie(response)
        response.status_code = status.HTTP_204_NO_CONTENT
        return response

    @app.get("/api/account/export")
    def export_account_data(request: Request):
        """
        RGPD Art. 15 (Droit d'accès) & Art. 20 (Droit à la portabilité) :
        Exporte toutes les données personnelles détenues pour le joueur connecté,
        sans jamais exposer le hash du mot de passe ni les jetons de session.
        """
        raw_token = request.cookies.get(SESSION_COOKIE_NAME)
        with db_session(db_path) as conn:
            resolved = _resolve_session(conn, raw_token)
            if not resolved or resolved["role"] != "player":
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentification requise pour exporter vos données.",
                )

            row = conn.execute(
                """
                SELECT id, email_normalized, display_name,
                       gdpr_consent_at, gdpr_consent_version,
                       dabloons, current_level, star_diary_json, trophies_json,
                       created_at, updated_at, last_login_at
                FROM users
                WHERE id = ?
                """,
                (resolved["userId"],),
            ).fetchone()

            if not row:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Compte introuvable.",
                )

            return {
                "exportedAt": to_iso_utc(utc_now()),
                "account": {
                    "userId": row["id"],
                    "email": row["email_normalized"],
                    "displayName": row["display_name"],
                    "gdprConsentAt": row["gdpr_consent_at"],
                    "gdprConsentVersion": row["gdpr_consent_version"],
                    "createdAt": row["created_at"],
                    "updatedAt": row["updated_at"],
                    "lastLoginAt": row["last_login_at"],
                },
                "gameplay": {
                    "dabloons": row["dabloons"],
                    "currentLevel": row["current_level"],
                    "starDiary": json.loads(row["star_diary_json"] or "[]"),
                    "trophies": json.loads(row["trophies_json"] or "[]"),
                },
            }

    @app.delete("/api/account", status_code=status.HTTP_204_NO_CONTENT)
    def delete_account(payload: DeleteAccountPayload, request: Request, response: Response):
        """
        RGPD Art. 17 (Droit à l'effacement / droit à l'oubli) :
        Supprime définitivement le compte et toutes ses sessions associées (ON DELETE CASCADE)
        après vérification du mot de passe actuel.
        """
        enforce_rate_limit(request, "delete_account", max_attempts=5, window_seconds=300)

        raw_token = request.cookies.get(SESSION_COOKIE_NAME)
        with db_session(db_path) as conn:
            resolved = _resolve_session(conn, raw_token)
            if not resolved or resolved["role"] != "player":
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentification requise.",
                )

            row = conn.execute(
                "SELECT id, password_hash FROM users WHERE id = ?",
                (resolved["userId"],),
            ).fetchone()

            is_valid, _ = verify_password(
                row["password_hash"] if row else None,
                payload.password,
            )
            if not is_valid or not row:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Mot de passe incorrect. Suppression annulée.",
                )

            conn.execute("DELETE FROM users WHERE id = ?", (row["id"],))

        _clear_session_cookie(response)
        response.status_code = status.HTTP_204_NO_CONTENT
        return response

    return app


app = create_app()
