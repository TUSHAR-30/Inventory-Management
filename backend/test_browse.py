"""Paged product lists (owner Inventory + customer catalogue). Fast: the AI is
stubbed and all data goes to a temporary folder.   Run:  python test_browse.py"""
import json
import sys
import tempfile
import types
from pathlib import Path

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

# 50 products: TOY1..TOY50; price = 10 * n; Cars for even n; stock n % 5 (0 = sold out)
inventory._save([{
    "id": f"t{n}", "name": f"TOY{n}", "description": "", "category": "Cars" if n % 2 == 0 else "",
    "quantity": n % 5, "price": 10 * n, "folder": f"t{n}", "model": "stub", "images": [],
    "created_at": f"2026-11-{n % 28 + 1:02d}T00:00:00+00:00", "updated_at": inventory.now(),
} for n in range(1, 51)])

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402

visitor = TestClient(main.app)
owner = TestClient(main.app)
auth.from_shop_network = lambda request: True
assert owner.post("/auth/setup", json={"password": "test-password-123"}).status_code == 200


def check(condition, label):
    print(("PASS " if condition else "FAIL ") + label)
    if not condition:
        raise SystemExit(1)


def names(page):
    return [p["name"] for p in page["items"]]


# --- owner inventory pages
r = owner.get("/products/page").json()
check(r["total"] == 50 and r["pages"] == 3 and r["page_size"] == 24 and len(r["items"]) == 24,
      "50 products -> 3 pages of 24")
check(names(r)[:3] == ["TOY1", "TOY2", "TOY3"] and names(r)[-1] == "TOY24", "name order is numeric (TOY2 before TOY10)")
last = owner.get("/products/page", params={"page": 3}).json()
check(names(last) == ["TOY49", "TOY50"], "last page has the remaining 2")
check(owner.get("/products/page", params={"page": 99}).json()["page"] == 3, "page past the end -> last page")
seen = [n for page in (1, 2, 3) for n in names(owner.get("/products/page", params={"page": page}).json())]
check(len(seen) == 50 and len(set(seen)) == 50, "every product appears exactly once across pages")
check("quantity" in r["items"][0], "owner sees exact stock")

r = owner.get("/products/page", params={"category": "Cars"}).json()
check(r["total"] == 25 and r["searched"] == 50, "category filter: 25 of 50")
check({"name": "Cars", "count": 25} in r["categories"] and r["uncategorised"] == 25, "category counts")
check(owner.get("/products/page", params={"category": "__none__"}).json()["total"] == 25, "uncategorised filter")
check(owner.get("/products/page", params={"stock": "out"}).json()["total"] == 10, "out of stock: 10")
check(owner.get("/products/page", params={"stock": "low"}).json()["total"] == 20, "low stock (1-2): 20")
r = owner.get("/products/page", params={"min_price": 100, "max_price": 200}).json()
check(r["total"] == 11 and r["price_bounds"] == {"low": 10, "high": 500}, "price range 100-200: 11; bounds 10-500")
check(owner.get("/products/page", params={"min_price": 200, "max_price": 100}).json()["total"] == 11,
      "min above max is swapped")
check(names(owner.get("/products/page", params={"sort": "price-desc"}).json())[0] == "TOY50", "sort price high-low")
check(names(owner.get("/products/page", params={"sort": "stock"}).json())[0] == "TOY5", "sort stock lowest first")
r = owner.get("/products/page", params={"q": "TOY1", "page_size": 5}).json()
check(r["searched"] == 11 and r["pages"] == 3, "search + page size")
check(owner.get("/products/page", params={"page_size": 1000}).status_code == 422, "page size capped")
check(visitor.get("/products/page").status_code == 401, "owner inventory pages need login")

# --- customer catalogue pages
r = visitor.get("/public/products/page").json()
check(r["total"] == 50 and len(r["items"]) == 24, "customer catalogue is paged")
check(all("quantity" not in p for p in r["items"]) and r["items"][4]["availability"] == "sold_out",
      "customers get labels, never counts")
check(visitor.get("/public/products/page", params={"available": True}).json()["total"] == 40,
      "available only hides the 10 sold out")
check(visitor.get("/public/products/page", params={"sort": "stock"}).status_code == 422,
      "customers can't sort by stock (would reveal counts)")
r = visitor.get("/public/products/page", params={"category": "Cars", "sort": "price-asc", "page": 2}).json()
check(r["page"] == 2 and names(r) == ["TOY50"], "customer filters + sort + page together")

# --- main photo
def image(n, file=True):
    return {"id": f"img{n}", "file": f"img{n}.jpg" if file else None, "source": "upload", "public": file,
            "created_at": inventory.now(), "embedding": [0.0]}


db = json.loads(inventory.DB_FILE.read_text())
db[0]["images"] = [image(1), image(2), image(3), image(4, file=False)]
inventory.DB_FILE.write_text(json.dumps(db))
before = owner.get("/products/t1").json()
check(before["thumbnail_url"].endswith("/img1.jpg"), "main photo = first photo")
r = owner.post("/products/t1/images/img3/main")
after = r.json()
check(r.status_code == 200 and after["thumbnail_url"].endswith("/img3.jpg"), "set photo 3 as main -> it's the thumbnail")
check([i["id"] for i in after["images"]] == ["img3", "img1", "img2", "img4"], "main moves to the front, others keep their order")
check(visitor.get("/public/products/t1").json()["images"][0].endswith("/img3.jpg"), "customers see the main photo first")
check(owner.post("/products/t1/images/img4/main").status_code == 400, "a reference without a saved photo can't be main")
check(owner.post("/products/t1/images/nope/main").status_code == 404, "unknown photo -> 404")
check(visitor.post("/products/t1/images/img1/main").status_code == 401, "only the owner can change the main photo")

print("ALL PASSED")
