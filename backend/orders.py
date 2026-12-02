"""Counter sales: orders (Postgres "orders" table; the whole order is kept as
JSON) and shop details (the "settings" table).

Stock rule: an item can be sold even when the stock count says there are none
left (the count is often behind the shelf). Stock goes down but never below 0;
each item remembers how many units really came out of stock ("stock_taken"),
and cancelling puts back exactly those.
Each sale / return / exchange / cancel is ONE database transaction that locks
the product rows it touches, so two sales can never both take the last item,
and a failure part-way changes nothing.
"""
import re
import uuid
from datetime import datetime, timezone

from psycopg.types.json import Jsonb

import db
from inventory import BadRequest, Conflict, NotFound, _find, now, product_index

FIRST_ORDER_NUMBER = 1001
ORDER_NUMBER_LOCK = 7_310_001  # advisory lock id: one new receipt number at a time
PAYMENT_METHODS = {"cash", "upi", "card", "other"}

DEFAULT_SHOP = {"name": "ToyStock", "address": "", "phone": "",
                "footer": "Thank you for shopping with us!"}


def money(value):
    return round(float(value) + 1e-9, 2)


def _parse_time(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise BadRequest(f"Invalid date/time: {value}")
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


# ---------------------------------------------------------------- storage

def _find_order(conn, order_id, lock=True):
    """The order; locked for this transaction unless lock=False."""
    row = conn.execute("SELECT data FROM orders WHERE id = %s" + (" FOR UPDATE" if lock else ""),
                       (order_id,)).fetchone()
    if row is None:
        raise NotFound("Order not found")
    return row["data"]


def _lock_products(conn, product_ids):
    """The products an order touches, locked until the transaction ends (in id
    order, so two sales never wait on each other in a circle). Deleted
    products are simply missing from the list."""
    return conn.execute("SELECT id, name, price, cost, quantity FROM products WHERE id = ANY(%s) "
                        "ORDER BY id FOR UPDATE", (sorted(set(product_ids)),)).fetchall()


def _next_number(conn):
    """Next receipt number, with no gaps: new orders take it one at a time."""
    conn.execute("SELECT pg_advisory_xact_lock(%s)", (ORDER_NUMBER_LOCK,))
    return conn.execute("SELECT COALESCE(max(number) + 1, %s) AS n FROM orders",
                        (FIRST_ORDER_NUMBER,)).fetchone()["n"]


def _save_order(conn, order, new=False):
    values = {"id": order["id"], "number": order["number"], "status": order["status"],
              "created_at": order["created_at"], "phone": (order.get("customer") or {}).get("phone") or None,
              "payment": (order.get("payment") or {}).get("status"), "data": Jsonb(order)}
    if new:
        conn.execute("INSERT INTO orders (id, number, status, created_at, customer_phone, payment_status, data) "
                      "VALUES (%(id)s, %(number)s, %(status)s, %(created_at)s, %(phone)s, %(payment)s, %(data)s)",
                      values)
    else:
        conn.execute("UPDATE orders SET status = %(status)s, created_at = %(created_at)s, customer_phone = %(phone)s, "
                     "payment_status = %(payment)s, data = %(data)s WHERE id = %(id)s", values)


def all_orders():
    """Every order, oldest first."""
    with db.read() as conn:
        return [r["data"] for r in conn.execute("SELECT data FROM orders ORDER BY number").fetchall()]


# ---------------------------------------------------------------- validation

def _clean_customer(customer):
    customer = customer or {}
    name = (customer.get("name") or "").strip()
    phone = (customer.get("phone") or "").strip()
    if phone and not re.fullmatch(r"\+?[0-9][0-9 \-]{5,19}", phone):
        raise BadRequest("Phone number looks invalid")
    return {"name": name, "phone": phone} if (name or phone) else None


def _clean_payment(payment, previous=None):
    payment = {**(previous or {"status": "unpaid", "method": None, "paid_at": None}), **(payment or {})}
    if payment["status"] not in {"paid", "unpaid"}:
        raise BadRequest("Payment status must be 'paid' or 'unpaid'")
    if payment.get("method") is not None and payment["method"] not in PAYMENT_METHODS:
        raise BadRequest(f"Payment method must be one of {sorted(PAYMENT_METHODS)}")
    if payment["status"] == "paid":
        payment["method"] = payment.get("method") or "cash"
        payment["paid_at"] = payment.get("paid_at") or now()
    else:
        payment["paid_at"] = None
    return {"status": payment["status"], "method": payment.get("method"), "paid_at": payment["paid_at"]}


def _discount(discount, subtotal):
    if not discount or not discount.get("value"):
        return None, 0.0
    kind, value = discount.get("type"), float(discount["value"])
    if value < 0:
        raise BadRequest("Discount cannot be negative")
    if kind == "percent":
        if value > 100:
            raise BadRequest("Discount cannot be more than 100%")
        amount = subtotal * value / 100
    elif kind == "flat":
        if value > subtotal:
            raise BadRequest("Discount cannot be more than the order subtotal")
        amount = value
    else:
        raise BadRequest("Discount type must be 'flat' or 'percent'")
    return {"type": kind, "value": value}, money(amount)


# ---------------------------------------------------------------- building blocks
#
# _build_order / _build_return validate first, then change stock and the order
# data IN MEMORY and return the stock moves they made, so a caller can combine
# them (exchange = return + new order) and save once, inside one transaction.

def _merge_items(items, empty_message):
    wanted = {}
    for item in items or []:
        quantity = int(item["quantity"])
        if quantity < 1:
            raise BadRequest("Quantity must be at least 1")
        wanted[item["product_id"]] = wanted.get(item["product_id"], 0) + quantity
    if not wanted:
        raise BadRequest(empty_message)
    return wanted


def _save_stock(conn, moves):
    """Write the new stock of every product an order step moved."""
    changed = {product["id"]: product for product, _ in moves}
    stamp = now()
    with conn.cursor() as cur:
        cur.executemany("UPDATE products SET quantity = %s, updated_at = %s WHERE id = %s",
                        [(p["quantity"], stamp, pid) for pid, p in changed.items()])


def _build_order(products, number, wanted, discount=None, customer=None, payment=None, note="",
                 payment_override=None, extra=None, prices=None):
    """`prices` (product_id -> unit price) overrides the stored price for this
    order only; the item then records its list price too."""
    prices = prices or {}
    lines = [(_find(products, product_id), quantity) for product_id, quantity in wanted.items()]

    order_items = []
    for product, quantity in lines:
        price = money(prices.get(product["id"], product["price"]))
        item = {
            "product_id": product["id"],
            "name": product["name"],
            "unit_price": price,
            "quantity": quantity,
            "line_total": money(price * quantity),
            # Units that came out of stock: less than `quantity` when the stock
            # count was too low (stock stops at 0). Cancelling restores these.
            "stock_taken": min(quantity, max(0, product["quantity"])),
            # Purchase price at the moment of sale, so later price changes
            # never rewrite past profits. None = not set on the product.
            "unit_cost": money(product["cost"]) if product.get("cost") is not None else None,
        }
        if price != money(product["price"]):
            item["list_price"] = money(product["price"])  # price was set by hand
        order_items.append(item)
    subtotal = money(sum(i["line_total"] for i in order_items))
    discount_info, discount_amount = _discount(discount, subtotal)
    total = money(subtotal - discount_amount)

    order = {
        "id": str(uuid.uuid4()),
        "number": number,
        "status": "completed",
        "items": order_items,
        "subtotal": subtotal,
        "discount": discount_info,
        "discount_amount": discount_amount,
        "total": total,
        "customer": customer,
        "payment": payment_override(total) if payment_override else payment,
        "note": (note or "").strip(),
        "created_at": now(),
        "updated_at": now(),
        "cancelled_at": None,
        **(extra or {}),
    }

    moves = []
    for (product, _), item in zip(lines, order_items):
        if item["stock_taken"]:
            product["quantity"] -= item["stock_taken"]
            product["updated_at"] = now()
            moves.append((product, -item["stock_taken"]))
    return order, moves


def _build_return(order, products, wanted, restock=True, reason="", refund_method=None, refund_amount=None):
    if order["status"] == "cancelled":
        raise Conflict("A cancelled order can't have returns")

    sold = {i["product_id"]: i for i in order["items"]}
    already = _returned_quantities(order)
    problems = []
    for product_id, quantity in wanted.items():
        if product_id not in sold:
            raise BadRequest(f"Product {product_id} is not part of this order")
        left = sold[product_id]["quantity"] - already.get(product_id, 0)
        if quantity > left:
            problems.append(f"{sold[product_id]['name']} (returning {quantity}, only {left} left to return)")
    if problems:
        raise Conflict("Can't return more than was sold: " + ", ".join(problems))

    # Suggested refund: each item's share of what the order finally cost, so
    # the order discount is shared proportionally.
    def share(item, quantity):
        if not order["subtotal"]:
            return 0
        return item["unit_price"] * quantity * order["total"] / order["subtotal"]

    lines = [{
        "product_id": product_id,
        "name": sold[product_id]["name"],
        "quantity": quantity,
        "unit_price": sold[product_id]["unit_price"],
        "unit_cost": sold[product_id].get("unit_cost"),
        "amount": money(share(sold[product_id], quantity)),
    } for product_id, quantity in wanted.items()]
    refundable = money(order["total"] - sum(r["refund_amount"] for r in order.get("returns", [])))
    everything_back = all(
        already.get(pid, 0) + wanted.get(pid, 0) >= item["quantity"] for pid, item in sold.items())
    proportional = money(sum(line["amount"] for line in lines))
    if everything_back and abs(refundable - proportional) < 1:
        suggested = refundable  # absorb rounding paise on the final return
    else:
        # Not the remainder: an earlier manual refund shouldn't change this one.
        suggested = min(proportional, refundable)

    # The owner may override the suggested refund, but never refund more than is left.
    manual = refund_amount is not None and money(refund_amount) != suggested
    refund = money(refund_amount) if refund_amount is not None else suggested
    if refund < 0:
        raise BadRequest("Refund cannot be negative")
    if refund > refundable:
        raise BadRequest(f"Refund cannot be more than {refundable:.2f}, the amount left on this order")

    paid = order["payment"]["status"] == "paid"
    ret = {
        "id": str(uuid.uuid4()),
        "items": lines,
        "refund_amount": refund,
        "suggested_refund": suggested,
        "refund_manual": manual,
        # Paid orders get money back; unpaid ones just owe less.
        "refund_method": (refund_method or order["payment"]["method"] or "cash") if paid else None,
        "restocked": bool(restock),
        "reason": (reason or "").strip(),
        "created_at": now(),
    }

    moves, not_restored = [], []
    if restock:
        for line in lines:
            product = next((p for p in products if p["id"] == line["product_id"]), None)
            if product is None:
                not_restored.append(line["name"])  # product deleted since the sale
                continue
            product["quantity"] += line["quantity"]
            product["updated_at"] = now()
            moves.append((product, line["quantity"]))

    order.setdefault("returns", []).append(ret)
    order["updated_at"] = now()
    return ret, moves, not_restored


# ---------------------------------------------------------------- orders

def _item_prices(items):
    """Optional hand-set unit prices (this order only), product_id -> price."""
    prices = {}
    for item in items or []:
        if item.get("unit_price") is not None:
            price = money(item["unit_price"])
            if price < 0:
                raise BadRequest("Price cannot be negative")
            if prices.get(item["product_id"], price) != price:
                raise BadRequest("The same product can't have two different prices in one order")
            prices[item["product_id"]] = price
    return prices


def create_order(items, discount=None, customer=None, payment=None, note=""):
    wanted = _merge_items(items, "An order needs at least one item")
    prices = _item_prices(items)
    customer = _clean_customer(customer)
    payment = _clean_payment(payment)
    with db.connect() as conn:
        products = _lock_products(conn, wanted)
        order, moves = _build_order(products, _next_number(conn), wanted, discount, customer, payment, note,
                                    prices=prices)
        _save_stock(conn, moves)
        _save_order(conn, order, new=True)
    return view(order)


# ---------------------------------------------------------------- returns
#
# A return records some items coming back from a completed order. Stored on the
# order under "returns"; net figures are derived when the order is read.

def _returned_quantities(order):
    returned = {}
    for ret in order.get("returns", []):
        for item in ret["items"]:
            returned[item["product_id"]] = returned.get(item["product_id"], 0) + item["quantity"]
    return returned


def item_cost(item, index):
    """(purchase price per unit, estimated?) for an order item. Orders made
    before purchase prices existed use the product's price today (estimated)."""
    if item.get("unit_cost") is not None:
        return item["unit_cost"], False
    current = (index.get(item["product_id"]) or {}).get("cost")
    return (current, True) if current is not None else (None, False)


def profit_of(order, index):
    """Profit = what the customer finally paid (after discount and refunds)
    minus the cost of the goods they kept. Items returned to stock give their
    cost back; returns not restocked (damaged) remain a loss.
    Returns (cost, profit, estimated, names of items without a purchase price)."""
    if order["status"] != "completed":
        return None, None, False, []
    costs = {i["product_id"]: item_cost(i, index) for i in order["items"]}
    missing = [i["name"] for i in order["items"] if costs[i["product_id"]][0] is None]
    estimated = any(est for _, est in costs.values())
    goods = sum((costs[i["product_id"]][0] or 0) * i["quantity"] for i in order["items"])
    back = sum((costs.get(line["product_id"], (None, False))[0] or 0) * line["quantity"]
               for ret in order.get("returns", []) if ret.get("restocked")
               for line in ret["items"])
    cost = money(goods - back)
    net_total = order["total"] - sum(r["refund_amount"] for r in order.get("returns", []))
    profit = None if missing else money(net_total - cost)
    return cost, profit, estimated, missing


def view(order, photos=None):
    """Order as returned by the API: adds per-item returned quantities, net
    totals, what is still owed (after any exchange credit), each item's
    current product photo (None if the product was deleted) and the profit.
    `photos`: product_index() result, passed in when viewing many orders."""
    index = product_index() if photos is None else photos
    photos = {pid: info["thumbnail_url"] for pid, info in index.items()}
    returned = _returned_quantities(order)
    returned_amount = money(sum(r["refund_amount"] for r in order.get("returns", [])))
    sold = sum(i["quantity"] for i in order["items"])
    back = sum(returned.values())
    net_total = money(order["total"] - returned_amount)
    credit = (order.get("exchange_from") or {}).get("credit_applied", 0)
    return {
        **order,
        "items": [{**i, "returned_quantity": returned.get(i["product_id"], 0),
                   "thumbnail_url": photos.get(i["product_id"]),
                   "unit_cost": item_cost(i, index)[0], "cost_estimated": item_cost(i, index)[1]}
                  for i in order["items"]],
        **dict(zip(("cost", "profit", "profit_estimated", "cost_missing"), profit_of(order, index))),
        "returns": order.get("returns", []),
        "returned_amount": returned_amount,
        "net_total": net_total,
        "amount_due": money(max(0.0, net_total - credit)) if order["payment"]["status"] == "unpaid" else 0.0,
        "exchange_from": order.get("exchange_from"),
        "return_status": "none" if back == 0 else ("full" if back >= sold else "partial"),
    }


def create_return(order_id, items, restock=True, reason="", refund_method=None, refund_amount=None):
    wanted = _merge_items(items, "Choose at least one item to return")
    if refund_method is not None and refund_method not in PAYMENT_METHODS:
        raise BadRequest(f"Refund method must be one of {sorted(PAYMENT_METHODS)}")
    with db.connect() as conn:
        order = _find_order(conn, order_id)
        products = _lock_products(conn, wanted)
        ret, moves, not_restored = _build_return(order, products, wanted, restock, reason,
                                                 refund_method, refund_amount)
        _save_stock(conn, moves)
        _save_order(conn, order)
    return {**view(order), "stock_not_restored": not_restored}


# ---------------------------------------------------------------- exchanges
#
# Exchange = a return on the original order + a new order for the replacement
# items, in one step. The returned items' value becomes credit on the new
# order: the customer pays any difference, or gets the leftover refunded.
# Summary maths stays right: the new order counts as a sale and the credit as
# a return, so net sales = the money that actually changed hands.

def create_exchange(order_id, return_items, new_items, restock=True, reason="",
                    refund_amount=None, payment=None, refund_method=None, customer=None, note=""):
    back = _merge_items(return_items, "Choose at least one item to return")
    out = _merge_items(new_items, "Choose at least one new item")
    prices = _item_prices(new_items)  # optional hand-set prices for the new items
    if refund_method is not None and refund_method not in PAYMENT_METHODS:
        raise BadRequest(f"Refund method must be one of {sorted(PAYMENT_METHODS)}")
    payment = _clean_payment(payment)
    customer_given = customer is not None
    customer = _clean_customer(customer)

    with db.connect() as conn:
        original = _find_order(conn, order_id)
        if original["payment"]["status"] != "paid":
            raise Conflict("Exchanges need a paid order. For an unpaid order, record a return and then a new order.")
        products = _lock_products(conn, [*back, *out])

        # Returned items go back first, so a faulty item can be swapped for
        # another unit of the same product. Any error rolls everything back.
        ret, moves, not_restored = _build_return(
            original, products, back, restock, reason, refund_method, refund_amount)
        credit = ret["refund_amount"]

        def settle(total):
            due = money(max(0.0, total - credit))
            if due == 0:  # fully covered by the credit
                return {"status": "paid", "method": None, "paid_at": now()}
            return payment

        new_order, order_moves = _build_order(
            products, _next_number(conn), out, customer=customer if customer_given else original.get("customer"),
            note=note or f"Exchange for order #{original['number']}", payment_override=settle,
            prices=prices)
        moves += order_moves

        credit_applied = money(min(credit, new_order["total"]))
        cash_refund = money(credit - credit_applied)
        new_order["exchange_from"] = {"order_id": original["id"], "number": original["number"],
                                      "return_id": ret["id"], "credit_applied": credit_applied}
        ret["exchange"] = {"order_id": new_order["id"], "number": new_order["number"],
                           "credit_applied": credit_applied, "cash_refund": cash_refund}
        if cash_refund == 0:
            ret["refund_method"] = None  # nothing paid out; it all went to the new order

        _save_stock(conn, moves)
        _save_order(conn, original)
        _save_order(conn, new_order, new=True)
    index = product_index()
    new_view = view(new_order, index)
    return {"original": view(original, index), "new_order": new_view,
            "credit": credit, "credit_applied": credit_applied, "cash_refund": cash_refund,
            "amount_due": new_view["amount_due"], "stock_not_restored": not_restored}


# ---------------------------------------------------------------- cancel / edit / read

def cancel_order(order_id):
    with db.connect() as conn:
        order = _find_order(conn, order_id)
        if order["status"] == "cancelled":
            raise Conflict("Order is already cancelled")
        if order.get("returns"):
            raise Conflict("This order already has returns. Return the remaining items instead of cancelling.")
        if order.get("exchange_from"):
            raise Conflict("This order came from an exchange. Use Return instead of cancelling.")

        products = _lock_products(conn, [i["product_id"] for i in order["items"]])
        moves, not_restored = [], []
        for item in order["items"]:
            taken = item.get("stock_taken", item["quantity"])  # older orders took them all
            if not taken:
                continue  # sold without stock: nothing to put back
            product = next((p for p in products if p["id"] == item["product_id"]), None)
            if product is None:
                not_restored.append(item["name"])  # product was deleted since
                continue
            product["quantity"] += taken
            product["updated_at"] = now()
            moves.append((product, taken))

        order["status"] = "cancelled"
        order["cancelled_at"] = order["updated_at"] = now()
        _save_stock(conn, moves)
        _save_order(conn, order)
    return {**view(order), "stock_not_restored": not_restored}


def update_order(order_id, fields):
    """Only payment, customer and note can change; items are fixed."""
    with db.connect() as conn:
        order = _find_order(conn, order_id)
        if order["status"] == "cancelled" and ("payment" in fields or "customer" in fields):
            raise Conflict("A cancelled order can only have its note changed")
        if "payment" in fields:
            order["payment"] = _clean_payment(fields["payment"], order["payment"])
        if "customer" in fields:
            order["customer"] = _clean_customer(fields["customer"])
        if "note" in fields:
            order["note"] = (fields["note"] or "").strip()
        order["updated_at"] = now()
        _save_order(conn, order)
    return view(order)


def get_order(order_id):
    with db.read() as conn:
        order = _find_order(conn, order_id, lock=False)
    return view(order)


def _in_range(timestamp, start, end):
    created = _parse_time(timestamp)
    return (not start or created >= start) and (not end or created < end)


def list_orders(status=None, payment=None, q=None, start=None, end=None, limit=200):
    start, end = _parse_time(start), _parse_time(end)
    query = (q or "").strip().lower().lstrip("#")
    where, params = [], {}
    if status:
        where.append("status = %(status)s")
        params["status"] = status
    if payment:
        where.append("status = 'completed' AND payment_status = %(payment)s")
        params["payment"] = payment
    if start:
        where.append("created_at >= %(start)s")
        params["start"] = start
    if end:
        where.append("created_at < %(end)s")
        params["end"] = end
    sql = "SELECT data FROM orders" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY number DESC"
    if not query:
        sql += " LIMIT %(limit)s"
        params["limit"] = limit
    with db.read() as conn:
        orders = [r["data"] for r in conn.execute(sql, params).fetchall()]
    result = []
    photos = product_index()
    for order in orders:  # newest first
        if query:
            customer = order.get("customer") or {}
            haystack = " ".join([str(order["number"]), customer.get("name", ""),
                                 customer.get("phone", "")]).lower()
            if query not in haystack:
                continue
        result.append(view(order, photos))
        if len(result) >= limit:
            break
    return result


def summary(start=None, end=None):
    """Cash-register view of a period: a sale counts on the day it was made, a
    return counts on the day it came back (whichever day the order was from).

    net sales = sales made in the period - returns made in the period.
    Unpaid figures are what is still owed today on orders from the period."""
    start, end = _parse_time(start), _parse_time(end)
    everything = all_orders()
    index = product_index()
    orders = [view(o, index) for o in everything if _in_range(o["created_at"], start, end)]
    completed = [o for o in orders if o["status"] == "completed"]
    unpaid = [o for o in completed if o["amount_due"] > 0]
    returns_in_range = [r for o in everything for r in o.get("returns", [])
                        if _in_range(r["created_at"], start, end)]
    gross = money(sum(o["total"] for o in completed))
    returned = money(sum(r["refund_amount"] for r in returns_in_range))
    return {
        "orders": len(completed),
        "items_sold": sum(i["quantity"] for o in completed for i in o["items"]),
        "items_returned": sum(i["quantity"] for r in returns_in_range for i in r["items"]),
        "gross_sales": gross,
        "returns": len(returns_in_range),
        "returns_amount": returned,
        "revenue": money(gross - returned),  # net sales
        "unpaid_orders": len(unpaid),
        "unpaid_amount": money(sum(o["amount_due"] for o in unpaid)),
        "cancelled": len(orders) - len(completed),
    }


# ---------------------------------------------------------------- shop details

def get_shop():
    with db.read() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = 'shop'").fetchone()
    return {**DEFAULT_SHOP, **(row["value"] if row else {})}


def update_shop(fields):
    with db.connect() as conn:
        row = conn.execute("SELECT value FROM settings WHERE key = 'shop' FOR UPDATE").fetchone()
        shop = {**DEFAULT_SHOP, **(row["value"] if row else {}), **{k: (v or "").strip() for k, v in fields.items()}}
        if not shop["name"]:
            raise BadRequest("Shop name is required")
        conn.execute("INSERT INTO settings (key, value) VALUES ('shop', %s) "
                     "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", (Jsonb(shop),))
    return shop
