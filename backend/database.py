"""
Couche de persistance SQLite conforme au RGPD pour Star Creator.

Principes RGPD appliqués :
- Minimisation des données (Art. 5.1.c) : seules les données strictement nécessaires
  au fonctionnement du jeu et à l'authentification sont stockées.
- Preuve de consentement explicite (Art. 7.1) : `gdpr_consent_at` et `gdpr_consent_version`.
- Limitation de la conservation (Art. 5.1.e) : expiration stricte des sessions et purge
  automatique (`purge_expired_sessions`, `purge_inactive_accounts`).
- Sécurité des jetons (Art. 32) : seuls les condensats SHA-256 des jetons de session
  sont stockés en base, jamais les jetons bruts.
"""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_DB_PATH = Path(os.environ.get("STAR_CREATOR_DB_PATH", str(BASE_DIR / "star_creator.db")))

# Durées de conservation (Art. 5.1.e RGPD)
USER_SESSION_TTL_DAYS = 7
GUEST_SESSION_TTL_HOURS = 24
INACTIVE_ACCOUNT_RETENTION_DAYS = 730  # 2 ans sans connexion (recommandation CNIL)
GDPR_POLICY_VERSION = "2026-12-v1"


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def to_iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def get_connection(db_path: Path = DEFAULT_DB_PATH) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


@contextmanager
def db_session(db_path: Path = DEFAULT_DB_PATH) -> Iterator[sqlite3.Connection]:
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path = DEFAULT_DB_PATH) -> None:
    """Initialise les tables minimales conformes au RGPD."""
    with db_session(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id                   TEXT PRIMARY KEY,
                email_normalized     TEXT NOT NULL UNIQUE,
                password_hash        TEXT NOT NULL,
                display_name         TEXT NOT NULL,
                gdpr_consent_at      TEXT NOT NULL,
                gdpr_consent_version TEXT NOT NULL,
                dabloons             INTEGER NOT NULL DEFAULT 0,
                current_level        INTEGER NOT NULL DEFAULT 1,
                star_diary_json      TEXT NOT NULL DEFAULT '[]',
                trophies_json        TEXT NOT NULL DEFAULT '[]',
                created_at           TEXT NOT NULL,
                updated_at           TEXT NOT NULL,
                last_login_at        TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS user_sessions (
                session_token_hash   TEXT PRIMARY KEY,
                user_id              TEXT NOT NULL,
                created_at           TEXT NOT NULL,
                expires_at           TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id
                ON user_sessions(user_id);
            CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at
                ON user_sessions(expires_at);

            CREATE TABLE IF NOT EXISTS guest_sessions (
                id                   TEXT PRIMARY KEY,
                session_token_hash   TEXT NOT NULL UNIQUE,
                dabloons             INTEGER NOT NULL DEFAULT 0,
                current_level        INTEGER NOT NULL DEFAULT 1,
                star_diary_json      TEXT NOT NULL DEFAULT '[]',
                trophies_json        TEXT NOT NULL DEFAULT '[]',
                linked_user_id       TEXT NULL,
                created_at           TEXT NOT NULL,
                expires_at           TEXT NOT NULL,
                FOREIGN KEY (linked_user_id) REFERENCES users(id) ON DELETE SET NULL
            );

            CREATE INDEX IF NOT EXISTS idx_guest_sessions_expires_at
                ON guest_sessions(expires_at);
            """
        )

        # Migration douce pour les bases SQLite existantes sans `trophies_json`
        for table_name in ("users", "guest_sessions"):
            columns = {
                row["name"]
                for row in conn.execute(f"PRAGMA table_info({table_name})").fetchall()
            }
            if "trophies_json" not in columns:
                conn.execute(
                    f"ALTER TABLE {table_name} "
                    f"ADD COLUMN trophies_json TEXT NOT NULL DEFAULT '[]'"
                )


def purge_expired_sessions(db_path: Path = DEFAULT_DB_PATH) -> dict[str, int]:
    """Supprime les sessions utilisateur et invité expirées (Art. 5.1.e RGPD)."""
    now_iso = to_iso_utc(utc_now())
    with db_session(db_path) as conn:
        cur_users = conn.execute(
            "DELETE FROM user_sessions WHERE expires_at <= ?",
            (now_iso,),
        )
        cur_guests = conn.execute(
            "DELETE FROM guest_sessions WHERE expires_at <= ?",
            (now_iso,),
        )
        return {
            "expired_user_sessions_deleted": cur_users.rowcount,
            "expired_guest_sessions_deleted": cur_guests.rowcount,
        }


def purge_inactive_accounts(
    db_path: Path = DEFAULT_DB_PATH,
    retention_days: int = INACTIVE_ACCOUNT_RETENTION_DAYS,
) -> int:
    """Purge les comptes inactifs dépassant la durée légale de conservation."""
    cutoff_iso = to_iso_utc(utc_now() - timedelta(days=retention_days))
    with db_session(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM users WHERE last_login_at < ?",
            (cutoff_iso,),
        )
        return cur.rowcount
