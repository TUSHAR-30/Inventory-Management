"""End-to-end API check with the real AI model, on a throwaway database schema
and a temporary photo folder (your inventory is never touched). Sample photos
come from backend/public/PRODUCTS.   Run:  python test_api.py"""
from pathlib import Path

from fastapi.testclient import TestClient

import main
import media
import testsupport

tmp = testsupport.use_temp_storage()
CATALOG = media.LOCAL_ROOT / "PRODUCTS"

c = TestClient(main.app)

# Owner login with a throwaway password file (the real one is never touched).
import auth  # noqa: E402
import tempfile as _tempfile  # noqa: E402
auth.from_shop_network = lambda request: True  # TestClient isn't on a real network
assert c.post("/auth/setup", json={"password": "test-password-123"}).status_code == 200


def check(condition, label):
    print(("PASS " if condition else "FAIL ") + label)
    if not condition:
        raise SystemExit(1)


def upload(path):
    return ("files", (path.name, path.read_bytes(), "image/jpeg"))


health = c.get("/health").json()
check(health["products_needing_reindex"] == 0, f"health {health}")

source = sorted((CATALOG / "PRODUCT7").iterdir())
photos = [p for p in source if p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}][:3]

# Create
r = c.post("/products", data={"name": "TEST toy", "quantity": "5", "price": "199", "description": "temp",
                              "category": " Zz  test cat "}, files=[upload(photos[0]), upload(photos[1])])
check(r.status_code == 201, f"create -> {r.status_code}")
product = r.json()
pid = product["id"]
check(product["image_count"] == 2 and "embedding" not in str(product), "create returns 2 images, no embeddings")

check(c.post("/products", data={"name": "test TOY"}, files=[upload(photos[0])]).status_code == 409,
      "duplicate name -> 409")
check(c.post("/products", data={"name": "bad"},
             files=[("files", ("x.jpg", b"not an image", "image/jpeg"))]).status_code == 400,
      "non-image -> 400")

# Read / update
check(c.get(f"/products/{pid}").json()["name"] == "TEST toy", "get product")
check(any(p["id"] == pid for p in c.get("/products", params={"q": "test"}).json()), "search ?q=")
check(c.get(f"/products/{pid}").json()["category"] == "Zz test cat", "category saved, spacing tidied")
check({"name": "Zz test cat", "count": 1} in c.get("/categories").json(), "GET /categories")
check([p["id"] for p in c.get("/products", params={"category": "zz TEST cat"}).json()] == [pid],
      "filter ?category=")
check([p["id"] for p in c.get("/products", params={"q": "test zz"}).json()] == [pid],
      "search matches every word across name + category")
check(c.patch(f"/products/{pid}", json={"category": ""}).json()["category"] == "", "clear category")
r = c.patch(f"/products/{pid}", json={"quantity": 9, "description": "updated"})
check(r.status_code == 200 and r.json()["quantity"] == 9, "patch quantity")
check(c.patch(f"/products/{pid}", json={"quantity": -1}).status_code == 422, "negative quantity -> 422")

images = c.get(f"/products/{pid}/images").json()
check(len(images) == 2, "list images")
check(c.get(images[0]["url"]).status_code == 200, f"media served at {images[0]['url']}")

# Recognize + confirm
r = c.post("/recognize", files={"file": (photos[2].name, photos[2].read_bytes(), "image/jpeg")}).json()
print("   recognize:", r["status"], [(m["name"], m["similarity"]) for m in r["matches"]])
check(bool(r["scan_id"]), "recognize returns scan_id")
r2 = c.post(f"/scans/{r['scan_id']}/confirm", json={"product_id": pid})
check(r2.status_code == 201 and r2.json()["source"] == "scan", "confirm scan")
check(c.get(f"/products/{pid}").json()["image_count"] == 3, "image count 3 after confirm")
check(c.post(f"/scans/{r['scan_id']}/confirm", json={"product_id": pid}).status_code == 404,
      "confirm twice -> 404")
check(c.post("/scans/not-a-uuid/confirm", json={"product_id": pid}).status_code == 404, "bad scan id -> 404")

# Add / delete images
r = c.post(f"/products/{pid}/images", files=[upload(photos[2])])
check(r.status_code == 201 and len(r.json()) == 1, "add image")
for image in c.get(f"/products/{pid}/images").json()[:-1]:
    check(c.delete(f"/products/{pid}/images/{image['id']}").status_code == 200, "delete image")
last = c.get(f"/products/{pid}/images").json()[0]
check(c.delete(f"/products/{pid}/images/{last['id']}").status_code == 400, "delete last image -> 400")

# Delete product
folder = (tmp / "PRODUCTS") / pid
check(folder.exists(), "product folder exists")
check(c.delete(f"/products/{pid}").status_code == 200, "delete product")
check(not folder.exists() and c.get(f"/products/{pid}").status_code == 404, "product + folder gone")

print("ALL PASSED")
