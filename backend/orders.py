"""Counter sales: orders (data/orders.json) and shop details (data/shop.json).

Stock rule (strict): an order can only be created if every item is in stock.
Creating an order reduces stock immediately; cancelling puts it back.
Orders and products are changed under the SAME lock as the inventory, so two
sales can never both take the last item.
"""
import json
import re
import uuid
from datetime import datetime, timezone

from inventory import (DATA_DIR, BadRequest, Conflict, NotFound, _find, _load,
                       _lock, _save, now, product_index)

ORDERS_FILE = DATA_DIR / "orders.json"
SHOP_FILE = DATA_DIR / "shop.json"
FIRST_ORDER_NUMBER = 1001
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

def _load_orders():
    if ORDERS_FILE.exists():
        return json.loads(ORDERS_FILE.read_text())
    return {"next_number": FIRST_ORDER_NUMBER, "orders": []}


def _save_json(path, data):
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(data, indent=1))
    temp.replace(path)


def _find_order(db, order_id):
    order = next((o for o in db["orders"] if o["id"] == order_id), None)
    if order is None:
        raise NotFound("Order not found")
    return order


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
# them (exchange = return + new order) and save once, or undo on failure.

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


def _undo(moves):
    for product, delta in reversed(moves):
        product["quantity"] -= delta


def _commit(products, db, moves):
    """Save stock, then orders. If saving orders fails, undo the stock moves."""
    _save(products)
    try:
        _save_json(ORDERS_FILE, db)
    except Exception:
        _undo(moves)
        _save(products)
        raise


def _build_order(products, db, wanted, discount=None, customer=None, payment=None, note="",
                 payment_override=None, extra=None, prices=None):
    """`prices` (product_id -> unit price) overrides the stored price for this
    order only; the item then records its list price too."""
    prices = prices or {}
    lines, shortages = [], []
    for product_id, quantity in wanted.items():
        product = _find(products, product_id)
        if quantity > product["quantity"]:
            shortages.append({"product_id": product_id, "name": product["name"],
                              "requested": quantity, "in_stock": product["quantity"]})
        lines.append((product, quantity))
    if shortages:
        names = ", ".join(f"{s['name']} (want {s['requested']}, have {s['in_stock']})" for s in shortages)
        raise Conflict(f"Not enough stock: {names}", details={"shortages": shortages})

    order_items = []
    for product, quantity in lines:
        price = money(prices.get(product["id"], product["price"]))
        item = {
            "product_id": product["id"],
            "name": product["name"],
            "unit_price": price,
            "quantity": quantity,
            "line_total": money(price * quantity),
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
        "number": db["next_number"],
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
    for product, quantity in lines:
        product["quantity"] -= quantity
        product["updated_at"] = now()
        moves.append((product, -quantity))
    db["orders"].append(order)
    db["next_number"] += 1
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
    with _lock:
        products, db = _load(), _load_orders()
        order, moves = _build_order(products, db, wanted, discount, customer, payment, note, prices=prices)
        _commit(products, db, moves)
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
    with _lock:
        products, db = _load(), _load_orders()
        order = _find_order(db, order_id)
        ret, moves, not_restored = _build_return(order, products, wanted, restock, reason,
                                                 refund_method, refund_amount)
        _commit(products, db, moves)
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

    with _lock:
        products, db = _load(), _load_orders()
        original = _find_order(db, order_id)
        if original["payment"]["status"] != "paid":
            raise Conflict("Exchanges need a paid order. For an unpaid order, record a return and then a new order.")

        moves = []
        try:
            # Returned items go back first, so a faulty item can be swapped for
            # another unit of the same product.
            ret, return_moves, not_restored = _build_return(
                original, products, back, restock, reason, refund_method, refund_amount)
            moves += return_moves
            credit = ret["refund_amount"]

            def settle(total):
                due = money(max(0.0, total - credit))
                if due == 0:  # fully covered by the credit
                    return {"status": "paid", "method": None, "paid_at": now()}
                return payment

            new_order, order_moves = _build_order(
                products, db, out, customer=customer if customer_given else original.get("customer"),
                note=note or f"Exchange for order #{original['number']}", payment_override=settle,
                prices=prices)
            moves += order_moves
        except Exception:
            _undo(moves)  # products are cached in memory: undo partial stock changes
            raise

        credit_applied = money(min(credit, new_order["total"]))
        cash_refund = money(credit - credit_applied)
        new_order["exchange_from"] = {"order_id": original["id"], "number": original["number"],
                                      "return_id": ret["id"], "credit_applied": credit_applied}
        ret["exchange"] = {"order_id": new_order["id"], "number": new_order["number"],
                           "credit_applied": credit_applied, "cash_refund": cash_refund}
        if cash_refund == 0:
            ret["refund_method"] = None  # nothing paid out; it all went to the new order

        _commit(products, db, moves)
        return {"original": view(original), "new_order": view(new_order),
                "credit": credit, "credit_applied": credit_applied, "cash_refund": cash_refund,
                "amount_due": view(new_order)["amount_due"], "stock_not_restored": not_restored}


# ---------------------------------------------------------------- cancel / edit / read

def cancel_order(order_id):
    with _lock:
        db = _load_orders()
        order = _find_order(db, order_id)
        if order["status"] == "cancelled":
            raise Conflict("Order is already cancelled")
        if order.get("returns"):
            raise Conflict("This order already has returns. Return the remaining items instead of cancelling.")
        if order.get("exchange_from"):
            raise Conflict("This order came from an exchange. Use Return instead of cancelling.")

        products = _load()
        moves, not_restored = [], []
        for item in order["items"]:
            product = next((p for p in products if p["id"] == item["product_id"]), None)
            if product is None:
                not_restored.append(item["name"])  # product was deleted since
                continue
            product["quantity"] += item["quantity"]
            product["updated_at"] = now()
            moves.append((product, item["quantity"]))

        order["status"] = "cancelled"
        order["cancelled_at"] = order["updated_at"] = now()
        _commit(products, db, moves)
        return {**view(order), "stock_not_restored": not_restored}


def update_order(order_id, fields):
    """Only payment, customer and note can change; items are fixed."""
    with _lock:
        db = _load_orders()
        order = _find_order(db, order_id)
        if order["status"] == "cancelled" and ("payment" in fields or "customer" in fields):
            raise Conflict("A cancelled order can only have its note changed")
        if "payment" in fields:
            order["payment"] = _clean_payment(fields["payment"], order["payment"])
        if "customer" in fields:
            order["customer"] = _clean_customer(fields["customer"])
        if "note" in fields:
            order["note"] = (fields["note"] or "").strip()
        order["updated_at"] = now()
        _save_json(ORDERS_FILE, db)
        return view(order)


def get_order(order_id):
    with _lock:
        return view(_find_order(_load_orders(), order_id))


def _in_range(timestamp, start, end):
    created = _parse_time(timestamp)
    return (not start or created >= start) and (not end or created < end)


def list_orders(status=None, payment=None, q=None, start=None, end=None, limit=200):
    start, end = _parse_time(start), _parse_time(end)
    with _lock:
        orders = _load_orders()["orders"]
    result = []
    photos = product_index()
    query = (q or "").strip().lower().lstrip("#")
    for order in reversed(orders):  # newest first
        if status and order["status"] != status:
            continue
        if payment and (order["status"] != "completed" or order["payment"]["status"] != payment):
            continue
        if not _in_range(order["created_at"], start, end):
            continue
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
    with _lock:
        all_orders = _load_orders()["orders"]
    orders = [view(o) for o in all_orders if _in_range(o["created_at"], start, end)]
    completed = [o for o in orders if o["status"] == "completed"]
    unpaid = [o for o in completed if o["amount_due"] > 0]
    returns_in_range = [r for o in all_orders for r in o.get("returns", [])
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
    with _lock:
        stored = json.loads(SHOP_FILE.read_text()) if SHOP_FILE.exists() else {}
    return {**DEFAULT_SHOP, **stored}


def update_shop(fields):
    with _lock:
        shop = {**get_shop(), **{k: (v or "").strip() for k, v in fields.items()}}
        if not shop["name"]:
            raise BadRequest("Shop name is required")
        _save_json(SHOP_FILE, shop)
        return shop
