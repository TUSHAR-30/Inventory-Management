"""One page of a product list, for the owner Inventory and the customer catalogue.

Search (done by inventory.list_products) -> category -> stock -> price -> sort
-> page. Also returns what the filter bar needs: category counts and the price
range of the searched products, and how many products match in total.
"""
import math

NO_CATEGORY = "__none__"   # the "Uncategorised" option
LOW_STOCK = 2              # same as the app's "Low" badge
DEFAULT_PAGE_SIZE = 24     # fills 2, 3 or 4 columns evenly
MAX_PAGE_SIZE = 100


def _name_key(product):
    # "PRODUCT2" before "PRODUCT10", like the app's numeric sort
    name = product["name"].lower()
    parts, number = [], ""
    for ch in name:
        if ch.isdigit():
            number += ch
        else:
            if number:
                parts.append((1, int(number)))
                number = ""
            parts.append((0, ch))
    if number:
        parts.append((1, int(number)))
    return parts


SORTS = {
    "name": lambda items: sorted(items, key=_name_key),
    "stock": lambda items: sorted(items, key=lambda p: (p["quantity"], _name_key(p))),
    "price-asc": lambda items: sorted(items, key=lambda p: (p["price"], _name_key(p))),
    "price-desc": lambda items: sorted(items, key=lambda p: (-p["price"], _name_key(p))),
    "newest": lambda items: sorted(sorted(items, key=_name_key),
                                   key=lambda p: p.get("created_at") or "", reverse=True),
}


def page_of(products, *, category=None, stock="all", min_price=None, max_price=None,
            sort="name", page=1, page_size=DEFAULT_PAGE_SIZE):
    """products: the searched list (each with category, quantity, price, name).
    stock: all | low | out | available (available = not sold out)."""
    counts, uncategorised = {}, 0
    for p in products:
        if p.get("category"):
            counts[p["category"]] = counts.get(p["category"], 0) + 1
        else:
            uncategorised += 1
    prices = [p["price"] for p in products]

    items = products
    if category is not None:
        items = [p for p in items if (not p.get("category") if category == NO_CATEGORY
                                      else p.get("category") == category)]
    if stock == "low":
        items = [p for p in items if 0 < p["quantity"] <= LOW_STOCK]
    elif stock == "out":
        items = [p for p in items if p["quantity"] <= 0]
    elif stock == "available":
        items = [p for p in items if p["quantity"] > 0]
    if min_price is not None and max_price is not None and min_price > max_price:
        min_price, max_price = max_price, min_price
    if min_price is not None:
        items = [p for p in items if p["price"] >= min_price]
    if max_price is not None:
        items = [p for p in items if p["price"] <= max_price]
    items = SORTS.get(sort, SORTS["name"])(items)

    page_size = max(1, min(page_size, MAX_PAGE_SIZE))
    pages = max(1, math.ceil(len(items) / page_size))
    page = max(1, min(page, pages))  # past the end (e.g. after deleting) -> last page
    start = (page - 1) * page_size
    return {
        "items": items[start:start + page_size],
        "total": len(items),            # matching the filters
        "searched": len(products),      # matching the search only
        "page": page,
        "pages": pages,
        "page_size": page_size,
        "categories": [{"name": n, "count": c} for n, c in sorted(counts.items(), key=lambda x: x[0].lower())],
        "uncategorised": uncategorised,
        "price_bounds": {"low": min(prices), "high": max(prices)} if prices else None,
    }
