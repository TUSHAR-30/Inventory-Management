"""Multi-item scan: one photo of several products on the counter.

  1. FIND   OWLv2 (open-vocabulary detector) boxes "toy / toy box / doll ..."
            candidates; tiny slivers and whole-photo boxes are dropped and the
            LARGEST candidates are kept (items on the counter, not shelves).
  2. CHECK  each cut-out is compared with text by the same CLIP model as the
            product search: "a toy / a toy box" vs "an empty table / a shelf
            / a wall"; empty patches are dropped.
  3. RECOGNISE  all cut-outs in one CLIP batch, searched like a normal scan.
  4. DECIDE  best match first; a box overlapping an accepted one loses
            (a box around a whole group matches worse than the items in it,
            a print on a box worse than the whole box). Side-by-side pieces of
            the same product are merged into one item.
  5. BACKGROUND  items much smaller than the biggest one are probably on a
            shelf behind: returned, but not ticked by default.

Measured on test counter photos (4-core CPU): ~16 s to find + ~2 s per
cut-out, 20-35 s per photo. Only one multi-scan runs at a time.
"""
import io
import threading
import time

import numpy as np
import torch
from PIL import Image

import ai_engine  # names looked up when a multi-scan runs, not at import
import inventory
import scans

DETECTOR = "google/owlv2-base-patch16-ensemble"
QUERIES = ["a toy", "a toy box", "a product box", "a doll", "a stuffed toy",
           "a toy gun", "a board game box", "a packaged toy"]
PRODUCT_TEXT = ["a photo of a toy", "a photo of a toy box", "a photo of a product package", "a photo of a doll"]
EMPTY_TEXT = ["a photo of an empty table", "a photo of a blank white surface", "a photo of a shop shelf",
              "a photo of a wall", "a photo of a floor", "a photo of a person's hand"]

DETECT_THRESHOLD = 0.2   # detector confidence for a candidate box
MIN_AREA = 0.015         # of the photo: smaller boxes are slivers / prints
MAX_AREA = 0.9           # larger boxes are "the whole table"
MAX_CANDIDATES = 8       # largest first; each costs ~2 s to recognise
CROP_MARGIN = 0.04       # a little context around each box
PRODUCT_MIN_P = 0.5      # "is it a product?" probability needed
SAME_ITEM_OVERLAP = (0.25, 0.8)  # partly overlapping boxes of one product = pieces of one item
CONFLICT_OVERLAP = 0.5   # a box overlapping an accepted one this much loses
BACKGROUND_SIZE = 0.35   # smaller than this x the biggest item -> probably background

_lock = threading.Lock()   # one multi-scan at a time (CPU heavy)
_models = {}


# ---------------------------------------------------------------- models (loaded on first use)

def _detector():
    if "detector" not in _models:
        from transformers import Owlv2ForObjectDetection, Owlv2Processor
        print("Loading multi-item finder (OWLv2)... first use only")
        processor = Owlv2Processor.from_pretrained(DETECTOR)
        model = Owlv2ForObjectDetection.from_pretrained(DETECTOR).eval()
        _models["detector"] = (processor, model, processor(text=[QUERIES], return_tensors="pt"))
    return _models["detector"]


def _text_embeddings(ai):
    if "text" not in _models:
        import open_clip
        tokens = open_clip.get_tokenizer(ai_engine.MODEL_NAME)(PRODUCT_TEXT + EMPTY_TEXT)
        with torch.no_grad():
            emb = ai.clip_model.encode_text(tokens.to(ai.device))
        _models["text"] = (emb / emb.norm(dim=-1, keepdim=True)).cpu()
    return _models["text"]


# ---------------------------------------------------------------- steps (tests replace these)

@torch.no_grad()
def detect(image):
    """Candidate boxes [(x0, y0, x1, y1) in pixels, score], largest first."""
    from torchvision.ops import box_area, nms
    processor, model, text = _detector()
    pixels = processor(images=image, return_tensors="pt")["pixel_values"]
    out = model(input_ids=text["input_ids"], attention_mask=text["attention_mask"], pixel_values=pixels)
    side = max(image.size)  # OWLv2 pads to a square: boxes are relative to it
    res = processor.post_process_grounded_object_detection(
        out, threshold=DETECT_THRESHOLD, target_sizes=torch.tensor([[side, side]]))[0]
    boxes, scores = res["boxes"], res["scores"]
    if not len(boxes):
        return []
    boxes[:, 0::2] = boxes[:, 0::2].clamp(0, image.width)
    boxes[:, 1::2] = boxes[:, 1::2].clamp(0, image.height)
    keep = nms(boxes, scores, 0.3)
    boxes, scores = boxes[keep], scores[keep]
    frac = box_area(boxes) / (image.width * image.height)
    ok = (frac > MIN_AREA) & (frac < MAX_AREA)
    boxes, scores, frac = boxes[ok], scores[ok], frac[ok]
    order = torch.argsort(frac, descending=True)[:MAX_CANDIDATES]
    return [(tuple(boxes[i].tolist()), float(scores[i])) for i in order]


@torch.no_grad()
def embed_crops(ai, crops):
    """CLIP embeddings of the cut-outs (one batch) and P(it's a product)."""
    batch = torch.stack([ai.preprocess(ai_engine.pad_to_square(c)) for c in crops]).to(ai.device)
    feats = ai.clip_model.encode_image(batch)
    feats = (feats / feats.norm(dim=-1, keepdim=True)).cpu()
    probs = (100 * feats @ _text_embeddings(ai).T).softmax(-1)
    return feats.numpy().astype(np.float32), probs[:, :len(PRODUCT_TEXT)].sum(-1).tolist()


# ---------------------------------------------------------------- the pipeline

def crop(image, box, margin=CROP_MARGIN):
    x0, y0, x1, y1 = box
    mx, my = (x1 - x0) * margin, (y1 - y0) * margin
    return image.crop((max(0, x0 - mx), max(0, y0 - my), min(image.width, x1 + mx), min(image.height, y1 + my)))


def overlap(a, b):
    """Intersection as a share of the SMALLER box (1.0 = one contains the other)."""
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    small = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return ix / small if small > 0 else 0.0


def choose(found):
    """found: [{box, product_id, similarity, ...}] -> the items in the photo.
    Best match first; overlapping boxes lose; pieces of one product merge."""
    accepted = []
    for item in sorted(found, key=lambda f: -f["similarity"]):
        piece_of = next((a for a in accepted if a["product_id"] and a["product_id"] == item["product_id"]
                         and SAME_ITEM_OVERLAP[0] < overlap(item["box"], a["box"]) < SAME_ITEM_OVERLAP[1]), None)
        if piece_of:
            a, b = piece_of["box"], item["box"]
            piece_of["box"] = (min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3]))
            continue
        if all(overlap(item["box"], a["box"]) < CONFLICT_OVERLAP for a in accepted):
            accepted.append(item)
    return accepted


def _jpeg(image):
    out = io.BytesIO()
    image.save(out, "JPEG", quality=90)
    return out.getvalue()


MAX_MARKED = 12          # boxes the owner may draw on one photo
MIN_MARKED_SIDE = 24     # pixels: smaller boxes are accidental taps


def match_boxes(ai, image_bytes, boxes, keep_scans=True, max_boxes=MAX_MARKED):
    """Items marked by hand: skip the finder and just match each box.
    boxes: [{x, y, width, height}] as fractions of the photo. Same result
    format as scan_many (nothing is background: every box was chosen).
    keep_scans=False (customers): nothing is saved, scan_id is None."""
    if not boxes:
        raise inventory.BadRequest("Mark at least one item")
    if len(boxes) > max_boxes:
        raise inventory.BadRequest(f"Mark at most {max_boxes} items per photo")
    image = ai.load_image(image_bytes)
    width, height = image.size
    pixel_boxes = []
    for b in boxes:
        x0 = min(max(b["x"], 0.0), 1.0) * width
        y0 = min(max(b["y"], 0.0), 1.0) * height
        x1 = min(max(b["x"] + b["width"], 0.0), 1.0) * width
        y1 = min(max(b["y"] + b["height"], 0.0), 1.0) * height
        if x1 - x0 < MIN_MARKED_SIDE or y1 - y0 < MIN_MARKED_SIDE:
            raise inventory.BadRequest("A marked box is too small; draw it around the whole item")
        pixel_boxes.append((x0, y0, x1, y1))

    crops = [image.crop(box) for box in pixel_boxes]  # exactly what the owner marked
    with _lock:
        started = time.time()
        embeddings, product_p = embed_crops(ai, crops)
        took = time.time() - started

    if keep_scans:
        scans.purge_old()
    items = []
    for (x0, y0, x1, y1), embedding, cut, p in zip(pixel_boxes, embeddings, crops, product_p):
        matches = inventory.search_inventory(embedding, top_k=3)
        status, best = inventory.classify_matches(matches)
        items.append({
            "box": {"x": x0 / width, "y": y0 / height, "width": (x1 - x0) / width, "height": (y1 - y0) / height},
            "background": False,
            "status": status,
            "best_match": best,
            "matches": matches,
            "scan_id": scans.save_scan(_jpeg(cut), ".jpg", embedding) if keep_scans else None,
            "looks_like_product": p >= PRODUCT_MIN_P,  # False: an empty wall / table was marked
        })
    return {"width": width, "height": height, "items": items, "dropped": 0,
            "seconds": {"find": 0.0, "recognise": round(took, 1)}}


def scan_many(ai, image_bytes):
    """Find and recognise every product in one photo."""
    image = ai.load_image(image_bytes)
    width, height = image.size
    with _lock:
        started = time.time()
        candidates = detect(image)
        found_at = time.time()
        crops = [crop(image, box) for box, _ in candidates]
        embeddings, product_p = embed_crops(ai, crops) if crops else ([], [])
        recognised_at = time.time()

    found, dropped = [], 0
    for (box, score), embedding, p, cut in zip(candidates, embeddings, product_p, crops):
        if p < PRODUCT_MIN_P:
            dropped += 1  # empty table / shelf / wall
            continue
        matches = inventory.search_inventory(embedding, top_k=3)
        status, best = inventory.classify_matches(matches)
        found.append({"box": box, "original_box": box, "detector_score": score, "embedding": embedding, "crop": cut,
                      "matches": matches, "status": status, "best_match": best,
                      "product_id": matches[0]["product_id"] if matches else None,
                      "similarity": matches[0]["similarity"] if matches else 0.0})

    items = choose(found)
    area = lambda b: (b[2] - b[0]) * (b[3] - b[1])  # noqa: E731
    biggest = max((area(i["box"]) for i in items), default=0)
    scans.purge_old()
    result = []
    for item in sorted(items, key=lambda i: (i["box"][1], i["box"][0])):  # top to bottom, left to right
        x0, y0, x1, y1 = item["box"]
        # merged pieces: cut the whole item out again
        cut = item["crop"] if item["box"] == item["original_box"] else crop(image, item["box"])
        result.append({
            "box": {"x": x0 / width, "y": y0 / height, "width": (x1 - x0) / width, "height": (y1 - y0) / height},
            "background": area(item["box"]) < BACKGROUND_SIZE * biggest,
            "status": item["status"],
            "best_match": item["best_match"],
            "matches": item["matches"],
            # saved like a single scan, so "wrong product?" can teach the AI
            "scan_id": scans.save_scan(_jpeg(cut), ".jpg", item["embedding"]),
        })
    return {
        "width": width,
        "height": height,
        "items": result,
        "dropped": dropped,
        "seconds": {"find": round(found_at - started, 1), "recognise": round(recognised_at - found_at, 1)},
    }
