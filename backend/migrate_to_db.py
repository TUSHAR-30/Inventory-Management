"""One-time copy of the old JSON files and photo folders into the database and
photo storage. NEVER changes or deletes the old files.

    python migrate_to_db.py              # dry run: shows what would be copied
    python migrate_to_db.py --apply      # copy (the database must be empty)
    python migrate_to_db.py --apply --replace
                                         # empty the app's tables first, then copy
                                         # (to redo a copy; photos are re-uploaded)
    python migrate_to_db.py --apply --replace --from data/backups/<date-time>
                                         # restore a backup made by backup_db.py
                                         # (photos already in storage are kept)

Reads:  data/products.json, data/orders.json, data/shop.json, data/gallery.json,
        data/auth.json, public/PRODUCTS/, public/GALLERY/
Stop the backend first, so nothing changes while copying.
"""
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from psycopg.types.json import Jsonb

import auth
import db
import gallery
import inventory
import media
import orders

BASE = Path(__file__).resolve().parent
DATA = BASE / "data"
OLD_PRODUCTS = BASE / "public" / "PRODUCTS"
OLD_GALLERY = BASE / "public" / "GALLERY"
TABLES = ("products", "orders", "settings", "sessions", "gallery_photos")


def read_json(name, default):
    path = DATA / name
    return json.loads(path.read_text(encoding="utf-8-sig")) if path.exists() else default


def load_old():
    products = read_json("products.json", [])
    old_format = [p["name"] for p in products if "images" not in p]
    if old_format:
        raise SystemExit(f"These products are in the very old format; start the previous app version once "
                         f"to convert them first: {old_format[:5]}")
    order_data = read_json("orders.json", {"orders": []})
    return {
        "products": products,
        "orders": order_data.get("orders", []),
        "shop": read_json("shop.json", None),
        "gallery": read_json("gallery.json", []),
        "auth": read_json("auth.json", {}),
    }


def photo_uploads(old):
    """[(storage key, local file)] for every photo the data refers to."""
    uploads, missing = [], []
    for product in old["products"]:
        for image in product["images"]:
            if not image.get("file"):
                continue
            local = OLD_PRODUCTS / product["folder"] / image["file"]
            key = inventory.photo_key(product["folder"], image["file"])
            (uploads if local.is_file() else missing).append((key, local))
    for photo in old["gallery"]:
        for name in (f"{photo['id']}.jpg", f"{photo['id']}-small.jpg"):
            local = OLD_GALLERY / name
            (uploads if local.is_file() else missing).append((gallery.file_key(name), local))
    return uploads, missing


def table_counts(conn):
    return {t: conn.execute(f"SELECT count(*) AS n FROM {t}").fetchone()["n"] for t in TABLES}


def summary(old, uploads, missing):
    images = sum(len(p["images"]) for p in old["products"])
    sessions = {k: v for k, v in (old["auth"].get("sessions") or {}).items() if v["expires"] > time.time()}
    size = sum(local.stat().st_size for _, local in uploads) / 1e6
    print(f"Products:      {len(old['products'])} ({images} photo fingerprints)")
    print(f"Orders:        {len(old['orders'])}")
    print(f"Shop details:  {'yes' if old['shop'] else 'no (defaults)'}")
    print(f"Gallery:       {len(old['gallery'])} photos")
    print(f"Owner login:   password {'yes' if old['auth'].get('password') else 'not set'}, "
          f"{len(sessions)} active logins kept")
    print(f"Files:         {len(uploads)} to upload ({size:.1f} MB) to {media.store().kind} storage")
    if missing:
        absent = [key for key, _ in missing if not media.exists(key)]
        print(f"Not on disk:   {len(missing)} files ({len(missing) - len(absent)} already in storage)")
        if absent:
            print(f"WARNING        {len(absent)} photos are neither on disk nor in storage:")
            for key in absent[:10]:
                print("                ", key)
    return sessions


def upload_all(uploads):
    done = 0

    def put(item):
        key, local = item
        media.put(key, local.read_bytes())

    with ThreadPoolExecutor(max_workers=8) as pool:
        for _ in pool.map(put, uploads):
            done += 1
            if done % 25 == 0 or done == len(uploads):
                print(f"  uploaded {done}/{len(uploads)}")


def copy_rows(old, sessions, replace):
    with db.connect() as conn:
        if replace:
            for table in TABLES:
                conn.execute(f"DELETE FROM {table}")
    inventory.import_products(old["products"])
    gallery.import_photos(old["gallery"])
    with db.connect() as conn:
        for order in old["orders"]:
            orders._save_order(conn, order, new=True)
        if old["shop"]:
            conn.execute("INSERT INTO settings (key, value) VALUES ('shop', %s)", (Jsonb(old["shop"]),))
        if old["auth"].get("password"):
            conn.execute("INSERT INTO settings (key, value) VALUES (%s, %s)",
                         (auth.PASSWORD_KEY, Jsonb(old["auth"]["password"])))
        for digest, session in sessions.items():
            conn.execute("INSERT INTO sessions (digest, data, expires_at) VALUES (%s, %s, to_timestamp(%s))",
                         (digest, Jsonb(session), session["expires"]))


def verify(old, uploads):
    problems = []
    with db.read() as conn:
        counts = table_counts(conn)
        images = conn.execute("SELECT count(*) AS n FROM product_images").fetchone()["n"]
    expected = {"products": len(old["products"]), "orders": len(old["orders"]),
                "gallery_photos": len(old["gallery"])}
    for table, n in expected.items():
        if counts[table] != n:
            problems.append(f"{table}: {counts[table]} in the database, {n} in the old files")
    if images != sum(len(p["images"]) for p in old["products"]):
        problems.append(f"product_images: {images} in the database")
    with ThreadPoolExecutor(max_workers=8) as pool:
        exists = list(pool.map(lambda item: media.exists(item[0]), uploads))
    absent = [key for (key, _), ok in zip(uploads, exists) if not ok]
    if absent:
        problems.append(f"{len(absent)} files not found in storage, e.g. {absent[:3]}")
    sample = old["products"][:1]
    if sample:
        stored = next(p for p in inventory.export_products() if p["id"] == sample[0]["id"])
        a, b = stored["images"][0]["embedding"], sample[0]["images"][0]["embedding"]
        if max(abs(x - y) for x, y in zip(a, b)) > 1e-5:
            problems.append("photo fingerprints differ after copying")
    print(f"Database now:  {counts['products']} products, {images} photo fingerprints, {counts['orders']} orders, "
          f"{counts['gallery_photos']} gallery photos, {counts['sessions']} logins")
    return problems


def main():
    global DATA
    apply, replace = "--apply" in sys.argv, "--replace" in sys.argv
    if "--from" in sys.argv:
        DATA = Path(sys.argv[sys.argv.index("--from") + 1]).resolve()
        if not (DATA / "products.json").is_file():
            print(f"No products.json in {DATA}")
            return 1
    old = load_old()
    uploads, missing = photo_uploads(old)
    print(f"Database schema '{db.SCHEMA}', photo storage: {media.store().kind}\n")
    sessions = summary(old, uploads, missing)

    with db.read() as conn:
        counts = table_counts(conn)
    if any(counts.values()) and not replace:
        print(f"\nThe database already has data: {counts}")
        print("Run with --apply --replace to empty it and copy again.")
        return 1
    if not apply:
        print("\nDry run: nothing copied. Run with --apply to copy.")
        return 0

    start = time.time()
    print("\nUploading photos...")
    upload_all(uploads)
    print("Copying data...")
    copy_rows(old, sessions, replace)
    print("Checking...")
    problems = verify(old, uploads)
    if problems:
        print("\nPROBLEMS:")
        for problem in problems:
            print("  -", problem)
        return 1
    print(f"\nDone in {time.time() - start:.0f}s. The old files were not changed.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    finally:
        db.close()
