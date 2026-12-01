"""Shop gallery: upload, sizes, rotation, captions, order, delete, who may do what.
Fast: the AI is stubbed and everything goes to a temporary folder.
Run:  python test_gallery.py"""
import io
import sys
import tempfile
import types
from pathlib import Path

from PIL import Image

stub = types.ModuleType("ai_engine")
stub.ToyAIEngine = type("Fake", (), {"model_id": "stub", "embed_bytes": lambda self, _: None})
sys.modules["ai_engine"] = stub

import auth  # noqa: E402
import gallery  # noqa: E402
import inventory  # noqa: E402
import orders  # noqa: E402

tmp = Path(tempfile.mkdtemp())
inventory.DB_FILE = tmp / "products.json"
inventory.PRODUCTS_DIR = tmp / "PRODUCTS"
inventory.PRODUCTS_DIR.mkdir()
orders.ORDERS_FILE = tmp / "orders.json"
orders.SHOP_FILE = tmp / "shop.json"
auth.DATA_FILE = tmp / "auth.json"
gallery.GALLERY_FILE = tmp / "gallery.json"
gallery.GALLERY_DIR = tmp / "GALLERY"
gallery.GALLERY_DIR.mkdir()
inventory._state.update(products=None, mtime=None)
inventory._save([])

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402

from fastapi.staticfiles import StaticFiles  # noqa: E402
for route in main.app.routes:  # serve the temporary folder, not the real one
    if getattr(route, "name", "") == "gallery-media":
        route.app = StaticFiles(directory=gallery.GALLERY_DIR)


def check(condition, label):
    print(("PASS " if condition else "FAIL ") + label)
    if not condition:
        raise SystemExit(1)


def jpeg(width, height, rotated=False):
    image = Image.new("RGB", (width, height), "orange")
    out = io.BytesIO()
    exif = Image.Exif()
    if rotated:
        exif[0x0112] = 6  # phone held upright: "turn 90° clockwise to view"
    image.save(out, "JPEG", exif=exif)
    return out.getvalue()


def png_transparent():
    out = io.BytesIO()
    Image.new("RGBA", (300, 200), (0, 0, 0, 0)).save(out, "PNG")
    return out.getvalue()


visitor = TestClient(main.app)
auth.from_shop_network = lambda request: True
owner = TestClient(main.app)
owner.post("/auth/setup", json={"password": "shop-pass-123"})

# --- who may do what
check(visitor.get("/public/gallery").json() == [] and visitor.get("/public/shop").json()["gallery_count"] == 0,
      "empty gallery to start")
files = [("files", ("a.jpg", jpeg(4000, 3000), "image/jpeg"))]
check(visitor.post("/gallery", files=files).status_code == 401, "visitors can't upload")

# --- upload: sizes and rotation
added = owner.post("/gallery", files=[
    ("files", ("wide.jpg", jpeg(4000, 3000), "image/jpeg")),
    ("files", ("upright.jpg", jpeg(4000, 3000, rotated=True), "image/jpeg")),
    ("files", ("clear.png", png_transparent(), "image/png")),
])
check(added.status_code == 201 and len(added.json()) == 3, "owner uploads 3 photos")
wide, upright, clear = added.json()
check((wide["width"], wide["height"]) == (2000, 1500), "big photo stored at 2000 px")
check((upright["width"], upright["height"]) == (1500, 2000), "phone rotation applied (upright photo stays upright)")
small = Image.open(gallery.GALLERY_DIR / f"{wide['id']}-small.jpg")
check(max(small.size) == 720, "small copy for the photo wall is 720 px")
pixel = Image.open(gallery.GALLERY_DIR / f"{clear['id']}.jpg").getpixel((5, 5))
check(min(pixel) > 240, "transparent PNG gets a white background")
served = visitor.get(wide["url"])
check(served.status_code == 200 and served.headers["content-type"] == "image/jpeg", "photos are served to customers")
check(visitor.get("/public/shop").json()["gallery_count"] == 3, "shop info tells how many photos")
check(owner.post("/gallery", files=[("files", ("x.jpg", b"not an image", "image/jpeg"))]).status_code == 400,
      "a file that isn't a photo is refused")

# --- captions, order, delete
r = owner.patch(f"/gallery/{upright['id']}", json={"caption": "  Our   toy\nsection  "})
check(r.status_code == 200 and r.json()[1]["caption"] == "Our toy section", "caption saved (spaces tidied)")
check(visitor.patch(f"/gallery/{upright['id']}", json={"caption": "hacked"}).status_code == 401, "visitors can't edit")
r = owner.put("/gallery/order", json={"ids": [clear["id"], wide["id"], upright["id"]]})
check([p["id"] for p in r.json()] == [clear["id"], wide["id"], upright["id"]], "reordered (first = cover)")
check(owner.put("/gallery/order", json={"ids": [wide["id"]]}).status_code == 400, "partial order refused")
check([p["id"] for p in visitor.get("/public/gallery").json()] == [clear["id"], wide["id"], upright["id"]],
      "customers see the new order")
r = owner.delete(f"/gallery/{clear['id']}")
check(r.status_code == 200 and len(r.json()) == 2 and not (gallery.GALLERY_DIR / f"{clear['id']}.jpg").exists()
      and not (gallery.GALLERY_DIR / f"{clear['id']}-small.jpg").exists(), "delete removes the photo and its files")
check(owner.delete("/gallery/nope").status_code == 404, "unknown photo -> 404")

# --- limit
gallery.MAX_PHOTOS = 3
r = owner.post("/gallery", files=[("files", (f"{i}.jpg", jpeg(100, 100), "image/jpeg")) for i in range(2)])
check(r.status_code == 400 and "1 more" in r.json()["detail"], "gallery size limit")

print("ALL PASSED")
