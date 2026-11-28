import os
from dotenv import load_dotenv
from contextlib import contextmanager
from psycopg_pool import ConnectionPool

load_dotenv()

# Hosted databases (Neon) give a single URL; locally the separate DB_* values are used
DB_CONFIG = os.getenv("DATABASE_URL") or (
    f"dbname={os.getenv('DB_NAME')} "
    f"user={os.getenv('DB_USER')} "
    f"password={os.getenv('DB_PASSWORD')} "
    f"host={os.getenv('DB_HOST')}"
)

# Opened when the app starts (main.py) or with "with pool:" in scripts.
# check: Neon drops idle connections when it suspends, so each one is tested before use.
# prepare_threshold=None: Neon's pooler (PgBouncer) may not keep prepared statements between transactions.
pool = ConnectionPool(
    DB_CONFIG, open=False, check=ConnectionPool.check_connection, kwargs={"prepare_threshold": None}
)


@contextmanager
def get_db():
    with pool.connection() as conn:
        cur = conn.cursor()
        try:
            yield conn, cur
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
