import hashlib
import hmac
import os
import secrets
from dataclasses import dataclass
from datetime import timedelta

from fastapi import Depends, HTTPException, Request, Response

from db import get_db

SESSION_COOKIE = "session"
SESSION_DAYS = 30
MAX_FAILED_LOGINS = 5
LOCK_MINUTES = 15
# Set COOKIE_SECURE=1 when served over HTTPS, so the cookie is never sent in clear text
COOKIE_SECURE = os.getenv("COOKIE_SECURE") == "1"

# Endpoints a limited user may call, as (method, route path); everything else is admin only,
# so a new endpoint stays closed until it is added here
LIMITED_ROUTES = {
    ("GET", "/me"), ("POST", "/logout"),
    # Limited users only look: they don't record, edit or delete movements
    ("GET", "/movements"), ("GET", "/movements/{movement_id}"),
    ("GET", "/accounts"), ("GET", "/categories"), ("GET", "/periods"), ("GET", "/owners"), ("GET", "/catalog_item"),
    ("GET", "/dashboard/summary"), ("GET", "/dashboard/totals"), ("GET", "/dashboard/balance"),
    ("GET", "/dashboard/monthly"), ("GET", "/dashboard/yearly"),
}
# Frontend pages a limited user may open, sent by /me so the frontend has no copy of this list
LIMITED_PAGES = ["index.html", "dashboard.html", "report.html"]


@dataclass
class User:
    user_id: int
    username: str
    role: str
    owner_ids: list[int] | None  # None = every owner (admin)

    def check_owner(self, owner_id):
        if self.owner_ids is not None and owner_id not in self.owner_ids:
            raise HTTPException(status_code=403, detail="No tienes acceso a ese propietario")


# --- Passwords (scrypt from the standard library) ---

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    _, salt, digest = stored.split("$")
    candidate = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
    return hmac.compare_digest(candidate.hex(), digest)


# Compared against when the username doesn't exist, so both cases take the same time
_DUMMY_HASH = hash_password(secrets.token_hex(8))


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# --- Login / logout ---

def login(username: str, password: str) -> str:
    """Returns a new session token, or raises 401 / 429."""
    with get_db() as (conn, cur):
        # FOR UPDATE serializes concurrent attempts on the same account, so none skips the counter
        cur.execute(
            "SELECT user_id, password_hash, failed_logins, locked_until > NOW() FROM app_user WHERE username = %s FOR UPDATE",
            (username,)
        )
        row = cur.fetchone()
        if row is None:
            verify_password(password, _DUMMY_HASH)
            raise HTTPException(status_code=401, detail="Usuario o contraseña incorrectos")
        user_id, password_hash, failed, locked = row
        if locked:
            raise HTTPException(status_code=429, detail="Demasiados intentos fallidos. Intenta en unos minutos")

        if not verify_password(password, password_hash):
            failed += 1
            lock = timedelta(minutes=LOCK_MINUTES) if failed >= MAX_FAILED_LOGINS else None
            # Times come from the database clock only, so the app server's clock never matters
            cur.execute(
                "UPDATE app_user SET failed_logins = %s, locked_until = NOW() + %s::interval WHERE user_id = %s",
                (0 if lock else failed, lock, user_id)
            )
            # Commit the counter even though the request fails
            conn.commit()
            raise HTTPException(status_code=401, detail="Usuario o contraseña incorrectos")

        token = secrets.token_urlsafe(32)
        cur.execute("UPDATE app_user SET failed_logins = 0, locked_until = NULL WHERE user_id = %s", (user_id,))
        cur.execute("DELETE FROM app_session WHERE expires_at < NOW()")
        cur.execute(
            "INSERT INTO app_session (token_hash, user_id, expires_at) VALUES (%s, %s, NOW() + %s)",
            (_token_hash(token), user_id, timedelta(days=SESSION_DAYS))
        )
        return token


def logout(token: str | None):
    if token:
        with get_db() as (conn, cur):
            cur.execute("DELETE FROM app_session WHERE token_hash = %s", (_token_hash(token),))


# --- Dependencies ---

def set_session_cookie(response: Response, token: str):
    response.set_cookie(
        SESSION_COOKIE, token, max_age=SESSION_DAYS * 86400,
        httponly=True, samesite="lax", secure=COOKIE_SECURE,
    )


def current_user(request: Request, response: Response) -> User:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(status_code=401, detail="Inicia sesión")
    with get_db() as (conn, cur):
        # Each use pushes the expiry back, so only an unused session expires
        cur.execute(
            "WITH s AS (UPDATE app_session SET expires_at = NOW() + %s "
            "WHERE token_hash = %s AND expires_at > NOW() RETURNING user_id) "
            "SELECT u.user_id, u.username, u.role, "
            "ARRAY(SELECT owner_id FROM app_user_owner uo WHERE uo.user_id = u.user_id) "
            "FROM s JOIN app_user u ON u.user_id = s.user_id",
            (timedelta(days=SESSION_DAYS), _token_hash(token))
        )
        row = cur.fetchone()
    if row is None:
        raise HTTPException(status_code=401, detail="Tu sesión expiró. Inicia sesión otra vez")
    set_session_cookie(response, token)
    return User(row[0], row[1], row[2], None if row[2] == "admin" else row[3])


def authorize(request: Request, user: User = Depends(current_user)) -> User:
    if user.role != "admin" and (request.method, request.scope["route"].path) not in LIMITED_ROUTES:
        raise HTTPException(status_code=403, detail="No tienes permiso para esta acción")
    return user
