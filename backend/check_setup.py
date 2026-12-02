"""Check the database and photo storage settings in backend/.env.

    python check_setup.py

Creates the app's tables if they're missing (safe to repeat). Writes and
deletes one small test file in the photo storage. Prints no secrets.
"""
import sys
import time
import uuid

import config
import db
import media


def step(label, action):
    start = time.time()
    try:
        result = action()
    except Exception as error:
        print(f"FAIL {label}: {type(error).__name__}: {error}")
        return False
    extra = f" ({result})" if result else ""
    print(f"OK   {label}{extra} [{(time.time() - start) * 1000:.0f} ms]")
    return True


def check_database():
    db.setup()
    with db.connect() as conn:
        version = conn.execute("SELECT extversion FROM pg_extension WHERE extname = 'vector'").fetchone()
        tables = conn.execute("SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = %s",
                              (db.SCHEMA,)).fetchone()
        distance = conn.execute("SELECT '[1,0,0]'::vector <=> '[0,1,0]'::vector AS d").fetchone()["d"]
    assert abs(distance - 1.0) < 1e-6, "vector maths gave a wrong answer"
    return f"schema '{db.SCHEMA}', {tables['n']} tables, pgvector {version['extversion']}"


def check_round_trip():
    with db.connect() as conn:
        conn.execute("SELECT 1")
    start = time.time()
    for _ in range(3):
        with db.connect() as conn:
            conn.execute("SELECT 1")
    return f"about {(time.time() - start) / 3 * 1000:.0f} ms per query"


def check_storage():
    store = media.store()
    if store.kind == "local":
        return "S3_BUCKET not set: photos stay in backend/public"
    key = f"PRODUCTS/_setup-check/{uuid.uuid4().hex}.txt"
    store.put(key, b"ok")
    store.cache.delete(key)  # force a real download
    assert store.get(key) == b"ok", "downloaded file is different"
    store.delete(key)
    assert not store.exists(key), "test file was not deleted"
    return f"bucket '{store.bucket}' upload, download and delete work"


if __name__ == "__main__":
    print("Using backend/.env:", "found" if config.ENV_FILE.exists() else "MISSING")
    ok = step("Database", check_database)
    ok = ok and step("Database speed", check_round_trip)
    ok = step("Photo storage", check_storage) and ok
    db.close()
    sys.exit(0 if ok else 1)
