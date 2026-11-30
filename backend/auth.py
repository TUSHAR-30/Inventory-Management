"""Owner login and the rule for who may call what.

- Customers never log in. They may use only endpoints marked with @public.
- Everything else is OWNER-ONLY by default: a new endpoint is protected
  unless it is deliberately marked public.
- The owner logs in with a password (stored only as a salted scrypt hash in
  data/auth.json). A login creates a random session token kept in an HttpOnly
  cookie (page scripts can't read it) for 30 days. Sessions are stored
  server-side (as hashes), so logging out or changing the password ends them.
- Wrong passwords are rate limited per visitor and overall.
"""
import hashlib
import hmac
import ipaddress
import json
import secrets
import threading
import time
from pathlib import Path

from fastapi import HTTPException, Request, Response

DATA_FILE = Path(__file__).resolve().parent / "data" / "auth.json"
COOKIE = "toystock_session"
SESSION_DAYS = 30
MIN_PASSWORD = 8

# Wrong-password limits
PER_CLIENT_FAILS = 5          # then this visitor waits...
PER_CLIENT_LOCK = 5 * 60      # ...5 minutes
GLOBAL_FAILS = 30             # many visitors guessing together: all logins wait...
GLOBAL_WINDOW = 15 * 60
GLOBAL_LOCK = 15 * 60         # ...15 minutes

_lock = threading.Lock()
_failures = {}      # client -> [count, first_failure_time, locked_until]
_global = []        # times of recent failures (any client)
_global_locked_until = 0.0


class LoginRequired(HTTPException):
    def __init__(self):
        super().__init__(401, "Please log in as the shop owner")


# ---------------------------------------------------------------- who may call what

def public(endpoint):
    """Mark an endpoint as open to customers (no login). Put it BELOW @app.get/post."""
    endpoint.public = True
    return endpoint


def guard(request: Request):
    """App-wide dependency: owner-only unless the endpoint is marked @public."""
    endpoint = request.scope.get("endpoint")
    if getattr(endpoint, "public", False):
        return
    if not is_owner(request):
        raise LoginRequired()


def is_owner(request: Request):
    token = request.cookies.get(COOKIE)
    if not token:
        return False
    with _lock:
        data = _read()
        session = data["sessions"].get(_digest(token))
        return bool(session and session["expires"] > time.time())


def client_id(request: Request):
    """The visitor's address. Behind a Cloudflare tunnel every request comes
    from 127.0.0.1, so use the address Cloudflare reports."""
    return (request.headers.get("cf-connecting-ip")
            or request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            or (request.client.host if request.client else "unknown"))


# ---------------------------------------------------------------- storage

def _read():
    try:
        data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        data = {}
    data.setdefault("password", None)
    data.setdefault("sessions", {})
    return data


def _write(data):
    now = time.time()
    data["sessions"] = {k: v for k, v in data["sessions"].items() if v["expires"] > now}
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    temp = DATA_FILE.with_suffix(".json.tmp")
    temp.write_text(json.dumps(data, indent=1), encoding="utf-8")
    temp.replace(DATA_FILE)


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    key = hashlib.scrypt(password.encode(), salt=salt, n=2 ** 14, r=8, p=1, dklen=32)
    return {"salt": salt.hex(), "hash": key.hex(), "scheme": "scrypt-16384-8-1"}


def _password_ok(stored, password):
    if not stored:
        return False
    attempt = _hash_password(password, bytes.fromhex(stored["salt"]))
    return hmac.compare_digest(attempt["hash"], stored["hash"])


def _check_new_password(password):
    if len(password) < MIN_PASSWORD:
        raise HTTPException(400, f"Use at least {MIN_PASSWORD} characters")
    if password.strip() != password or not password.strip():
        raise HTTPException(400, "The password can't start or end with spaces")


# ---------------------------------------------------------------- sessions

def _start_session(response: Response, request: Request, data):
    token = secrets.token_urlsafe(32)
    data["sessions"][_digest(token)] = {
        "created": time.time(),
        "expires": time.time() + SESSION_DAYS * 86400,
        "device": request.headers.get("user-agent", "")[:120],
    }
    secure = (request.headers.get("x-forwarded-proto") or request.url.scheme) == "https"
    response.set_cookie(COOKIE, token, max_age=SESSION_DAYS * 86400, httponly=True,
                        samesite="lax", secure=secure, path="/")


def status(request: Request):
    with _lock:
        setup_needed = _read()["password"] is None
    return {"owner": is_owner(request), "setup_needed": setup_needed}


def from_shop_network(request: Request):
    """True for the shop PC and phones on the shop Wi-Fi; False for anyone
    coming through an internet tunnel (Cloudflare adds its own headers)."""
    if request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for"):
        return False
    try:
        address = ipaddress.ip_address(request.client.host if request.client else "")
    except ValueError:
        return False
    return address.is_private or address.is_loopback


def setup(request: Request, response: Response, password: str):
    """First run only: choose the owner password (and log in). Allowed only
    from the shop's own network, so nobody online can claim the shop first."""
    if not from_shop_network(request):
        raise HTTPException(403, "Set the owner password from the shop's Wi-Fi first.")
    _check_new_password(password)
    with _lock:
        data = _read()
        if data["password"] is not None:
            raise HTTPException(409, "The owner password is already set. Log in instead.")
        data["password"] = _hash_password(password)
        _start_session(response, request, data)
        _write(data)


def login(request: Request, response: Response, password: str):
    client = client_id(request)
    _check_not_locked(client)
    with _lock:
        data = _read()
        if data["password"] is None:
            raise HTTPException(409, "No owner password yet. Set one first.")
        ok = _password_ok(data["password"], password)
        if ok:
            _failures.pop(client, None)
            _start_session(response, request, data)
            _write(data)
            return
    _record_failure(client)
    raise HTTPException(401, "Wrong password")


def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token:
        with _lock:
            data = _read()
            data["sessions"].pop(_digest(token), None)
            _write(data)
    response.delete_cookie(COOKIE, path="/")


def change_password(request: Request, response: Response, current: str, new: str):
    """Owner only. Ends every other login (e.g. a lost phone), keeps this one."""
    _check_new_password(new)
    client = client_id(request)
    _check_not_locked(client)
    with _lock:
        data = _read()
        if not _password_ok(data["password"], current):
            wrong = True
        else:
            wrong = False
            data["password"] = _hash_password(new)
            data["sessions"] = {}
            _start_session(response, request, data)
            _write(data)
    if wrong:
        _record_failure(client)
        raise HTTPException(401, "The current password is wrong")


# ---------------------------------------------------------------- guessing protection

def _check_not_locked(client):
    now = time.time()
    with _lock:
        if _global_locked_until > now:
            wait = int(_global_locked_until - now) // 60 + 1
            raise HTTPException(429, f"Too many wrong passwords. Try again in {wait} min.")
        entry = _failures.get(client)
        if entry and entry[2] > now:
            wait = int(entry[2] - now) // 60 + 1
            raise HTTPException(429, f"Too many wrong passwords. Try again in {wait} min.")


def _record_failure(client):
    global _global_locked_until
    now = time.time()
    with _lock:
        entry = _failures.setdefault(client, [0, now, 0.0])
        if now - entry[1] > PER_CLIENT_LOCK:  # old failures are forgotten
            entry[:] = [0, now, 0.0]
        entry[0] += 1
        if entry[0] >= PER_CLIENT_FAILS:
            entry[:] = [0, now, now + PER_CLIENT_LOCK]
        _global.append(now)
        while _global and now - _global[0] > GLOBAL_WINDOW:
            _global.pop(0)
        if len(_global) >= GLOBAL_FAILS:
            _global_locked_until = now + GLOBAL_LOCK
            _global.clear()
