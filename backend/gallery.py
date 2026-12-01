"""Shop gallery: photos of the shop for customers (not used by the AI).

Each upload is stored twice, both as JPEG with the phone's rotation applied:
  <id>.jpg        up to 2000 px, for the full-screen viewer
  <id>-small.jpg  up to 720 px, for the photo wall (fast on mobile data)
The list (order, captions, sizes) is data/gallery.json; the first photo is the cover.
"""
import io
import json
import threading
import uuid
from pathlib import Path

from PIL import Image, ImageOps

import inventory

BASE_DIR = Path(__file__).resolve().parent
GALLERY_FILE = BASE_DIR / "data" / "gallery.json"
GALLERY_DIR = BASE_DIR / "public" / "GALLERY"
GALLERY_URL = "/gallery-media"
GALLERY_DIR.mkdir(parents=True, exist_ok=True)

MAX_PHOTOS = 60
FULL_SIDE = 2000
SMALL_SIDE = 720
MAX_CAPTION = 120

_lock = threading.Lock()


def _load():
    try:
        return json.loads(GALLERY_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []


def _save(photos):
    GALLERY_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = GALLERY_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(photos, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(GALLERY_FILE)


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
    with _lock:
        return [view(p) for p in _load()]


def count():
    with _lock:
        return len(_load())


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
    with _lock:
        photos = _load()
        if len(photos) + len(images) > MAX_PHOTOS:
            raise inventory.BadRequest(f"The gallery holds up to {MAX_PHOTOS} photos "
                                       f"({MAX_PHOTOS - len(photos)} more can be added)")
        added = []
        for image in images:
            photo_id = uuid.uuid4().hex
            (GALLERY_DIR / f"{photo_id}.jpg").write_bytes(_jpeg(image, FULL_SIDE))
            (GALLERY_DIR / f"{photo_id}-small.jpg").write_bytes(_jpeg(image, SMALL_SIDE))
            full = image.copy()
            full.thumbnail((FULL_SIDE, FULL_SIDE))
            photo = {"id": photo_id, "caption": "", "width": full.width, "height": full.height,
                     "created_at": inventory.now()}
            photos.append(photo)
            added.append(photo)
        _save(photos)
        return [view(p) for p in added]


def _find(photos, photo_id):
    for i, photo in enumerate(photos):
        if photo["id"] == photo_id:
            return i
    raise inventory.NotFound("Photo not found")


def set_caption(photo_id, caption):
    caption = " ".join((caption or "").split())[:MAX_CAPTION]
    with _lock:
        photos = _load()
        photos[_find(photos, photo_id)]["caption"] = caption
        _save(photos)
        return [view(p) for p in photos]


def reorder(ids):
    """ids: every photo id, in the new order (first = cover)."""
    with _lock:
        photos = _load()
        by_id = {p["id"]: p for p in photos}
        if sorted(ids) != sorted(by_id):
            raise inventory.BadRequest("The photo list changed; reload and try again")
        photos = [by_id[i] for i in ids]
        _save(photos)
        return [view(p) for p in photos]


def delete(photo_id):
    with _lock:
        photos = _load()
        photo = photos.pop(_find(photos, photo_id))
        _save(photos)
        for name in (f"{photo['id']}.jpg", f"{photo['id']}-small.jpg"):
            (GALLERY_DIR / name).unlink(missing_ok=True)
        return [view(p) for p in photos]
