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
    ("GET", "/public/products/page"), ("GET", "/public/products/{product_id}"), ("POST", "/public/search-by-photo"),
    ("GET", "/{path:path}"), ("GET", "/"),
}


def check(condition, label):
    print(("PASS " if condition else "FAIL ") + label)
    if not condition:
        raise SystemExit(1)


def fill(path):
    return (path.replace("{product_id}", "car").replace("{image_id}", "x").replace("{order_id}", "x")
            .replace("{scan_id}", "x").replace("{path:path}", "inventory"))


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
check(set(visitor.get("/public/shop").json()) == {"name", "address", "phone"}, "public shop: contact details only")
check(visitor.get("/public/products/nope").status_code == 404, "unknown product -> 404")

# --- 3. photo search: results are customer-safe, and limited per visitor
main.identify = lambda image_bytes: ("matched", {"product_id": "car"}, [{"product_id": "car"}], None, 1)
main.read_uploads = lambda files: [(b"x", ".jpg")]
photo = {"file": ("toy.jpg", b"fake", "image/jpeg")}
r = visitor.post("/public/search-by-photo", files=photo)
check(r.status_code == 200 and r.json()["matches"][0]["availability"] == "in_stock"
      and "quantity" not in r.json()["matches"][0], "photo search returns customer-safe matches")
for _ in range(main.PUBLIC_SEARCHES_PER_HOUR - 1):
    visitor.post("/public/search-by-photo", files=photo)
check(visitor.post("/public/search-by-photo", files=photo).status_code == 429, "photo search limited per visitor")
other = TestClient(main.app, headers={"cf-connecting-ip": "203.0.113.9"})
check(other.post("/public/search-by-photo", files=photo).status_code == 200,
      "limit is per visitor (another visitor still allowed)")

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
