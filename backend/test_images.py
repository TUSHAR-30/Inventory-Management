"""Rotating and cropping product photos. Fast: the AI is stubbed and all data
(including photo files) goes to a temporary folder.   Run:  python test_images.py"""
import io
import json
import sys
import tempfile
import types
from pathlib import Path

from PIL import Image

stub = types.ModuleType("ai_engine")
embedded = []


class _FakeEngine:
    model_id = "stub"

    def embed_bytes(self, data):
        embedded.append(data)
        with Image.open(io.BytesIO(data)) as im:
            return [float(im.width), float(im.height)]  # "embedding" = the size, so we can see it changed


stub.ToyAIEngine = _FakeEngine
sys.modules["ai_engine"] = stub

import auth  # noqa: E402
import inventory  # noqa: E402
import orders  # noqa: E402

tmp = Path(tempfile.mkdtemp())
inventory.DB_FILE = tmp / "products.json"
inventory.PRODUCTS_DIR = tmp / "PRODUCTS"
orders.ORDERS_FILE = tmp / "orders.json"
orders.SHOP_FILE = tmp / "shop.json"
auth.DATA_FILE = tmp / "auth.json"
folder = inventory.PRODUCTS_DIR / "toy"
folder.mkdir(parents=True)


def half_red_half_blue(fmt="JPEG", exif_orientation=None):
    im = Image.new("RGB", (400, 200), "blue")
    im.paste(Image.new("RGB", (200, 200), "red"), (0, 0))  # left half red
    out = io.BytesIO()
    kwargs = {}
    if exif_orientation:
        exif = Image.Exif()
        exif[0x0112] = exif_orientation
        kwargs["exif"] = exif.tobytes()
    im.save(out, fmt, **kwargs)
    return out.getvalue()


(folder / "a.jpg").write_bytes(half_red_half_blue())
(folder / "b.png").write_bytes(half_red_half_blue("PNG"))
(folder / "c.jpg").write_bytes(half_red_half_blue(exif_orientation=6))  # phone photo tagged "rotate 90"
inventory._save([{"id": "toy", "name": "Toy", "description": "", "category": "", "quantity": 1, "price": 100,
                  "folder": "toy", "model": "stub", "created_at": inventory.now(), "updated_at": inventory.now(),
                  "images": [{"id": i, "file": f, "source": "upload", "created_at": inventory.now(), "embedding": [0.0, 0.0]}
                             for i, f in [("a", "a.jpg"), ("b", "b.png"), ("c", "c.jpg"), ("old", None)]]}])
inventory._state.update(products=None, mtime=None)

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402

owner, visitor = TestClient(main.app), TestClient(main.app)
auth.from_shop_network = lambda request: True
assert owner.post("/auth/setup", json={"password": "test-password-123"}).status_code == 200


def check(condition, label):
    print(("PASS " if condition else "FAIL ") + label)
    if not condition:
        raise SystemExit(1)


def photo(product, image_id):
    image = next(i for i in product["images"] if i["id"] == image_id)
    return Image.open(io.BytesIO(owner.get(image["url"]).content)), image


def colour(im, x, y):
    r, g, b = im.convert("RGB").getpixel((x, y))[:3]
    return "red" if r > 150 and b < 100 else "blue" if b > 150 and r < 100 else f"{r},{g},{b}"


# --- rotate 90 clockwise: 400x200 -> 200x400, the red left half ends up on top
r = owner.post("/products/toy/images/a/edit", json={"rotate": 90})
check(r.status_code == 200, "rotate accepted")
product = r.json()
im, a = photo(product, "a")
check(im.size == (200, 400), f"rotated to 200x400 (got {im.size})")
check(colour(im, 100, 50) == "red" and colour(im, 100, 350) == "blue", "clockwise: red (left) is now on top")
check(product["images"][0]["id"] == "a" and product["thumbnail_url"] == a["url"], "same photo id and still the main photo")
check(not (folder / "a.jpg").exists() and a["url"].endswith(".jpg") and "a.jpg" not in a["url"],
      "new file name (no stale cached copy), old file removed")
check(json.loads(inventory.DB_FILE.read_text())[0]["images"][0]["embedding"] == [200.0, 400.0],
      "AI re-analysed the edited photo")

# --- crop the right half of the PNG: only blue left, stays PNG
before = len(embedded)
product = owner.post("/products/toy/images/b/edit",
                     json={"crop": {"x": 0.5, "y": 0, "width": 0.5, "height": 1}}).json()
im, b = photo(product, "b")
check(im.size == (200, 200) and im.format == "PNG" and b["url"].endswith(".png"), "cropped to the right half, still PNG")
check(colour(im, 10, 10) == "blue" and colour(im, 190, 190) == "blue", "only the blue half is left")
check(len(embedded) == before + 1, "re-analysed once")

# --- rotate + crop together: rotate 180 (red goes to the bottom), then keep the top half
product = owner.post("/products/toy/images/a/edit",
                     json={"rotate": 180, "crop": {"x": 0, "y": 0, "width": 1, "height": 0.5}}).json()
im, _ = photo(product, "a")
check(im.size == (200, 200) and colour(im, 100, 100) == "blue", "rotate then crop: crop uses the rotated photo")

# --- phone photo with an orientation tag: edits apply to what the browser shows
product = owner.post("/products/toy/images/c/edit", json={"crop": {"x": 0, "y": 0, "width": 1, "height": 0.5}}).json()
im, _ = photo(product, "c")
check(im.size == (200, 200), f"orientation tag applied first (shown as 200x400, top half 200x200; got {im.size})")

# --- refusals
check(owner.post("/products/toy/images/a/edit", json={}).status_code == 400, "nothing to change -> 400")
check(owner.post("/products/toy/images/a/edit",
                 json={"crop": {"x": 0, "y": 0, "width": 1, "height": 1}}).status_code == 400, "whole-photo crop -> nothing to change")
check(owner.post("/products/toy/images/a/edit", json={"rotate": 45}).status_code == 422, "only quarter turns")
check(owner.post("/products/toy/images/a/edit",
                 json={"crop": {"x": 0, "y": 0, "width": 0.01, "height": 0.01}}).status_code == 400, "tiny crop refused")
check(owner.post("/products/toy/images/old/edit", json={"rotate": 90}).status_code == 400, "reference without a photo file")
check(owner.post("/products/toy/images/nope/edit", json={"rotate": 90}).status_code == 404, "unknown photo -> 404")
check(visitor.post("/products/toy/images/a/edit", json={"rotate": 90}).status_code == 401, "only the owner can edit photos")

# --- which photos customers may see
# Startup gave the old photos explicit flags: only the main photo (a) is shown.
check([i["public"] for i in owner.get("/products/toy").json()["images"]] == [True, False, False, False],
      "existing photos: only the main one is shown to customers")
check(len(list(tmp.glob("products.json.bak-*"))) == 1, "a backup was made next to the data file (not in the real data folder)")
pub = visitor.get("/public/products/toy").json()
check(len(pub["images"]) == 1 and pub["thumbnail_url"] == pub["images"][0], "customers get only the shown photo")

product = owner.patch("/products/toy/images/b", json={"public": True}).json()
check(next(i for i in product["images"] if i["id"] == "b")["public"], "owner shows photo b")
check(len(visitor.get("/public/products/toy").json()["images"]) == 2, "customers now see 2 photos")
owner.patch("/products/toy/images/a", json={"public": False})
pub = visitor.get("/public/products/toy").json()
b_url = next(i["url"] for i in owner.get("/products/toy").json()["images"] if i["id"] == "b")
check(pub["thumbnail_url"] == b_url and pub["images"] == [b_url],
      "main photo hidden -> customers' picture is the first shown photo")
check(owner.get("/products/toy").json()["thumbnail_url"] != b_url, "the owner's thumbnail is still the main photo")
check(visitor.get("/public/products").json()[0]["thumbnail_url"] == b_url, "catalogue list uses the shown photo too")
owner.patch("/products/toy/images/b", json={"public": False})
pub = visitor.get("/public/products/toy").json()
check(pub["images"] == [] and pub["thumbnail_url"] is None, "nothing shown -> customers see no photo")
check(owner.patch("/products/toy/images/old", json={"public": True}).status_code == 400, "a reference without a file can't be shown")
check(visitor.patch("/products/toy/images/a", json={"public": True}).status_code == 401, "only the owner can change visibility")

owner.patch("/products/toy/images/c", json={"public": True})
product = owner.post("/products/toy/images/c/edit", json={"rotate": 90}).json()
check(next(i for i in product["images"] if i["id"] == "c")["public"], "editing a photo keeps its visibility")

# AI still uses every photo, shown or hidden
db = json.loads(inventory.DB_FILE.read_text())
check(all(i["embedding"] for i in db[0]["images"] if i["file"]), "hidden photos keep their AI data (recognition uses all)")

# new photos: a new product shows its first photo only; later photos start hidden
photos = [("files", (f"p{n}.jpg", half_red_half_blue(), "image/jpeg")) for n in range(2)]
r = owner.post("/products", data={"name": "New toy", "price": "50"}, files=photos)
check(r.status_code == 201 and [i["public"] for i in r.json()["images"]] == [True, False],
      "new product: first photo shown, the rest hidden")
new_id = r.json()["id"]
added = owner.post(f"/products/{new_id}/images", files=[photos[0]]).json()
check(added[0]["public"] is False, "photos added later start hidden (usually training shots)")

print("ALL PASSED")
