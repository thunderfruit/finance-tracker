"""Manage app users from the console. Run from backend/:

    ../venv/bin/python manage_users.py list
    ../venv/bin/python manage_users.py add <username> admin
    ../venv/bin/python manage_users.py add <username> limited <owner> [<owner> ...]
    ../venv/bin/python manage_users.py password <username>
    ../venv/bin/python manage_users.py owners <username> <owner> [<owner> ...]
    ../venv/bin/python manage_users.py rename <username> <new_username>
    ../venv/bin/python manage_users.py delete <username>

Passwords are typed at a hidden prompt, never passed as arguments.
"""
import sys
from getpass import getpass

from auth import hash_password
from db import get_db, pool
from schemas import normalize_name

MIN_PASSWORD = 10


def ask_password():
    password = getpass("Contraseña: ")
    if len(password) < MIN_PASSWORD:
        sys.exit(f"La contraseña debe tener al menos {MIN_PASSWORD} caracteres")
    if getpass("Repite la contraseña: ") != password:
        sys.exit("Las contraseñas no coinciden")
    return hash_password(password)


def user_id(cur, username):
    cur.execute("SELECT user_id FROM app_user WHERE username = %s", (username,))
    row = cur.fetchone()
    if row is None:
        sys.exit(f"No existe el usuario '{username}'")
    return row[0]


def set_owners(cur, uid, owner_names):
    names = [normalize_name(n) for n in owner_names]
    cur.execute("SELECT name, owner_id FROM owner WHERE name = ANY(%s) AND is_deleted = FALSE", (names,))
    found = dict(cur.fetchall())
    missing = [n for n in names if n not in found]
    if missing:
        sys.exit(f"No existen los propietarios: {', '.join(missing)}")
    cur.execute("DELETE FROM app_user_owner WHERE user_id = %s", (uid,))
    for owner_id in found.values():
        cur.execute("INSERT INTO app_user_owner (user_id, owner_id) VALUES (%s, %s)", (uid, owner_id))


def main(args):
    if not args:
        sys.exit(__doc__)
    command, rest = args[0], args[1:]
    with pool, get_db() as (conn, cur):
        if command == "list":
            cur.execute(
                "SELECT u.username, u.role, string_agg(o.name, ', ' ORDER BY o.name) "
                "FROM app_user u LEFT JOIN app_user_owner uo USING (user_id) LEFT JOIN owner o USING (owner_id) "
                "GROUP BY u.user_id ORDER BY u.username"
            )
            for username, role, owners in cur.fetchall():
                print(f"{username}  ({role})  {owners or ('todos' if role == 'admin' else 'ninguno')}")
        elif command == "add" and len(rest) >= 2 and rest[1] in ("admin", "limited"):
            username, role, owners = rest[0].lower(), rest[1], rest[2:]
            if role == "limited" and not owners:
                sys.exit("Un usuario limitado necesita al menos un propietario")
            cur.execute(
                "INSERT INTO app_user (username, password_hash, role) VALUES (%s, %s, %s) RETURNING user_id",
                (username, ask_password(), role)
            )
            if owners:
                set_owners(cur, cur.fetchone()[0], owners)
            print(f"Usuario '{username}' creado")
        elif command == "password" and len(rest) == 1:
            uid = user_id(cur, rest[0].lower())
            cur.execute(
                "UPDATE app_user SET password_hash = %s, failed_logins = 0, locked_until = NULL WHERE user_id = %s",
                (ask_password(), uid)
            )
            # Existing sessions end, so a changed password logs out other devices
            cur.execute("DELETE FROM app_session WHERE user_id = %s", (uid,))
            print("Contraseña cambiada; se cerraron sus sesiones abiertas")
        elif command == "owners" and len(rest) >= 2:
            set_owners(cur, user_id(cur, rest[0].lower()), rest[1:])
            print("Propietarios actualizados")
        elif command == "rename" and len(rest) == 2:
            cur.execute(
                "UPDATE app_user SET username = %s WHERE user_id = %s",
                (rest[1].lower(), user_id(cur, rest[0].lower()))
            )
            print(f"Usuario renombrado a '{rest[1].lower()}'")
        elif command == "delete" and len(rest) == 1:
            cur.execute("DELETE FROM app_user WHERE user_id = %s", (user_id(cur, rest[0].lower()),))
            print("Usuario eliminado")
        else:
            sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
