"""Purchase prices, profit, sales reports, product sales and customers, checked
against numbers worked out by hand. Fast: AI stubbed, data in a temp folder.
Run:  python test_reports.py"""
import json
import sys
import tempfile
import types
from datetime import datetime, timedelta, timezone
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


def product(pid, name, price, cost, category=""):
    return {"id": pid, "name": name, "description": "", "category": category, "quantity": 10, "price": price,
            "cost": cost, "folder": pid, "model": "stub", "images": [],
            "created_at": inventory.now(), "updated_at": inventory.now()}


inventory._save([product("car", "Car", 1000, 600, "Vehicles"), product("doll", "Doll", 500, None),
                 product("ball", "Ball", 200, 120, "Sports")])

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402

owner = TestClient(main.app)
visitor = TestClient(main.app)
auth.from_shop_network = lambda request: True
assert owner.post("/auth/setup", json={"password": "test-password-123"}).status_code == 200


def check(condition, label):
    print(("PASS " if condition else "FAIL ") + label)
    if not condition:
        raise SystemExit(1)


def order(items, payment, customer=None, discount=None):
    body = {"items": [{"product_id": p, "quantity": q} for p, q in items], "payment": payment}
    if customer:
        body["customer"] = customer
    if discount:
        body["discount"] = discount
    r = owner.post("/orders", json=body)
    assert r.status_code == 201, r.text
    return r.json()


# --- purchase price on products
check(owner.get("/products/car").json()["cost"] == 600, "owner sees purchase price")
check(all("cost" not in p for p in visitor.get("/public/products").json()), "customers never see purchase prices")
check(owner.patch("/products/doll", json={"cost": None}).json()["cost"] is None, "purchase price can be cleared")
check(owner.patch("/products/car", json={"price": 1000}).json()["cost"] == 600, "editing price keeps purchase price")

# A: Ravi, 2 Car + 1 Ball, 10% off, cash -> total 1980, cost 1320, profit 660
a = order([("car", 2), ("ball", 1)], {"status": "paid", "method": "cash"},
          {"name": "Ravi", "phone": "98765 43210"}, {"type": "percent", "value": 10})
check(a["total"] == 1980 and a["cost"] == 1320 and a["profit"] == 660, "order profit after discount: 1980 - 1320 = 660")
check(a["items"][0]["unit_cost"] == 600 and not a["profit_estimated"], "purchase price recorded on the sale")
# Ball comes back, restocked: refund 200 x 1980/2200 = 180, cost 120 back -> profit 600
a = owner.post(f"/orders/{a['id']}/returns", json={"items": [{"product_id": "ball", "quantity": 1}],
                                                   "restock": True}).json()
check(a["returned_amount"] == 180 and a["cost"] == 1200 and a["profit"] == 600, "restocked return: profit 1800 - 1200 = 600")

# B: Ravi again (same phone, new name), Doll without purchase price, unpaid
b = order([("doll", 1)], {"status": "unpaid"}, {"name": "Ravi K", "phone": "+91 9876543210"})
check(b["profit"] is None and b["cost_missing"] == ["Doll"], "no purchase price -> profit unknown, item named")
# C: walk-in, 1 Car, UPI -> profit 400
c = order([("car", 1)], {"status": "paid", "method": "upi"})
check(c["profit"] == 400, "walk-in order profit 400")
# D: cancelled -> no profit, not counted
d = order([("ball", 2)], {"status": "paid", "method": "cash"})
d = owner.post(f"/orders/{d['id']}/cancel").json()
check(d["profit"] is None, "cancelled order has no profit")
# E: card, 1 Car, comes back damaged (not restocked), full refund -> profit -600
e = order([("car", 1)], {"status": "paid", "method": "card"})
e = owner.post(f"/orders/{e['id']}/returns", json={"items": [{"product_id": "car", "quantity": 1}],
                                                   "restock": False}).json()
check(e["profit"] == -600, "damaged return: refund 1000 and the car is lost -> -600")

# purchase price goes up later: past profit must not change
owner.patch("/products/car", json={"cost": 700})
check(owner.get(f"/orders/{a['id']}").json()["profit"] == 600, "later purchase-price change doesn't rewrite past profit")
# an order from before purchase prices existed uses today's price, marked estimated
db = json.loads(orders.ORDERS_FILE.read_text())
for o in db["orders"]:
    if o["id"] == c["id"]:
        for item in o["items"]:
            item.pop("unit_cost", None)
orders.ORDERS_FILE.write_text(json.dumps(db))
old = owner.get(f"/orders/{c['id']}").json()
check(old["profit"] == 300 and old["profit_estimated"] and old["items"][0]["cost_estimated"],
      "old order without recorded cost: today's purchase price, marked estimated (1000 - 700)")

# --- sales report for today
now = datetime.now(timezone.utc)
r = owner.get("/stats/sales", params={"from": (now - timedelta(hours=12)).isoformat(),
                                      "to": (now + timedelta(hours=12)).isoformat(), "tz_offset": 330}).json()
t = r["totals"]
# gross 1980+500+1000+1000 = 4480; refunds 180+1000 = 1180; net 3300
# cost: A 1320 + C 700 (estimated, today's) + E 600 - Ball back 120 = 2500; profit 800
check(t["gross_sales"] == 4480 and t["refunds"] == 1180 and t["net_sales"] == 3300, "report: net sales 4480 - 1180 = 3300")
check(t["cost"] == 2500 and t["profit"] == 800, "report: profit 3300 - 2500 = 800")
check(t["orders"] == 4 and t["cancelled"] == 1 and t["items_sold"] == 6 and t["items_returned"] == 2,
      "report: 4 orders (1 cancelled not counted), 6 sold, 2 returned")
check(t["unpaid_orders"] == 1 and t["unpaid_amount"] == 500 and t["avg_order"] == 1120, "report: unpaid 500, average order 1120")
check(not r["profit_complete"] and r["missing_cost"] == [{"product_id": "doll", "name": "Doll", "units": 1, "revenue": 500}],
      "report flags products sold without a purchase price")
check(r["profit_estimated"], "report says some costs are estimates")
pay = {p["method"]: p["amount"] for p in r["payments"]}
check(pay == {"cash": 1980, "upi": 1000, "card": 1000, "unpaid": 500}, f"payments split {pay}")
car = next(p for p in r["products"] if p["name"] == "Car")
# Car: kept 2+1+1-1 = 3; revenue 1800 + 1000 + 1000 - 1000 = 2800;
# cost 1200 (A) + 700 (C, today's estimate) + 600 (E, damaged: not given back) = 2500
check(car["units"] == 3 and car["revenue"] == 2800 and car["profit"] == 300,
      "top products: Car 3 kept, revenue 2800, profit 2800 - 2500 = 300")
check(all(p["name"] != "Ball" for p in r["products"]), "products that netted to nothing are left out")
check(any(c["name"] == "Sports" for c in r["categories"]) is False and r["categories"][0]["name"] == "Vehicles",
      "sales by category")
check(len(r["days"]) in (1, 2) and round(sum(d["net_sales"] for d in r["days"]), 2) == 3300,
      "daily totals add up to net sales")
check([n["name"] for n in r["not_selling"]] == ["Ball"], "in stock but not sold in the period: Ball")

# --- one product's sales history (Car): orders E, C, A newest first
s = owner.get("/products/car/sales").json()
check([x["number"] for x in s["sales"]] == [e["number"], c["number"], a["number"]], "product sales newest first")
check(s["units"] == 3 and s["revenue"] == 2800 and s["orders"] == 3 and s["profit"] == 300,
      "product totals: 3 units kept, 2800, profit 2800 - (1200 + 700 + 600) = 300")
check(s["sales"][0]["returned_quantity"] == 1 and s["sales"][0]["profit"] == -600, "damaged return shown on the sale")

# --- customers
people = owner.get("/customers").json()
check(len(people) == 1 and people[0]["name"] == "Ravi K" and people[0]["orders"] == 2,
      "same phone written two ways = one customer, newest name")
ravi = people[0]
check(ravi["spent"] == 2300 and ravi["amount_due"] == 500, "customer spent 1800 + 500, owes 500")
check(owner.get("/customers", params={"q": "98765"}).json()[0]["key"] == ravi["key"], "find customer by phone")
check(owner.get("/customers", params={"q": "nobody"}).json() == [], "no match -> empty")
detail = owner.get(f"/customers/{ravi['key']}").json()
check([o["number"] for o in detail["history"]] == [b["number"], a["number"]], "customer's orders, newest first")
check(detail["orders"] == 2 and detail["spent"] == 2300, "customer detail keeps the order count next to the history")
check({p["name"]: p["units"] for p in detail["products"]} == {"Car": 2, "Doll": 1}, "what they kept (returned Ball not listed)")
check(owner.get("/customers/pnobody").status_code == 404, "unknown customer -> 404")

# --- all owner-only
for path in ["/stats/sales", "/products/car/sales", "/customers", f"/customers/{ravi['key']}"]:
    check(visitor.get(path).status_code == 401, f"{path} needs the owner login")

print("ALL PASSED")
