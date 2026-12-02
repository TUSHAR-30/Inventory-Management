"""Shared test setup: a brand-new database schema (dropped when the test ends;
the real tables are never touched) and a temporary local photo folder.

Needs DATABASE_URL (or TEST_DATABASE_URL) in backend/.env."""
import tempfile
from pathlib import Path

import db
import media


def use_temp_storage():
    """Returns the temporary photo folder; product photos go in <it>/PRODUCTS."""
    db.use_test_schema()
    root = Path(tempfile.mkdtemp())
    (root / "PRODUCTS").mkdir()
    media.use(media.LocalMedia(root))
    return root


def edit_order(order_id, change):
    """Rewrite a stored order (to fake history): change(order) edits it in place."""
    import orders
    with db.connect() as conn:
        order = orders._find_order(conn, order_id)
        change(order)
        orders._save_order(conn, order)
