"""Order API checks. Runs in seconds: the AI model is stubbed out and all data
goes to a temporary folder, so your real products/orders are never touched.
Run:  python test_orders.py"""
import sys
import tempfile
import types
from pathlib import Path

# --- stub the AI engine (orders don't need it) -------------------------------
stub = types.ModuleType("ai_engine")


class _FakeEngine:
    model_id = "stub"

    def embed_bytes(self, _):
        raise RuntimeError("not used in this test")


stub.ToyAIEngine = _FakeEngine
sys.modules["ai_engine"] = stub

# --- point all data files at a temp folder -----------------------------------
import inventory  # noqa: E402
import orders  # noqa: E402

import testsupport  # noqa: E402
tmp = testsupport.use_temp_storage()


def product(name, quantity, price):
    return {"id": name.lower(), "name": name, "description": "", "quantity": quantity,
            "price": price, "folder": name, "model": "stub", "images": [],
            "created_at": inventory.now(), "updated_at": inventory.now()}


inventory.import_products([product("Car", 5, 399), product("Doll", 1, 250.5), product("Ball", 0, 99)])

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402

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


def stock(pid):
    return c.get(f"/products/{pid}").json()["quantity"]


# Create: stock drops, totals and discount maths
r = c.post("/orders", json={
    "items": [{"product_id": "car", "quantity": 2}, {"product_id": "doll", "quantity": 1},
              {"product_id": "car", "quantity": 1}],          # repeated product is merged
    "discount": {"type": "percent", "value": 10},
    "customer": {"name": " Asha ", "phone": "+91 98765 43210"},
    "payment": {"status": "paid", "method": "upi"},
})
check(r.status_code == 201, f"create order -> {r.status_code} {r.text[:200]}")
o = r.json()
check(o["number"] == 1001, "first order number is 1001")
check(len(o["items"]) == 2 and o["items"][0]["quantity"] == 3, "repeated product merged into one line")
check(o["subtotal"] == 1447.5, f"subtotal 3x399 + 250.5 = 1447.5 (got {o['subtotal']})")
check(o["discount_amount"] == 144.75 and o["total"] == 1302.75, f"10% discount -> total 1302.75 (got {o['total']})")
check(o["customer"]["name"] == "Asha" and o["payment"]["paid_at"], "customer trimmed, paid_at set")
check(stock("car") == 2 and stock("doll") == 0, "stock reduced (car 5->2, doll 1->0)")

# Validation
check(c.post("/orders", json={"items": []}).status_code == 422, "empty order -> 422")
check(c.post("/orders", json={"items": [{"product_id": "car", "quantity": 0}]}).status_code == 422, "quantity 0 -> 422")
check(c.post("/orders", json={"items": [{"product_id": "nope", "quantity": 1}]}).status_code == 404, "unknown product -> 404")
check(c.post("/orders", json={"items": [{"product_id": "car", "quantity": 1}],
                              "discount": {"type": "flat", "value": 1000}}).status_code == 400, "discount > subtotal -> 400")
check(c.post("/orders", json={"items": [{"product_id": "car", "quantity": 1}],
                              "customer": {"phone": "abc"}}).status_code == 400, "bad phone -> 400")

# Unpaid order, then mark paid
r = c.post("/orders", json={"items": [{"product_id": "car", "quantity": 1}], "discount": {"type": "flat", "value": 49}})
o2 = r.json()
check(r.status_code == 201 and o2["number"] == 1002 and o2["total"] == 350, "second order #1002, flat discount 399-49=350")
check(o2["payment"] == {"status": "unpaid", "method": None, "paid_at": None}, "default payment is unpaid")
r = c.patch(f"/orders/{o2['id']}", json={"payment": {"status": "paid", "method": "cash"}})
check(r.status_code == 200 and r.json()["payment"]["status"] == "paid", "mark paid")

# List / search / summary
check([x["number"] for x in c.get("/orders").json()] == [1002, 1001], "list newest first")
check([x["number"] for x in c.get("/orders", params={"q": "asha"}).json()] == [1001], "search by customer name")
check([x["number"] for x in c.get("/orders", params={"q": "#1002"}).json()] == [1002], "search by order number")
s = c.get("/orders/summary").json()
check(s["orders"] == 2 and s["revenue"] == 1652.75 and s["unpaid_orders"] == 0, f"summary {s}")
check(c.get("/orders", params={"from": "2999-01-01T00:00:00Z"}).json() == [], "date filter")

# Cancel restores stock, even after a price change; product deletion keeps the order
c.patch("/products/car", json={"price": 999})
r = c.post(f"/orders/{o['id']}/cancel")
check(r.status_code == 200 and r.json()["status"] == "cancelled", "cancel order")
check(stock("car") == 4 and stock("doll") == 1, "stock restored (car 1->4, doll 0->1)")
check(r.json()["items"][0]["unit_price"] == 399, "order keeps the price at time of sale")
check(c.post(f"/orders/{o['id']}/cancel").status_code == 409, "cancel twice -> 409")
check(c.patch(f"/orders/{o['id']}", json={"payment": {"status": "unpaid"}}).status_code == 409,
      "cancelled order payment locked -> 409")
s = c.get("/orders/summary").json()
check(s["orders"] == 1 and s["cancelled"] == 1 and s["revenue"] == 350, "summary excludes cancelled")

c.delete("/products/doll")
check(c.get(f"/orders/{o['id']}").json()["items"][1]["name"] == "Doll", "order survives product deletion")

# Shop details
check(c.get("/shop").json()["name"] == "ToyStock", "default shop name")
r = c.put("/shop", json={"name": "Happy Toys", "phone": "98765 43210"})
check(r.json()["name"] == "Happy Toys" and r.json()["footer"], "update shop details")
check(c.put("/shop", json={"name": " "}).status_code == 400, "empty shop name -> 400")

# Partial returns ---------------------------------------------------------------
c.patch("/products/car", json={"quantity": 10})          # car price is 999 now
c.patch("/products/ball", json={"quantity": 5})
r = c.post("/orders", json={"items": [{"product_id": "car", "quantity": 3}, {"product_id": "ball", "quantity": 2}],
                            "discount": {"type": "percent", "value": 10},
                            "payment": {"status": "paid", "method": "upi"}})
o3 = r.json()
check(o3["total"] == 2875.5 and o3["return_status"] == "none" and o3["net_total"] == 2875.5,
      f"order for returns: 3x999 + 2x99 - 10% = 2875.5 (got {o3['total']})")
check(stock("car") == 7 and stock("ball") == 3, "stock after sale (car 7, ball 3)")

r = c.post(f"/orders/{o3['id']}/returns", json={"items": [{"product_id": "car", "quantity": 1}]})
check(r.status_code == 201, f"return 1 car -> {r.status_code} {r.text[:150]}")
ret = r.json()["returns"][0]
check(ret["refund_amount"] == 899.1 and ret["refund_method"] == "upi" and ret["restocked"],
      f"refund shares the 10% discount: 999 x 0.9 = 899.1 via UPI (got {ret['refund_amount']})")
check(stock("car") == 8, "returned car back in stock (7 -> 8)")
check(r.json()["return_status"] == "partial" and r.json()["net_total"] == 1976.4, "net total 2875.5 - 899.1 = 1976.4")
check(r.json()["items"][0]["returned_quantity"] == 1, "item shows returned quantity")

r = c.post(f"/orders/{o3['id']}/returns", json={"items": [{"product_id": "ball", "quantity": 1}],
                                                 "restock": False, "reason": "damaged", "refund_method": "cash"})
check(r.status_code == 201 and r.json()["returns"][1]["refund_amount"] == 89.1, "return damaged ball, refund 89.1")
check(r.json()["returns"][1]["refund_method"] == "cash", "refund method can differ from payment method")
check(stock("ball") == 3, "damaged item NOT restocked")

r = c.post(f"/orders/{o3['id']}/returns", json={"items": [{"product_id": "car", "quantity": 3}]})
check(r.status_code == 409, f"return more than left -> 409 ({r.json()['detail']})")
check(c.post(f"/orders/{o3['id']}/returns", json={"items": [{"product_id": "doll", "quantity": 1}]}).status_code == 400,
      "product not in order -> 400")
check(c.post(f"/orders/{o3['id']}/returns", json={"items": []}).status_code == 422, "empty return -> 422")
check(c.post(f"/orders/{o3['id']}/cancel").status_code == 409, "cancel after a return -> 409")

r = c.post(f"/orders/{o3['id']}/returns", json={"items": [{"product_id": "car", "quantity": 2},
                                                           {"product_id": "ball", "quantity": 1}]})
o3r = r.json()
check(r.status_code == 201 and o3r["return_status"] == "full" and o3r["net_total"] == 0,
      f"returning the rest -> fully returned, net 0 (got {o3r['net_total']})")
check(o3r["returned_amount"] == o3["total"], "total refunded exactly equals the order total")
check(stock("car") == 10 and stock("ball") == 4, "stock back (car 10, ball 3+1)")
check(c.post(f"/orders/{o3['id']}/returns", json={"items": [{"product_id": "car", "quantity": 1}]}).status_code == 409,
      "nothing left to return -> 409")

# Unpaid order: a return just lowers what is owed
o4 = c.post("/orders", json={"items": [{"product_id": "ball", "quantity": 2}]}).json()
r = c.post(f"/orders/{o4['id']}/returns", json={"items": [{"product_id": "ball", "quantity": 1}]})
check(r.json()["returns"][0]["refund_method"] is None and r.json()["net_total"] == 99, "unpaid order: amount due 198 -> 99")
c.post(f"/orders/{o4['id']}/returns", json={"items": [{"product_id": "ball", "quantity": 1}]})

# Cancelled orders can't take returns
check(c.post(f"/orders/{o['id']}/returns", json={"items": [{"product_id": "car", "quantity": 1}]}).status_code == 409,
      "return on cancelled order -> 409")

s = c.get("/orders/summary").json()
check(s["returns"] == 5 and s["returns_amount"] == 2875.5 + 198, f"summary counts returns ({s['returns']}, {s['returns_amount']})")
check(s["gross_sales"] == 350 + 2875.5 + 198 and s["revenue"] == 350, f"net sales = gross - returns ({s})")
check(s["items_returned"] == 7 and s["unpaid_orders"] == 0, "items returned counted; fully returned unpaid order owes nothing")

# Returns count on the day they happen: pretend order #1003 was sold 2 days ago
from datetime import datetime, timedelta, timezone  # noqa: E402
sold_at = datetime.now(timezone.utc) - timedelta(days=2)
testsupport.edit_order(o3["id"], lambda order: order.update(created_at=sold_at.isoformat()))
iso = lambda d: d.isoformat()  # noqa: E731
now_ = datetime.now(timezone.utc)
today = c.get("/orders/summary", params={"from": iso(now_ - timedelta(hours=1)), "to": iso(now_ + timedelta(hours=1))}).json()
then = c.get("/orders/summary", params={"from": iso(sold_at - timedelta(hours=1)), "to": iso(sold_at + timedelta(hours=1))}).json()
check(then["gross_sales"] == 2875.5 and then["returns_amount"] == 0 and then["revenue"] == 2875.5,
      f"sale day keeps its full sale ({then['revenue']})")
check(today["gross_sales"] == 548 and today["returns_amount"] == 3073.5 and today["revenue"] == 548 - 3073.5,
      f"return day carries the refund, even for an older order ({today['revenue']})")

# Manual refund amount ------------------------------------------------------------
o5 = c.post("/orders", json={"items": [{"product_id": "car", "quantity": 2}],
                             "payment": {"status": "paid", "method": "cash"}}).json()   # 2 x 999 = 1998
url5 = f"/orders/{o5['id']}/returns"
car1 = [{"product_id": "car", "quantity": 1}]
check(c.post(url5, json={"items": car1, "refund_amount": 2000}).status_code == 400, "refund above order total -> 400")
check(c.post(url5, json={"items": car1, "refund_amount": -1}).status_code == 422, "negative refund -> 422")
r = c.post(url5, json={"items": car1, "refund_amount": 500, "reason": "box opened"})
ret = r.json()["returns"][0]
check(r.status_code == 201 and ret["refund_amount"] == 500 and ret["refund_manual"] and ret["suggested_refund"] == 999,
      "owner refunds 500 instead of suggested 999 (marked manual)")
check(r.json()["net_total"] == 1498, "net total uses the manual refund (1998 - 500)")
r = c.post(url5, json={"items": car1})
ret = r.json()["returns"][1]
check(ret["refund_amount"] == 999 and not ret["refund_manual"],
      "next return still suggests the item's own value (999), not the leftover from the manual refund")
check(r.json()["return_status"] == "full" and r.json()["net_total"] == 499, "fully returned, shop kept 499")
o6 = c.post("/orders", json={"items": car1, "payment": {"status": "paid", "method": "cash"}}).json()
r = c.post(f"/orders/{o6['id']}/returns", json={"items": car1, "refund_amount": 0, "restock": False})
check(r.status_code == 201 and r.json()["returns"][0]["refund_amount"] == 0, "zero refund allowed (e.g. customer damage)")
r = c.post(f"/orders/{o6['id']}/returns", json={"items": car1})
check(r.status_code == 409, "manual zero refund still uses up the returnable quantity")

# Exchanges -----------------------------------------------------------------------
c.patch("/products/car", json={"quantity": 10})   # car 999
c.patch("/products/ball", json={"quantity": 10})  # ball 99
paid_cash = {"status": "paid", "method": "cash"}
ball1, car1 = [{"product_id": "ball", "quantity": 1}], [{"product_id": "car", "quantity": 1}]

# A. New item costs more: customer pays the difference
o7 = c.post("/orders", json={"items": [{"product_id": "ball", "quantity": 2}], "payment": paid_cash}).json()
r = c.post(f"/orders/{o7['id']}/exchange", json={"return_items": ball1, "new_items": car1,
                                                  "payment": {"status": "paid", "method": "upi"}})
check(r.status_code == 201, f"exchange (pay difference) -> {r.status_code} {r.text[:200]}")
x = r.json()
new, orig = x["new_order"], x["original"]
check(x["credit"] == 99 and x["credit_applied"] == 99 and x["cash_refund"] == 0, "credit 99 fully used")
check(new["total"] == 999 and new["exchange_from"]["number"] == o7["number"] and new["exchange_from"]["credit_applied"] == 99,
      "new order linked to original, credit applied")
check(new["payment"]["status"] == "paid" and new["payment"]["method"] == "upi", "difference 900 paid by UPI")
ret = orig["returns"][0]
check(ret["exchange"]["number"] == new["number"] and ret["refund_method"] is None, "return linked to new order, no cash out")
check(stock("ball") == 9 and stock("car") == 9, "stock: ball back in (+1), car out (-1)")

# B. New item costs less: leftover credit refunded
o8 = c.post("/orders", json={"items": car1, "payment": {"status": "paid", "method": "card"}}).json()
x = c.post(f"/orders/{o8['id']}/exchange", json={"return_items": car1,
                                                  "new_items": [{"product_id": "ball", "quantity": 2}]}).json()
check(x["credit_applied"] == 198 and x["cash_refund"] == 801, "credit 999: 198 used, 801 refunded")
check(x["original"]["returns"][0]["refund_method"] == "card", "leftover refunded by the original payment method")
check(x["new_order"]["payment"]["status"] == "paid" and x["new_order"]["amount_due"] == 0, "new order fully covered")

# C. Faulty item swapped for the same product, not restocked
o9 = c.post("/orders", json={"items": ball1, "payment": paid_cash}).json()
before = stock("ball")
x = c.post(f"/orders/{o9['id']}/exchange", json={"return_items": ball1, "new_items": ball1,
                                                  "restock": False, "reason": "faulty"}).json()
check(x["cash_refund"] == 0 and x["credit_applied"] == 99 and stock("ball") == before - 1,
      "even exchange; faulty one not restocked, new one taken from stock")

# D. Same product when the last unit was sold: returned unit counts before the stock check
c.patch("/products/car", json={"quantity": 1})
o10 = c.post("/orders", json={"items": car1, "payment": paid_cash}).json()
r = c.post(f"/orders/{o10['id']}/exchange", json={"return_items": car1, "new_items": car1})
check(r.status_code == 201 and stock("car") == 0, "swap last unit for the returned one (restocked first)")

# E. A failing exchange (unknown new product) changes nothing at all
c.patch("/products/car", json={"quantity": 5})
o11 = c.post("/orders", json={"items": car1, "payment": paid_cash}).json()
ball_before, car_before = stock("ball"), stock("car")
r = c.post(f"/orders/{o11['id']}/exchange", json={"return_items": car1,
                                                   "new_items": [{"product_id": "nope", "quantity": 1}]})
check(r.status_code == 404, "exchange for an unknown product -> 404")
check(stock("ball") == ball_before and stock("car") == car_before, "failed exchange changed no stock")
check(c.get(f"/orders/{o11['id']}").json()["returns"] == [], "failed exchange recorded no return")

# F. Customer pays the difference later
x = c.post(f"/orders/{o11['id']}/exchange", json={
    "return_items": car1, "new_items": [{"product_id": "car", "quantity": 2}],
    "payment": {"status": "unpaid"}}).json()
check(x["new_order"]["payment"]["status"] == "unpaid" and x["new_order"]["amount_due"] == 999,
      "pay later: owes 1998 - 999 credit = 999")
check(c.post(f"/orders/{x['new_order']['id']}/cancel").status_code == 409, "exchange order can't be cancelled")

# G. Owner overrides the credit
o12 = c.post("/orders", json={"items": ball1, "payment": paid_cash}).json()
x = c.post(f"/orders/{o12['id']}/exchange", json={"return_items": ball1, "new_items": car1,
                                                   "refund_amount": 50, "payment": paid_cash}).json()
check(x["credit"] == 50 and x["original"]["returns"][0]["refund_manual"], "manual credit 50 used")

# H. Unpaid original can't be exchanged
o13 = c.post("/orders", json={"items": ball1}).json()
r = c.post(f"/orders/{o13['id']}/exchange", json={"return_items": ball1, "new_items": ball1})
check(r.status_code == 409, f"exchange on unpaid order -> 409 ({r.json()['detail']})")
check(c.post(f"/orders/{o7['id']}/exchange", json={"return_items": ball1, "new_items": []}).status_code == 422,
      "exchange without new items -> 422")

# Summary: sale counted on the new order, credit counted as a return, net = cash moved
s0 = c.get("/orders/summary").json()
o14 = c.post("/orders", json={"items": ball1, "payment": paid_cash}).json()      # +99 cash
c.post(f"/orders/{o14['id']}/exchange", json={"return_items": ball1, "new_items": car1,
                                               "payment": paid_cash})          # +900 cash
s1 = c.get("/orders/summary").json()
delta = round(s1["revenue"] - s0["revenue"], 2)
check(delta == 999, f"net sales went up by exactly the cash received (99 + 900 = 999, got {delta})")

# Hand-set price for new items in an exchange -----------------------------------
c.patch("/products/car", json={"quantity": 5})            # stored price 999
o15 = c.post("/orders", json={"items": ball1, "payment": paid_cash}).json()        # 99 paid
r = c.post(f"/orders/{o15['id']}/exchange", json={
    "return_items": ball1, "new_items": [{"product_id": "car", "quantity": 1, "unit_price": 500}],
    "payment": paid_cash})
check(r.status_code == 201, f"exchange with hand-set price -> {r.status_code} {r.text[:150]}")
x = r.json()
item = x["new_order"]["items"][0]
check(item["unit_price"] == 500 and item["list_price"] == 999 and x["new_order"]["total"] == 500,
      "new item charged 500 (list price 999 recorded)")
check(x["credit_applied"] == 99 and x["new_order"]["payment"]["status"] == "paid", "customer paid 500 - 99 = 401")
check(c.get("/products/car").json()["price"] == 999, "stored product price unchanged")
r = c.post(f"/orders/{x['new_order']['id']}/returns", json={"items": car1})
check(r.json()["returns"][0]["refund_amount"] == 500, "later return refunds the price actually charged (500)")

o16 = c.post("/orders", json={"items": ball1, "payment": paid_cash}).json()
check(c.post(f"/orders/{o16['id']}/exchange", json={
    "return_items": ball1, "new_items": [{"product_id": "car", "quantity": 1, "unit_price": -5}]}).status_code == 422,
      "negative price -> 422")
x = c.post(f"/orders/{o16['id']}/exchange", json={
    "return_items": ball1, "new_items": [{"product_id": "car", "quantity": 1}], "payment": paid_cash}).json()
check(x["new_order"]["items"][0]["unit_price"] == 999 and x["new_order"]["items"][0].get("list_price") is None,
      "no price given -> stored price, not marked as hand-set")
o17 = c.post("/orders", json={"items": ball1, "payment": paid_cash}).json()
x = c.post(f"/orders/{o17['id']}/exchange", json={
    "return_items": ball1, "new_items": [{"product_id": "car", "quantity": 1, "unit_price": 0}]}).json()
check(x["new_order"]["total"] == 0 and x["cash_refund"] == 99, "price 0 allowed (free replacement), credit refunded")

# Hand-set prices and order amount on normal orders --------------------------------
c.patch("/products/car", json={"quantity": 20})   # 999
c.patch("/products/ball", json={"quantity": 20})  # 99

r = c.post("/orders", json={"items": [{"product_id": "car", "quantity": 1, "unit_price": 1100}]})
it = r.json()["items"][0]
check(r.status_code == 201 and it["unit_price"] == 1100 and it["list_price"] == 999 and r.json()["total"] == 1100,
      "item sold above its stored price (1100, list 999)")
check(c.get("/products/car").json()["price"] == 999, "stored price unchanged")

# A discount still applies on top of hand-set prices; returns share it
both = [{"product_id": "car", "quantity": 1, "unit_price": 1200}, {"product_id": "ball", "quantity": 1}]  # 1299
o18 = c.post("/orders", json={"items": both, "discount": {"type": "percent", "value": 10}, "payment": paid_cash}).json()
check(o18["subtotal"] == 1299 and o18["discount_amount"] == 129.9 and o18["total"] == 1169.1,
      f"hand-set price 1200 + 99, 10% off -> 1169.10 (got {o18['total']})")
r = c.post(f"/orders/{o18['id']}/returns", json={"items": car1}).json()
check(r["returns"][0]["refund_amount"] == 1080, f"car refund = 1200 less 10% = 1080 (got {r['returns'][0]['refund_amount']})")
r = c.post(f"/orders/{o18['id']}/returns", json={"items": ball1}).json()
check(r["returned_amount"] == 1169.1 and r["net_total"] == 0, "returning everything refunds exactly what was charged")
r = c.post("/orders", json={"items": both, "charge_amount": 1500})
check(r.status_code == 201 and r.json()["total"] == 1299, "order amount option is gone (extra field ignored)")

# --- Selling with no stock left: allowed, stock stays at 0 (never negative)
c.patch("/products/car", json={"quantity": 1})
c.patch("/products/ball", json={"quantity": 0})
r = c.post("/orders", json={"items": [{"product_id": "car", "quantity": 3}, {"product_id": "ball", "quantity": 2}],
                            "payment": paid_cash})
check(r.status_code == 201, f"order beyond stock is accepted ({r.status_code})")
z = r.json()
taken = {i["product_id"]: i["stock_taken"] for i in z["items"]}
check(stock("car") == 0 and stock("ball") == 0, "stock stops at 0 (car 1 -> 0, ball stays 0)")
check(taken == {"car": 1, "ball": 0}, f"order remembers what came out of stock ({taken})")
check({i["product_id"]: i["quantity"] for i in z["items"]} == {"car": 3, "ball": 2}
      and z["subtotal"] == sum(i["unit_price"] * i["quantity"] for i in z["items"]), "sold and charged in full")
c.post(f"/orders/{z['id']}/cancel")
check(stock("car") == 1 and stock("ball") == 0, "cancel puts back only what came out of stock")
z2 = c.post("/orders", json={"items": [{"product_id": "ball", "quantity": 2}], "payment": paid_cash}).json()
c.post(f"/orders/{z2['id']}/returns", json={"items": [{"product_id": "ball", "quantity": 1}]})
check(stock("ball") == 1, "a returned item goes back on the shelf, so it is counted (0 -> 1)")

print("ALL PASSED")
