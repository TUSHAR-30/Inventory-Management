"""Who may call what. Fast: the AI model is stubbed and all data goes to a
temporary folder, so your real products, orders and password are never touched.
Run:  python test_auth.py"""
import sys
import tempfile
import types
from pathlib import Path

from fastapi.routing import APIRoute

# --- stub the AI engine --------------------------------------------------------
stub = types.ModuleType("ai_engine")


class _FakeEngine:
    model_id = "stub"

    def embed_bytes(self, _):
        raise RuntimeError("not used")


stub.ToyAIEngine = _FakeEngine
sys.modules["ai_engine"] = stub

import auth  # noqa: E402
import inventory  # noqa: E402
import orders  # noqa: E402

tmp = Path(tempfile.mkdtemp())
inventory.DB_FILE = tmp / "products.json"
inventory.PRODUCTS_DIR = tmp / "PRODUCTS"
inventory.PRODUCTS_DIR.mkdir()
orders.ORDERS_FILE = tmp / "orders.json"
orders.SHOP_FILE = tmp / "shop.json"
import gallery  # noqa: E402
gallery.GALLERY_FILE = tmp / "gallery.json"
gallery.GALLERY_DIR = tmp / "GALLERY"
gallery.GALLERY_DIR.mkdir()
auth.DATA_FILE = tmp / "auth.json"
inventory._state.update(products=None, mtime=None)
inventory._save([{"id": "car", "name": "Car", "description": "red", "category": "Cars", "quantity": 7,
                  "price": 399, "folder": "Car", "model": "stub", "images": [],
                  "created_at": inventory.now(), "updated_at": inventory.now()},
                 {"id": "doll", "name": "Doll", "description": "", "category": "", "quantity": 1,
                  "price": 250, "folder": "Doll", "model": "stub", "images": [],
                  "created_at": inventory.now(), "updated_at": inventory.now()}])

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402

PUBLIC = {  # the complete list of what customers may call
    ("GET", "/auth/status"), ("POST", "/auth/setup"), ("POST", "/auth/login"), ("POST", "/auth/logout"),
    ("GET", "/public/shop"), ("GET", "/public/categories"), ("GET", "/public/products"),
    ("GET", "/public/products/page"), ("GET", "/public/products/{product_id}"), ("POST", "/public/search-by-boxes"), ("GET", "/public/gallery"),
    ("GET", "/{path:path}"), ("GET", "/"),
}


def check(condition, label):
    print(("PASS " if condition else "FAIL ") + label)
    if not condition:
        raise SystemExit(1)


def fill(path):
    return (path.replace("{product_id}", "car").replace("{image_id}", "x").replace("{order_id}", "x")
            .replace("{scan_id}", "x").replace("{photo_id}", "x").replace("{path:path}", "inventory"))


# --- 1. every endpoint: public only if on the list, otherwise login required
visitor = TestClient(main.app)
routes = [(m, r.path) for r in main.app.routes if isinstance(r, APIRoute) for m in r.methods if m != "HEAD"]
PUBLIC = {(m, p) for m, p in PUBLIC if (m, p) in routes}  # "/" exists only when the web app isn't built
marked_public = {(m, r.path) for r in main.app.routes if isinstance(r, APIRoute)
                 for m in r.methods if getattr(r.endpoint, "public", False)}
check(marked_public == PUBLIC, f"exactly the expected {len(PUBLIC)} endpoints are public "
      f"(unexpected: {sorted(marked_public - PUBLIC)}, missing: {sorted(PUBLIC - marked_public)})")
owner_only = [(m, p) for m, p in routes if (m, p) not in PUBLIC]
refused = [(m, p) for m, p in owner_only if visitor.request(m, fill(p), json={}).status_code == 401]
check(len(refused) == len(owner_only),
      f"all {len(owner_only)} owner endpoints refuse visitors (open: {sorted(set(owner_only) - set(refused))})")
check(visitor.get("/docs").status_code == 401 and visitor.get("/openapi.json").status_code == 401,
      "API docs hidden from visitors")

# --- 2. customer views contain no sensitive fields
products = visitor.get("/public/products").json()
check({p["id"]: p["availability"] for p in products} == {"car": "in_stock", "doll": "low"},
      "availability labels instead of counts")
check(all("quantity" not in p and "images" not in p and "created_at" not in p for p in products),
      "no stock counts or internal fields in the public list")
detail = visitor.get("/public/products/car").json()
check("quantity" not in detail and detail["price"] == 399 and detail["images"] == [], "public product detail is safe")
check([p["id"] for p in visitor.get("/public/products", params={"q": "red"}).json()] == ["car"], "public search works")
check(set(visitor.get("/public/shop").json()) == {"name", "address", "phone", "gallery_count"},
      "public shop: contact details (and how many shop photos) only")
check(visitor.get("/public/products/nope").status_code == 404, "unknown product -> 404")

# --- 3. customer "find by photo": they mark boxes; results are customer-safe,
#        nothing is kept, and it's limited per visitor (each box counts)
import json  # noqa: E402
import multi_scan  # noqa: E402

calls = []


def fake_match(ai, image_bytes, boxes, keep_scans=True, max_boxes=12):
    calls.append({"boxes": len(boxes), "keep_scans": keep_scans})
    car = {"product_id": "car", "name": "Car", "quantity": 7, "price": 399, "similarity": 0.9}
    doll = {"product_id": "doll", "name": "Doll", "quantity": 1, "price": 250, "similarity": 0.8}
    statuses = ["matched", "ambiguous", "unknown"]
    return {"items": [{"box": b, "status": statuses[i % 3], "best_match": car if i % 3 == 0 else None,
                       "matches": [car, doll], "scan_id": None, "looks_like_product": i != 3}
                      for i, b in enumerate(boxes)]}


multi_scan.match_boxes = fake_match
main.read_uploads = lambda files: [(b"x", ".jpg")]
photo = {"file": ("toys.jpg", b"fake", "image/jpeg")}
box = {"x": 0.1, "y": 0.1, "width": 0.3, "height": 0.3}


def find(client, n):
    return client.post("/public/search-by-boxes", data={"boxes": json.dumps([box] * n)}, files=photo)


r = find(visitor, 3)
items = r.json()["items"]
check(r.status_code == 200 and [i["status"] for i in items] == ["matched", "ambiguous", "unknown"],
      "one result per marked toy")
check(items[0]["matches"][0]["availability"] == "in_stock" and all("quantity" not in m for i in items for m in i["matches"]),
      "results are customer-safe: labels, never stock counts")
check(len(items[1]["matches"]) == 2 and items[2]["matches"] == [], "'not sure' shows the options; 'not found' shows none")
check(calls[-1] == {"boxes": 3, "keep_scans": False}, "customer photos and cut-outs are NOT saved")
r = find(visitor, 4)  # box 4 is an empty wall: it 'matched' a car, but isn't a toy
check(r.json()["items"][3] == {"box": box, "status": "unknown", "matches": []},
      "an empty patch marked by a customer -> 'not found', no random suggestions")
check(find(visitor, main.PUBLIC_MAX_BOXES + 1).status_code == 400, f"at most {main.PUBLIC_MAX_BOXES} toys per photo")
check(find(visitor, 0).status_code == 400, "no boxes -> refused")
check(visitor.post("/public/search-by-boxes", data={"boxes": "nonsense"}, files=photo).status_code == 400,
      "malformed boxes refused")
while sum(c["boxes"] for c in calls) + 5 <= main.PUBLIC_TOYS_PER_HOUR:  # use up the hour's allowance
    find(visitor, 5)
left = main.PUBLIC_TOYS_PER_HOUR - sum(c["boxes"] for c in calls)
r = find(visitor, left + 1)
check(r.status_code == 429 and (f"{left} more" in r.json()["detail"] or left == 0), f"hourly limit counts toys ({left} left)")
other = TestClient(main.app, headers={"cf-connecting-ip": "203.0.113.9"})
check(find(other, 2).status_code == 200, "limit is per visitor (another visitor still allowed)")
check(visitor.post("/public/search-by-photo", files=photo).status_code in (404, 405),
      "the old single-photo search is gone")

# --- 4. first-time password setup
check(visitor.get("/auth/status").json() == {"owner": False, "setup_needed": True}, "status before setup")
tunnel = TestClient(main.app, headers={"cf-connecting-ip": "203.0.113.5"})
check(tunnel.post("/auth/setup", json={"password": "attacker-pass-1"}).status_code == 403,
      "setup refused from the internet")
auth.from_shop_network = lambda request: True  # TestClient's address isn't a real one
check(visitor.post("/auth/setup", json={"password": "short"}).status_code == 400, "short password refused")
owner = TestClient(main.app)
check(owner.post("/auth/setup", json={"password": "shop-pass-123"}).status_code == 200, "owner sets password")
check(owner.get("/orders").status_code == 200 and owner.get("/products").json()[0]["quantity"] == 7,
      "owner sees orders and exact stock")
cookie = owner.cookies.get(auth.COOKIE)
check(bool(cookie) and "shop-pass-123" not in auth.DATA_FILE.read_text(), "session cookie set; password not stored")
check(owner.post("/auth/setup", json={"password": "another-pass-1"}).status_code == 409, "setup works only once")

# --- 5. login, wrong passwords, lockout
phone = TestClient(main.app)
check(phone.post("/auth/login", json={"password": "wrong-pass"}).status_code == 401, "wrong password refused")
for _ in range(auth.PER_CLIENT_FAILS - 1):
    phone.post("/auth/login", json={"password": "wrong-pass"})
check(phone.post("/auth/login", json={"password": "shop-pass-123"}).status_code == 429,
      f"locked after {auth.PER_CLIENT_FAILS} wrong tries (even the right password waits)")
auth._failures.clear()
check(phone.post("/auth/login", json={"password": "shop-pass-123"}).status_code == 200, "right password logs in")
check(phone.get("/orders").status_code == 200, "logged-in phone is owner")

# --- 6. change password logs out other phones; logout works
check(owner.post("/auth/password", json={"current": "nope", "new": "new-pass-456"}).status_code == 401,
      "change needs the current password")
check(owner.post("/auth/password", json={"current": "shop-pass-123", "new": "new-pass-456"}).status_code == 200,
      "password changed")
check(phone.get("/orders").status_code == 401, "other phones logged out after password change")
check(owner.get("/orders").status_code == 200, "this phone stays logged in")
owner.post("/auth/logout")
check(owner.get("/orders").status_code == 401 and owner.get("/auth/status").json()["owner"] is False, "logout")
check(TestClient(main.app, cookies={auth.COOKIE: cookie}).get("/orders").status_code == 401,
      "old session cookie no longer works")
check(owner.post("/auth/login", json={"password": "new-pass-456"}).status_code == 200, "new password works")

print("ALL PASSED")
