import json
import threading
import time
from pathlib import Path
from typing import List, Literal, Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import auth
import browse
import db
import gallery
import inventory
import media
import multi_scan
import orders
import reports
import scans
from ai_engine import ToyAIEngine


MAX_IMAGE_BYTES = 10 * 1024 * 1024
MAX_FILES_PER_REQUEST = 10

# Every endpoint is OWNER-ONLY unless marked @auth.public (see auth.py).
# The API docs are owner-only too: they are re-added below behind the login.
app = FastAPI(
    title="ToyStock AI",
    description="Shop inventory with image recognition (CLIP ViT-L-14)",
    version="3.0",
    dependencies=[Depends(auth.guard)],
    docs_url=None, redoc_url=None, openapi_url=None,
)



def _openapi_with_file_pickers():
    """FastAPI (OpenAPI 3.1) marks uploads as contentMediaType=octet-stream.
    Swagger UI renders a file picker for that on a single field but not for
    List[UploadFile]; adding format=binary makes multi-file fields work too."""
    if app.openapi_schema:
        return app.openapi_schema

    from fastapi.openapi.utils import get_openapi
    schema = get_openapi(title=app.title, version=app.version,
                         description=app.description, routes=app.routes)

    def patch(node):
        if isinstance(node, dict):
            if node.get("contentMediaType") == "application/octet-stream":
                node["format"] = "binary"
            for value in node.values():
                patch(value)
        elif isinstance(node, list):
            for value in node:
                patch(value)

    patch(schema)
    app.openapi_schema = schema
    return schema


app.openapi = _openapi_with_file_pickers


@app.exception_handler(inventory.InventoryError)
def inventory_error_handler(_: Request, error: inventory.InventoryError):
    content = {"success": False, "detail": str(error)}
    if error.details is not None:
        content["details"] = error.details
    return JSONResponse(status_code=error.status_code, content=content)


# Connect to the database now, so a wrong DATABASE_URL shows up at start, not on
# the first sale. Then load the AI model once.
db.pool()
ai = ToyAIEngine()


# ---------------------------------------------------------------- schemas

class ImageOut(BaseModel):
    id: str
    url: Optional[str] = None  # None for legacy images without a saved photo
    source: str
    public: bool = False  # shown to customers (the AI uses every photo)
    created_at: Optional[str] = None


class ProductOut(BaseModel):
    id: str
    name: str
    description: str
    category: str = ""
    quantity: int
    price: float
    cost: Optional[float] = None  # purchase price (owner only); None = not set
    image_count: int
    thumbnail_url: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class ProductDetail(ProductOut):
    images: List[ImageOut]


class ProductUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=2000)
    category: Optional[str] = Field(None, max_length=60)  # "" clears it
    quantity: Optional[int] = Field(None, ge=0)
    price: Optional[float] = Field(None, ge=0)
    cost: Optional[float] = Field(None, ge=0)  # purchase price; send null to clear it


class CategoryOut(BaseModel):
    name: str
    count: int


class Match(BaseModel):
    product_id: str
    name: str
    quantity: int
    price: float
    similarity: float
    thumbnail_url: Optional[str] = None
    matched_image: Optional[ImageOut] = None  # the reference photo that scored best


class RecognizeOut(BaseModel):
    success: bool = True
    scan_id: str
    status: str  # matched | ambiguous | unknown
    message: str
    best_match: Optional[Match] = None
    matches: List[Match]
    views_used: int = 1  # 1 = fast path was confident, 2 = refined



class ConfirmScan(BaseModel):
    product_id: str


# ---------------------------------------------------------------- helpers

def read_uploads(files: List[UploadFile]):
    """Validate uploads and return [(bytes, ext)] without embedding yet."""
    if not files:
        raise inventory.BadRequest("At least one image is required")
    if len(files) > MAX_FILES_PER_REQUEST:
        raise inventory.BadRequest(f"At most {MAX_FILES_PER_REQUEST} images per request")
    uploads = []
    for file in files:
        image_bytes = file.file.read()
        if not image_bytes:
            raise inventory.BadRequest(f"{file.filename}: empty file")
        if len(image_bytes) > MAX_IMAGE_BYTES:
            raise inventory.BadRequest(f"{file.filename}: image must be under 10 MB")
        uploads.append((image_bytes, inventory.image_extension(image_bytes)))
    return uploads


def embed_uploads(files: List[UploadFile]):
    return [(data, ext, ai.embed_bytes(data)) for data, ext in read_uploads(files)]


# ---------------------------------------------------------------- system


@app.get("/health")
def health():
    stale = inventory.stale_products(ai.model_id)
    return {
        "success": True,
        "status": "healthy" if not stale else "needs-reindex",
        "ai_engine": ai.model_id,
        "products": inventory.product_count(),
        "products_needing_reindex": len(stale),
        "match_threshold": inventory.MATCH_THRESHOLD,
        "ambiguity_margin": inventory.AMBIGUITY_MARGIN,
    }


# Reindex runs in a background thread (it takes ~15 min on CPU); the
# frontend starts it with POST and polls GET for progress.
_reindex_job = {"state": "idle", "done": 0, "total": 0,
                "started_at": None, "finished_at": None, "summary": None, "error": None}
_reindex_guard = threading.Lock()


def _run_reindex():
    def progress(done, total):
        _reindex_job.update(done=done, total=total)
    try:
        summary = inventory.reindex(ai.embed_bytes, ai.model_id, progress)
        _reindex_job.update(state="finished", summary=summary)
    except Exception as error:
        _reindex_job.update(state="failed", error=str(error))
    finally:
        _reindex_job["finished_at"] = inventory.now()


@app.post("/admin/reindex", status_code=202)
def start_reindex():
    """Re-embed every stored image with the current model and import any new
    folders placed in photo storage under PRODUCTS/ (folder name = product name).
    Runs in the background; poll GET /admin/reindex for progress."""
    with _reindex_guard:
        if _reindex_job["state"] == "running":
            raise inventory.Conflict("A reindex is already running")
        _reindex_job.update(state="running", done=0, total=0, started_at=inventory.now(),
                            finished_at=None, summary=None, error=None)
        threading.Thread(target=_run_reindex, daemon=True).start()
    return dict(_reindex_job)


@app.get("/admin/reindex")
def reindex_status():
    return dict(_reindex_job)


# ---------------------------------------------------------------- photos

@app.get(inventory.MEDIA_URL + "/{folder}/{file_name}")
@auth.public  # product photos (as before, any photo URL opens without a login)
def product_photo(folder: str, file_name: str):
    key = inventory.photo_key(folder, file_name)
    try:
        data = media.get(key)
    except media.Missing:
        raise HTTPException(404, "Photo not found")
    # File names never change content (an edited photo gets a new name).
    return Response(data, media_type=media.content_type(key),
                    headers={"Cache-Control": "public, max-age=604800, immutable"})


@app.get(gallery.GALLERY_URL + "/{file_name}")
@auth.public  # shop photos for customers
def gallery_file(file_name: str):
    key = gallery.file_key(file_name)
    try:
        data = media.get(key)
    except media.Missing:
        raise HTTPException(404, "Photo not found")
    return Response(data, media_type=media.content_type(key),
                    headers={"Cache-Control": "public, max-age=604800, immutable"})


# ---------------------------------------------------------------- products

@app.get("/products", response_model=List[ProductOut])
def list_products(
    q: Optional[str] = Query(None, description="Search words (name, description, category)"),
    category: Optional[str] = Query(None, description="Exact category; empty = uncategorised"),
):
    return inventory.list_products(q, category)


class PriceBounds(BaseModel):
    low: float
    high: float


class ProductPage(BaseModel):
    items: List[ProductOut]
    total: int          # products matching search + filters
    searched: int       # products matching the search only
    page: int
    pages: int
    page_size: int
    categories: List[CategoryOut]   # counts within the search
    uncategorised: int
    price_bounds: Optional[PriceBounds] = None


@app.get("/products/page", response_model=ProductPage)
def products_page(
    q: Optional[str] = Query(None, max_length=200),
    category: Optional[str] = Query(None, max_length=60, description=f"'{browse.NO_CATEGORY}' = uncategorised"),
    stock: Literal["all", "low", "out"] = "all",
    min_price: Optional[float] = Query(None, ge=0),
    max_price: Optional[float] = Query(None, ge=0),
    sort: Literal["name", "stock", "price-asc", "price-desc", "newest"] = "name",
    page: int = Query(1, ge=1),
    page_size: int = Query(browse.DEFAULT_PAGE_SIZE, ge=1, le=browse.MAX_PAGE_SIZE),
):
    """Inventory screen: one page of products, filtered and sorted."""
    return browse.page_of(inventory.list_products(q), category=category, stock=stock,
                          min_price=min_price, max_price=max_price, sort=sort,
                          page=page, page_size=page_size)


@app.get("/categories", response_model=List[CategoryOut])
def list_categories():
    return inventory.list_categories()


@app.post("/products", response_model=ProductDetail, status_code=201)
def create_product(
    name: str = Form(..., min_length=1, max_length=200),
    quantity: int = Form(0, ge=0),
    price: float = Form(0, ge=0),
    description: str = Form("", max_length=2000),
    category: str = Form("", max_length=60),
    cost: Optional[float] = Form(None, ge=0, description="Purchase price (optional)"),
    files: List[UploadFile] = File(..., description="1-10 reference photos"),
):
    images = embed_uploads(files)
    return inventory.create_product(name, quantity, price, description, images, ai.model_id, category, cost)


@app.get("/products/{product_id}", response_model=ProductDetail)
def get_product(product_id: str):
    return inventory.get_product(product_id)


@app.patch("/products/{product_id}", response_model=ProductDetail)
def update_product(product_id: str, update: ProductUpdate):
    fields = update.model_dump(exclude_unset=True)
    # null only means something for the purchase price (clear it)
    fields = {k: v for k, v in fields.items() if v is not None or k == "cost"}
    if not fields:
        raise inventory.BadRequest("Nothing to update")
    return inventory.update_product(product_id, fields)


@app.delete("/products/{product_id}")
def delete_product(product_id: str):
    inventory.delete_product(product_id)
    return {"success": True, "deleted": product_id}


# ---------------------------------------------------------------- images

@app.get("/products/{product_id}/images", response_model=List[ImageOut])
def list_images(product_id: str):
    return inventory.list_images(product_id)


@app.post("/products/{product_id}/images", response_model=List[ImageOut], status_code=201)
def add_images(product_id: str, files: List[UploadFile] = File(...)):
    inventory.get_product(product_id)  # 404 before spending time on embeddings
    _, added = inventory.add_images(product_id, embed_uploads(files), source="upload")
    return added


class CropBox(BaseModel):
    x: float = Field(..., ge=0, lt=1)       # left, as a fraction of the (rotated) photo's width
    y: float = Field(..., ge=0, lt=1)       # top, as a fraction of its height
    width: float = Field(..., gt=0, le=1)
    height: float = Field(..., gt=0, le=1)


class ImageEdit(BaseModel):
    rotate: Literal[0, 90, 180, 270] = 0    # clockwise, applied before cropping
    crop: Optional[CropBox] = None


@app.post("/products/{product_id}/images/{image_id}/edit", response_model=ProductDetail)
def edit_image(product_id: str, image_id: str, edit: ImageEdit):
    """Rotate and/or crop a product photo (from the full-size original), then
    re-analyse it so recognition matches the edited version. Takes ~15 s on CPU."""
    crop = edit.crop.model_dump() if edit.crop else None
    if crop and crop["x"] == 0 and crop["y"] == 0 and crop["width"] >= 0.999 and crop["height"] >= 0.999:
        crop = None  # whole photo: nothing to crop
    if not edit.rotate and not crop:
        raise inventory.BadRequest("Nothing to change")
    data, file_name = inventory.read_image(product_id, image_id)
    edited, ext = inventory.edit_image_bytes(data, edit.rotate, crop)
    embedding = ai.embed_bytes(edited)  # slow part, outside the data lock
    return inventory.replace_image(product_id, image_id, file_name, edited, ext, embedding)


class ImageVisibility(BaseModel):
    public: bool


@app.patch("/products/{product_id}/images/{image_id}", response_model=ProductDetail)
def set_image_visibility(product_id: str, image_id: str, body: ImageVisibility):
    """Show a photo to customers or hide it. The AI keeps using every photo."""
    return inventory.set_image_public(product_id, image_id, body.public)


@app.post("/products/{product_id}/images/{image_id}/main", response_model=ProductDetail)
def set_main_image(product_id: str, image_id: str):
    """Make this the product's main photo (its thumbnail everywhere)."""
    return inventory.set_main_image(product_id, image_id)


@app.delete("/products/{product_id}/images/{image_id}")
def delete_image(product_id: str, image_id: str):
    inventory.delete_image(product_id, image_id)
    return {"success": True, "deleted": image_id}


# ---------------------------------------------------------------- recognition

MESSAGES = {
    "matched": "Product identified",
    "ambiguous": "Not sure - please confirm one of the top matches",
    "unknown": "Product not found in inventory",
}


def identify(image_bytes):
    """Fast first, refine only when unsure: one view (~3.5 s) is enough for a
    confident match; otherwise add the padded view (~7 s total) and re-search."""
    image = ai.load_image(image_bytes)
    view_embeddings = []
    for view in ai.scan_views(image):
        view_embeddings.append(ai.encode_view(view))
        embedding = ai.combine(view_embeddings)
        matches = inventory.search_inventory(embedding, top_k=3)
        status, best_match = inventory.classify_matches(matches)
        if status == "matched":
            break
    return status, best_match, matches, embedding, len(view_embeddings)


@app.post("/recognize", response_model=RecognizeOut)
def recognize(file: UploadFile = File(...)):
    (image_bytes, ext), = read_uploads([file])
    status, best_match, matches, embedding, views_used = identify(image_bytes)

    scans.purge_old()
    scan_id = scans.save_scan(image_bytes, ext, embedding)

    return {
        "scan_id": scan_id,
        "status": status,
        "message": MESSAGES[status],
        "best_match": best_match,
        "matches": matches,
        "views_used": views_used,
    }


class BoxOut(BaseModel):
    x: float       # left, as a fraction of the photo's width
    y: float       # top, as a fraction of its height
    width: float
    height: float


class MultiItemOut(BaseModel):
    box: BoxOut
    background: bool  # probably on a shelf behind: not ticked by default
    status: Literal["matched", "ambiguous", "unknown"]
    best_match: Optional[Match] = None
    matches: List[Match]
    scan_id: str      # confirm it like a single scan to teach the AI


class MultiScanOut(BaseModel):
    width: int
    height: int
    items: List[MultiItemOut]
    dropped: int      # empty table / shelf patches ignored
    seconds: dict


@app.post("/recognize/multi", response_model=MultiScanOut)
def recognize_many(file: UploadFile = File(...)):
    """Several products in one photo (e.g. on the counter): find each one,
    recognise it, and return boxes + matches for the owner to review.
    Takes ~20-35 s on CPU; one at a time."""
    (image_bytes, _), = read_uploads([file])
    return multi_scan.scan_many(ai, image_bytes)


@app.post("/recognize/boxes", response_model=MultiScanOut)
def recognize_marked(file: UploadFile = File(...),
                     boxes: str = Form(..., description='JSON list of {"x","y","width","height"} (fractions of the photo)')):
    """The owner marked each item by hand: no finder, just match every box
    (~2 s per box on CPU). Same result format as /recognize/multi."""
    try:
        marked = [BoxOut.model_validate(b).model_dump() for b in json.loads(boxes)]
    except (ValueError, TypeError) as error:
        raise inventory.BadRequest(f"Boxes must be a JSON list of x, y, width, height: {error}")
    (image_bytes, _), = read_uploads([file])
    return multi_scan.match_boxes(ai, image_bytes, marked)


@app.post("/scans/{scan_id}/confirm", response_model=ImageOut, status_code=201)
def confirm_scan(scan_id: str, body: ConfirmScan):
    """Owner confirms which product a scan showed; the scan photo becomes an
    extra reference image for that product so future scans match better."""
    image_bytes, ext, embedding = scans.get_scan(scan_id)
    _, added = inventory.add_images(body.product_id, [(image_bytes, ext, embedding)], source="scan")
    scans.delete_scan(scan_id)
    return added[0]


# ---------------------------------------------------------------- orders
# Counter sales. Stock drops when an order is created (strict: no overselling)
# and is restored when it is cancelled. Items can't be edited afterwards.

class OrderItemIn(BaseModel):
    product_id: str
    quantity: int = Field(..., ge=1, le=10000)


class PricedItemIn(OrderItemIn):
    unit_price: Optional[float] = Field(
        None, ge=0, description="Price for this order only (default: the product's stored price)")


class DiscountIn(BaseModel):
    type: Literal["flat", "percent"]
    value: float = Field(..., ge=0)


class CustomerIn(BaseModel):
    name: Optional[str] = Field(None, max_length=100)
    phone: Optional[str] = Field(None, max_length=20)


class PaymentIn(BaseModel):
    status: Literal["paid", "unpaid"]
    method: Optional[Literal["cash", "upi", "card", "other"]] = None


class OrderCreate(BaseModel):
    items: List[PricedItemIn] = Field(..., min_length=1)
    discount: Optional[DiscountIn] = None
    customer: Optional[CustomerIn] = None
    payment: PaymentIn = PaymentIn(status="unpaid")
    note: str = Field("", max_length=500)


class OrderUpdate(BaseModel):
    payment: Optional[PaymentIn] = None
    customer: Optional[CustomerIn] = None
    note: Optional[str] = Field(None, max_length=500)


class OrderItemOut(BaseModel):
    product_id: str
    name: str
    unit_price: float
    quantity: int
    line_total: float
    list_price: Optional[float] = None  # stored price, when unit_price was set by hand
    returned_quantity: int = 0
    thumbnail_url: Optional[str] = None  # current product photo; None if deleted
    unit_cost: Optional[float] = None  # purchase price per unit (at the time of sale)
    cost_estimated: bool = False  # True: sold before purchase prices were recorded; today's price used
    stock_taken: Optional[int] = None  # units that came out of stock (less than quantity = sold with no stock left)


class ReturnItemOut(BaseModel):
    product_id: str
    name: str
    quantity: int
    unit_price: float
    amount: float  # refund for this line (order discount shared proportionally)


class ReturnOut(BaseModel):
    id: str
    items: List[ReturnItemOut]
    refund_amount: float
    suggested_refund: Optional[float] = None  # what the app calculated
    refund_manual: bool = False  # owner typed a different amount
    refund_method: Optional[str] = None  # None for unpaid orders (amount due reduced)
    restocked: bool
    reason: str
    created_at: str
    exchange: Optional["ExchangeLink"] = None  # set when this return was part of an exchange


class ExchangeLink(BaseModel):
    order_id: str  # the new order created by the exchange
    number: int
    credit_applied: float  # part of the refund used to pay for the new order
    cash_refund: float  # part paid back to the customer


class ExchangeSource(BaseModel):
    order_id: str  # the original order items were returned from
    number: int
    return_id: str
    credit_applied: float


class ReturnIn(BaseModel):
    items: List[OrderItemIn] = Field(..., min_length=1)
    restock: bool = Field(True, description="Put returned items back into stock (off for damaged items)")
    reason: str = Field("", max_length=300)
    refund_method: Optional[Literal["cash", "upi", "card", "other"]] = Field(
        None, description="Defaults to the order's payment method; ignored for unpaid orders")
    refund_amount: Optional[float] = Field(
        None, ge=0, description="Override the calculated refund (0 up to what is left on the order). "
                                "Leave empty to use the suggested amount.")


class PaymentOut(BaseModel):
    status: str
    method: Optional[str] = None
    paid_at: Optional[str] = None


class OrderOut(BaseModel):
    id: str
    number: int
    status: str  # completed | cancelled
    items: List[OrderItemOut]
    subtotal: float  # sum of item prices (as charged)
    discount: Optional[DiscountIn] = None
    discount_amount: float
    total: float  # subtotal - discount
    customer: Optional[CustomerIn] = None
    payment: PaymentOut
    note: str
    created_at: str
    updated_at: str
    cancelled_at: Optional[str] = None
    returns: List[ReturnOut] = []
    returned_amount: float = 0
    net_total: float  # total minus refunds for returned items
    amount_due: float = 0  # still to be paid (unpaid orders, after exchange credit)
    exchange_from: Optional[ExchangeSource] = None  # set on orders created by an exchange
    return_status: Literal["none", "partial", "full"] = "none"
    stock_not_restored: Optional[List[str]] = None  # only on cancel / return
    cost: Optional[float] = None  # cost of the goods the customer kept
    profit: Optional[float] = None  # net_total - cost; None if cancelled or a purchase price is missing
    profit_estimated: bool = False  # some purchase prices are today's, not the sale day's
    cost_missing: List[str] = []  # items whose product has no purchase price


class ExchangeIn(BaseModel):
    return_items: List[OrderItemIn] = Field(..., min_length=1, description="Items coming back")
    new_items: List[PricedItemIn] = Field(..., min_length=1, description="Items the customer takes instead")
    restock: bool = Field(True, description="Put returned items back into stock (off for damaged items)")
    reason: str = Field("", max_length=300)
    refund_amount: Optional[float] = Field(
        None, ge=0, description="Override the credit for the returned items (default: suggested refund)")
    payment: PaymentIn = Field(PaymentIn(status="paid", method="cash"),
                               description="How the customer pays any difference (ignored if credit covers it)")
    refund_method: Optional[Literal["cash", "upi", "card", "other"]] = Field(
        None, description="How leftover credit is paid back (default: original payment method)")
    customer: Optional[CustomerIn] = Field(None, description="Default: the original order's customer")
    note: str = Field("", max_length=500)


class ExchangeOut(BaseModel):
    original: OrderOut
    new_order: OrderOut
    credit: float  # value of the returned items
    credit_applied: float  # used towards the new order
    cash_refund: float  # paid back to the customer
    amount_due: float  # customer still owes (if paying later)
    stock_not_restored: List[str] = []


class OrderSummary(BaseModel):
    """Sales count on the day they were made, returns on the day they came back."""
    orders: int
    items_sold: int
    items_returned: int  # returned in the period
    gross_sales: float  # totals of orders made in the period
    returns: int  # returns made in the period (from any order)
    returns_amount: float
    revenue: float  # net sales = gross_sales - returns_amount
    unpaid_orders: int
    unpaid_amount: float
    cancelled: int


class ShopIn(BaseModel):
    name: Optional[str] = Field(None, max_length=100)
    address: Optional[str] = Field(None, max_length=300)
    phone: Optional[str] = Field(None, max_length=40)
    footer: Optional[str] = Field(None, max_length=300)


class ShopOut(BaseModel):
    name: str
    address: str
    phone: str
    footer: str


RANGE_HELP = "ISO date-time, e.g. 2026-11-30T00:00:00+05:30 (inclusive start / exclusive end)"


@app.post("/orders", response_model=OrderOut, status_code=201)
def create_order(order: OrderCreate):
    data = order.model_dump()
    return orders.create_order(**data)


@app.get("/orders", response_model=List[OrderOut])
def list_orders(
    status: Optional[Literal["completed", "cancelled"]] = None,
    payment: Optional[Literal["paid", "unpaid"]] = None,
    q: Optional[str] = Query(None, description="Order number, customer name or phone"),
    start: Optional[str] = Query(None, alias="from", description=RANGE_HELP),
    end: Optional[str] = Query(None, alias="to", description=RANGE_HELP),
    limit: int = Query(200, ge=1, le=1000),
):
    return orders.list_orders(status, payment, q, start, end, limit)


@app.get("/orders/summary", response_model=OrderSummary)
def orders_summary(
    start: Optional[str] = Query(None, alias="from", description=RANGE_HELP),
    end: Optional[str] = Query(None, alias="to", description=RANGE_HELP),
):
    return orders.summary(start, end)


@app.get("/orders/{order_id}", response_model=OrderOut)
def get_order(order_id: str):
    return orders.get_order(order_id)


@app.patch("/orders/{order_id}", response_model=OrderOut)
def update_order(order_id: str, update: OrderUpdate):
    fields = update.model_dump(exclude_unset=True)
    if not fields:
        raise inventory.BadRequest("Nothing to update")
    return orders.update_order(order_id, fields)


@app.post("/orders/{order_id}/cancel", response_model=OrderOut)
def cancel_order(order_id: str):
    """Cancel a whole order (only if it has no returns). Puts all items back in stock."""
    return orders.cancel_order(order_id)


@app.post("/orders/{order_id}/returns", response_model=OrderOut, status_code=201)
def return_items(order_id: str, body: ReturnIn):
    """Customer brings back some items. Records the refund (discount shared
    proportionally) and, unless restock is false, puts the items back in stock."""
    return orders.create_return(order_id, [i.model_dump() for i in body.items],
                                body.restock, body.reason, body.refund_method, body.refund_amount)


@app.post("/orders/{order_id}/exchange", response_model=ExchangeOut, status_code=201)
def exchange_items(order_id: str, body: ExchangeIn):
    """Return some items and take others instead, in one step: records a return
    on this order and creates a new order paid (partly) by the returned value.
    The customer pays any difference, or gets the leftover refunded."""
    return orders.create_exchange(
        order_id,
        [i.model_dump() for i in body.return_items],
        [i.model_dump() for i in body.new_items],
        restock=body.restock, reason=body.reason, refund_amount=body.refund_amount,
        payment=body.payment.model_dump(), refund_method=body.refund_method,
        customer=body.customer.model_dump() if body.customer else None, note=body.note,
    )


# ---------------------------------------------------------------- reports & customers (owner only)

@app.get("/stats/sales")
def sales_report(
    start: Optional[str] = Query(None, alias="from", description="ISO time, inclusive"),
    end: Optional[str] = Query(None, alias="to", description="ISO time, exclusive"),
    tz_offset: int = Query(0, ge=-14 * 60, le=14 * 60, description="Minutes ahead of UTC, for daily totals"),
):
    """Sales, profit, daily totals, payments, top products/categories/customers.
    A sale counts on the day it was made; a return on the day it came back."""
    return reports.sales_report(start, end, tz_offset)


@app.get("/products/{product_id}/sales")
def product_sales(product_id: str):
    """Every completed order this product was in, with units, revenue and profit."""
    return reports.product_sales(product_id)


@app.get("/customers")
def list_customers(q: Optional[str] = Query(None, max_length=100), limit: int = Query(200, ge=1, le=1000)):
    """Customers from the names/phone numbers on orders, most recent first."""
    return reports.customers(q, limit)


@app.get("/customers/{key}")
def get_customer(key: str):
    customer = reports.customer_detail(key)
    if customer is None:
        raise inventory.NotFound("Customer not found")
    return customer


@app.get("/shop", response_model=ShopOut)
def get_shop():
    return orders.get_shop()


@app.put("/shop", response_model=ShopOut)
def update_shop(shop: ShopIn):
    return orders.update_shop(shop.model_dump(exclude_unset=True, exclude_none=True))


# ---------------------------------------------------------------- shop gallery

class GalleryPhoto(BaseModel):
    id: str
    url: str        # up to 2000 px
    thumb_url: str  # up to 720 px
    caption: str
    width: int
    height: int


class CaptionIn(BaseModel):
    caption: str = Field("", max_length=gallery.MAX_CAPTION)


class GalleryOrderIn(BaseModel):
    ids: List[str] = Field(..., max_length=gallery.MAX_PHOTOS)


@app.get("/gallery", response_model=List[GalleryPhoto])
def owner_gallery():
    return gallery.list_photos()


@app.post("/gallery", response_model=List[GalleryPhoto], status_code=201)
def add_gallery_photos(files: List[UploadFile] = File(...)):
    """Add shop photos (at the end; the first photo is the cover)."""
    return gallery.add_photos(read_uploads(files))


@app.patch("/gallery/{photo_id}", response_model=List[GalleryPhoto])
def caption_gallery_photo(photo_id: str, body: CaptionIn):
    return gallery.set_caption(photo_id, body.caption)


@app.put("/gallery/order", response_model=List[GalleryPhoto])
def reorder_gallery(body: GalleryOrderIn):
    return gallery.reorder(body.ids)


@app.delete("/gallery/{photo_id}", response_model=List[GalleryPhoto])
def delete_gallery_photo(photo_id: str):
    return gallery.delete(photo_id)


# ---------------------------------------------------------------- frontend

# ---------------------------------------------------------------- owner login

class PasswordIn(BaseModel):
    password: str = Field(..., max_length=200)


class PasswordChange(BaseModel):
    current: str = Field(..., max_length=200)
    new: str = Field(..., max_length=200)


@app.get("/auth/status")
@auth.public
def auth_status(request: Request):
    """{owner: logged in as owner?, setup_needed: no password chosen yet?}"""
    return auth.status(request)


@app.post("/auth/setup")
@auth.public
def auth_setup(body: PasswordIn, request: Request, response: Response):
    """First run only: choose the owner password."""
    auth.setup(request, response, body.password)
    return {"owner": True}


@app.post("/auth/login")
@auth.public
def auth_login(body: PasswordIn, request: Request, response: Response):
    auth.login(request, response, body.password)
    return {"owner": True}


@app.post("/auth/logout")
@auth.public
def auth_logout(request: Request, response: Response):
    auth.logout(request, response)
    return {"owner": False}


@app.post("/auth/password")
def auth_change_password(body: PasswordChange, request: Request, response: Response):
    """Owner only. Logs out every other phone."""
    auth.change_password(request, response, body.current, body.new)
    return {"owner": True}


@app.get("/docs", include_in_schema=False)
def docs():
    return get_swagger_ui_html(openapi_url="/openapi.json", title=f"{app.title} - API")


@app.get("/openapi.json", include_in_schema=False)
def openapi_schema():
    return app.openapi()


# ---------------------------------------------------------------- customer site (no login)
# Only what a shop window shows: no exact stock, no orders, no editing.

PUBLIC_LOW_STOCK = 2  # matches the app's "Low" badge
PUBLIC_TOYS_PER_HOUR = 20   # toys (marked boxes) a visitor may check per hour
PUBLIC_MAX_BOXES = 5        # boxes per customer photo
_public_searches = {}  # visitor -> times of recent checked toys (one per box)
_public_ai = threading.Semaphore(1)  # one customer photo search at a time


class PublicProduct(BaseModel):
    id: str
    name: str
    description: str
    category: str
    price: float
    availability: Literal["in_stock", "low", "sold_out"]
    thumbnail_url: Optional[str] = None


class PublicProductDetail(PublicProduct):
    images: List[str]


class PublicShop(BaseModel):
    name: str
    address: str
    phone: str
    gallery_count: int = 0  # shop photos to show (the Gallery tab is hidden at 0)


class PublicMarkedItem(BaseModel):
    box: BoxOut
    status: Literal["matched", "ambiguous", "unknown"]
    matches: List[PublicProduct]  # the product, or up to 3 options when unsure


class PublicMarkedOut(BaseModel):
    items: List[PublicMarkedItem]


def availability(quantity):
    return "sold_out" if quantity <= 0 else "low" if quantity <= PUBLIC_LOW_STOCK else "in_stock"


def public_view(product):
    """Customer-safe copy of a product: the exact stock count becomes a label."""
    return {
        "id": product["id"],
        "name": product["name"],
        "description": product.get("description", ""),
        "category": product.get("category", ""),
        "price": product["price"],
        "availability": availability(product["quantity"]),
        "thumbnail_url": product.get("customer_thumbnail_url"),  # only photos shown to customers
    }


@app.get("/public/shop", response_model=PublicShop)
@auth.public
def public_shop():
    shop = orders.get_shop()
    return {"name": shop["name"], "address": shop["address"], "phone": shop["phone"],
            "gallery_count": gallery.count()}


@app.get("/public/gallery", response_model=List[GalleryPhoto])
@auth.public
def public_gallery():
    return gallery.list_photos()


@app.get("/public/categories", response_model=List[CategoryOut])
@auth.public
def public_categories():
    return inventory.list_categories()


@app.get("/public/products", response_model=List[PublicProduct])
@auth.public
def public_products(q: Optional[str] = Query(None, max_length=200),
                    category: Optional[str] = Query(None, max_length=60)):
    return [public_view(p) for p in inventory.list_products(q, category)]


class PublicProductPage(BaseModel):
    items: List[PublicProduct]
    total: int
    searched: int
    page: int
    pages: int
    page_size: int
    categories: List[CategoryOut]
    uncategorised: int
    price_bounds: Optional[PriceBounds] = None


@app.get("/public/products/page", response_model=PublicProductPage)
@auth.public
def public_products_page(
    q: Optional[str] = Query(None, max_length=200),
    category: Optional[str] = Query(None, max_length=60),
    available: bool = Query(False, description="Hide sold-out products"),
    min_price: Optional[float] = Query(None, ge=0),
    max_price: Optional[float] = Query(None, ge=0),
    sort: Literal["name", "price-asc", "price-desc"] = "name",
    page: int = Query(1, ge=1),
    page_size: int = Query(browse.DEFAULT_PAGE_SIZE, ge=1, le=browse.MAX_PAGE_SIZE),
):
    """Customer catalogue: one page. Filters on stock, but never returns the count."""
    result = browse.page_of(inventory.list_products(q), category=category,
                            stock="available" if available else "all",
                            min_price=min_price, max_price=max_price, sort=sort,
                            page=page, page_size=page_size)
    return {**result, "items": [public_view(p) for p in result["items"]]}


@app.get("/public/products/{product_id}", response_model=PublicProductDetail)
@auth.public
def public_product(product_id: str):
    product = inventory.get_product(product_id)
    return {**public_view(product), "images": [i["url"] for i in product["images"] if i["url"] and i["public"]]}


@app.post("/public/search-by-boxes", response_model=PublicMarkedOut)
@auth.public
def public_search_by_boxes(request: Request, file: UploadFile = File(...),
                           boxes: str = Form(..., description='JSON list of {"x","y","width","height"}')):
    """Customer "Do you have these products?": they draw a box around each one.
    Nothing is kept. Limited per visitor (each box counts) and one search at a
    time, because each box keeps the shop PC busy for ~2 s."""
    try:
        marked = [BoxOut.model_validate(b).model_dump() for b in json.loads(boxes)]
    except (ValueError, TypeError):
        raise inventory.BadRequest("Please draw a box around each product and try again.")
    if not marked:
        raise inventory.BadRequest("Draw a box around at least one product.")
    if len(marked) > PUBLIC_MAX_BOXES:
        raise inventory.BadRequest(f"Please mark at most {PUBLIC_MAX_BOXES} products in one photo.")
    visitor = auth.client_id(request)
    now = time.time()
    recent = [t for t in _public_searches.get(visitor, []) if now - t < 3600]
    if len(recent) + len(marked) > PUBLIC_TOYS_PER_HOUR:
        left = max(0, PUBLIC_TOYS_PER_HOUR - len(recent))
        raise HTTPException(429, "You've checked a lot of products just now. Please try again in a while."
                            if not left else f"You can check {left} more product{'s' if left > 1 else ''} right now.")
    (image_bytes, _), = read_uploads([file])
    if not _public_ai.acquire(timeout=30):
        raise HTTPException(503, "The shop's computer is busy. Please try again in a minute.")
    try:
        _public_searches[visitor] = recent + [now] * len(marked)
        result = multi_scan.match_boxes(ai, image_bytes, marked, keep_scans=False, max_boxes=PUBLIC_MAX_BOXES)
    finally:
        _public_ai.release()
    by_id = {p["id"]: p for p in inventory.list_products()}
    items = []
    for item in result["items"]:
        status = item["status"] if item.get("looks_like_product", True) else "unknown"  # empty wall/table marked
        shown = ([item["best_match"]] if status == "matched"
                 else item["matches"][:3] if status == "ambiguous" else [])
        items.append({"box": item["box"], "status": status,
                      "matches": [public_view(by_id[m["product_id"]]) for m in shown if m["product_id"] in by_id]})
    return {"items": items}


# In production `npm run build` writes the web app to ../frontend/dist and
# this server serves it, so the whole app runs from one address. Client-side
# routes (/inventory, /item/..., /add, /settings) fall back to index.html.
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"

if FRONTEND_DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    @auth.public  # the web app itself; the owner screens ask for the login
    def frontend(path: str):
        file = (FRONTEND_DIST / path).resolve()
        if path and FRONTEND_DIST in file.parents and file.is_file():
            return FileResponse(file)
        return FileResponse(FRONTEND_DIST / "index.html")
else:
    @app.get("/")
    @auth.public
    def home():
        return {"success": True, "message": "ToyStock AI API is running. See /docs "
                "(build the frontend with `npm run build` to serve the web app here)"}
