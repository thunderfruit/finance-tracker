from contextlib import asynccontextmanager
from datetime import date
from decimal import Decimal
from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from psycopg import OperationalError
from psycopg.errors import CheckViolation, ForeignKeyViolation, RaiseException, UniqueViolation

from schemas import (
    MovementWithDetail, LoanCreate, LoanRepaymentCreate,
    CatalogItemCreate, PurchaseItemLink, CategoryCreate, PeriodCreate, WorkerCreate, HireCreate, HireAdvanceCreate, HireWorkCreate, HireFinalPayment, OwnerCreate, AccountCreate, LoginRequest
)
from db import get_db, pool
import auth
from auth import User, authorize


@asynccontextmanager
async def lifespan(app):
    pool.open()
    yield
    pool.close()


# No public API docs: they would list every endpoint to anyone without a session
app = FastAPI(title="Finance Tracker v2", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
# Every API endpoint requires a session; limited users only reach auth.LIMITED_ROUTES
api = APIRouter(dependencies=[Depends(authorize)])


# Only expected database errors get a friendly answer; any other one is a bug and stays a logged 500
@app.exception_handler(OperationalError)
@app.exception_handler(ForeignKeyViolation)
@app.exception_handler(RaiseException)
@app.exception_handler(CheckViolation)
@app.exception_handler(UniqueViolation)
def handle_db_error(request, exc):
    if isinstance(exc, UniqueViolation):
        # Only the unique names (e.g. worker_name_key) mean a repeated name
        repeated = "con ese nombre" if (exc.diag.constraint_name or "").endswith("_name_key") else "con esos datos"
        return JSONResponse(status_code=409, content={"detail": f"Ya existe un registro {repeated}"})
    if isinstance(exc, OperationalError):
        return JSONResponse(status_code=503, content={"detail": "No se pudo conectar con la base de datos"})
    if isinstance(exc, ForeignKeyViolation):
        return JSONResponse(
            status_code=409,
            content={"detail": "El registro está en uso o referencia un elemento que no existe"},
        )
    # Trigger and CHECK messages are meant for the user; drop psycopg's CONTEXT noise
    message = exc.diag.message_primary or str(exc)
    return JSONResponse(status_code=400, content={"detail": message})


def _movement_filters(
    owner_id: int | None = None,
    period_id: int | None = None,
    category_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    owner_ids: list[int] | None = None,
    account_id: int | None = None,
):
    """Build the shared WHERE fragment for queries over movement m / movement_detail md.
    owner_ids limits the result to the owners a user can see (None = all).
    account_id includes the account's sub-accounts."""
    sql = "WHERE m.is_deleted = FALSE AND md.is_deleted = FALSE "
    params = []
    if owner_ids is not None:
        sql += "AND m.owner_id = ANY(%s) "
        params.append(owner_ids)
    if account_id is not None:
        sql += "AND m.account_id IN (SELECT account_id FROM account WHERE account_id = %s OR parent_account_id = %s) "
        params += [account_id, account_id]
    for clause, value in (
        ("AND m.owner_id = %s ", owner_id),
        ("AND m.period_id = %s ", period_id),
        # A category includes its sub-categories
        ("AND md.category_id IN (SELECT category_id FROM category WHERE category_id = %s OR parent_category_id = %s) ",
         category_id),
        ("AND m.date >= %s ", date_from),
        ("AND m.date <= %s ", date_to),
    ):
        if value is not None:
            sql += clause
            params += [value] * clause.count("%s")
    return sql, params


def _insert_details(cur, movement_id, details):
    detail_ids = []
    for detail in details:
        cur.execute(
            "INSERT INTO movement_detail (movement_id, category_id, description, amount) "
            "VALUES (%s, %s, %s, %s) RETURNING detail_id",
            (movement_id, detail.category_id, detail.description, detail.amount)
        )
        new_detail_id = cur.fetchone()[0]
        detail_ids.append(new_detail_id)

        for item in detail.purchase_items:
            # Unlinked items reuse the catalog link of earlier purchases with the same name,
            # or a catalog item named the same
            cur.execute(
                "INSERT INTO purchase_item (detail_id, catalog_item_id, name, quantity, unit, unit_price, total) "
                "VALUES (%s, COALESCE(%s, "
                "(SELECT catalog_item_id FROM purchase_item WHERE name = %s AND catalog_item_id IS NOT NULL "
                "ORDER BY purchase_item_id DESC LIMIT 1), "
                "(SELECT catalog_item_id FROM catalog_item WHERE name = %s ORDER BY catalog_item_id LIMIT 1)"
                "), %s, %s, %s, %s, %s)",
                (new_detail_id, item.catalog_item_id, item.name, item.name,
                 item.name, item.quantity, item.unit, item.unit_price, item.total)
            )
    return detail_ids


def _account_owner(cur, account_id, user=None):
    """Owner of an account, which is also the owner of every movement in it."""
    cur.execute("SELECT owner_id FROM account WHERE account_id = %s", (account_id,))
    row = cur.fetchone()
    if row is None:
        raise HTTPException(status_code=400, detail="La cuenta no existe")
    if user is not None:
        user.check_owner(row[0])
    return row[0]


def _create_simple_movement(cur, account_id, movement_date, description, category_id, amount):
    """Single-detail movement, used for the money flows generated by loans and hires."""
    cur.execute(
        "INSERT INTO movement (account_id, owner_id, description, date) "
        "VALUES (%s, %s, %s, %s) RETURNING movement_id",
        (account_id, _account_owner(cur, account_id), description[:100], movement_date)
    )
    movement_id = cur.fetchone()[0]
    cur.execute(
        "INSERT INTO movement_detail (movement_id, category_id, amount) VALUES (%s, %s, %s)",
        (movement_id, category_id, amount)
    )
    return movement_id


def _soft_delete_movement(cur, movement_id):
    cur.execute(
        "UPDATE movement SET is_deleted = TRUE WHERE movement_id = %s AND is_deleted = FALSE",
        (movement_id,)
    )
    deleted = cur.rowcount > 0
    cur.execute(
        "UPDATE movement_detail SET is_deleted = TRUE WHERE movement_id = %s AND is_deleted = FALSE",
        (movement_id,)
    )
    return deleted


# 'loan' / 'repayment' / 'advance' / 'final_payment' when movement m was generated
# by a loan or a hire, NULL otherwise
GENERATED_BY_SQL = (
    "(SELECT 'loan' FROM loan l WHERE l.movement_id = m.movement_id AND l.is_deleted = FALSE "
    "UNION ALL "
    "SELECT 'repayment' FROM loan_repayment r WHERE r.movement_id = m.movement_id AND r.is_deleted = FALSE "
    "UNION ALL "
    "SELECT 'advance' FROM hire_advance a WHERE a.movement_id = m.movement_id "
    "UNION ALL "
    "SELECT 'final_payment' FROM hire h WHERE h.final_movement_id = m.movement_id "
    "LIMIT 1)"
)


def _ensure_not_generated_movement(cur, movement_id):
    cur.execute(f"SELECT {GENERATED_BY_SQL} FROM movement m WHERE m.movement_id = %s", (movement_id,))
    row = cur.fetchone()
    if row and row[0]:
        page = "Préstamos" if row[0] in ("loan", "repayment") else "Trabajadores"
        raise HTTPException(
            status_code=409,
            detail=f"Este movimiento se genera automáticamente; edítalo o elimínalo desde la página de {page}"
        )


# --- Movements ---

def _ensure_movement_owner(cur, movement_id, user):
    cur.execute("SELECT owner_id FROM movement WHERE movement_id = %s AND is_deleted = FALSE", (movement_id,))
    row = cur.fetchone()
    # A hidden owner looks the same as a missing movement
    if row is None or (user.owner_ids is not None and row[0] not in user.owner_ids):
        raise HTTPException(status_code=404, detail="Movimiento no encontrado")


@api.post("/movements")
def create_movement(data: MovementWithDetail, user: User = Depends(authorize)):
    with get_db() as (conn, cur):
        owner_id = _account_owner(cur, data.movement.account_id, user)
        # What a limited user records waits for an admin to check its categories
        cur.execute(
            "INSERT INTO movement (account_id, owner_id, period_id, description, notes, date, needs_review) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING movement_id",
            (data.movement.account_id, owner_id, data.movement.period_id,
             data.movement.description, data.movement.notes, data.movement.date, user.role != "admin")
        )
        new_movement_id = cur.fetchone()[0]
        detail_ids = _insert_details(cur, new_movement_id, data.detail)
        return {"movement_id": new_movement_id, "detail_ids": detail_ids}


def _purchase_items_by_detail(cur, detail_ids):
    cur.execute(
        "SELECT detail_id, catalog_item_id, name, quantity, unit, unit_price, total "
        "FROM purchase_item WHERE detail_id = ANY(%s) ORDER BY purchase_item_id",
        (detail_ids,)
    )
    items_by_detail = {}
    for r in cur.fetchall():
        items_by_detail.setdefault(r[0], []).append({
            "catalog_item_id": r[1], "name": r[2], "quantity": float(r[3]), "unit": r[4],
            "unit_price": float(r[5]), "total": float(r[6])
        })
    return items_by_detail


@api.get("/movements")
def list_movements(
    owner_id: int | None = None,
    period_id: int | None = None,
    category_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    account_id: int | None = None,
    needs_review: bool = False,
    user: User = Depends(authorize),
):
    where, params = _movement_filters(owner_id, period_id, category_id, date_from, date_to, user.owner_ids, account_id)
    if needs_review:
        where += "AND m.needs_review = TRUE "
    query = (
        "SELECT m.movement_id, m.date, m.description, m.notes, "
        "m.account_id, m.owner_id, o.name, m.period_id, "
        "md.detail_id, md.category_id, c.name, c.type, md.amount, md.description, "
        f"{GENERATED_BY_SQL}, m.needs_review "
        "FROM movement m "
        "JOIN movement_detail md ON m.movement_id = md.movement_id "
        "JOIN category c ON c.category_id = md.category_id "
        "JOIN owner o ON o.owner_id = m.owner_id "
        + where +
        "ORDER BY m.date DESC, m.movement_id DESC, md.detail_id"
    )

    with get_db() as (conn, cur):
        cur.execute(query, params)
        rows = cur.fetchall()

        items_by_detail = _purchase_items_by_detail(cur, [row[8] for row in rows])
        movements_map = {}
        for row in rows:
            mid = row[0]
            if mid not in movements_map:
                movements_map[mid] = {
                    "movement_id": mid, "date": row[1], "description": row[2],
                    "notes": row[3], "account_id": row[4],
                    "owner_id": row[5], "owner_name": row[6], "period_id": row[7],
                    "generated_by": row[14], "needs_review": row[15], "total_amount": 0.0, "details": []
                }
            movements_map[mid]["details"].append({
                "detail_id": row[8], "category_id": row[9], "category_name": row[10],
                "category_type": row[11], "amount": float(row[12]), "description": row[13],
                "purchase_items": items_by_detail.get(row[8], [])
            })
            movements_map[mid]["total_amount"] += float(row[12])

        for m in movements_map.values():
            m["total_amount"] = round(m["total_amount"], 2)
        return list(movements_map.values())


@api.get("/movements/{movement_id}")
def get_movement(movement_id: int, user: User = Depends(authorize)):
    with get_db() as (conn, cur):
        _ensure_movement_owner(cur, movement_id, user)
        cur.execute(
            "SELECT m.movement_id, m.date, m.description, m.notes, "
            "m.account_id, m.owner_id, m.period_id, "
            "md.detail_id, md.category_id, c.name, c.type, md.amount, md.description, "
            f"{GENERATED_BY_SQL} "
            "FROM movement m "
            "JOIN movement_detail md ON m.movement_id = md.movement_id "
            "JOIN category c ON c.category_id = md.category_id "
            "WHERE m.movement_id = %s AND m.is_deleted = FALSE AND md.is_deleted = FALSE "
            "ORDER BY md.detail_id",
            (movement_id,)
        )
        rows = cur.fetchall()
        if not rows:
            raise HTTPException(status_code=404, detail="Movimiento no encontrado")

        items_by_detail = _purchase_items_by_detail(cur, [row[7] for row in rows])

        first = rows[0]
        return {
            "movement_id": first[0], "date": first[1], "description": first[2],
            "notes": first[3], "account_id": first[4],
            "owner_id": first[5], "period_id": first[6], "generated_by": first[13],
            "details": [
                {
                    "detail_id": row[7], "category_id": row[8], "category_name": row[9],
                    "category_type": row[10], "amount": float(row[11]), "description": row[12],
                    "purchase_items": items_by_detail.get(row[7], [])
                }
                for row in rows
            ]
        }


@api.put("/movements/{movement_id}")
def update_movement(movement_id: int, data: MovementWithDetail, user: User = Depends(authorize)):
    with get_db() as (conn, cur):
        owner_id = _account_owner(cur, data.movement.account_id, user)
        _ensure_movement_owner(cur, movement_id, user)
        _ensure_not_generated_movement(cur, movement_id)
        # Only admins edit movements, and editing one is reviewing it
        cur.execute(
            "UPDATE movement SET account_id=%s, owner_id=%s, period_id=%s, description=%s, "
            "notes=%s, date=%s, needs_review = FALSE "
            "WHERE movement_id=%s AND is_deleted = FALSE",
            (data.movement.account_id, owner_id, data.movement.period_id,
             data.movement.description, data.movement.notes, data.movement.date,
             movement_id)
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Movimiento no encontrado")

        cur.execute(
            "UPDATE movement_detail SET is_deleted = TRUE WHERE movement_id = %s AND is_deleted = FALSE",
            (movement_id,)
        )
        _insert_details(cur, movement_id, data.detail)
        return {"movement_id": movement_id, "status": "updated"}


@api.post("/movements/{movement_id}/reviewed")
def mark_reviewed(movement_id: int):
    with get_db() as (conn, cur):
        cur.execute(
            "UPDATE movement SET needs_review = FALSE WHERE movement_id = %s AND is_deleted = FALSE",
            (movement_id,)
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Movimiento no encontrado")
        return {"movement_id": movement_id, "status": "reviewed"}


@api.delete("/movements/{movement_id}")
def delete_movement(movement_id: int, user: User = Depends(authorize)):
    with get_db() as (conn, cur):
        _ensure_movement_owner(cur, movement_id, user)
        _ensure_not_generated_movement(cur, movement_id)
        if not _soft_delete_movement(cur, movement_id):
            raise HTTPException(status_code=404, detail="Movimiento no encontrado")
        return {"movement_id": movement_id, "status": "deleted"}


# --- Accounts ---

@api.get("/accounts")
def list_accounts(user: User = Depends(authorize)):
    with get_db() as (conn, cur):
        # A movement belongs to its account's owner, so a limited user only sees their owners' accounts
        cur.execute(
            "SELECT a.account_id, a.name, a.type, a.description, COALESCE(SUM(md.amount), 0), a.owner_id, o.name, "
            "a.parent_account_id "
            "FROM account a JOIN owner o ON o.owner_id = a.owner_id "
            "LEFT JOIN movement m ON m.account_id = a.account_id AND m.is_deleted = FALSE "
            "LEFT JOIN movement_detail md ON md.movement_id = m.movement_id AND md.is_deleted = FALSE "
            "WHERE %(owners)s::int[] IS NULL OR a.owner_id = ANY(%(owners)s) "
            "GROUP BY a.account_id, o.name ORDER BY o.name, a.name",
            {"owners": user.owner_ids}
        )
        rows = cur.fetchall()
        return [
            {"account_id": r[0], "name": r[1], "type": r[2], "description": r[3], "balance": float(r[4]),
             "owner_id": r[5], "owner_name": r[6], "parent_account_id": r[7]}
            for r in rows
        ]


def _check_account_place(cur, data, account_id=None):
    """A sub-account sits one level deep, inside an account of the same owner; an account
    that already holds movements or sub-accounts keeps its owner, so movements match it."""
    if data.parent_account_id is not None:
        cur.execute("SELECT owner_id, parent_account_id FROM account WHERE account_id = %s", (data.parent_account_id,))
        parent = cur.fetchone()
        if parent is None or data.parent_account_id == account_id:
            raise HTTPException(status_code=400, detail="La cuenta contenedora no es válida")
        if parent[1] is not None:
            raise HTTPException(status_code=400, detail="Una subcuenta no puede tener subcuentas")
        if parent[0] != data.owner_id:
            raise HTTPException(status_code=400, detail="La subcuenta debe ser del mismo propietario que su cuenta")
    if account_id is None:
        return
    cur.execute("SELECT 1 FROM account WHERE parent_account_id = %s LIMIT 1", (account_id,))
    has_children = cur.fetchone() is not None
    if has_children and data.parent_account_id is not None:
        raise HTTPException(status_code=400, detail="Una cuenta con subcuentas no puede ser subcuenta")
    cur.execute(
        "SELECT 1 FROM account a WHERE a.account_id = %s AND a.owner_id <> %s AND "
        "(EXISTS (SELECT 1 FROM movement m WHERE m.account_id = a.account_id AND m.is_deleted = FALSE) OR %s)",
        (account_id, data.owner_id, has_children)
    )
    if cur.fetchone():
        raise HTTPException(status_code=400, detail="Una cuenta con movimientos o subcuentas no puede cambiar de propietario")


@api.post("/accounts")
def create_account(data: AccountCreate):
    with get_db() as (conn, cur):
        _check_account_place(cur, data)
        cur.execute(
            "INSERT INTO account (owner_id, parent_account_id, name, type, description) "
            "VALUES (%s, %s, %s, %s, %s) RETURNING account_id",
            (data.owner_id, data.parent_account_id, data.name, data.type, data.description)
        )
        return {"account_id": cur.fetchone()[0]}


@api.put("/accounts/{account_id}")
def update_account(account_id: int, data: AccountCreate):
    with get_db() as (conn, cur):
        _check_account_place(cur, data, account_id)
        cur.execute(
            "UPDATE account SET owner_id = %s, parent_account_id = %s, name = %s, type = %s, description = %s "
            "WHERE account_id = %s",
            (data.owner_id, data.parent_account_id, data.name, data.type, data.description, account_id)
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Cuenta no encontrada")
        return {"account_id": account_id, "status": "updated"}


@api.delete("/accounts/{account_id}")
def delete_account(account_id: int):
    with get_db() as (conn, cur):
        cur.execute(
            "SELECT 1 FROM movement WHERE account_id = %s AND is_deleted = FALSE LIMIT 1",
            (account_id,)
        )
        if cur.fetchone():
            raise HTTPException(status_code=409, detail="La cuenta tiene movimientos registrados")
        # Soft-deleted movements and old loans may still point here; the FK error covers those
        cur.execute("DELETE FROM account WHERE account_id = %s", (account_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Cuenta no encontrada")
        return {"account_id": account_id, "status": "deleted"}


# --- Categories & periods (lists) ---


@api.get("/categories")
def list_categories():
    with get_db() as (conn, cur):
        cur.execute("SELECT category_id, name, type, description, parent_category_id FROM category ORDER BY type, name")
        rows = cur.fetchall()
        return [
            {"category_id": r[0], "name": r[1], "type": r[2], "description": r[3], "parent_category_id": r[4]}
            for r in rows
        ]


def _check_category_place(cur, data, category_id=None):
    """A sub-category sits one level deep, inside a category of the same type."""
    if data.parent_category_id is not None:
        cur.execute("SELECT type, parent_category_id FROM category WHERE category_id = %s", (data.parent_category_id,))
        parent = cur.fetchone()
        if parent is None or data.parent_category_id == category_id:
            raise HTTPException(status_code=400, detail="La categoría contenedora no es válida")
        if parent[1] is not None:
            raise HTTPException(status_code=400, detail="Una subcategoría no puede tener subcategorías")
        if parent[0] != data.type:
            raise HTTPException(status_code=400, detail="La subcategoría debe ser del mismo tipo que su categoría")
    if category_id is not None:
        cur.execute("SELECT 1 FROM category WHERE parent_category_id = %s LIMIT 1", (category_id,))
        if cur.fetchone() and data.parent_category_id is not None:
            raise HTTPException(status_code=400, detail="Una categoría con subcategorías no puede ser subcategoría")


@api.get("/periods")
def list_periods():
    with get_db() as (conn, cur):
        cur.execute("SELECT period_id, name, start_date, end_date, description FROM period ORDER BY start_date DESC")
        rows = cur.fetchall()
        return [
            {"period_id": r[0], "name": r[1], "start_date": r[2], "end_date": r[3], "description": r[4]}
            for r in rows
        ]


# --- Catalog ---

@api.get("/catalog_item")
def list_catalog_items():
    with get_db() as (conn, cur):
        cur.execute(
            "SELECT ci.catalog_item_id, ci.category_id, c.name, ci.name, ci.unit, "
            "(SELECT count(*) FROM purchase_item pi "
            " JOIN movement_detail md ON md.detail_id = pi.detail_id "
            " JOIN movement m ON m.movement_id = md.movement_id "
            " WHERE pi.catalog_item_id = ci.catalog_item_id AND m.is_deleted = FALSE AND md.is_deleted = FALSE) "
            "FROM catalog_item ci JOIN category c ON c.category_id = ci.category_id "
            "ORDER BY ci.name"
        )
        rows = cur.fetchall()
        return [
            {"catalog_item_id": r[0], "category_id": r[1], "category_name": r[2], "name": r[3], "unit": r[4],
             "purchase_count": r[5]}
            for r in rows
        ]


@api.post("/catalog_item")
def create_catalog_item(data: CatalogItemCreate):
    with get_db() as (conn, cur):
        cur.execute(
            "INSERT INTO catalog_item (category_id, name, unit) "
            "VALUES (%s, %s, %s) RETURNING catalog_item_id",
            (data.category_id, data.name, data.unit)
        )
        new_id = cur.fetchone()[0]
        return {"catalog_item_id": new_id}


@api.put("/catalog_item/{catalog_item_id}")
def update_catalog_item(catalog_item_id: int, data: CatalogItemCreate):
    with get_db() as (conn, cur):
        cur.execute(
            "UPDATE catalog_item SET category_id = %s, name = %s, unit = %s WHERE catalog_item_id = %s",
            (data.category_id, data.name, data.unit, catalog_item_id)
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Producto no encontrado")
        return {"catalog_item_id": catalog_item_id, "status": "updated"}


@api.delete("/catalog_item/{catalog_item_id}")
def delete_catalog_item(catalog_item_id: int):
    with get_db() as (conn, cur):
        # Purchases keep their own name, so they just lose the link
        cur.execute("UPDATE purchase_item SET catalog_item_id = NULL WHERE catalog_item_id = %s", (catalog_item_id,))
        cur.execute("DELETE FROM catalog_item WHERE catalog_item_id = %s", (catalog_item_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Producto no encontrado")
        return {"catalog_item_id": catalog_item_id, "status": "deleted"}


# --- Purchase items (grouped by name, for linking to the catalog) ---

@api.get("/purchase_items/names")
def list_purchase_item_names():
    with get_db() as (conn, cur):
        # The catalog link, unit and category shown are the most frequent ones of each name
        cur.execute(
            "SELECT pi.name, count(*), SUM(pi.total), MAX(m.date), "
            "mode() WITHIN GROUP (ORDER BY pi.catalog_item_id), "
            "count(DISTINCT pi.catalog_item_id) + bool_or(pi.catalog_item_id IS NULL)::int, "
            "mode() WITHIN GROUP (ORDER BY pi.unit), "
            "mode() WITHIN GROUP (ORDER BY md.category_id) "
            "FROM purchase_item pi "
            "JOIN movement_detail md ON md.detail_id = pi.detail_id "
            "JOIN movement m ON m.movement_id = md.movement_id "
            "WHERE m.is_deleted = FALSE AND md.is_deleted = FALSE "
            "GROUP BY pi.name ORDER BY pi.name"
        )
        rows = cur.fetchall()
        return [
            {"name": r[0], "count": r[1], "total": float(r[2]), "last_date": r[3],
             "catalog_item_id": r[4], "mixed_links": r[5] > 1, "unit": r[6], "category_id": r[7]}
            for r in rows
        ]


@api.get("/purchases")
def list_purchases(
    owner_id: int | None = None,
    period_id: int | None = None,
    category_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
):
    """Purchased items with their movement data, for spending per product."""
    where, params = _movement_filters(owner_id, period_id, category_id, date_from, date_to)
    with get_db() as (conn, cur):
        cur.execute(
            "SELECT pi.catalog_item_id, ci.name, pi.name, c.name, m.date, m.movement_id, "
            "o.name, p.name, pi.quantity, pi.unit, pi.unit_price, pi.total "
            "FROM purchase_item pi "
            "JOIN movement_detail md ON md.detail_id = pi.detail_id "
            "JOIN movement m ON m.movement_id = md.movement_id "
            "JOIN category c ON c.category_id = md.category_id "
            "JOIN owner o ON o.owner_id = m.owner_id "
            "LEFT JOIN period p ON p.period_id = m.period_id "
            "LEFT JOIN catalog_item ci ON ci.catalog_item_id = pi.catalog_item_id "
            + where +
            "ORDER BY m.date, pi.purchase_item_id",
            params
        )
        return [
            {"catalog_item_id": r[0], "product_name": r[1], "name": r[2], "category_name": r[3],
             "date": r[4], "movement_id": r[5], "owner_name": r[6], "period_name": r[7],
             "quantity": float(r[8]), "unit": r[9], "unit_price": float(r[10]), "total": float(r[11])}
            for r in cur.fetchall()
        ]


@api.put("/purchase_items/link")
def link_purchase_items(data: PurchaseItemLink):
    with get_db() as (conn, cur):
        # Deleted purchases are linked too, but only active ones are counted
        cur.execute(
            "WITH u AS (UPDATE purchase_item SET catalog_item_id = %s WHERE name = ANY(%s) RETURNING detail_id) "
            "SELECT count(*) FROM u "
            "JOIN movement_detail md ON md.detail_id = u.detail_id "
            "JOIN movement m ON m.movement_id = md.movement_id "
            "WHERE m.is_deleted = FALSE AND md.is_deleted = FALSE",
            (data.catalog_item_id, data.names)
        )
        return {"updated": cur.fetchone()[0]}


# --- Categories ---

@api.post("/categories")
def create_category(data: CategoryCreate):
    with get_db() as (conn, cur):
        _check_category_place(cur, data)
        cur.execute(
            "INSERT INTO category (name, type, description, parent_category_id) VALUES (%s, %s, %s, %s) "
            "RETURNING category_id",
            (data.name, data.type, data.description, data.parent_category_id)
        )
        new_id = cur.fetchone()[0]
        return {"category_id": new_id}


@api.put("/categories/{category_id}")
def update_category(category_id: int, data: CategoryCreate):
    with get_db() as (conn, cur):
        cur.execute("SELECT type FROM category WHERE category_id = %s", (category_id,))
        row = cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Categoría no encontrada")

        _check_category_place(cur, data, category_id)
        if row[0] != data.type:
            # Changing the type would invalidate the sign of existing amounts, and leave
            # sub-categories of another type inside it
            cur.execute(
                "SELECT 1 FROM movement_detail WHERE category_id = %s AND is_deleted = FALSE "
                "UNION ALL SELECT 1 FROM category WHERE parent_category_id = %s LIMIT 1",
                (category_id, category_id)
            )
            if cur.fetchone():
                raise HTTPException(
                    status_code=409,
                    detail="No se puede cambiar el tipo de una categoría que ya tiene movimientos o subcategorías"
                )

        cur.execute(
            "UPDATE category SET name = %s, type = %s, description = %s, parent_category_id = %s WHERE category_id = %s",
            (data.name, data.type, data.description, data.parent_category_id, category_id)
        )
        return {"category_id": category_id, "status": "updated"}


@api.delete("/categories/{category_id}")
def delete_category(category_id: int):
    with get_db() as (conn, cur):
        cur.execute("DELETE FROM category WHERE category_id = %s", (category_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Categoría no encontrada")
        return {"category_id": category_id, "status": "deleted"}


# --- Loans ---

LOAN_SELECT = (
    "SELECT l.loan_id, l.owner_id, o.name, l.borrower_name, l.total_amount, l.date, "
    "l.description, l.notes, l.status, COALESCE(SUM(r.amount), 0) AS total_paid, l.account_id "
    "FROM loan l "
    "JOIN owner o ON o.owner_id = l.owner_id "
    "LEFT JOIN loan_repayment r ON r.loan_id = l.loan_id AND r.is_deleted = FALSE "
    "WHERE l.is_deleted = FALSE "
)


def _loan_row_to_dict(r):
    total_amount = float(r[4])
    total_paid = float(r[9])
    return {
        "loan_id": r[0], "owner_id": r[1], "owner_name": r[2], "borrower_name": r[3],
        "total_amount": total_amount, "date": r[5], "description": r[6], "notes": r[7],
        "status": r[8], "total_paid": total_paid,
        "remaining": round(max(total_amount - total_paid, 0), 2),
        "account_id": r[10],
    }


def _refresh_loan_status(cur, loan_id):
    cur.execute(
        "SELECT l.total_amount, COALESCE(SUM(r.amount), 0) "
        "FROM loan l LEFT JOIN loan_repayment r ON r.loan_id = l.loan_id AND r.is_deleted = FALSE "
        "WHERE l.loan_id = %s GROUP BY l.loan_id",
        (loan_id,)
    )
    total_amount, total_paid = cur.fetchone()
    if total_paid >= total_amount:
        new_status = "paid"
    elif total_paid > 0:
        new_status = "partially_paid"
    else:
        new_status = "active"
    cur.execute("UPDATE loan SET status = %s WHERE loan_id = %s", (new_status, loan_id))
    return new_status, total_paid


@api.post("/loans")
def create_loan(data: LoanCreate):
    with get_db() as (conn, cur):
        # Lending money is an outflow from the chosen account
        owner_id = _account_owner(cur, data.account_id)
        movement_id = _create_simple_movement(
            cur, data.account_id, data.date,
            f"Préstamo a {data.borrower_name}", data.category_id, -data.total_amount
        )
        cur.execute(
            "INSERT INTO loan (owner_id, account_id, movement_id, borrower_name, total_amount, date, description, notes) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s) RETURNING loan_id",
            (owner_id, data.account_id, movement_id, data.borrower_name, data.total_amount,
             data.date, data.description, data.notes)
        )
        new_loan_id = cur.fetchone()[0]
        return {"loan_id": new_loan_id, "movement_id": movement_id}


@api.get("/loans")
def list_loans():
    with get_db() as (conn, cur):
        cur.execute(LOAN_SELECT + "GROUP BY l.loan_id, o.name ORDER BY l.date DESC, l.loan_id DESC")
        return [_loan_row_to_dict(r) for r in cur.fetchall()]


@api.delete("/loans/{loan_id}")
def delete_loan(loan_id: int):
    with get_db() as (conn, cur):
        cur.execute(
            "UPDATE loan SET is_deleted = TRUE WHERE loan_id = %s AND is_deleted = FALSE RETURNING movement_id",
            (loan_id,)
        )
        loan = cur.fetchone()
        if loan is None:
            raise HTTPException(status_code=404, detail="Préstamo no encontrado")
        cur.execute(
            "UPDATE loan_repayment SET is_deleted = TRUE WHERE loan_id = %s AND is_deleted = FALSE "
            "RETURNING movement_id",
            (loan_id,)
        )
        linked = [loan[0]] + [r[0] for r in cur.fetchall()]
        for movement_id in filter(None, linked):
            _soft_delete_movement(cur, movement_id)
        return {"loan_id": loan_id, "status": "deleted"}


@api.post("/loans/{loan_id}/repayments")
def create_repayment(loan_id: int, data: LoanRepaymentCreate):
    with get_db() as (conn, cur):
        # Lock the loan row so concurrent repayments can't overshoot the total
        cur.execute(
            "SELECT total_amount, status, owner_id, account_id, borrower_name "
            "FROM loan WHERE loan_id = %s AND is_deleted = FALSE FOR UPDATE",
            (loan_id,)
        )
        loan = cur.fetchone()
        if loan is None:
            raise HTTPException(status_code=404, detail="Préstamo no encontrado")
        total_amount, status, owner_id, loan_account_id, borrower_name = loan
        account_id = data.account_id or loan_account_id
        if account_id is None:
            raise HTTPException(status_code=400, detail="Indica la cuenta donde se recibe el pago")
        if status == "paid":
            raise HTTPException(status_code=400, detail="El préstamo ya está pagado")

        cur.execute(
            "SELECT COALESCE(SUM(amount), 0) FROM loan_repayment WHERE loan_id = %s AND is_deleted = FALSE",
            (loan_id,)
        )
        remaining = total_amount - cur.fetchone()[0]
        if data.amount > remaining:
            raise HTTPException(
                status_code=400,
                detail=f"El pago excede el saldo pendiente (S/ {remaining:.2f})"
            )

        # The repayment is an inflow into the receiving account
        movement_id = _create_simple_movement(
            cur, account_id, data.date,
            f"Pago de préstamo de {borrower_name}", data.category_id, data.amount
        )
        cur.execute(
            "INSERT INTO loan_repayment (loan_id, category_id, movement_id, amount, date, description) "
            "VALUES (%s, %s, %s, %s, %s, %s) RETURNING repayment_id",
            (loan_id, data.category_id, movement_id, data.amount, data.date, data.description)
        )
        new_repayment_id = cur.fetchone()[0]
        new_status, total_paid = _refresh_loan_status(cur, loan_id)
        return {"repayment_id": new_repayment_id, "total_paid": float(total_paid), "status": new_status}


@api.get("/loans/{loan_id}/repayments")
def list_repayments(loan_id: int):
    with get_db() as (conn, cur):
        cur.execute(
            "SELECT r.repayment_id, r.category_id, c.name, r.amount, r.date, r.description "
            "FROM loan_repayment r JOIN category c ON c.category_id = r.category_id "
            "WHERE r.loan_id = %s AND r.is_deleted = FALSE ORDER BY r.date, r.repayment_id",
            (loan_id,)
        )
        rows = cur.fetchall()
        return [
            {"repayment_id": r[0], "category_id": r[1], "category_name": r[2],
             "amount": float(r[3]), "date": r[4], "description": r[5]}
            for r in rows
        ]


@api.delete("/loans/{loan_id}/repayments/{repayment_id}")
def delete_repayment(loan_id: int, repayment_id: int):
    with get_db() as (conn, cur):
        cur.execute(
            "UPDATE loan_repayment SET is_deleted = TRUE "
            "WHERE repayment_id = %s AND loan_id = %s AND is_deleted = FALSE RETURNING movement_id",
            (repayment_id, loan_id)
        )
        repayment = cur.fetchone()
        if repayment is None:
            raise HTTPException(status_code=404, detail="Pago no encontrado")
        if repayment[0] is not None:
            _soft_delete_movement(cur, repayment[0])
        new_status, total_paid = _refresh_loan_status(cur, loan_id)
        return {"repayment_id": repayment_id, "total_paid": float(total_paid), "status": new_status}


# --- Dashboard ---

@api.get("/dashboard/summary")
def dashboard_summary(
    group_by: str = "category",
    category_type: str | None = None,
    owner_id: int | None = None,
    period_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    account_id: int | None = None,
    user: User = Depends(authorize),
):
    valid_groupings = {
        "category": ("c.name", ""),
        "owner": ("o.name", "JOIN owner o ON o.owner_id = m.owner_id "),
    }
    if group_by not in valid_groupings:
        raise HTTPException(status_code=400, detail=f"group_by must be one of: {list(valid_groupings.keys())}")
    if category_type not in (None, "income", "expense", "transfer"):
        raise HTTPException(status_code=400, detail="category_type must be income, expense or transfer")

    name_col, extra_join = valid_groupings[group_by]
    where, params = _movement_filters(owner_id, period_id, None, date_from, date_to, user.owner_ids, account_id)
    if category_type is not None:
        where += "AND c.type = %s "
        params.append(category_type)
    else:
        # Transfers net out between own accounts; they are not income nor spending
        where += "AND c.type <> 'transfer' "

    query = (
        f"SELECT {name_col}, SUM(md.amount) "
        "FROM movement m "
        "JOIN movement_detail md ON m.movement_id = md.movement_id "
        "JOIN category c ON c.category_id = md.category_id "
        + extra_join + where +
        f"GROUP BY {name_col} ORDER BY ABS(SUM(md.amount)) DESC"
    )

    with get_db() as (conn, cur):
        cur.execute(query, params)
        rows = cur.fetchall()
        return [{"label": r[0], "total": float(r[1])} for r in rows]


@api.get("/dashboard/totals")
def dashboard_totals(
    owner_id: int | None = None,
    period_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    account_id: int | None = None,
    user: User = Depends(authorize),
):
    where, params = _movement_filters(owner_id, period_id, None, date_from, date_to, user.owner_ids, account_id)
    with get_db() as (conn, cur):
        cur.execute(
            "SELECT "
            "COALESCE(SUM(md.amount) FILTER (WHERE c.type = 'income'), 0), "
            "COALESCE(SUM(md.amount) FILTER (WHERE c.type = 'expense'), 0), "
            "COUNT(DISTINCT m.movement_id) "
            "FROM movement m "
            "JOIN movement_detail md ON m.movement_id = md.movement_id "
            "JOIN category c ON c.category_id = md.category_id "
            + where,
            params
        )
        income, expense, count = cur.fetchone()
        return {
            "income": float(income),
            "expense": float(expense),
            "net": float(income + expense),
            "movement_count": count,
        }


@api.get("/dashboard/balance")
def dashboard_balance(user: User = Depends(authorize)):
    where, params = _movement_filters(owner_ids=user.owner_ids)
    with get_db() as (conn, cur):
        cur.execute(
            "SELECT COALESCE(SUM(md.amount), 0) "
            "FROM movement m "
            "JOIN movement_detail md ON m.movement_id = md.movement_id "
            + where,
            params
        )
        total = cur.fetchone()[0]
        return {"balance": float(total)}


def _dashboard_timeseries(fmt, owner_id, period_id, date_from, date_to, owner_ids, account_id):
    where, params = _movement_filters(owner_id, period_id, None, date_from, date_to, owner_ids, account_id)
    with get_db() as (conn, cur):
        cur.execute(
            f"SELECT TO_CHAR(m.date, '{fmt}') AS bucket, "
            "COALESCE(SUM(md.amount) FILTER (WHERE c.type = 'income'), 0), "
            "COALESCE(SUM(md.amount) FILTER (WHERE c.type = 'expense'), 0) "
            "FROM movement m "
            "JOIN movement_detail md ON m.movement_id = md.movement_id "
            "JOIN category c ON c.category_id = md.category_id "
            + where +
            "GROUP BY bucket ORDER BY bucket",
            params
        )
        return [
            {"bucket": r[0], "income": float(r[1]), "expense": float(r[2]), "net": float(r[1] + r[2])}
            for r in cur.fetchall()
        ]


@api.get("/dashboard/monthly")
def dashboard_monthly(
    owner_id: int | None = None,
    period_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    account_id: int | None = None,
    user: User = Depends(authorize),
):
    rows = _dashboard_timeseries("YYYY-MM", owner_id, period_id, date_from, date_to, user.owner_ids, account_id)
    return [{"month": r.pop("bucket"), **r} for r in rows]


@api.get("/dashboard/yearly")
def dashboard_yearly(
    owner_id: int | None = None,
    period_id: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    account_id: int | None = None,
    user: User = Depends(authorize),
):
    rows = _dashboard_timeseries("YYYY", owner_id, period_id, date_from, date_to, user.owner_ids, account_id)
    return [{"year": r.pop("bucket"), **r} for r in rows]


# --- Periods ---

@api.post("/periods")
def create_period(data: PeriodCreate):
    with get_db() as (conn, cur):
        cur.execute(
            "INSERT INTO period (name, start_date, end_date, description) "
            "VALUES (%s, %s, %s, %s) RETURNING period_id",
            (data.name, data.start_date, data.end_date, data.description)
        )
        new_id = cur.fetchone()[0]
        return {"period_id": new_id}


@api.put("/periods/{period_id}")
def update_period(period_id: int, data: PeriodCreate):
    with get_db() as (conn, cur):
        cur.execute(
            "UPDATE period SET name = %s, start_date = %s, end_date = %s, description = %s "
            "WHERE period_id = %s",
            (data.name, data.start_date, data.end_date, data.description, period_id)
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Período no encontrado")
        return {"period_id": period_id, "status": "updated"}


@api.delete("/periods/{period_id}")
def delete_period(period_id: int):
    with get_db() as (conn, cur):
        cur.execute(
            "SELECT 1 FROM movement WHERE period_id = %s AND is_deleted = FALSE "
            "UNION ALL SELECT 1 FROM hire WHERE period_id = %s LIMIT 1",
            (period_id, period_id)
        )
        if cur.fetchone():
            raise HTTPException(status_code=409, detail="El período tiene movimientos o contrataciones asociadas")
        # Detach soft-deleted movements so the FK doesn't block the delete
        cur.execute("UPDATE movement SET period_id = NULL WHERE period_id = %s", (period_id,))
        cur.execute("DELETE FROM period WHERE period_id = %s", (period_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Período no encontrado")
        return {"period_id": period_id, "status": "deleted"}


# --- Workers & hires ---

@api.get("/workers")
def list_workers():
    with get_db() as (conn, cur):
        cur.execute("SELECT worker_id, name, type FROM worker ORDER BY name")
        return [{"worker_id": r[0], "name": r[1], "type": r[2]} for r in cur.fetchall()]


@api.post("/workers")
def create_worker(data: WorkerCreate):
    with get_db() as (conn, cur):
        cur.execute("INSERT INTO worker (name, type) VALUES (%s, %s) RETURNING worker_id", (data.name, data.type))
        return {"worker_id": cur.fetchone()[0]}


@api.put("/workers/{worker_id}")
def update_worker(worker_id: int, data: WorkerCreate):
    with get_db() as (conn, cur):
        cur.execute("UPDATE worker SET name = %s, type = %s WHERE worker_id = %s", (data.name, data.type, worker_id))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Trabajador no encontrado")
        return {"worker_id": worker_id, "status": "updated"}


@api.delete("/workers/{worker_id}")
def delete_worker(worker_id: int):
    with get_db() as (conn, cur):
        cur.execute("SELECT 1 FROM hire WHERE worker_id = %s LIMIT 1", (worker_id,))
        if cur.fetchone():
            raise HTTPException(status_code=409, detail="El trabajador tiene contrataciones registradas")
        cur.execute("DELETE FROM worker WHERE worker_id = %s", (worker_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Trabajador no encontrado")
        return {"worker_id": worker_id, "status": "deleted"}


HIRE_SELECT = (
    "SELECT h.hire_id, h.worker_id, w.name, h.period_id, h.description, h.start_date, h.end_date, "
    "h.owner_id, o.name, h.account_id, h.category_id, h.pay_type, h.rate, "
    "h.final_units, h.final_amount, h.final_date, w.type, h.notes, p.name, a.name "
    "FROM hire h JOIN worker w ON w.worker_id = h.worker_id JOIN owner o ON o.owner_id = h.owner_id "
    "JOIN period p ON p.period_id = h.period_id JOIN account a ON a.account_id = h.account_id "
)


def _lock_hire(cur, hire_id):
    """Locks the hire row, so concurrent payments can't both see it open."""
    cur.execute(
        "SELECT h.account_id, h.category_id, h.rate, h.final_date, w.name "
        "FROM hire h JOIN worker w ON w.worker_id = h.worker_id WHERE h.hire_id = %s FOR UPDATE OF h",
        (hire_id,)
    )
    hire = cur.fetchone()
    if hire is None:
        raise HTTPException(status_code=404, detail="Contratación no encontrada")
    return hire


@api.get("/hires")
def list_hires(period_id: int | None = None, owner_id: int | None = None, account_id: int | None = None):
    with get_db() as (conn, cur):
        cur.execute(
            HIRE_SELECT +
            "WHERE (%(period)s::int IS NULL OR h.period_id = %(period)s) "
            "AND (%(owner)s::int IS NULL OR h.owner_id = %(owner)s) "
            "AND (%(account)s::int IS NULL OR h.account_id = %(account)s "
            "     OR h.account_id IN (SELECT account_id FROM account WHERE parent_account_id = %(account)s)) "
            "ORDER BY p.start_date DESC, h.start_date, w.name",
            {"period": period_id, "owner": owner_id, "account": account_id}
        )
        hires = [
            {"hire_id": r[0], "worker_id": r[1], "worker_name": r[2], "period_id": r[3], "description": r[4],
             "start_date": r[5], "end_date": r[6], "owner_id": r[7], "owner_name": r[8], "account_id": r[9],
             "category_id": r[10], "pay_type": r[11], "rate": float(r[12]),
             "final_units": r[13] and float(r[13]), "final_amount": r[14] and float(r[14]), "final_date": r[15],
             "worker_type": r[16], "notes": r[17],
             "period_name": r[18], "account_name": r[19], "advances": [], "total_advances": 0.0,
             "work": [], "total_work": 0.0}
            for r in cur.fetchall()
        ]
        by_id = {h["hire_id"]: h for h in hires}
        cur.execute(
            "SELECT advance_id, hire_id, amount, date, units FROM hire_advance "
            "WHERE hire_id = ANY(%s) ORDER BY date, advance_id",
            (list(by_id),)
        )
        for r in cur.fetchall():
            hire = by_id[r[1]]
            hire["advances"].append({"advance_id": r[0], "amount": float(r[2]), "date": r[3], "units": r[4] and float(r[4])})
            hire["total_advances"] = round(hire["total_advances"] + float(r[2]), 2)
        cur.execute(
            "SELECT work_id, hire_id, units, date FROM hire_work WHERE hire_id = ANY(%s) ORDER BY date, work_id",
            (list(by_id),)
        )
        for r in cur.fetchall():
            hire = by_id[r[1]]
            hire["work"].append({"work_id": r[0], "units": float(r[2]), "date": r[3]})
            hire["total_work"] = round(hire["total_work"] + float(r[2]), 2)
        return hires


@api.post("/hires")
def create_hire(data: HireCreate):
    with get_db() as (conn, cur):
        owner_id = _account_owner(cur, data.account_id)
        cur.execute(
            "INSERT INTO hire (worker_id, period_id, owner_id, account_id, category_id, pay_type, rate, "
            "description, notes, start_date, end_date) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING hire_id",
            (data.worker_id, data.period_id, owner_id, data.account_id, data.category_id, data.pay_type,
             data.rate, data.description, data.notes, data.start_date, data.end_date)
        )
        return {"hire_id": cur.fetchone()[0]}


@api.put("/hires/{hire_id}")
def update_hire(hire_id: int, data: HireCreate):
    with get_db() as (conn, cur):
        _lock_hire(cur, hire_id)
        owner_id = _account_owner(cur, data.account_id)
        # Payments already made carry the owner, category and pay; changing those would leave them out of step
        cur.execute(
            "SELECT 1 FROM hire h WHERE h.hire_id = %s "
            "AND (h.owner_id, h.category_id, h.pay_type, h.rate) IS DISTINCT FROM (%s, %s, %s, %s::decimal) "
            "AND (h.final_date IS NOT NULL OR EXISTS (SELECT 1 FROM hire_advance a WHERE a.hire_id = h.hire_id))",
            (hire_id, owner_id, data.category_id, data.pay_type, data.rate)
        )
        if cur.fetchone():
            raise HTTPException(
                status_code=400,
                detail="Con pagos registrados no se puede cambiar a una cuenta de otro propietario, la categoría ni el sueldo"
            )
        cur.execute(
            "UPDATE hire SET worker_id = %s, period_id = %s, owner_id = %s, account_id = %s, category_id = %s, "
            "pay_type = %s, rate = %s, description = %s, notes = %s, start_date = %s, end_date = %s WHERE hire_id = %s",
            (data.worker_id, data.period_id, owner_id, data.account_id, data.category_id, data.pay_type,
             data.rate, data.description, data.notes, data.start_date, data.end_date, hire_id)
        )
        return {"hire_id": hire_id, "status": "updated"}


@api.delete("/hires/{hire_id}")
def delete_hire(hire_id: int):
    with get_db() as (conn, cur):
        _lock_hire(cur, hire_id)
        cur.execute(
            "SELECT movement_id FROM hire_advance WHERE hire_id = %s "
            "UNION ALL SELECT final_movement_id FROM hire WHERE hire_id = %s",
            (hire_id, hire_id)
        )
        linked = [r[0] for r in cur.fetchall()]
        # Its advances go with it (ON DELETE CASCADE); their movements are soft-deleted
        cur.execute("DELETE FROM hire WHERE hire_id = %s", (hire_id,))
        for movement_id in filter(None, linked):
            _soft_delete_movement(cur, movement_id)
        return {"hire_id": hire_id, "status": "deleted"}


@api.post("/hires/{hire_id}/advances")
def create_advance(hire_id: int, data: HireAdvanceCreate):
    with get_db() as (conn, cur):
        account_id, category_id, rate, final_date, worker_name = _lock_hire(cur, hire_id)
        if final_date is not None:
            raise HTTPException(status_code=400, detail="La paga ya está completa")
        amount = data.amount if data.units is None else (rate * data.units).quantize(Decimal("0.01"))
        # An advance is an outflow from the paying account
        movement_id = _create_simple_movement(
            cur, data.account_id or account_id, data.date,
            f"Adelanto a {worker_name}", category_id, -amount
        )
        cur.execute(
            "INSERT INTO hire_advance (hire_id, movement_id, amount, units, date) "
            "VALUES (%s, %s, %s, %s, %s) RETURNING advance_id",
            (hire_id, movement_id, amount, data.units, data.date)
        )
        return {"advance_id": cur.fetchone()[0], "amount": float(amount), "movement_id": movement_id}


@api.delete("/hires/{hire_id}/advances/{advance_id}")
def delete_advance(hire_id: int, advance_id: int):
    with get_db() as (conn, cur):
        if _lock_hire(cur, hire_id)[3] is not None:
            raise HTTPException(status_code=400, detail="Reabre primero la paga")
        cur.execute(
            "DELETE FROM hire_advance WHERE advance_id = %s AND hire_id = %s RETURNING movement_id",
            (advance_id, hire_id)
        )
        advance = cur.fetchone()
        if advance is None:
            raise HTTPException(status_code=404, detail="Adelanto no encontrado")
        if advance[0] is not None:
            _soft_delete_movement(cur, advance[0])
        return {"advance_id": advance_id, "status": "deleted"}


@api.post("/hires/{hire_id}/work")
def create_work(hire_id: int, data: HireWorkCreate):
    with get_db() as (conn, cur):
        if _lock_hire(cur, hire_id)[3] is not None:
            raise HTTPException(status_code=400, detail="La paga ya está completa")
        cur.execute(
            "INSERT INTO hire_work (hire_id, units, date) VALUES (%s, %s, %s) RETURNING work_id",
            (hire_id, data.units, data.date)
        )
        return {"work_id": cur.fetchone()[0]}


@api.delete("/hires/{hire_id}/work/{work_id}")
def delete_work(hire_id: int, work_id: int):
    with get_db() as (conn, cur):
        if _lock_hire(cur, hire_id)[3] is not None:
            raise HTTPException(status_code=400, detail="Reabre primero la paga")
        cur.execute("DELETE FROM hire_work WHERE work_id = %s AND hire_id = %s", (work_id, hire_id))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Registro de tareas no encontrado")
        return {"work_id": work_id, "status": "deleted"}


@api.post("/hires/{hire_id}/final_payment")
def create_final_payment(hire_id: int, data: HireFinalPayment):
    with get_db() as (conn, cur):
        account_id, category_id, rate, final_date, worker_name = _lock_hire(cur, hire_id)
        if final_date is not None:
            raise HTTPException(status_code=400, detail="La paga ya está completa")
        cur.execute("SELECT COALESCE(SUM(amount), 0) FROM hire_advance WHERE hire_id = %s", (hire_id,))
        advances = cur.fetchone()[0]
        earned = (rate * data.units).quantize(Decimal("0.01"))
        amount = earned - advances
        if amount < 0:
            raise HTTPException(
                status_code=400,
                detail=f"Los adelantos (S/ {advances:.2f}) superan lo ganado (S/ {earned:.2f})"
            )
        # Nothing left to pay closes the hire without a movement
        movement_id = None
        if amount > 0:
            movement_id = _create_simple_movement(
                cur, data.account_id or account_id, data.date,
                f"Pago final a {worker_name}", category_id, -amount
            )
        cur.execute(
            "UPDATE hire SET final_units = %s, final_amount = %s, final_date = %s, final_movement_id = %s "
            "WHERE hire_id = %s",
            (data.units, amount, data.date, movement_id, hire_id)
        )
        return {"hire_id": hire_id, "earned": float(earned), "final_amount": float(amount), "movement_id": movement_id}


@api.delete("/hires/{hire_id}/final_payment")
def delete_final_payment(hire_id: int):
    with get_db() as (conn, cur):
        if _lock_hire(cur, hire_id)[3] is None:
            raise HTTPException(status_code=404, detail="La paga no está completa")
        cur.execute("SELECT final_movement_id FROM hire WHERE hire_id = %s", (hire_id,))
        movement_id = cur.fetchone()[0]
        cur.execute(
            "UPDATE hire SET final_units = NULL, final_amount = NULL, final_date = NULL, final_movement_id = NULL "
            "WHERE hire_id = %s",
            (hire_id,)
        )
        if movement_id is not None:
            _soft_delete_movement(cur, movement_id)
        return {"hire_id": hire_id, "status": "deleted"}


# --- Owners ---

@api.get("/owners")
def list_owners(user: User = Depends(authorize)):
    with get_db() as (conn, cur):
        cur.execute(
            "SELECT owner_id, name, description FROM owner WHERE is_deleted = FALSE "
            "AND (%(owners)s::int[] IS NULL OR owner_id = ANY(%(owners)s)) ORDER BY name",
            {"owners": user.owner_ids}
        )
        rows = cur.fetchall()
        return [{"owner_id": r[0], "name": r[1], "description": r[2]} for r in rows]


@api.post("/owners")
def create_owner(data: OwnerCreate):
    with get_db() as (conn, cur):
        cur.execute(
            "INSERT INTO owner (name, description) VALUES (%s, %s) RETURNING owner_id",
            (data.name, data.description)
        )
        new_id = cur.fetchone()[0]
        return {"owner_id": new_id}


@api.put("/owners/{owner_id}")
def update_owner(owner_id: int, data: OwnerCreate):
    with get_db() as (conn, cur):
        cur.execute(
            "UPDATE owner SET name = %s, description = %s WHERE owner_id = %s AND is_deleted = FALSE",
            (data.name, data.description, owner_id)
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Propietario no encontrado")
        return {"owner_id": owner_id, "status": "updated"}


@api.delete("/owners/{owner_id}")
def delete_owner(owner_id: int):
    with get_db() as (conn, cur):
        cur.execute(
            "SELECT 1 FROM movement WHERE owner_id = %(id)s AND is_deleted = FALSE "
            "UNION ALL SELECT 1 FROM loan WHERE owner_id = %(id)s AND is_deleted = FALSE "
            "UNION ALL SELECT 1 FROM account WHERE owner_id = %(id)s "
            "UNION ALL SELECT 1 FROM hire WHERE owner_id = %(id)s LIMIT 1",
            {"id": owner_id}
        )
        if cur.fetchone():
            raise HTTPException(
                status_code=409, detail="El propietario tiene movimientos, préstamos, cuentas o contrataciones"
            )
        cur.execute(
            "UPDATE owner SET is_deleted = TRUE WHERE owner_id = %s AND is_deleted = FALSE",
            (owner_id,)
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Propietario no encontrado")
        return {"owner_id": owner_id, "status": "deleted"}


# --- Session ---

@app.post("/login")
def login(data: LoginRequest, response: Response):
    auth.set_session_cookie(response, auth.login(data.username.strip().lower(), data.password))
    return {"status": "ok"}


@api.post("/logout")
def logout(request: Request, response: Response):
    auth.logout(request.cookies.get(auth.SESSION_COOKIE))
    response.delete_cookie(auth.SESSION_COOKIE)
    return {"status": "ok"}


@api.get("/me")
def me(user: User = Depends(authorize)):
    # pages: the pages the user may open; None = all
    return {"username": user.username, "role": user.role, "pages": None if user.role == "admin" else auth.LIMITED_PAGES}


app.include_router(api)


# Without this the desktop window keeps showing cached pages after an update
@app.middleware("http")
async def revalidate_cache(request: Request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-cache"
    return response


# The frontend is served by the same server, so the pages and the API share one address
app.mount("/", StaticFiles(directory=Path(__file__).parent.parent / "frontend", html=True), name="frontend")
