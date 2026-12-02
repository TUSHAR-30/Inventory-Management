"""Settings from backend/.env (KEY=VALUE lines). Real environment variables win.

    DATABASE_URL          Postgres connection string (Supabase: Connect -> Session pooler)
    DB_SCHEMA             tables live in this schema (default "toystock"; not
                          exposed by Supabase's public REST API)
    S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET
                          photo storage (Supabase Storage / Cloudflare R2 / AWS S3).
                          Without S3_BUCKET photos are kept in backend/public.
"""
import os
from pathlib import Path

ENV_FILE = Path(__file__).resolve().parent / ".env"


def load_env(path=None):
    try:
        lines = Path(path or ENV_FILE).read_text(encoding="utf-8-sig").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        if key and value:
            os.environ.setdefault(key, value)


def get(name, default=""):
    return os.environ.get(name, "").strip() or default


load_env()
