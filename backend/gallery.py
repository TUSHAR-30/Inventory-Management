"""Shop gallery: photos of the shop for customers (not used by the AI).

Each upload is stored twice, both as JPEG with the phone's rotation applied:
  <id>.jpg        up to 2000 px, for the full-screen viewer
  <id>-small.jpg  up to 720 px, for the photo wall (fast on mobile data)
Files live in the photo storage under GALLERY/ (media.py); the list (order,
captions, sizes) is the "gallery_photos" table; the first photo is the cover.
"""
import io
import uuid

from PIL import Image, ImageOps

import db
import inventory
import media

GALLERY_PREFIX = "GALLERY"
GALLERY_URL = "/gallery-media"
GALLERY_LOCK = 7_310_003  # advisory lock id: one gallery change at a time

MAX_PHOTOS = 60
FULL_SIDE = 2000
SMALL_SIDE = 720
MAX_CAPTION = 120

def file_key(name):
    """Storage key of a gallery file such as "<id>.jpg" or "<id>-small.jpg"."""
    try:
        return media.clean_key(f"{GALLERY_PREFIX}/{name}")
    except ValueError:
        raise inventory.NotFound("Photo not found")


def _load(conn):
    return conn.execute("SELECT id, caption, width, height FROM gallery_photos "
                        "ORDER BY position, created_at, id").fetchall()


def _locked(conn):
    """Lock the gallery for this transaction, then return its photos."""
    conn.execute("SELECT pg_advisory_xact_lock(%s)", (GALLERY_LOCK,))
    return _load(conn)


def view(photo):
    return {
        "id": photo["id"],
        "url": f"{GALLERY_URL}/{photo['id']}.jpg",
        "thumb_url": f"{GALLERY_URL}/{photo['id']}-small.jpg",
        "caption": photo.get("caption", ""),
        "width": photo["width"],
        "height": photo["height"],
    }


def list_photos():
    with db.read() as conn:
        return [view(p) for p in _load(conn)]


def count():
    with db.read() as conn:
        return conn.execute("SELECT count(*) AS n FROM gallery_photos").fetchone()["n"]


def _jpeg(image, side):
    copy = image.copy()
    copy.thumbnail((side, side), Image.LANCZOS)
    out = io.BytesIO()
    copy.save(out, "JPEG", quality=86, optimize=True, progressive=True)
    return out.getvalue()


def _prepare(data):
    try:
        with Image.open(io.BytesIO(data)) as source:
            image = ImageOps.exif_transpose(source)
            if image.mode != "RGB":  # transparent PNG -> white background
                background = Image.new("RGB", image.size, "white")
                rgba = image.convert("RGBA")
                background.paste(rgba, mask=rgba.split()[-1])
                image = background
            image.load()
            return image
    except Exception:
        raise inventory.BadRequest("That file isn't a photo we can read (use JPEG, PNG or WEBP)")


def add_photos(uploads):
    """uploads: [(bytes, ext)] -> the new photos, added at the end."""
    images = [_prepare(data) for data, _ in uploads]  # check them all before saving any
    with db.read() as conn:
        _check_room(count_now=len(_load(conn)), adding=len(images))  # early, before uploading
    added, keys = [], []
    try:
        for image in images:
            photo_id = uuid.uuid4().hex
            for name, side in ((f"{photo_id}.jpg", FULL_SIDE), (f"{photo_id}-small.jpg", SMALL_SIDE)):
                media.put(file_key(name), _jpeg(image, side))
                keys.append(file_key(name))
            full = image.copy()
            full.thumbnail((FULL_SIDE, FULL_SIDE))
            added.append({"id": photo_id, "caption": "", "width": full.width, "height": full.height,
                          "created_at": inventory.now()})
        with db.connect() as conn:
            photos = _locked(conn)
            _check_room(len(photos), len(added))
            start = conn.execute("SELECT COALESCE(max(position) + 1, 0) AS n FROM gallery_photos").fetchone()["n"]
            with conn.cursor() as cur:
                cur.executemany("INSERT INTO gallery_photos (id, position, caption, width, height, created_at) "
                                "VALUES (%s, %s, %s, %s, %s, %s)",
                                [(p["id"], start + n, p["caption"], p["width"], p["height"], p["created_at"])
                                 for n, p in enumerate(added)])
    except Exception:
        _delete_files(keys)
        raise
    return [view(p) for p in added]


def _check_room(count_now, adding):
    if count_now + adding > MAX_PHOTOS:
        raise inventory.BadRequest(f"The gallery holds up to {MAX_PHOTOS} photos "
                                   f"({MAX_PHOTOS - count_now} more can be added)")


def _delete_files(keys):
    for key in keys:
        try:
            media.delete(key)
        except Exception:
            pass  # an orphan file is harmless


def _find(photos, photo_id):
    for i, photo in enumerate(photos):
        if photo["id"] == photo_id:
            return i
    raise inventory.NotFound("Photo not found")


def set_caption(photo_id, caption):
    caption = " ".join((caption or "").split())[:MAX_CAPTION]
    with db.connect() as conn:
        _find(_locked(conn), photo_id)
        conn.execute("UPDATE gallery_photos SET caption = %s WHERE id = %s", (caption, photo_id))
        return [view(p) for p in _load(conn)]


def reorder(ids):
    """ids: every photo id, in the new order (first = cover)."""
    with db.connect() as conn:
        by_id = {p["id"]: p for p in _locked(conn)}
        if sorted(ids) != sorted(by_id):
            raise inventory.BadRequest("The photo list changed; reload and try again")
        with conn.cursor() as cur:
            cur.executemany("UPDATE gallery_photos SET position = %s WHERE id = %s",
                            [(n, photo_id) for n, photo_id in enumerate(ids)])
        return [view(by_id[i]) for i in ids]


def delete(photo_id):
    with db.connect() as conn:
        photos = _locked(conn)
        photos.pop(_find(photos, photo_id))
        conn.execute("DELETE FROM gallery_photos WHERE id = %s", (photo_id,))
    _delete_files([file_key(f"{photo_id}.jpg"), file_key(f"{photo_id}-small.jpg")])
    return [view(p) for p in photos]


def import_photos(photos):
    """Insert gallery rows in the old gallery.json shape (files already in storage)."""
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO gallery_photos (id, position, caption, width, height, created_at) "
                            "VALUES (%s, %s, %s, %s, %s, %s)",
                            [(p["id"], n, p.get("caption") or "", p["width"], p["height"],
                              p.get("created_at") or inventory.now()) for n, p in enumerate(photos)])
    return len(photos)
