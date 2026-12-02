"""Photo storage. Keys look like "PRODUCTS/<folder>/<file>" or "GALLERY/<id>.jpg".

Two places a photo can live, chosen in backend/.env:
  - S3_BUCKET set   -> S3-compatible storage (Supabase Storage, Cloudflare R2, AWS S3).
                       Reads are cached on local disk (photo keys never change content:
                       an edited photo gets a new file name).
  - not set         -> the backend/public folder, as before (also used by the tests).
"""
import mimetypes
import shutil
import threading
from pathlib import Path, PurePosixPath

import config

BASE_DIR = Path(__file__).resolve().parent
LOCAL_ROOT = BASE_DIR / "public"
CACHE_DIR = BASE_DIR / "data" / "media-cache"


class Missing(FileNotFoundError):
    pass


def clean_key(key):
    """Reject anything that could escape the storage area."""
    key = str(key).replace("\\", "/").strip("/")
    parts = PurePosixPath(key).parts
    if not parts or any(p in ("", ".", "..") for p in parts) or ":" in parts[0]:
        raise ValueError(f"Invalid media key: {key!r}")
    return "/".join(parts)


def content_type(key):
    return mimetypes.guess_type(key)[0] or "application/octet-stream"


class LocalMedia:
    kind = "local"

    def __init__(self, root):
        self.root = Path(root).resolve()

    def _path(self, key):
        # clean_key already refuses "..", absolute paths and drive letters, so the
        # result is always inside root. (No resolve(): on Windows it can return a
        # different spelling of the path while other threads create folders.)
        return self.root.joinpath(*clean_key(key).split("/"))

    def put(self, key, data):
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def get(self, key):
        path = self._path(key)
        if not path.is_file():
            raise Missing(key)
        return path.read_bytes()

    def exists(self, key):
        return self._path(key).is_file()

    def delete(self, key):
        self._path(key).unlink(missing_ok=True)

    def delete_prefix(self, prefix):
        path = self._path(prefix)
        if path.is_dir():
            shutil.rmtree(path)

    def list_keys(self, prefix):
        base = self._path(prefix)
        if not base.is_dir():
            return []
        return sorted(str(p.relative_to(self.root)).replace("\\", "/") for p in base.rglob("*") if p.is_file())


class S3Media:
    kind = "s3"

    def __init__(self, bucket, endpoint, region, key_id, secret, cache_dir=CACHE_DIR):
        import boto3
        from botocore.config import Config
        self.bucket = bucket
        self.client = boto3.client(
            "s3", endpoint_url=endpoint or None, region_name=region or None,
            aws_access_key_id=key_id or None, aws_secret_access_key=secret or None,
            config=Config(s3={"addressing_style": "path"}, connect_timeout=10, read_timeout=30,
                          retries={"max_attempts": 3, "mode": "standard"}))
        self.cache = LocalMedia(cache_dir)
        self._lock = threading.Lock()

    def _missing(self, error):
        code = str(getattr(error, "response", {}).get("Error", {}).get("Code", ""))
        return code in ("NoSuchKey", "404", "NotFound")

    def put(self, key, data):
        key = clean_key(key)
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type(key))
        self.cache.put(key, data)

    def get(self, key):
        key = clean_key(key)
        try:
            return self.cache.get(key)
        except Missing:
            pass
        from botocore.exceptions import ClientError
        try:
            data = self.client.get_object(Bucket=self.bucket, Key=key)["Body"].read()
        except ClientError as error:
            if self._missing(error):
                raise Missing(key)
            raise
        with self._lock:
            self.cache.put(key, data)
        return data

    def exists(self, key):
        key = clean_key(key)
        if self.cache.exists(key):
            return True
        from botocore.exceptions import ClientError
        try:
            self.client.head_object(Bucket=self.bucket, Key=key)
            return True
        except ClientError as error:
            if self._missing(error):
                return False
            raise

    def delete(self, key):
        key = clean_key(key)
        self.client.delete_object(Bucket=self.bucket, Key=key)
        self.cache.delete(key)

    def delete_prefix(self, prefix):
        keys = self.list_keys(prefix)
        for start in range(0, len(keys), 1000):
            batch = keys[start:start + 1000]
            self.client.delete_objects(Bucket=self.bucket,
                                       Delete={"Objects": [{"Key": k} for k in batch], "Quiet": True})
        self.cache.delete_prefix(prefix)

    def list_keys(self, prefix):
        prefix = clean_key(prefix) + "/"
        keys = []
        for page in self.client.get_paginator("list_objects_v2").paginate(Bucket=self.bucket, Prefix=prefix):
            keys.extend(item["Key"] for item in page.get("Contents", []))
        return sorted(k for k in keys if not k.endswith("/") and not k.endswith(".emptyFolderPlaceholder"))


_state = {"store": None}
_lock = threading.Lock()


def store():
    with _lock:
        if _state["store"] is None:
            bucket = config.get("S3_BUCKET")
            _state["store"] = S3Media(bucket, config.get("S3_ENDPOINT"), config.get("S3_REGION"),
                                      config.get("S3_ACCESS_KEY_ID"), config.get("S3_SECRET_ACCESS_KEY")) \
                if bucket else LocalMedia(LOCAL_ROOT)
        return _state["store"]


def use(new_store):
    """Swap the storage (tests use a temporary local folder)."""
    with _lock:
        _state["store"] = new_store
    return new_store


def put(key, data):
    store().put(key, data)


def get(key):
    return store().get(key)


def exists(key):
    return store().exists(key)


def delete(key):
    store().delete(key)


def delete_prefix(prefix):
    store().delete_prefix(prefix)


def list_keys(prefix):
    return store().list_keys(prefix)
