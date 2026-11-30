"""Temporary storage for scanned photos, so the owner can confirm a match later."""
import json
import time
import uuid

from inventory import DATA_DIR, NotFound

SCANS_DIR = DATA_DIR / "scans"
SCAN_TTL_SECONDS = 24 * 60 * 60

SCANS_DIR.mkdir(parents=True, exist_ok=True)


def _paths(scan_id):
    try:
        scan_id = str(uuid.UUID(scan_id))
    except ValueError:
        raise NotFound("Scan not found or expired")
    return SCANS_DIR / f"{scan_id}.json"


def save_scan(image_bytes, ext, embedding):
    scan_id = str(uuid.uuid4())
    (SCANS_DIR / f"{scan_id}{ext}").write_bytes(image_bytes)
    (SCANS_DIR / f"{scan_id}.json").write_text(json.dumps({
        "ext": ext,
        "created": time.time(),
        "embedding": [float(x) for x in embedding],
    }))
    return scan_id


def get_scan(scan_id):
    """Return (image_bytes, ext, embedding) or raise NotFound."""
    meta_path = _paths(scan_id)
    if not meta_path.exists():
        raise NotFound("Scan not found or expired")
    meta = json.loads(meta_path.read_text())
    image_path = meta_path.with_suffix(meta["ext"])
    if not image_path.exists() or time.time() - meta["created"] > SCAN_TTL_SECONDS:
        raise NotFound("Scan not found or expired")
    return image_path.read_bytes(), meta["ext"], meta["embedding"]


def delete_scan(scan_id):
    meta_path = _paths(scan_id)
    for path in SCANS_DIR.glob(f"{meta_path.stem}.*"):
        path.unlink(missing_ok=True)


def purge_old():
    cutoff = time.time() - SCAN_TTL_SECONDS
    for path in SCANS_DIR.iterdir():
        if path.stat().st_mtime < cutoff:
            path.unlink(missing_ok=True)
