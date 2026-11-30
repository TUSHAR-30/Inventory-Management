"""Product storage (data/products.json + image files) and similarity search."""
import io
import json
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import numpy as np
from PIL import Image, ImageOps


BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DB_FILE = DATA_DIR / "products.json"
PRODUCTS_DIR = BASE_DIR / "public" / "PRODUCTS"
MEDIA_URL = "/media"

DATA_DIR.mkdir(parents=True, exist_ok=True)
PRODUCTS_DIR.mkdir(parents=True, exist_ok=True)

# Decision thresholds (cosine similarity), calibrated on public/PRODUCTS for
# ViT-L-14 + TTA embeddings. Re-check with `python reindex.py --eval`.
MATCH_THRESHOLD = 0.75      # below this best score -> "unknown"
AMBIGUITY_MARGIN = 0.02     # top-2 products closer than this -> "ambiguous"

IMAGE_FORMATS = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp"}

_lock = threading.RLock()
_state = {"mtime": None, "products": None, "matrix": None, "owners": None}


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


def _folder_path(product):
    path = (PRODUCTS_DIR / product["folder"]).resolve()
    if PRODUCTS_DIR not in path.parents:
        raise BadRequest("Invalid product folder")
    return path


def _media_url(product, image):
    if not image.get("file"):
        return None  # legacy embedding whose photo was never saved
    return f"{MEDIA_URL}/{quote(product['folder'])}/{quote(image['file'])}"


def _image_files(folder):
    return sorted(
        (f for f in folder.iterdir() if f.is_file() and f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}),
        key=lambda f: f.name.lower(),
    ) if folder.is_dir() else []


def _as_list(embedding):
    if hasattr(embedding, "detach"):
        embedding = embedding.detach().cpu()
    if hasattr(embedding, "tolist"):
        embedding = embedding.tolist()
    return embedding


# ---------------------------------------------------------------- storage

def _load():
    """Return the product list, reloading only if the file changed on disk."""
    mtime = DB_FILE.stat().st_mtime if DB_FILE.exists() else None
    if _state["products"] is None or _state["mtime"] != mtime:
        products = json.loads(DB_FILE.read_text()) if DB_FILE.exists() else []
        _state.update(mtime=mtime, products=products, matrix=None, owners=None)
    return _state["products"]


def _save(products):
    temp_file = DB_FILE.with_suffix(".json.tmp")
    temp_file.write_text(json.dumps(products))
    temp_file.replace(DB_FILE)
    _state.update(mtime=DB_FILE.stat().st_mtime, products=products, matrix=None, owners=None)


def _find(products, product_id):
    product = next((p for p in products if p["id"] == product_id), None)
    if product is None:
        raise NotFound("Product not found")
    return product


def _check_unique_name(products, name, exclude_id=None):
    key = name.strip().lower()
    if any(p["name"].strip().lower() == key and p["id"] != exclude_id for p in products):
        raise Conflict(f"A product named '{name.strip()}' already exists")


def clean_category(products, category):
    """Tidy spacing and reuse the existing spelling of a category, so
    "soft toys" and "Soft Toys" don't become two categories."""
    category = " ".join((category or "").split())[:60]
    if not category:
        return ""
    key = category.lower()
    existing = next((p.get("category") for p in products
                     if (p.get("category") or "").lower() == key), None)
    return existing or category


def _matches(product, words):
    text = " ".join((product["name"], product.get("description", ""),
                     product.get("category", ""))).lower()
    return all(word in text for word in words)


def _write_images(product, images, source, show_first=False):
    """images: list of (bytes, ext, embedding). Writes files, appends records.
    New photos are hidden from customers (often dull training shots), except
    the first photo of a new product when `show_first`."""
    folder = _folder_path(product)
    folder.mkdir(parents=True, exist_ok=True)
    added = []
    for n, (image_bytes, ext, embedding) in enumerate(images):
        image_id = str(uuid.uuid4())
        file_name = f"{image_id}{ext}"
        (folder / file_name).write_bytes(image_bytes)
        record = {
            "id": image_id,
            "file": file_name,
            "source": source,
            "public": bool(show_first and n == 0),  # shown to customers?
            "created_at": now(),
            "embedding": _as_list(embedding),
        }
        product["images"].append(record)
        added.append(record)
    product["updated_at"] = now()
    return added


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


def thumbnails():
    """product_id -> first photo URL (or None), for showing photos on orders."""
    with _lock:
        return {p["id"]: thumbnail_url(p) for p in _load()}


def product_index():
    """product_id -> what orders and reports need to know about a product today."""
    with _lock:
        return {p["id"]: {"name": p["name"], "thumbnail_url": thumbnail_url(p), "cost": p.get("cost"),
                          "category": p.get("category", ""), "quantity": p["quantity"], "price": p["price"]}
                for p in _load()}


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
    with _lock:
        products = _load()
        if category is not None:
            key = category.strip().lower()
            products = [p for p in products if (p.get("category") or "").lower() == key]
        words = (query or "").lower().split()
        if words:
            products = [p for p in products if _matches(p, words)]
        return [public_product(p) for p in products]


def list_categories():
    """[{name, count}] sorted by name; uncategorised products are not listed."""
    with _lock:
        counts = {}
        for product in _load():
            name = product.get("category") or ""
            if name:
                counts[name] = counts.get(name, 0) + 1
        return [{"name": n, "count": c} for n, c in sorted(counts.items(), key=lambda x: x[0].lower())]


def get_product(product_id):
    with _lock:
        return public_product(_find(_load(), product_id), with_images=True)


def create_product(name, quantity, price, description, images, model_id, category="", cost=None):
    name = name.strip()
    if not name:
        raise BadRequest("Name is required")
    if not images:
        raise BadRequest("At least one image is required")

    with _lock:
        products = _load()
        _check_unique_name(products, name)
        product_id = str(uuid.uuid4())
        product = {
            "id": product_id,
            "name": name,
            "description": description.strip(),
            "category": clean_category(products, category),
            "quantity": quantity,
            "price": price,
            "cost": cost,
            "folder": product_id,
            "model": model_id,
            "created_at": now(),
            "updated_at": now(),
            "images": [],
        }
        _write_images(product, images, "upload", show_first=True)
        products.append(product)
        _save(products)
        return public_product(product, with_images=True)


def update_product(product_id, fields):
    with _lock:
        products = _load()
        product = _find(products, product_id)
        if "name" in fields:
            fields["name"] = fields["name"].strip()
            if not fields["name"]:
                raise BadRequest("Name cannot be empty")
            _check_unique_name(products, fields["name"], exclude_id=product_id)
        if "description" in fields:
            fields["description"] = fields["description"].strip()
        if "category" in fields:
            fields["category"] = clean_category(
                [p for p in products if p["id"] != product_id], fields["category"])
        product.update(fields)
        product["updated_at"] = now()
        _save(products)
        return public_product(product, with_images=True)


def delete_product(product_id):
    with _lock:
        products = _load()
        product = _find(products, product_id)
        folder = _folder_path(product)
        products.remove(product)
        _save(products)
        if folder.exists():
            shutil.rmtree(folder)


def add_images(product_id, images, source="upload"):
    with _lock:
        products = _load()
        product = _find(products, product_id)
        added = _write_images(product, images, source)
        _save(products)
        return product, [public_image(product, i) for i in added]


def list_images(product_id):
    with _lock:
        product = _find(_load(), product_id)
        return [public_image(product, i) for i in product["images"]]


def delete_image(product_id, image_id):
    with _lock:
        products = _load()
        product = _find(products, product_id)
        image = next((i for i in product["images"] if i["id"] == image_id), None)
        if image is None:
            raise NotFound("Image not found")
        if len(product["images"]) == 1:
            raise BadRequest("Cannot delete the last reference image; delete the product instead")
        product["images"].remove(image)
        product["updated_at"] = now()
        _save(products)
        if image.get("file"):
            (_folder_path(product) / image["file"]).unlink(missing_ok=True)


def read_image(product_id, image_id):
    """(bytes, file name) of a product photo, for editing."""
    with _lock:
        product = _find(_load(), product_id)
        image = next((i for i in product["images"] if i["id"] == image_id), None)
        if image is None:
            raise NotFound("Image not found")
        if not image.get("file"):
            raise BadRequest("This reference has no saved photo to edit")
        path = _folder_path(product) / image["file"]
        if not path.is_file():
            raise NotFound("The photo file is missing on disk")
        return path.read_bytes(), image["file"]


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
    with _lock:
        products = _load()
        product = _find(products, product_id)
        image = next((i for i in product["images"] if i["id"] == image_id), None)
        if image is None:
            raise NotFound("Image not found")
        if image.get("file") != expected_file:
            raise Conflict("This photo was changed meanwhile. Open it again and retry.")
        folder = _folder_path(product)
        new_file = f"{uuid.uuid4()}{ext}"
        (folder / new_file).write_bytes(image_bytes)
        image.update(file=new_file, embedding=_as_list(embedding), edited_at=now())
        product["updated_at"] = now()
        _save(products)
        (folder / expected_file).unlink(missing_ok=True)
        return public_product(product, with_images=True)


def set_image_public(product_id, image_id, public):
    """Show this photo to customers or hide it. The AI keeps using it either way."""
    with _lock:
        products = _load()
        product = _find(products, product_id)
        image = next((i for i in product["images"] if i["id"] == image_id), None)
        if image is None:
            raise NotFound("Image not found")
        if public and not image.get("file"):
            raise BadRequest("This reference has no saved photo to show")
        image["public"] = bool(public)
        product["updated_at"] = now()
        _save(products)
        return public_product(product, with_images=True)


def migrate_public_flags():
    """One-time: photos from before the "show to customers" switch get an
    explicit flag - only each product's main photo is shown; the others
    (often dull training shots) are hidden until the owner shows them."""
    with _lock:
        products = _load()
        pending = [p for p in products if any("public" not in i for i in p.get("images", []))]
        if not pending:
            return 0
        print(f"Setting customer photo visibility for {len(pending)} products; backup:", backup_db())
        for product in pending:
            main = next((i for i in product["images"] if i.get("file")), None)
            for image in product["images"]:
                if "public" not in image:
                    image["public"] = image is main
        _save(products)
        return len(pending)


def set_main_image(product_id, image_id):
    """The main photo is the product's first photo (used for its thumbnail
    everywhere and shown first to customers): move this one to the front."""
    with _lock:
        products = _load()
        product = _find(products, product_id)
        image = next((i for i in product["images"] if i["id"] == image_id), None)
        if image is None:
            raise NotFound("Image not found")
        if not image.get("file"):
            raise BadRequest("This reference has no saved photo, so it can't be the main photo")
        product["images"].remove(image)
        product["images"].insert(0, image)
        product["updated_at"] = now()
        _save(products)
        return public_product(product, with_images=True)


# ---------------------------------------------------------------- maintenance

def backup_db():
    if DB_FILE.exists():
        backup = DB_FILE.with_name(f"products.json.bak-{time.strftime('%Y%m%d-%H%M%S')}")  # next to the data file in use
        shutil.copy2(DB_FILE, backup)
        return backup
    return None


def migrate_if_needed(embed, model_id):
    """Convert the old `embeddings: [...]` format to per-image records."""
    with _lock:
        products = _load()
        old = [p for p in products if "images" not in p]
        if not old:
            return 0
        print(f"Migrating {len(old)} products to the per-image format; backup:", backup_db())
        for product in old:
            embeddings = product.pop("embeddings", [])
            product.setdefault("description", "")
            product.setdefault("folder", product["name"])
            product.setdefault("created_at", now())
            product["updated_at"] = now()
            files = _image_files(_folder_path(product))
            reuse = len(files) == len(embeddings) and product.get("model") == model_id
            product["model"] = model_id
            product["images"] = [
                {
                    "id": str(uuid.uuid4()),
                    "file": f.name,
                    "source": "catalog",
                    "created_at": now(),
                    "embedding": embeddings[i] if reuse else _as_list(embed(f.read_bytes())),
                }
                for i, f in enumerate(files)
            ]
            if not files and embeddings:
                # Added via the old /products/register, which never saved the
                # photo. Keep the embedding so the product stays recognisable.
                product["images"] = [
                    {"id": str(uuid.uuid4()), "file": None, "source": "legacy",
                     "created_at": now(), "embedding": e}
                    for e in embeddings
                ]
                if not reuse:
                    print(f"  WARNING {product['name']}: legacy embeddings from another model")
        _save(products)
        return len(old)


def reindex(embed, model_id, progress=None):
    """Re-embed every stored image; import new folders under public/PRODUCTS.

    The slow embedding step runs WITHOUT the lock, so scans and edits keep
    working during a reindex. Results are applied in one short locked step,
    by product/image id, so changes made meanwhile are not lost."""
    summary = {"reembedded": 0, "missing_files": [], "imported": [],
               "failed": [], "legacy_without_photo": []}

    # 1. Snapshot what to embed (short lock)
    with _lock:
        products = _load()
        jobs = []  # (product_id, image_id, path)
        for product in products:
            folder = _folder_path(product)
            for image in product["images"]:
                if not image.get("file"):
                    summary["legacy_without_photo"].append(product["name"])
                else:
                    jobs.append((product["id"], image["id"], folder / image["file"]))
        known_folders = {p["folder"].lower() for p in products}
        snapshot_ids = {p["id"] for p in products}

    new_folders = [
        (folder, _image_files(folder)) for folder in sorted(PRODUCTS_DIR.iterdir())
        if folder.is_dir() and folder.name.lower() not in known_folders
    ]
    new_folders = [(folder, files) for folder, files in new_folders if files]
    total = len(jobs) + sum(len(files) for _, files in new_folders)
    done = 0

    def tick():
        nonlocal done
        done += 1
        if progress:
            progress(done, total)

    # 2. Embed (no lock)
    results, missing = {}, set()
    for product_id, image_id, path in jobs:
        if not path.exists():
            missing.add(image_id)
            summary["missing_files"].append(f"{path.parent.name}/{path.name}")
        else:
            try:
                results[image_id] = _as_list(embed(path.read_bytes()))
            except Exception as error:
                summary["failed"].append({"file": f"{path.parent.name}/{path.name}", "error": str(error)})
        tick()

    imported = []
    for folder, files in new_folders:
        images = []
        for f in files:
            try:
                images.append({"id": str(uuid.uuid4()), "file": f.name, "source": "catalog", "public": not images,
                               "created_at": now(), "embedding": _as_list(embed(f.read_bytes()))})
            except Exception as error:
                summary["failed"].append({"file": f"{folder.name}/{f.name}", "error": str(error)})
            tick()
        if images:
            imported.append((folder, images))

    # 3. Apply (short lock), against the latest data
    with _lock:
        products = _load()
        for product in products:
            if product["id"] not in snapshot_ids:
                continue  # created during the reindex, already current
            kept = []
            for image in product["images"]:
                if image["id"] in missing:
                    continue
                if image["id"] in results:
                    image["embedding"] = results[image["id"]]
                    summary["reembedded"] += 1
                kept.append(image)
            product["images"] = kept
            product["model"] = model_id

        for folder, images in imported:
            if any(p["folder"].lower() == folder.name.lower() for p in products):
                continue
            if any(p["name"].lower() == folder.name.lower() for p in products):
                summary["failed"].append({"file": folder.name, "error": "name already used"})
                continue
            products.append({
                "id": str(uuid.uuid4()), "name": folder.name, "description": "", "category": "",
                "quantity": 0, "price": 0, "folder": folder.name, "model": model_id,
                "created_at": now(), "updated_at": now(), "images": images,
            })
            summary["reembedded"] += len(images)
            summary["imported"].append(folder.name)

        _save(products)
    return summary


def stale_products(model_id):
    with _lock:
        return [p["name"] for p in _load() if p.get("model") != model_id]


def product_count():
    with _lock:
        return len(_load())


# ---------------------------------------------------------------- search

def _index():
    if _state["matrix"] is None:
        products = _load()
        vectors, owners = [], []
        for idx, product in enumerate(products):
            for image in product.get("images", []):
                vectors.append(image["embedding"])
                owners.append(idx)
        _state["matrix"] = (np.asarray(vectors, dtype=np.float32)
                            if vectors else np.zeros((0, 0), np.float32))
        _state["owners"] = np.asarray(owners, dtype=np.int64)
    return _state["products"], _state["matrix"], _state["owners"]


def search_inventory(query_embedding, top_k=3):
    with _lock:
        _load()
        products, matrix, owners = _index()
        if matrix.size == 0:
            return []

        query = np.asarray(query_embedding, dtype=np.float32)
        if query.shape[0] != matrix.shape[1]:
            raise Conflict("Stored embeddings were created with a different model. "
                           "Run POST /admin/reindex to rebuild the inventory.")

        scores = matrix @ query
        best = np.full(len(products), -1.0, dtype=np.float32)
        np.maximum.at(best, owners, scores)

        order = np.argsort(-best)[:top_k]
        matches = []
        for i in order:
            if best[i] <= -1.0:
                continue
            # Which of this product's reference images gave the best score
            rows = np.flatnonzero(owners == i)
            image_pos = int(np.argmax(scores[rows]))
            image = products[i]["images"][image_pos]
            matches.append({
                "product_id": products[i]["id"],
                "name": products[i]["name"],
                "quantity": products[i]["quantity"],
                "price": products[i]["price"],
                "similarity": round(float(best[i]), 4),
                "thumbnail_url": public_product(products[i])["thumbnail_url"],
                "matched_image": public_image(products[i], image),
            })
        return matches


def classify_matches(matches):
    """Turn ranked matches into a decision: matched / ambiguous / unknown."""
    if not matches or matches[0]["similarity"] < MATCH_THRESHOLD:
        return "unknown", None
    if len(matches) > 1 and matches[0]["similarity"] - matches[1]["similarity"] < AMBIGUITY_MARGIN:
        return "ambiguous", matches[0]
    return "matched", matches[0]
