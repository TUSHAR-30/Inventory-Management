"""Products (Postgres: products + product_images), their photos (media.py)
and similarity search (pgvector)."""
import io
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import numpy as np
from PIL import Image, ImageOps

import db
import media

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"      # local working files only (temporary scans, photo cache)
MEDIA_URL = "/media"
PRODUCTS_PREFIX = "PRODUCTS"      # photo keys: PRODUCTS/<folder>/<file>
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}

DATA_DIR.mkdir(parents=True, exist_ok=True)

# Decision thresholds (cosine similarity), calibrated on public/PRODUCTS for
# ViT-L-14 + TTA embeddings. Re-check with `python reindex.py --eval`.
MATCH_THRESHOLD = 0.75      # below this best score -> "unknown"
AMBIGUITY_MARGIN = 0.02     # top-2 products closer than this -> "ambiguous"

IMAGE_FORMATS = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp"}
EDITABLE = ("name", "description", "category", "quantity", "price", "cost")


# ---------------------------------------------------------------- errors

class InventoryError(Exception):
    status_code = 400

    def __init__(self, message, details=None):
        super().__init__(message)
        self.details = details  # optional structured info for the client


class BadRequest(InventoryError):
    status_code = 400


class NotFound(InventoryError):
    status_code = 404


class Conflict(InventoryError):
    status_code = 409


# ---------------------------------------------------------------- helpers

def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def image_extension(image_bytes):
    """Validate the bytes are a supported image; return the file extension."""
    try:
        with Image.open(io.BytesIO(image_bytes)) as image:
            image_format = image.format
            image.verify()
    except Exception:
        raise BadRequest("File is not a valid image")
    if image_format not in IMAGE_FORMATS:
        raise BadRequest(f"Unsupported image format {image_format}; use JPEG, PNG or WEBP")
    return IMAGE_FORMATS[image_format]


def photo_key(folder, file_name=None):
    """Storage key of a product's photo (or of its whole folder)."""
    try:
        return media.clean_key(f"{PRODUCTS_PREFIX}/{folder}" + (f"/{file_name}" if file_name else ""))
    except ValueError:
        raise BadRequest("Invalid product folder")


def _media_url(product, image):
    if not image.get("file"):
        return None  # legacy embedding whose photo was never saved
    return f"{MEDIA_URL}/{quote(product['folder'])}/{quote(image['file'])}"


def _vector(embedding):
    if hasattr(embedding, "detach"):
        embedding = embedding.detach().cpu().numpy()
    return np.asarray(embedding, dtype=np.float32)


def _as_list(embedding):
    return [float(x) for x in _vector(embedding)]


def _ts(column):
    """A timestamp column as the API's ISO text, e.g. 2026-11-29T13:21:02+00:00."""
    return f"""to_char({column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"+00:00"')"""


def _unique_violation(error):
    return type(error).__name__ == "UniqueViolation"


# ---------------------------------------------------------------- reading

_PRODUCT_SELECT = f"""
SELECT p.id, p.name, p.description, p.category, p.quantity, p.price, p.cost, p.folder, p.model,
       {_ts('p.created_at')} AS created_at, {_ts('p.updated_at')} AS updated_at,
       COALESCE((SELECT json_agg(json_build_object(
                     'id', i.id, 'file', i.file, 'source', i.source, 'public', i.public,
                     'created_at', {_ts('i.created_at')}) ORDER BY i.position, i.created_at, i.id)
                 FROM product_images i WHERE i.product_id = p.id), '[]'::json) AS images
FROM products p
"""


def _products(conn, where="", params=()):
    """Products with their photos (no embeddings), in the order they were added."""
    return conn.execute(f"{_PRODUCT_SELECT} {where} ORDER BY p.seq", params).fetchall()


def _get(conn, product_id):
    rows = _products(conn, "WHERE p.id = %s", (product_id,))
    if not rows:
        raise NotFound("Product not found")
    return rows[0]


def _lock_product(conn, product_id):
    """Lock the product row for this transaction (others wait); 404 if missing."""
    row = conn.execute("SELECT id, folder FROM products WHERE id = %s FOR UPDATE", (product_id,)).fetchone()
    if row is None:
        raise NotFound("Product not found")
    return row


def _find(products, product_id):
    product = next((p for p in products if p["id"] == product_id), None)
    if product is None:
        raise NotFound("Product not found")
    return product


def _check_unique_name(conn, name, exclude_id=None):
    taken = conn.execute("SELECT 1 FROM products WHERE lower(btrim(name)) = lower(btrim(%s)) "
                         "AND id IS DISTINCT FROM %s", (name, exclude_id)).fetchone()
    if taken:
        raise Conflict(f"A product named '{name.strip()}' already exists")


def clean_category(conn, category, exclude_id=None):
    """Tidy spacing and reuse the existing spelling of a category, so
    "soft toys" and "Soft Toys" don't become two categories."""
    category = " ".join((category or "").split())[:60]
    if not category:
        return ""
    existing = conn.execute("SELECT category FROM products WHERE lower(category) = lower(%s) "
                            "AND id IS DISTINCT FROM %s ORDER BY seq LIMIT 1",
                            (category, exclude_id)).fetchone()
    return existing["category"] if existing else category


def _matches(product, words):
    text = " ".join((product["name"], product.get("description", ""),
                     product.get("category", ""))).lower()
    return all(word in text for word in words)


# ---------------------------------------------------------------- writing photos

def _upload_images(folder, images, source, show_first=False):
    """images: list of (bytes, ext, embedding). Stores the files and returns the
    records to insert. New photos are hidden from customers (often dull
    training shots), except the first photo of a new product when `show_first`."""
    records = []
    try:
        for n, (image_bytes, ext, embedding) in enumerate(images):
            image_id = str(uuid.uuid4())
            file_name = f"{image_id}{ext}"
            media.put(photo_key(folder, file_name), image_bytes)
            records.append({"id": image_id, "file": file_name, "source": source,
                            "public": bool(show_first and n == 0), "created_at": now(),
                            "embedding": _vector(embedding)})
    except Exception:
        _remove_files(folder, records)
        raise
    return records


def _remove_files(folder, records):
    for record in records:
        if record.get("file"):
            try:
                media.delete(photo_key(folder, record["file"]))
            except Exception:
                pass  # an orphan file is harmless


def _insert_images(conn, product_id, records):
    start = conn.execute("SELECT COALESCE(max(position) + 1, 0) AS n FROM product_images WHERE product_id = %s",
                         (product_id,)).fetchone()["n"]
    with conn.cursor() as cur:
        cur.executemany(
            "INSERT INTO product_images (id, product_id, position, file, source, public, embedding, created_at, edited_at) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
            [(r["id"], product_id, start + n, r.get("file"), r.get("source") or "upload", bool(r.get("public")),
              _vector(r["embedding"]), r.get("created_at") or now(), r.get("edited_at"))
             for n, r in enumerate(records)])


# ---------------------------------------------------------------- public views

def public_image(product, image):
    return {
        "id": image["id"],
        "url": _media_url(product, image),
        "source": image["source"],
        "public": bool(image.get("public")),  # shown to customers (the AI uses every photo)
        "created_at": image["created_at"],
    }


def thumbnail_url(product):
    return next((u for u in (_media_url(product, i) for i in product.get("images", [])) if u), None)


def customer_photos(product):
    """The photo URLs customers may see, main photo first."""
    return [u for u in (_media_url(product, i) for i in product.get("images", []) if i.get("public")) if u]


def customer_thumbnail_url(product):
    """Main photo if it's shown to customers, else the first photo that is."""
    return next(iter(customer_photos(product)), None)


def product_index():
    """product_id -> what orders and reports need to know about a product today."""
    with db.read() as conn:
        rows = conn.execute(
            "SELECT p.id, p.name, p.cost, p.category, p.quantity, p.price, p.folder, "
            "(SELECT i.file FROM product_images i WHERE i.product_id = p.id AND i.file IS NOT NULL "
            " ORDER BY i.position, i.created_at, i.id LIMIT 1) AS thumb FROM products p ORDER BY p.seq").fetchall()
    return {r["id"]: {"name": r["name"], "cost": r["cost"], "category": r["category"],
                      "quantity": r["quantity"], "price": r["price"],
                      "thumbnail_url": f"{MEDIA_URL}/{quote(r['folder'])}/{quote(r['thumb'])}" if r["thumb"] else None}
            for r in rows}


def thumbnails():
    """product_id -> first photo URL (or None), for showing photos on orders."""
    return {pid: info["thumbnail_url"] for pid, info in product_index().items()}


def public_product(product, with_images=False):
    images = product.get("images", [])
    view = {
        "id": product["id"],
        "name": product["name"],
        "description": product.get("description", ""),
        "category": product.get("category", ""),
        "quantity": product["quantity"],
        "price": product["price"],
        "cost": product.get("cost"),  # purchase price; owner only, None = not set
        "image_count": len(images),
        "thumbnail_url": thumbnail_url(product),
        "customer_thumbnail_url": customer_thumbnail_url(product),  # owner endpoints drop this
        "created_at": product.get("created_at"),
        "updated_at": product.get("updated_at"),
    }
    if with_images:
        view["images"] = [public_image(product, i) for i in images]
    return view


# ---------------------------------------------------------------- CRUD

def list_products(query=None, category=None):
    """Every word of `query` must appear in the name, description or category.
    `category` filters exactly (case-insensitive); "" means uncategorised."""
    with db.read() as conn:
        products = _products(conn)
    if category is not None:
        key = category.strip().lower()
        products = [p for p in products if (p.get("category") or "").lower() == key]
    words = (query or "").lower().split()
    if words:
        products = [p for p in products if _matches(p, words)]
    return [public_product(p) for p in products]


def list_categories():
    """[{name, count}] sorted by name; uncategorised products are not listed."""
    with db.read() as conn:
        rows = conn.execute("SELECT category AS name, count(*) AS count FROM products "
                            "WHERE category <> '' GROUP BY category").fetchall()
    return sorted(({"name": r["name"], "count": r["count"]} for r in rows), key=lambda c: c["name"].lower())


def get_product(product_id):
    with db.read() as conn:
        return public_product(_get(conn, product_id), with_images=True)


def create_product(name, quantity, price, description, images, model_id, category="", cost=None):
    name = name.strip()
    if not name:
        raise BadRequest("Name is required")
    if not images:
        raise BadRequest("At least one image is required")

    product_id = str(uuid.uuid4())
    with db.read() as conn:
        _check_unique_name(conn, name)  # early, before uploading photos
    records = _upload_images(product_id, images, "upload", show_first=True)
    try:
        with db.connect() as conn:
            _check_unique_name(conn, name)
            stamp = now()
            conn.execute(
                "INSERT INTO products (id, name, description, category, quantity, price, cost, folder, model, "
                "created_at, updated_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (product_id, name, description.strip(), clean_category(conn, category), quantity, price, cost,
                 product_id, model_id, stamp, stamp))
            _insert_images(conn, product_id, records)
            product = _get(conn, product_id)
    except Exception as error:
        _remove_files(product_id, records)
        if _unique_violation(error):
            raise Conflict(f"A product named '{name}' already exists")
        raise
    return public_product(product, with_images=True)


def update_product(product_id, fields):
    fields = {k: v for k, v in fields.items() if k in EDITABLE}
    try:
        with db.connect() as conn:
            _lock_product(conn, product_id)
            if "name" in fields:
                fields["name"] = fields["name"].strip()
                if not fields["name"]:
                    raise BadRequest("Name cannot be empty")
                _check_unique_name(conn, fields["name"], exclude_id=product_id)
            if "description" in fields:
                fields["description"] = fields["description"].strip()
            if "category" in fields:
                fields["category"] = clean_category(conn, fields["category"], exclude_id=product_id)
            fields["updated_at"] = now()
            assignments = ", ".join(f"{column} = %({column})s" for column in fields)
            conn.execute(f"UPDATE products SET {assignments} WHERE id = %(product_id)s",
                         {**fields, "product_id": product_id})
            return public_product(_get(conn, product_id), with_images=True)
    except Exception as error:
        if _unique_violation(error):
            raise Conflict(f"A product named '{fields.get('name')}' already exists")
        raise


def delete_product(product_id):
    with db.connect() as conn:
        row = conn.execute("DELETE FROM products WHERE id = %s RETURNING folder", (product_id,)).fetchone()
        if row is None:
            raise NotFound("Product not found")
    try:
        media.delete_prefix(photo_key(row["folder"]))
    except Exception as error:  # the product is gone; leftover photos are harmless
        print(f"Could not delete photos of {row['folder']}: {error}")


def add_images(product_id, images, source="upload"):
    with db.read() as conn:
        folder = _get(conn, product_id)["folder"]
    records = _upload_images(folder, images, source)
    try:
        with db.connect() as conn:
            _lock_product(conn, product_id)
            _insert_images(conn, product_id, records)
            conn.execute("UPDATE products SET updated_at = %s WHERE id = %s", (now(), product_id))
            product = _get(conn, product_id)
    except Exception:
        _remove_files(folder, records)
        raise
    added = {r["id"] for r in records}
    return product, [public_image(product, i) for i in product["images"] if i["id"] in added]


def list_images(product_id):
    with db.read() as conn:
        product = _get(conn, product_id)
    return [public_image(product, i) for i in product["images"]]


def delete_image(product_id, image_id):
    with db.connect() as conn:
        product = _lock_product(conn, product_id)
        count = conn.execute("SELECT count(*) AS n FROM product_images WHERE product_id = %s",
                             (product_id,)).fetchone()["n"]
        image = conn.execute("SELECT file FROM product_images WHERE id = %s AND product_id = %s",
                             (image_id, product_id)).fetchone()
        if image is None:
            raise NotFound("Image not found")
        if count == 1:
            raise BadRequest("Cannot delete the last reference image; delete the product instead")
        conn.execute("DELETE FROM product_images WHERE id = %s", (image_id,))
        conn.execute("UPDATE products SET updated_at = %s WHERE id = %s", (now(), product_id))
    _remove_files(product["folder"], [image])


def read_image(product_id, image_id):
    """(bytes, file name) of a product photo, for editing."""
    with db.read() as conn:
        product = _get(conn, product_id)
    image = next((i for i in product["images"] if i["id"] == image_id), None)
    if image is None:
        raise NotFound("Image not found")
    if not image.get("file"):
        raise BadRequest("This reference has no saved photo to edit")
    try:
        return media.get(photo_key(product["folder"], image["file"])), image["file"]
    except media.Missing:
        raise NotFound("The photo file is missing in storage")


def edit_image_bytes(data, rotate=0, crop=None):
    """Rotate clockwise by 0/90/180/270, then crop to the box (fractions 0-1 of
    the rotated photo). Works on the full-size original; keeps its format."""
    if rotate not in (0, 90, 180, 270):
        raise BadRequest("Rotate by 0, 90, 180 or 270 degrees")
    with Image.open(io.BytesIO(data)) as source:
        image_format = source.format
        image = ImageOps.exif_transpose(source)  # what the browser shows
        if rotate:
            image = image.rotate(-rotate, expand=True)  # PIL turns anticlockwise
        if crop:
            x, y, w, h = (crop[k] for k in ("x", "y", "width", "height"))
            if not (0 <= x < 1 and 0 <= y < 1 and 0 < w <= 1 and 0 < h <= 1):
                raise BadRequest("Crop box must be inside the photo")
            width, height = image.size
            left, top = round(x * width), round(y * height)
            right, bottom = min(width, round((x + w) * width)), min(height, round((y + h) * height))
            if right - left < 32 or bottom - top < 32:
                raise BadRequest("The cropped area is too small")
            image = image.crop((left, top, right, bottom))
        if image_format not in IMAGE_FORMATS:
            image_format = "JPEG"
        if image_format == "JPEG" and image.mode not in ("RGB", "L"):
            image = image.convert("RGB")
        out = io.BytesIO()
        image.save(out, image_format, **({"quality": 92} if image_format in ("JPEG", "WEBP") else {}))
        return out.getvalue(), IMAGE_FORMATS[image_format]


def replace_image(product_id, image_id, expected_file, image_bytes, ext, embedding):
    """Swap a photo for its edited version: new file name (so no screen shows a
    cached old copy), new AI embedding; same id, place in the list and source."""
    with db.read() as conn:
        folder = _get(conn, product_id)["folder"]
    new_file = f"{uuid.uuid4()}{ext}"
    media.put(photo_key(folder, new_file), image_bytes)
    try:
        with db.connect() as conn:
            _lock_product(conn, product_id)
            image = conn.execute("SELECT file FROM product_images WHERE id = %s AND product_id = %s FOR UPDATE",
                                 (image_id, product_id)).fetchone()
            if image is None:
                raise NotFound("Image not found")
            if image["file"] != expected_file:
                raise Conflict("This photo was changed meanwhile. Open it again and retry.")
            stamp = now()
            conn.execute("UPDATE product_images SET file = %s, embedding = %s, edited_at = %s WHERE id = %s",
                         (new_file, _vector(embedding), stamp, image_id))
            conn.execute("UPDATE products SET updated_at = %s WHERE id = %s", (stamp, product_id))
            product = _get(conn, product_id)
    except Exception:
        _remove_files(folder, [{"file": new_file}])
        raise
    _remove_files(folder, [{"file": expected_file}])
    return public_product(product, with_images=True)


def set_image_public(product_id, image_id, public):
    """Show this photo to customers or hide it. The AI keeps using it either way."""
    with db.connect() as conn:
        _lock_product(conn, product_id)
        image = conn.execute("SELECT file FROM product_images WHERE id = %s AND product_id = %s",
                             (image_id, product_id)).fetchone()
        if image is None:
            raise NotFound("Image not found")
        if public and not image["file"]:
            raise BadRequest("This reference has no saved photo to show")
        conn.execute("UPDATE product_images SET public = %s WHERE id = %s", (bool(public), image_id))
        conn.execute("UPDATE products SET updated_at = %s WHERE id = %s", (now(), product_id))
        return public_product(_get(conn, product_id), with_images=True)


def set_main_image(product_id, image_id):
    """The main photo is the product's first photo (used for its thumbnail
    everywhere and shown first to customers): move this one to the front."""
    with db.connect() as conn:
        _lock_product(conn, product_id)
        image = conn.execute("SELECT file FROM product_images WHERE id = %s AND product_id = %s",
                             (image_id, product_id)).fetchone()
        if image is None:
            raise NotFound("Image not found")
        if not image["file"]:
            raise BadRequest("This reference has no saved photo, so it can't be the main photo")
        conn.execute("UPDATE product_images SET position = (SELECT min(position) - 1 FROM product_images "
                     "WHERE product_id = %s) WHERE id = %s", (product_id, image_id))
        conn.execute("UPDATE products SET updated_at = %s WHERE id = %s", (now(), product_id))
        return public_product(_get(conn, product_id), with_images=True)


# ---------------------------------------------------------------- import / export

def export_products():
    """Every product in the old products.json shape, with embeddings (lists).
    Used for backups, `reindex.py --eval` and the tests."""
    with db.read() as conn:
        products = _products(conn)
        images = conn.execute(
            f"SELECT id, product_id, file, source, public, embedding, {_ts('created_at')} AS created_at, "
            f"{_ts('edited_at')} AS edited_at FROM product_images ORDER BY product_id, position, created_at, id"
        ).fetchall()
    by_product = {}
    for image in images:
        record = {"id": image["id"], "file": image["file"], "source": image["source"],
                  "public": image["public"], "created_at": image["created_at"],
                  "embedding": [float(x) for x in image["embedding"].to_list()]}
        if image["edited_at"]:
            record["edited_at"] = image["edited_at"]
        by_product.setdefault(image["product_id"], []).append(record)
    return [{**{k: p[k] for k in ("id", "name", "description", "category", "quantity", "price", "cost",
                                   "folder", "model", "created_at", "updated_at")},
             "images": by_product.get(p["id"], [])} for p in products]


def import_products(products, replace=False):
    """Insert products in the products.json shape (photo files must already be
    in storage). replace=True deletes every product first. One transaction.
    Photos from before the "show to customers" switch (no "public" flag): only
    the product's main photo is shown; the others stay hidden until the owner
    shows them."""
    with db.connect() as conn:
        if replace:
            conn.execute("DELETE FROM products")
        for p in products:
            images = [dict(i) for i in p.get("images", [])]
            if any("public" not in i for i in images):
                main = next((i for i in images if i.get("file")), None)
                for image in images:
                    image.setdefault("public", image is main)
            stamp = now()
            conn.execute(
                "INSERT INTO products (id, name, description, category, quantity, price, cost, folder, model, "
                "created_at, updated_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (p["id"], p["name"].strip(), p.get("description") or "", p.get("category") or "",
                 int(p.get("quantity") or 0), float(p.get("price") or 0), p.get("cost"),
                 p.get("folder") or p["id"], p.get("model") or "",
                 p.get("created_at") or stamp, p.get("updated_at") or stamp))
            _insert_images(conn, p["id"], images)
    return len(products)


# ---------------------------------------------------------------- maintenance

def _folder_files(keys):
    """Storage keys -> {folder: [file names]} for photo files directly in a folder."""
    folders = {}
    for key in keys:
        parts = key.split("/")
        if len(parts) == 3 and Path(parts[2]).suffix.lower() in IMAGE_SUFFIXES:
            folders.setdefault(parts[1], []).append(parts[2])
    return {folder: sorted(files, key=str.lower) for folder, files in folders.items()}


def reindex(embed, model_id, progress=None):
    """Re-embed every stored photo; import new folders found in storage under
    PRODUCTS/ (folder name = product name).

    The slow embedding step runs outside any transaction, so scans and edits
    keep working. Results are applied in one short transaction, by image id,
    so changes made meanwhile are not lost."""
    summary = {"reembedded": 0, "missing_files": [], "imported": [],
               "failed": [], "legacy_without_photo": []}

    # 1. Snapshot what to embed
    with db.read() as conn:
        products = _products(conn)
    jobs = []  # (image_id, key, label)
    for product in products:
        for image in product["images"]:
            if not image.get("file"):
                summary["legacy_without_photo"].append(product["name"])
            else:
                jobs.append((image["id"], photo_key(product["folder"], image["file"]),
                             f"{product['folder']}/{image['file']}"))
    known_folders = {p["folder"].lower() for p in products}
    snapshot_ids = [p["id"] for p in products]
    new_folders = [(folder, files) for folder, files in sorted(_folder_files(media.list_keys(PRODUCTS_PREFIX)).items())
                   if folder.lower() not in known_folders]
    total = len(jobs) + sum(len(files) for _, files in new_folders)
    done = 0

    def tick():
        nonlocal done
        done += 1
        if progress:
            progress(done, total)

    # 2. Embed
    results, missing = {}, []
    for image_id, key, label in jobs:
        try:
            results[image_id] = _vector(embed(media.get(key)))
        except media.Missing:
            missing.append(image_id)
            summary["missing_files"].append(label)
        except Exception as error:
            summary["failed"].append({"file": label, "error": str(error)})
        tick()

    imported = []
    for folder, files in new_folders:
        images = []
        for file_name in files:
            try:
                images.append({"id": str(uuid.uuid4()), "file": file_name, "source": "catalog",
                               "public": not images, "created_at": now(),
                               "embedding": _vector(embed(media.get(photo_key(folder, file_name))))})
            except Exception as error:
                summary["failed"].append({"file": f"{folder}/{file_name}", "error": str(error)})
            tick()
        if images:
            imported.append((folder, images))

    # 3. Apply, against the latest data
    with db.connect() as conn:
        with conn.cursor() as cur:
            cur.executemany("UPDATE product_images SET embedding = %s WHERE id = %s",
                            [(vector, image_id) for image_id, vector in results.items()])
        summary["reembedded"] = len(results)
        if missing:
            conn.execute("DELETE FROM product_images WHERE id = ANY(%s)", (missing,))
        conn.execute("UPDATE products SET model = %s WHERE id = ANY(%s)", (model_id, snapshot_ids))

        for folder, images in imported:
            used = conn.execute("SELECT 1 FROM products WHERE lower(folder) = lower(%s)", (folder,)).fetchone()
            if used:
                continue
            if conn.execute("SELECT 1 FROM products WHERE lower(btrim(name)) = lower(%s)", (folder,)).fetchone():
                summary["failed"].append({"file": folder, "error": "name already used"})
                continue
            product_id, stamp = str(uuid.uuid4()), now()
            conn.execute(
                "INSERT INTO products (id, name, folder, model, created_at, updated_at) "
                "VALUES (%s, %s, %s, %s, %s, %s)", (product_id, folder, folder, model_id, stamp, stamp))
            _insert_images(conn, product_id, images)
            summary["reembedded"] += len(images)
            summary["imported"].append(folder)
    return summary


def stale_products(model_id):
    with db.read() as conn:
        rows = conn.execute("SELECT name FROM products WHERE model IS DISTINCT FROM %s ORDER BY seq",
                            (model_id,)).fetchall()
    return [r["name"] for r in rows]


def product_count():
    with db.read() as conn:
        return conn.execute("SELECT count(*) AS n FROM products").fetchone()["n"]


# ---------------------------------------------------------------- search

_SEARCH = """
SELECT best.product_id, best.image_id, best.score FROM (
    SELECT DISTINCT ON (product_id) product_id, id AS image_id, -(embedding <#> %(q)s) AS score
    FROM product_images
    WHERE vector_dims(embedding) = %(dims)s
    ORDER BY product_id, embedding <#> %(q)s, position
) best
JOIN products p ON p.id = best.product_id
ORDER BY best.score DESC, p.seq          -- equal scores: the older product first
LIMIT %(k)s
"""


def search_inventory(query_embedding, top_k=3):
    """The top_k products whose best photo is closest to the query (cosine
    similarity: the embeddings are normalised, so the dot product)."""
    query = _vector(query_embedding)
    with db.read() as conn:
        best = conn.execute(_SEARCH, {"q": query, "dims": int(query.shape[0]), "k": top_k}).fetchall()
        if not best:
            if conn.execute("SELECT EXISTS (SELECT 1 FROM product_images) AS any").fetchone()["any"]:
                raise Conflict("Stored embeddings were created with a different model. "
                               "Run POST /admin/reindex to rebuild the inventory.")
            return []
        products = {p["id"]: p for p in _products(conn, "WHERE p.id = ANY(%s)",
                                                  ([r["product_id"] for r in best],))}
    matches = []
    for row in best:
        product = products.get(row["product_id"])
        if product is None:
            continue  # deleted between the two queries
        image = next((i for i in product["images"] if i["id"] == row["image_id"]), None)
        matches.append({
            "product_id": product["id"],
            "name": product["name"],
            "quantity": product["quantity"],
            "price": product["price"],
            "similarity": round(float(row["score"]), 4),
            "thumbnail_url": thumbnail_url(product),
            "matched_image": public_image(product, image) if image else None,
        })
    return matches


def classify_matches(matches):
    """Turn ranked matches into a decision: matched / ambiguous / unknown."""
    if not matches or matches[0]["similarity"] < MATCH_THRESHOLD:
        return "unknown", None
    if len(matches) > 1 and matches[0]["similarity"] - matches[1]["similarity"] < AMBIGUITY_MARGIN:
        return "ambiguous", matches[0]
    return "matched", matches[0]
