"""Postgres connection pool (DATABASE_URL in backend/.env).

    with db.connect() as conn:          # one transaction: commits at the end,
        conn.execute(...)               # rolls back if anything raises
    with db.read() as conn:             # read-only, no transaction (one round trip less)
        conn.execute(...)

Rows come back as dicts. The app's tables live in their own schema
(DB_SCHEMA, default "toystock") so Supabase's public REST API can't see them.
"""
import atexit
import re
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

import config

SCHEMA_FILE = Path(__file__).resolve().parent / "schema.sql"
SCHEMA = config.get("DB_SCHEMA", "toystock")

_state = {"pool": None, "ready_for": None}
_lock = threading.Lock()


class NotConfigured(RuntimeError):
    pass


def url():
    value = config.get("DATABASE_URL")
    if not value:
        raise NotConfigured("DATABASE_URL is not set: add it to backend/.env "
                            "(Supabase: Connect -> Session pooler).")
    return value


def _schema_name():
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", SCHEMA):
        raise NotConfigured(f"DB_SCHEMA '{SCHEMA}' must be lowercase letters, digits and _")
    return SCHEMA


def _search_path():
    # Supabase puts extensions such as pgvector in the "extensions" schema.
    return f'SET search_path TO "{_schema_name()}", public, extensions'


def _raw_connect():
    import psycopg
    from psycopg.rows import dict_row
    return psycopg.connect(url(), row_factory=dict_row, prepare_threshold=None, connect_timeout=15)


def setup():
    """Create the schema and tables if they don't exist (safe to repeat)."""
    with _raw_connect() as conn:
        has_vector = conn.execute("SELECT 1 FROM pg_extension WHERE extname = 'vector'").fetchone()
        if not has_vector:
            try:
                conn.execute("CREATE EXTENSION IF NOT EXISTS vector")
            except Exception:
                raise NotConfigured("The database needs the pgvector extension: in Supabase open "
                                    "Database -> Extensions and turn on 'vector'.")
        conn.execute(f'CREATE SCHEMA IF NOT EXISTS "{_schema_name()}"')
        conn.execute(_search_path())
        conn.execute(SCHEMA_FILE.read_text(encoding="utf-8"))


IDLE_CHECK_SECONDS = 30   # ping a pooled connection before use only if it sat idle this long
_last_used = {}


def _configure(conn):
    from pgvector.psycopg import register_vector
    conn.execute(_search_path())
    conn.execute("SET TIME ZONE 'UTC'")
    register_vector(conn)


def _check(conn):
    """The database's connection pooler drops idle connections: test those
    before handing them out (a busy connection needs no extra round trip)."""
    if time.monotonic() - _last_used.get(id(conn), 0) > IDLE_CHECK_SECONDS:
        conn.execute("SELECT 1")


def _reset(conn):
    _last_used[id(conn)] = time.monotonic()


def pool():
    with _lock:
        if _state["pool"] is None or _state["ready_for"] != SCHEMA:
            if _state["pool"] is not None:
                _state["pool"].close()
            setup()
            from psycopg.rows import dict_row
            from psycopg_pool import ConnectionPool
            _state["pool"] = ConnectionPool(
                url(), min_size=1, max_size=8, max_idle=300, open=True, timeout=20,
                configure=_configure, check=_check, reset=_reset,
                kwargs={"autocommit": True, "row_factory": dict_row,
                        "prepare_threshold": None, "connect_timeout": 15})
            _state["ready_for"] = SCHEMA
        return _state["pool"]


@contextmanager
def connect():
    """A connection inside one transaction (commit at the end, rollback on error)."""
    with pool().connection() as conn:
        with conn.transaction():
            yield conn


@contextmanager
def read():
    """A connection for reading only (no transaction: one round trip per query)."""
    with pool().connection() as conn:
        yield conn


def close():
    with _lock:
        if _state["pool"] is not None:
            _state["pool"].close()
        _state.update(pool=None, ready_for=None)


atexit.register(close)


# ---------------------------------------------------------------- tests

def use_test_schema():
    """Point the app at a brand-new empty schema, dropped when the process
    exits. The real tables are never touched. Uses TEST_DATABASE_URL if set,
    else DATABASE_URL."""
    global SCHEMA
    import os
    if config.get("TEST_DATABASE_URL"):
        os.environ["DATABASE_URL"] = config.get("TEST_DATABASE_URL")
    url()  # clear message if nothing is configured
    close()
    SCHEMA = f"test_{uuid.uuid4().hex[:12]}"
    name = SCHEMA

    def drop():
        close()
        try:
            with _raw_connect() as conn:
                conn.execute(f'DROP SCHEMA IF EXISTS "{name}" CASCADE')
        except Exception as error:  # leave it; it's empty test data
            print(f"(could not drop test schema {name}: {error})")

    atexit.register(drop)
    pool()
    return SCHEMA
