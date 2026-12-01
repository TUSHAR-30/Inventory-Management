"""Multi-item scan rules (find -> check -> recognise -> decide). Fast: the
finder and CLIP are replaced by stand-ins with hand-made "fingerprints";
all data goes to a temporary folder.   Run:  python test_multi.py"""
import io
import sys
import tempfile
import types
from pathlib import Path

import numpy as np
from PIL import Image

stub = types.ModuleType("ai_engine")


class _FakeEngine:
    model_id = "stub"

    def embed_bytes(self, _):
        return [0.0] * 8

    def load_image(self, data):
        return Image.open(io.BytesIO(data)).convert("RGB")


stub.ToyAIEngine = _FakeEngine
stub.MODEL_NAME = "stub"
stub.pad_to_square = lambda im: im
sys.modules["ai_engine"] = stub

import auth  # noqa: E402
import inventory  # noqa: E402
import orders  # noqa: E402
import scans  # noqa: E402

tmp = Path(tempfile.mkdtemp())
inventory.DB_FILE = tmp / "products.json"
inventory.PRODUCTS_DIR = tmp / "PRODUCTS"
orders.ORDERS_FILE = tmp / "orders.json"
orders.SHOP_FILE = tmp / "shop.json"
auth.DATA_FILE = tmp / "auth.json"
scans.SCANS_DIR = tmp / "scans"
scans.SCANS_DIR.mkdir()


def unit(i, dim=8):
    v = np.zeros(dim, dtype=np.float32)
    v[i] = 1
    return v


def mix(*vs):
    v = np.sum(vs, axis=0)
    return v / np.linalg.norm(v)


CAR, DOLL, BALL = unit(0), unit(1), unit(2)
for pid in ("car", "doll", "ball"):
    (inventory.PRODUCTS_DIR / pid).mkdir(parents=True)
inventory._save([{"id": pid, "name": pid.title(), "description": "", "category": "", "quantity": 5, "price": 100,
                  "folder": pid, "model": "stub", "created_at": inventory.now(), "updated_at": inventory.now(),
                  "images": [{"id": f"{pid}-1", "file": None, "source": "legacy", "public": False,
                              "created_at": inventory.now(), "embedding": vec.tolist()}]}
                 for pid, vec in (("car", CAR), ("doll", DOLL), ("ball", BALL))])
inventory._state.update(products=None, mtime=None)

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402
import multi_scan  # noqa: E402

owner, visitor = TestClient(main.app), TestClient(main.app)
auth.from_shop_network = lambda request: True
assert owner.post("/auth/setup", json={"password": "test-password-123"}).status_code == 200


def check(condition, label):
    print(("PASS " if condition else "FAIL ") + label)
    if not condition:
        raise SystemExit(1)


def scene(candidates):
    """candidates: [(box in pixels of a 1000x800 photo, fingerprint, P(product))]"""
    multi_scan.detect = lambda image: [(box, 0.5) for box, _, _ in candidates]
    multi_scan.embed_crops = lambda ai, crops: (np.stack([v for _, v, _ in candidates]) if candidates else [],
                                                [p for _, _, p in candidates])
    photo = io.BytesIO()
    Image.new("RGB", (1000, 800), "white").save(photo, "JPEG")
    r = owner.post("/recognize/multi", files={"file": ("counter.jpg", photo.getvalue(), "image/jpeg")})
    assert r.status_code == 200, r.text
    return r.json()


def names(result, background=None):
    return [i["best_match"]["name"] if i["best_match"] else None for i in result["items"]
            if background is None or i["background"] == background]


# --- the box around the whole group loses to the items inside it
r = scene([((0, 0, 1000, 800), mix(CAR, DOLL), 1.0),      # whole group: a mixture, matches neither well
           ((50, 100, 450, 700), CAR, 1.0), ((550, 100, 950, 700), DOLL, 1.0)])
check(names(r) == ["Car", "Doll"], f"group box ignored, both items found ({names(r)})")
check(r["width"] == 1000 and r["items"][0]["box"] == {"x": 0.05, "y": 0.125, "width": 0.4, "height": 0.75},
      "boxes returned as fractions of the photo")
check(all(i["status"] == "matched" and not i["background"] for i in r["items"]), "both matched, both foreground")

# --- a picture printed on a box loses to the whole box
r = scene([((100, 100, 700, 700), CAR, 1.0), ((200, 200, 400, 400), mix(CAR, CAR, BALL), 1.0)])
check(names(r) == ["Car"], "print inside a box is not a second item")

# --- two pieces of one product side by side are one item
r = scene([((100, 100, 600, 450), BALL, 1.0), ((100, 350, 600, 700), mix(BALL, BALL, BALL, CAR), 1.0)])
check(names(r) == ["Ball"] and r["items"][0]["box"]["height"] == 0.75, "two halves merged into one Ball")

# --- the same product twice, apart: two items (quantity 2 on screen)
r = scene([((50, 100, 450, 700), CAR, 1.0), ((550, 100, 950, 700), CAR, 1.0)])
check(names(r) == ["Car", "Car"], "two separate cars stay two")

# --- empty table / shelf patches are dropped
r = scene([((50, 100, 450, 700), CAR, 1.0), ((600, 50, 990, 750), DOLL, 0.1)])
check(names(r) == ["Car"] and r["dropped"] == 1, "an empty patch is dropped even if it 'looks like' a product")

# --- a small item far behind is background (not ticked by default)
r = scene([((50, 100, 600, 750), CAR, 1.0), ((800, 20, 900, 120), DOLL, 1.0)])
check(names(r, background=False) == ["Car"] and names(r, background=True) == ["Doll"],
      "small item behind the counter marked background")

# --- something we don't sell: still shown, as "unknown"
r = scene([((50, 100, 450, 700), CAR, 1.0), ((550, 100, 950, 700), unit(5), 1.0)])
check([i["status"] for i in r["items"]] == ["matched", "unknown"], "unknown item listed as unknown")

# --- nothing found
r = scene([])
check(r["items"] == [] and r["dropped"] == 0, "no items -> empty list")

# --- each item can teach the AI ("wrong product?" -> the right one)
r = scene([((50, 100, 450, 700), CAR, 1.0)])
scan_id = r["items"][0]["scan_id"]
c = owner.post(f"/scans/{scan_id}/confirm", json={"product_id": "doll"})
check(c.status_code == 201 and len(owner.get("/products/doll").json()["images"]) == 2,
      "a cut-out confirmed as Doll becomes a Doll reference photo")

# --- owner only
check(visitor.post("/recognize/multi", files={"file": ("x.jpg", b"x", "image/jpeg")}).status_code == 401,
      "multi-item scan needs the owner login")


# ================================================================ boxes marked by hand
import json  # noqa: E402

finder_used = []
multi_scan.detect = lambda image: finder_used.append(1) or []


def marked(boxes, fingerprints, product_p=None):
    """boxes as fractions; fingerprints = what each marked crop 'looks like'."""
    seen = []

    def embed(ai, crops):
        seen.extend(c.size for c in crops)
        return np.stack(fingerprints), product_p or [1.0] * len(fingerprints)
    multi_scan.embed_crops = embed
    photo = io.BytesIO()
    Image.new("RGB", (1000, 800), "white").save(photo, "JPEG")
    r = owner.post("/recognize/boxes", data={"boxes": json.dumps(boxes)},
                   files={"file": ("counter.jpg", photo.getvalue(), "image/jpeg")})
    return r, seen


r, sizes = marked([{"x": 0.6, "y": 0.1, "width": 0.3, "height": 0.5}, {"x": 0.05, "y": 0.1, "width": 0.4, "height": 0.75}],
                  [DOLL, CAR])
body = r.json()
check(r.status_code == 200 and names(body) == ["Doll", "Car"], "each marked box matched, in the order drawn")
check(finder_used == [], "the item finder is not used for marked boxes")
check(sizes == [(300, 400), (400, 600)], "exactly the marked areas are matched (no margin)")
check(all(abs(body["items"][1]["box"][k] - v) < 1e-6 for k, v in {"x": 0.05, "y": 0.1, "width": 0.4, "height": 0.75}.items()),
      "boxes come back where they were drawn")
check(not any(i["background"] for i in body["items"]) and body["dropped"] == 0,
      "nothing marked by hand is background or dropped")
r, _ = marked([{"x": 0.1, "y": 0.1, "width": 0.3, "height": 0.3}], [DOLL], product_p=[0.01])
check(names(r.json()) == ["Doll"], "the empty-table check is skipped: the owner chose the box")
check(r.json()["items"][0]["status"] == "matched", "owner's marked box keeps its match even if it looks empty")
r, _ = marked([{"x": 0.1, "y": 0.1, "width": 0.3, "height": 0.3}], [unit(6)])
check(r.json()["items"][0]["status"] == "unknown", "a marked item we don't sell is 'unknown'")
r, _ = marked([{"x": 1.2, "y": -0.5, "width": 0.5, "height": 1.0}], [CAR])
check(r.status_code == 400, "a box outside the photo is refused")
r, _ = marked([{"x": 0.1, "y": 0.1, "width": 0.01, "height": 0.01}], [CAR])
check(r.status_code == 400 and "too small" in r.json()["detail"], "a tiny box (stray tap) is refused")
r, _ = marked([], [])
check(r.status_code == 400, "no boxes -> refused")
r, _ = marked([{"x": 0.0, "y": 0.0, "width": 0.05, "height": 0.05}] * 13, [CAR] * 13)
check(r.status_code == 400 and "at most" in r.json()["detail"], "more than 12 boxes refused")
bad = owner.post("/recognize/boxes", data={"boxes": "not json"}, files={"file": ("c.jpg", b"x", "image/jpeg")})
check(bad.status_code == 400, "malformed boxes refused")
r, _ = marked([{"x": 0.05, "y": 0.1, "width": 0.4, "height": 0.75}], [CAR])
c = owner.post(f"/scans/{r.json()['items'][0]['scan_id']}/confirm", json={"product_id": "ball"})
check(c.status_code == 201, "a marked item can teach the AI too")
check(visitor.post("/recognize/boxes", data={"boxes": "[]"}, files={"file": ("x.jpg", b"x", "image/jpeg")}).status_code == 401,
      "marked-box matching needs the owner login")

print("ALL PASSED")

# --- customers: the same matching, but nothing is kept
before = set(scans.SCANS_DIR.iterdir())
multi_scan.embed_crops = lambda ai, crops: (np.stack([CAR] * len(crops)), [1.0] * len(crops))
photo = io.BytesIO()
Image.new("RGB", (1000, 800), "white").save(photo, "JPEG")
res = multi_scan.match_boxes(main.ai, photo.getvalue(), [{"x": 0.1, "y": 0.1, "width": 0.4, "height": 0.5}],
                             keep_scans=False, max_boxes=5)
check(res["items"][0]["best_match"]["name"] == "Car" and res["items"][0]["scan_id"] is None,
      "customer search: matched, no scan id")
check(set(scans.SCANS_DIR.iterdir()) == before, "customer search writes no files")
print("ALL PASSED (customer part)")
