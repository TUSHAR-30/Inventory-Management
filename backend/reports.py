"""Sales reports, per-product sales history and customer records.

Built from the orders (nothing extra is stored). Same rules as the order
summary: a sale counts on the day it was made, a return on the day it came back.

Money per item: an order discount is shared across its items in proportion to
their price, and a refund is shared across the returned items the same way.
Profit: money kept minus the purchase price of goods sold; returns put back in
stock give their purchase price back, returns not restocked (damaged) don't.
"""
from datetime import timedelta

from orders import _load_orders, _lock, _parse_time, item_cost, money, view
from inventory import product_index

MAX_DAYS = 400
LIST_LIMIT = 10


# ---------------------------------------------------------------- helpers

def _in(ts, start, end):
    t = _parse_time(ts)
    return (start is None or t >= start) and (end is None or t < end)


def _local_day(ts, offset):
    return (_parse_time(ts) + offset).date().isoformat()


def _sale_lines(order, index):
    """Each item of an order with its share of the final total and its cost."""
    factor = order["total"] / order["subtotal"] if order["subtotal"] else 0
    for item in order["items"]:
        unit_cost, estimated = item_cost(item, index)
        yield item, item["line_total"] * factor, unit_cost, estimated


def _return_lines(order, ret, index):
    """Each returned item with its share of the refund and the cost given back."""
    total_amount = sum(line["amount"] for line in ret["items"])
    sold = {i["product_id"]: i for i in order["items"]}
    for line in ret["items"]:
        share = (line["amount"] / total_amount * ret["refund_amount"]) if total_amount else 0
        unit_cost = line.get("unit_cost")
        if unit_cost is None and line["product_id"] in sold:
            unit_cost = item_cost(sold[line["product_id"]], index)[0]
        cost_back = (unit_cost or 0) * line["quantity"] if ret.get("restocked") else 0
        yield line, share, cost_back


def customer_key(customer):
    """Same person across orders: by phone (last 10 digits), else by name."""
    customer = customer or {}
    digits = "".join(ch for ch in (customer.get("phone") or "") if ch.isdigit())
    if len(digits) >= 10:
        return "p" + digits[-10:]
    if digits:
        return "p" + digits
    name = " ".join((customer.get("name") or "").split()).lower()
    return "n" + name if name else None


def _all_orders():
    with _lock:
        return _load_orders()["orders"]


# ---------------------------------------------------------------- sales report

def sales_report(start=None, end=None, tz_offset_minutes=0):
    start, end = _parse_time(start), _parse_time(end)
    offset = timedelta(minutes=tz_offset_minutes)
    index = product_index()
    orders = _all_orders()

    sales = [o for o in orders if o["status"] == "completed" and _in(o["created_at"], start, end)]
    returns = [(o, r) for o in orders for r in o.get("returns", []) if _in(r["created_at"], start, end)]
    cancelled = sum(1 for o in orders if o["status"] == "cancelled" and _in(o["created_at"], start, end))

    days, products, missing, payments = {}, {}, {}, {}
    gross = cost = refunds = cost_back = 0.0
    items_sold = items_returned = 0
    estimated = False

    def day(ts):
        d = _local_day(ts, offset)
        return days.setdefault(d, {"date": d, "net_sales": 0.0, "cost": 0.0, "orders": 0})

    def product(pid, name):
        info = index.get(pid) or {}
        return products.setdefault(pid, {
            "product_id": pid, "name": info.get("name", name), "category": info.get("category", ""),
            "thumbnail_url": info.get("thumbnail_url"), "units": 0, "revenue": 0.0, "cost": 0.0,
            "cost_known": True})

    for order in sales:
        d = day(order["created_at"])
        d["orders"] += 1
        gross += order["total"]
        for item, revenue, unit_cost, est in _sale_lines(order, index):
            p = product(item["product_id"], item["name"])
            p["units"] += item["quantity"]
            p["revenue"] += revenue
            items_sold += item["quantity"]
            d["net_sales"] += revenue
            estimated = estimated or est
            if unit_cost is None:
                p["cost_known"] = False
                m = missing.setdefault(item["product_id"], {"product_id": item["product_id"],
                                                            "name": p["name"], "units": 0, "revenue": 0.0})
                m["units"] += item["quantity"]
                m["revenue"] += revenue
            else:
                p["cost"] += unit_cost * item["quantity"]
                d["cost"] += unit_cost * item["quantity"]
                cost += unit_cost * item["quantity"]
        # how it was paid (exchange credit is money already received earlier)
        credit = (order.get("exchange_from") or {}).get("credit_applied", 0)
        if credit:
            _add_payment(payments, "credit", credit)
        if order["payment"]["status"] == "paid" and order["payment"].get("method"):
            _add_payment(payments, order["payment"]["method"], order["total"] - credit)
        elif order["payment"]["status"] != "paid":
            _add_payment(payments, "unpaid", order["total"] - credit)

    for order, ret in returns:
        d = day(ret["created_at"])
        refunds += ret["refund_amount"]
        for line, share, back in _return_lines(order, ret, index):
            p = product(line["product_id"], line["name"])
            p["units"] -= line["quantity"]
            p["revenue"] -= share
            p["cost"] -= back
            items_returned += line["quantity"]
            d["net_sales"] -= share
            d["cost"] -= back
            cost_back += back

    net_sales = money(gross - refunds)
    net_cost = money(cost - cost_back)
    profit = money(net_sales - net_cost)

    # every day of the period, including days without sales
    series = []
    if start and end and (end - start).days <= MAX_DAYS:
        first = (start + offset).date()
        last = (end + offset - timedelta(microseconds=1)).date()
        current = first
        while current <= last:
            key = current.isoformat()
            entry = days.get(key, {"date": key, "net_sales": 0.0, "cost": 0.0, "orders": 0})
            series.append(entry)
            current += timedelta(days=1)
    else:
        series = sorted(days.values(), key=lambda x: x["date"])
    series = [{"date": d["date"], "net_sales": money(d["net_sales"]),
               "profit": money(d["net_sales"] - d["cost"]), "orders": d["orders"]} for d in series]

    product_rows = [{**p, "revenue": money(p["revenue"]), "cost": money(p["cost"]),
                     "profit": money(p["revenue"] - p["cost"]) if p["cost_known"] else None}
                    for p in products.values() if p["units"] or p["revenue"]]
    product_rows.sort(key=lambda p: (-p["revenue"], p["name"]))

    categories = {}
    for p in product_rows:
        c = categories.setdefault(p["category"] or "", {"name": p["category"] or "", "units": 0,
                                                       "revenue": 0.0, "profit": 0.0, "profit_known": True})
        c["units"] += p["units"]
        c["revenue"] += p["revenue"]
        if p["profit"] is None:
            c["profit_known"] = False
        else:
            c["profit"] += p["profit"]
    category_rows = sorted(({**c, "revenue": money(c["revenue"]),
                             "profit": money(c["profit"]) if c["profit_known"] else None}
                            for c in categories.values()), key=lambda c: -c["revenue"])

    sold_ids = {p["product_id"] for p in product_rows if p["units"] > 0}
    last_sold = _last_sold_dates(orders)
    not_selling = sorted(
        ({"product_id": pid, "name": info["name"], "thumbnail_url": info["thumbnail_url"],
          "quantity": info["quantity"], "price": info["price"], "last_sold_at": last_sold.get(pid)}
         for pid, info in index.items() if info["quantity"] > 0 and pid not in sold_ids),
        key=lambda x: (x["last_sold_at"] or "", -x["quantity"] * x["price"]))

    views = [view(o, index) for o in sales]
    unpaid = [o for o in views if o["amount_due"] > 0]
    customers = _customer_totals(sales, index)
    order_count = len(sales)

    return {
        "totals": {
            "gross_sales": money(gross),
            "refunds": money(refunds),
            "net_sales": net_sales,
            "cost": net_cost,
            "profit": profit,
            "margin": round(profit / net_sales * 100, 1) if net_sales > 0 else None,
            "orders": order_count,
            "avg_order": money(gross / order_count) if order_count else 0,
            "items_sold": items_sold,
            "items_returned": items_returned,
            "returns": len(returns),
            "cancelled": cancelled,
            "unpaid_orders": len(unpaid),
            "unpaid_amount": money(sum(o["amount_due"] for o in unpaid)),
        },
        "profit_complete": not missing,
        "profit_estimated": estimated,
        "missing_cost": sorted(({**m, "revenue": money(m["revenue"])} for m in missing.values()),
                               key=lambda m: -m["revenue"]),
        "days": series,
        "payments": sorted(({"method": k, **v, "amount": money(v["amount"])} for k, v in payments.items()),
                           key=lambda p: -p["amount"]),
        "products": product_rows,
        "categories": category_rows,
        "customers": sorted(customers, key=lambda c: -c["spent"])[:LIST_LIMIT],
        "not_selling": not_selling[:LIST_LIMIT],
        "not_selling_count": len(not_selling),
    }


def _add_payment(payments, method, amount):
    entry = payments.setdefault(method, {"amount": 0.0, "orders": 0})
    entry["amount"] += amount
    entry["orders"] += 1


def _last_sold_dates(orders):
    last = {}
    for o in orders:
        if o["status"] != "completed":
            continue
        for item in o["items"]:
            if o["created_at"] > last.get(item["product_id"], ""):
                last[item["product_id"]] = o["created_at"]
    return last


# ---------------------------------------------------------------- one product's sales

def product_sales(product_id, limit=50):
    """Every completed order this product was in, newest first, with totals."""
    index = product_index()
    rows = []
    units = revenue = cost = 0.0
    cost_known = True
    for order in reversed(_all_orders()):
        if order["status"] != "completed":
            continue
        lines = [(item, rev, uc, est) for item, rev, uc, est in _sale_lines(order, index)
                 if item["product_id"] == product_id]
        if not lines:
            continue
        item, rev, unit_cost, est = lines[0]
        returned_qty, refund, back = 0, 0.0, 0.0
        for ret in order.get("returns", []):
            for line, share, cost_back in _return_lines(order, ret, index):
                if line["product_id"] == product_id:
                    returned_qty += line["quantity"]
                    refund += share
                    back += cost_back
        kept_rev = rev - refund
        kept_cost = (unit_cost or 0) * item["quantity"] - back
        units += item["quantity"] - returned_qty
        revenue += kept_rev
        cost += kept_cost
        if unit_cost is None:
            cost_known = False
        rows.append({
            "order_id": order["id"], "number": order["number"], "created_at": order["created_at"],
            "customer_name": (order.get("customer") or {}).get("name") or None,
            "quantity": item["quantity"], "returned_quantity": returned_qty,
            "unit_price": item["unit_price"], "revenue": money(kept_rev),
            "unit_cost": unit_cost, "cost_estimated": est,
            "profit": money(kept_rev - kept_cost) if unit_cost is not None else None,
        })
    return {
        "units": int(units), "revenue": money(revenue), "orders": len(rows),
        "profit": money(revenue - cost) if cost_known else None,
        "last_sold_at": rows[0]["created_at"] if rows else None,
        "sales": rows[:limit],
    }


# ---------------------------------------------------------------- customers

def _customer_totals(orders, index):
    """One row per customer for the given completed orders."""
    people = {}
    for order in orders:
        key = customer_key(order.get("customer"))
        if key is None:
            continue
        v = view(order, index)
        c = people.setdefault(key, {"key": key, "name": "", "phone": "", "orders": 0, "spent": 0.0,
                                    "profit": 0.0, "profit_known": True, "amount_due": 0.0,
                                    "first_order_at": order["created_at"], "last_order_at": order["created_at"]})
        customer = order.get("customer") or {}
        # newest details win (orders are processed oldest first)
        if order["created_at"] >= c["last_order_at"] or not c["name"]:
            c["name"] = customer.get("name") or c["name"]
            c["phone"] = customer.get("phone") or c["phone"]
        c["orders"] += 1
        c["spent"] += v["net_total"]
        c["amount_due"] += v["amount_due"]
        if v["profit"] is None:
            c["profit_known"] = False
        else:
            c["profit"] += v["profit"]
        c["first_order_at"] = min(c["first_order_at"], order["created_at"])
        c["last_order_at"] = max(c["last_order_at"], order["created_at"])
    return [{**c, "spent": money(c["spent"]), "amount_due": money(c["amount_due"]),
             "profit": money(c["profit"]) if c["profit_known"] else None}
            for c in people.values()]


def customers(q=None, limit=200):
    """Everyone who gave a name or phone on an order, most recent first."""
    index = product_index()
    completed = sorted((o for o in _all_orders() if o["status"] == "completed"), key=lambda o: o["created_at"])
    rows = _customer_totals(completed, index)
    words = (q or "").lower().split()
    if words:
        rows = [c for c in rows if all(w in f"{c['name']} {c['phone']}".lower() for w in words)]
    rows.sort(key=lambda c: c["last_order_at"], reverse=True)
    return rows[:limit]


def customer_detail(key):
    index = product_index()
    mine = sorted((o for o in _all_orders() if customer_key(o.get("customer")) == key),
                  key=lambda o: o["created_at"])
    completed = [o for o in mine if o["status"] == "completed"]
    totals = _customer_totals(completed, index)
    if not mine:
        return None
    summary = totals[0] if totals else {
        "key": key, "name": (mine[-1].get("customer") or {}).get("name") or "",
        "phone": (mine[-1].get("customer") or {}).get("phone") or "", "orders": 0, "spent": 0,
        "profit": 0, "amount_due": 0, "first_order_at": mine[0]["created_at"],
        "last_order_at": mine[-1]["created_at"]}

    bought = {}
    for order in completed:
        for item, rev, _, _ in _sale_lines(order, index):
            b = bought.setdefault(item["product_id"], {
                "product_id": item["product_id"], "name": (index.get(item["product_id"]) or {}).get("name", item["name"]),
                "thumbnail_url": (index.get(item["product_id"]) or {}).get("thumbnail_url"), "units": 0})
            b["units"] += item["quantity"]
        for ret in order.get("returns", []):
            for line in ret["items"]:
                if line["product_id"] in bought:
                    bought[line["product_id"]]["units"] -= line["quantity"]

    return {
        **summary,
        "products": sorted((b for b in bought.values() if b["units"] > 0), key=lambda b: -b["units"]),
        "history": [view(o, index) for o in reversed(mine)],  # newest first; "orders" is the count
    }
