"""Permission checks against a running local server. Run from backend/:

    ../venv/bin/python test_permissions.py [BASE]

BASE defaults to http://127.0.0.1:8000. Temporary users and movements are created in the
local database (backend/.env) and always removed at the end.
"""
import http.cookiejar
import json
import secrets
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import auth
from auth import hash_password
from db import get_db, pool

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
failures = 0


def check(label, ok):
    global failures
    failures += not ok
    print(f"{'OK   ' if ok else 'FALLA'} {label}")


class Client:
    def __init__(self):
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(BASE + path, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            r = self.opener.open(req)
        except urllib.error.HTTPError as e:
            r = e
        text = r.read()
        try:
            return r.status, json.loads(text or "null")
        except ValueError:
            return r.status, None

    def get(self, path):
        status, data = self.call("GET", path)
        assert status == 200, f"GET {path} -> {status} {data}"
        return data


def add_user(cur, role, owner_ids=()):
    username, password = f"test_{role}_{secrets.token_hex(4)}", secrets.token_urlsafe(18)
    cur.execute(
        "INSERT INTO app_user (username, password_hash, role) VALUES (%s, %s, %s) RETURNING user_id",
        (username, hash_password(password), role)
    )
    uid = cur.fetchone()[0]
    for owner_id in owner_ids:
        cur.execute("INSERT INTO app_user_owner (user_id, owner_id) VALUES (%s, %s)", (uid, owner_id))
    return username, password


# The movement's owner is its account's owner
def movement(account_id, category_id, amount):
    return {
        "movement": {"account_id": account_id, "date": "2026-01-15", "description": "test permisos"},
        "detail": [{"category_id": category_id, "amount": amount}],
    }


def r2(values):
    return [round(v, 2) for v in values]


def run(users, movement_ids):
    anon = Client()
    check("401 sin sesión en /movements", anon.call("GET", "/movements")[0] == 401)
    check("401 sin sesión en /me", anon.call("GET", "/me")[0] == 401)
    check("/docs devuelve 404", anon.call("GET", "/docs")[0] == 404)
    check("/openapi.json devuelve 404", anon.call("GET", "/openapi.json")[0] == 404)

    with get_db() as (conn, cur):
        # Two owners that hold accounts, since movements are created in an account
        cur.execute("SELECT DISTINCT a.owner_id FROM account a JOIN owner o USING (owner_id) "
                    "WHERE o.is_deleted = FALSE ORDER BY a.owner_id LIMIT 2")
        mine, other = [r[0] for r in cur.fetchall()]
        users["admin"] = add_user(cur, "admin")
        users["limited"] = add_user(cur, "limited", [mine])
        users["lock"] = add_user(cur, "limited", [mine])

    admin, limited = Client(), Client()
    check("login con contraseña mala da 401",
          anon.call("POST", "/login", {"username": users["admin"][0], "password": "mala"})[0] == 401)
    for client, key in ((admin, "admin"), (limited, "limited")):
        username, password = users[key]
        check(f"login {key}", client.call("POST", "/login", {"username": username, "password": password})[0] == 200)

    check("/me admin con todas las páginas", admin.get("/me").get("pages") is None)
    check("/me limitado con sus páginas", limited.get("/me").get("pages") == auth.LIMITED_PAGES)

    # One account of each owner: creating in an account is creating for its owner
    account_of = {a["owner_id"]: a["account_id"] for a in reversed(admin.get("/accounts"))}
    category_id = next(c["category_id"] for c in admin.get("/categories") if c["type"] == "expense")
    for owner_id in (mine, other):
        status, data = admin.call("POST", "/movements", movement(account_of[owner_id], category_id, -1.5))
        assert status == 200, data
        movement_ids.append(data["movement_id"])
    own_mid, other_mid = movement_ids

    # --- What the limited user sees ---
    seen = limited.get("/movements")
    check("movimientos: solo los de sus propietarios", {m["owner_id"] for m in seen} <= {mine})
    check("movimientos: ve el suyo y no el ajeno",
          own_mid in {m["movement_id"] for m in seen} and other_mid not in {m["movement_id"] for m in seen})
    check("/owners: solo sus propietarios", [o["owner_id"] for o in limited.get("/owners")] == [mine])

    q = f"?owner_id={mine}"
    check("dashboard/totals de sus propietarios", limited.get("/dashboard/totals") == admin.get("/dashboard/totals" + q))
    check("dashboard/summary de sus propietarios", limited.get("/dashboard/summary") == admin.get("/dashboard/summary" + q))
    check("dashboard/monthly de sus propietarios", limited.get("/dashboard/monthly") == admin.get("/dashboard/monthly" + q))
    check("dashboard/yearly de sus propietarios", limited.get("/dashboard/yearly") == admin.get("/dashboard/yearly" + q))
    own_movements = admin.get("/movements" + q)
    check("dashboard/balance de sus propietarios",
          r2([limited.get("/dashboard/balance")["balance"]]) == r2([sum(m["total_amount"] for m in own_movements)]))
    by_account = {}
    for m in own_movements:
        by_account[m["account_id"]] = by_account.get(m["account_id"], 0) + m["total_amount"]
    accounts = limited.get("/accounts")
    check("saldos de /accounts de sus propietarios",
          r2(a["balance"] for a in accounts) == r2(by_account.get(a["account_id"], 0) for a in accounts))

    # --- Other owners' movements ---
    check("404 al ver un movimiento ajeno", limited.call("GET", f"/movements/{other_mid}")[0] == 404)
    # --- Limited users only look: no recording, editing or deleting ---
    check("403 al crear, aunque sea en su propietario",
          limited.call("POST", "/movements", movement(account_of[mine], category_id, -2))[0] == 403)
    check("403 al editar, aunque sea suyo",
          limited.call("PUT", f"/movements/{own_mid}", movement(account_of[mine], category_id, -2))[0] == 403)
    check("403 al borrar, aunque sea suyo", limited.call("DELETE", f"/movements/{own_mid}")[0] == 403)
    check("403 al marcar revisado", limited.call("POST", f"/movements/{own_mid}/reviewed")[0] == 403)
    check("lo del admin no queda por revisar",
          own_mid not in {m["movement_id"] for m in admin.get("/movements?needs_review=true")})
    check("el admin puede marcar revisado", admin.call("POST", f"/movements/{own_mid}/reviewed")[0] == 200)

    # --- Admin-only endpoints ---
    for method, path in (
        ("POST", "/catalog_item"), ("PUT", "/catalog_item/1"), ("DELETE", "/catalog_item/1"),
        ("GET", "/purchases"), ("GET", "/purchase_items/names"), ("PUT", "/purchase_items/link"),
        ("POST", "/accounts"), ("PUT", "/accounts/1"), ("DELETE", "/accounts/1"),
        ("POST", "/categories"), ("PUT", "/categories/1"), ("DELETE", "/categories/1"),
        ("POST", "/periods"), ("PUT", "/periods/1"), ("DELETE", "/periods/1"),
        ("POST", "/owners"), ("PUT", f"/owners/{mine}"), ("DELETE", f"/owners/{mine}"),
        ("GET", "/loans"), ("POST", "/loans"),
        ("GET", "/workers"), ("POST", "/workers"), ("PUT", "/workers/1"), ("DELETE", "/workers/1"),
        ("GET", "/hires"), ("POST", "/hires"), ("PUT", "/hires/1"), ("DELETE", "/hires/1"),
        ("POST", "/hires/1/advances"), ("DELETE", "/hires/1/advances/1"),
        ("POST", "/hires/1/final_payment"), ("DELETE", "/hires/1/final_payment"),
        ("POST", "/hires/1/work"), ("DELETE", "/hires/1/work/1"),
    ):
        check(f"403 en {method} {path}", limited.call(method, path, {} if method != "GET" else None)[0] == 403)

    # --- Logout ---
    check("logout", limited.call("POST", "/logout")[0] == 200)
    check("401 después del logout", limited.call("GET", "/me")[0] == 401)

    # --- Lockout under parallel wrong passwords ---
    bad = {"username": users["lock"][0], "password": "mala"}
    with ThreadPoolExecutor(30) as ex:
        codes = list(ex.map(lambda _: Client().call("POST", "/login", bad)[0], range(30)))
    check(f"bloqueo tras 30 intentos en paralelo (401: {codes.count(401)}, 429: {codes.count(429)})",
          codes.count(401) == auth.MAX_FAILED_LOGINS and codes.count(429) == 30 - auth.MAX_FAILED_LOGINS)
    check("la cuenta bloqueada rechaza la contraseña correcta",
          Client().call("POST", "/login", {"username": users["lock"][0], "password": users["lock"][1]})[0] == 429)


def main():
    users, movement_ids = {}, []
    with pool:
        try:
            run(users, movement_ids)
        except Exception as e:
            check(f"error inesperado: {e!r}", False)
        finally:
            with get_db() as (conn, cur):
                cur.execute(
                    "DELETE FROM purchase_item WHERE detail_id IN "
                    "(SELECT detail_id FROM movement_detail WHERE movement_id = ANY(%s))", (movement_ids,)
                )
                cur.execute("DELETE FROM movement_detail WHERE movement_id = ANY(%s)", (movement_ids,))
                cur.execute("DELETE FROM movement WHERE movement_id = ANY(%s)", (movement_ids,))
                cur.execute("DELETE FROM app_user WHERE username = ANY(%s)", ([u for u, _ in users.values()],))
    print(f"\n{'Todo OK' if not failures else f'{failures} FALLA(S)'}")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
