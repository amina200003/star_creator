"""Tests d'intégration Auth + conformité RGPD pour Star Creator."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.database import db_session, init_db, purge_expired_sessions
from backend.main import SESSION_COOKIE_NAME, create_app


@pytest.fixture()
def client(tmp_path: Path):
    db_file = tmp_path / "test_star_creator.db"
    init_db(db_file)
    app = create_app(db_path=db_file)
    with TestClient(app) as test_client:
        yield test_client, db_file


def test_register_requires_gdpr_consent_and_min_password(client):
    test_client, _ = client

    res_no_consent = test_client.post(
        "/api/auth/register",
        json={
            "email": "pilote@example.com",
            "password": "un mot de passe robuste 6026",
            "gdprConsent": False,
        },
    )
    assert res_no_consent.status_code == 400

    res_short_pw = test_client.post(
        "/api/auth/register",
        json={
            "email": "pilote@example.com",
            "password": "short",
            "gdprConsent": True,
        },
    )
    assert res_short_pw.status_code == 400


def test_register_login_argon2_httponly_and_anti_enumeration(client):
    test_client, db_file = client
    raw_password = "  mon mot de passe non tronqué 6026  "

    res_reg = test_client.post(
        "/api/auth/register",
        json={
            "email": "  Nova.Creator@Example.COM ",
            "password": raw_password,
            "gdprConsent": True,
        },
    )
    assert res_reg.status_code == 201
    body = res_reg.json()
    assert body["isAuthenticated"] is True
    assert body["role"] == "player"
    assert body["userId"]
    assert SESSION_COOKIE_NAME in res_reg.cookies
    assert "httponly" in res_reg.headers.get("set-cookie", "").lower()

    # Vérifie en base : e-mail normalisé, mot de passe haché Argon2id (jamais en clair), consentement horodaté
    with sqlite3.connect(str(db_file)) as conn:
        conn.row_factory = sqlite3.Row
        row = conn.execute("SELECT * FROM users").fetchone()
        assert row["email_normalized"] == "nova.creator@example.com"
        assert row["password_hash"].startswith("$argon2id$")
        assert raw_password not in row["password_hash"]
        assert row["gdpr_consent_at"]
        assert row["gdpr_consent_version"]

        # Jeton de session stocké uniquement haché
        sess = conn.execute("SELECT session_token_hash FROM user_sessions").fetchone()
        assert sess["session_token_hash"] != res_reg.cookies[SESSION_COOKIE_NAME]
        assert len(sess["session_token_hash"]) == 64

    # Doublon : réponse 409 neutre (anti-énumération)
    res_dup = test_client.post(
        "/api/auth/register",
        json={
            "email": "nova.creator@example.com",
            "password": "autre mot de passe valide 6026",
            "gdprConsent": True,
        },
    )
    assert res_dup.status_code == 409

    # Déconnexion révoque la session côté serveur
    res_logout = test_client.post("/api/auth/logout")
    assert res_logout.status_code == 204
    assert test_client.get("/api/auth/me").status_code == 401

    # Connexion avec mauvais mot de passe vs e-mail inexistant -> même code 401 et même message
    res_bad_pw = test_client.post(
        "/api/auth/login",
        json={"email": "nova.creator@example.com", "password": "mauvais-mot-de-passe"},
    )
    res_unknown = test_client.post(
        "/api/auth/login",
        json={"email": "inconnu@example.com", "password": "mauvais-mot-de-passe"},
    )
    assert res_bad_pw.status_code == 401
    assert res_unknown.status_code == 401
    assert res_bad_pw.json()["detail"] == res_unknown.json()["detail"]

    # Connexion réussie avec le mot de passe exact (espaces conservés)
    res_ok = test_client.post(
        "/api/auth/login",
        json={"email": "NOVA.CREATOR@example.com", "password": raw_password},
    )
    assert res_ok.status_code == 200
    assert test_client.get("/api/auth/me").json()["role"] == "player"


def test_rgpd_export_and_right_to_erasure(client):
    test_client, db_file = client
    password = "phrase-secrete-stellaire-6026"

    test_client.post(
        "/api/auth/register",
        json={"email": "rgpd@example.com", "password": password, "gdprConsent": True},
    )

    # Art. 15 / Art. 20 : export complet sans fuite de password_hash
    res_export = test_client.get("/api/account/export")
    assert res_export.status_code == 200
    exported = res_export.json()
    assert exported["account"]["email"] == "rgpd@example.com"
    assert "password_hash" not in str(exported)
    assert exported["gameplay"]["currentLevel"] == 1

    # Art. 17 : refus si mauvais mot de passe
    res_bad_del = test_client.request(
        "DELETE", "/api/account", json={"password": "wrong-password-123"}
    )
    assert res_bad_del.status_code == 401

    # Art. 17 : suppression définitive + cascade sur user_sessions
    res_del = test_client.request("DELETE", "/api/account", json={"password": password})
    assert res_del.status_code == 204
    assert test_client.get("/api/auth/me").status_code == 401

    with sqlite3.connect(str(db_file)) as conn:
        assert conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM user_sessions").fetchone()[0] == 0


def test_guest_session_zero_pii_and_upgrade_to_account(client):
    test_client, db_file = client

    res_guest = test_client.post("/api/auth/guest")
    assert res_guest.status_code == 200
    assert res_guest.json() == {
        "isAuthenticated": True,
        "role": "guest",
        "userId": None,
        "displayName": "Invité",
    }

    # Simule une progression en invité
    with db_session(db_file) as conn:
        conn.execute("UPDATE guest_sessions SET dabloons = 250, current_level = 3")

    # Rattachement lors de la création d'un compte
    res_upgrade = test_client.post(
        "/api/auth/register",
        json={
            "email": "upgrade@example.com",
            "password": "super-mot-de-passe-6026",
            "gdprConsent": True,
        },
    )
    assert res_upgrade.status_code == 201
    exported = test_client.get("/api/account/export").json()
    assert exported["gameplay"]["dabloons"] == 250
    assert exported["gameplay"]["currentLevel"] == 3

    # L'ancienne session invité a été purgée
    with sqlite3.connect(str(db_file)) as conn:
        assert conn.execute("SELECT COUNT(*) FROM guest_sessions").fetchone()[0] == 0


def test_rate_limiting_returns_429_with_retry_after(client):
    test_client, _ = client

    for _ in range(8):
        r = test_client.post(
            "/api/auth/login",
            json={"email": "test@example.com", "password": "invalid-password"},
        )
        assert r.status_code == 401

    r_limited = test_client.post(
        "/api/auth/login",
        json={"email": "test@example.com", "password": "invalid-password"},
    )
    assert r_limited.status_code == 429
    assert int(r_limited.headers["retry-after"]) >= 1


def test_purge_expired_sessions(client):
    test_client, db_file = client
    test_client.post("/api/auth/guest")

    with db_session(db_file) as conn:
        conn.execute("UPDATE guest_sessions SET expires_at = '2020-01-01T00:00:00+00:00'")

    counts = purge_expired_sessions(db_file)
    assert counts["expired_guest_sessions_deleted"] == 1


def test_player_profile_endpoint_for_guest_and_player(client):
    test_client, db_file = client

    assert test_client.get("/api/player/profile").status_code == 401

    test_client.post("/api/auth/guest")
    with db_session(db_file) as conn:
        conn.execute(
            """
            UPDATE guest_sessions
            SET dabloons = 150, current_level = 2,
                star_diary_json = '[{"nom_etoile":"51 Peg"}]',
                trophies_json = '["premier_soleil","erudit"]'
            """
        )

    res_guest_profile = test_client.get("/api/player/profile")
    assert res_guest_profile.status_code == 200
    assert res_guest_profile.json() == {
        "role": "guest",
        "displayName": "Invité",
        "currentLevel": 2,
        "maxLevel": 20,
        "dabloons": 150,
        "trophiesCount": 2,
        "starsForgedCount": 1,
    }

    # Après création de compte, les trophées et stats sont hérités
    test_client.post(
        "/api/auth/register",
        json={
            "email": "captain@example.com",
            "password": "mot-de-passe-super-solide-6026",
            "gdprConsent": True,
        },
    )
    res_player_profile = test_client.get("/api/player/profile")
    assert res_player_profile.status_code == 200
    data = res_player_profile.json()
    assert data["role"] == "player"
    assert data["dabloons"] == 150
    assert data["currentLevel"] == 2
    assert data["trophiesCount"] == 2
    assert data["starsForgedCount"] == 1
    assert "email" not in data
