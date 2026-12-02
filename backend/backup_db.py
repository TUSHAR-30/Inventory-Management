"""Save a copy of the database to this computer (run daily, e.g. with Windows
Task Scheduler). Photos are not copied: they stay in the photo storage.

    python backup_db.py                  # -> data/backups/<date-time>/
    python backup_db.py --keep 30        # also delete all but the newest 30 backups

A backup has the same files as the old data folder (products.json, orders.json,
shop.json, gallery.json, auth.json), so it can be restored with:

    python migrate_to_db.py --apply --replace --from data/backups/<date-time>
"""
import json
import shutil
import sys
import time
from pathlib import Path

import auth
import db
import gallery
import inventory
import orders

BACKUP_DIR = Path(__file__).resolve().parent / "data" / "backups"


def write(folder, name, data):
    (folder / name).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def backup():
    folder = BACKUP_DIR / time.strftime("%Y%m%d-%H%M%S")
    folder.mkdir(parents=True)
    products = inventory.export_products()
    all_orders = orders.all_orders()
    with db.read() as conn:
        settings = {r["key"]: r["value"] for r in conn.execute("SELECT key, value FROM settings").fetchall()}
        sessions = {r["digest"]: r["data"] for r in conn.execute(
            "SELECT digest, data FROM sessions WHERE expires_at > now()").fetchall()}
        photos = conn.execute("SELECT id, caption, width, height, created_at::text AS created_at "
                              "FROM gallery_photos ORDER BY position, created_at, id").fetchall()
    write(folder, "products.json", products)
    write(folder, "orders.json", {"orders": all_orders})
    if "shop" in settings:
        write(folder, "shop.json", settings["shop"])
    write(folder, "gallery.json", photos)
    write(folder, "auth.json", {"password": settings.get(auth.PASSWORD_KEY), "sessions": sessions})
    print(f"Backup saved: {folder} ({len(products)} products, {len(all_orders)} orders, "
          f"{len(photos)} gallery photos)")
    return folder


def prune(keep):
    backups = sorted(p for p in BACKUP_DIR.iterdir() if p.is_dir())
    for old in backups[:-keep]:
        shutil.rmtree(old)
        print("Deleted old backup", old.name)


if __name__ == "__main__":
    try:
        backup()
        if "--keep" in sys.argv:
            prune(max(1, int(sys.argv[sys.argv.index("--keep") + 1])))
    finally:
        db.close()
