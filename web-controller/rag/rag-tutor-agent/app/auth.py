"""
Auth module — DynamoDB + Redis cache + JWT + bcrypt
Mounted as /api/auth on the main FastAPI app.
Lookup order: Redis cache → DynamoDB. Writes go to both.
"""

import json
import logging
import os
import time
import datetime
import uuid

import bcrypt
import boto3
import jwt
from botocore.exceptions import ClientError
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel

try:
    from app.redis_store import _get_redis, _mem_sessions
except ModuleNotFoundError:
    from redis_store import _get_redis, _mem_sessions

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth"])

# ── Config ──────────────────────────────────────────────────────────────────
JWT_SECRET = os.getenv("JWT_SECRET") or "change-me-in-production-please"
JWT_ALGORITHM = "HS256"
JWT_EXPIRY_HOURS = 72
TABLE_NAME = os.getenv("DYNAMO_AUTH_TABLE", "careertwin_users")
AWS_REGION = os.getenv("AWS_REGION", "us-east-1")

bearer_scheme = HTTPBearer()

# ── DynamoDB resource ──────────────────────────────────────────────────────
try:
    _dynamo = boto3.resource("dynamodb", region_name=AWS_REGION)
    _table = _dynamo.Table(TABLE_NAME)
except Exception:
    _dynamo = None
    _table = None
    log.warning("DynamoDB unavailable — running with Redis/in-memory only")

# ── In-memory fallback stores ──────────────────────────────────────────────
_auth_sessions: dict[str, dict] = {}
_mem_users: dict[str, dict] = {}  # keyed by email

# ── User store helpers (Redis cache → DynamoDB → in-memory) ────────────────

def _cache_user(user: dict):
    """Write user record into Redis cache."""
    r = _get_redis()
    if r:
        r.set(f"user:{user['user_email']}", json.dumps(user))


def _save_user(user: dict):
    """Persist user to DynamoDB and cache in Redis."""
    email = user["user_email"]
    dynamo_ok = False
    # DynamoDB (primary)
    if _table:
        try:
            _table.put_item(
                Item=user,
                ConditionExpression="attribute_not_exists(user_email)",
            )
            dynamo_ok = True
        except ClientError as exc:
            code = exc.response["Error"]["Code"]
            if code == "ConditionalCheckFailedException":
                raise HTTPException(status_code=400, detail="Email already registered")
            # AccessDeniedException or other transient errors → fall back
            log.warning("DynamoDB put_item failed (%s) — falling back to local store", code)
    # In-memory fallback (if DynamoDB unavailable or errored)
    if not dynamo_ok:
        if email in _mem_users:
            raise HTTPException(status_code=400, detail="Email already registered")
        _mem_users[email] = user
    # Redis cache
    _cache_user(user)


def _get_user(email: str) -> dict | None:
    """Redis cache → DynamoDB → in-memory."""
    # 1. Redis cache
    r = _get_redis()
    if r:
        data = r.get(f"user:{email}")
        if data:
            return json.loads(data)
    # 2. DynamoDB
    if _table:
        try:
            resp = _table.get_item(Key={"user_email": email})
            item = resp.get("Item")
            if item:
                # Convert Decimal values from DynamoDB to int/str for JSON
                item = {k: (int(v) if hasattr(v, 'as_integer_ratio') else str(v) if not isinstance(v, str) else v) for k, v in item.items()}
                _cache_user(item)  # warm cache
                return item
        except ClientError:
            log.warning("DynamoDB get_item failed for %s — skipping", email)
    # 3. In-memory fallback
    return _mem_users.get(email)


def _user_exists(email: str) -> bool:
    return _get_user(email) is not None

# ── Pydantic models ────────────────────────────────────────────────────────

class RegisterBody(BaseModel):
    name: str
    email: str
    password: str

class LoginBody(BaseModel):
    email: str
    password: str

class UserOut(BaseModel):
    id: str
    name: str
    email: str

class AuthResponse(BaseModel):
    token: str
    user: UserOut

# ── JWT helpers ─────────────────────────────────────────────────────────────

def _create_token(user_id: str, email: str) -> str:
    session_id = uuid.uuid4().hex[:16]
    payload = {
        "sub": user_id,
        "email": email,
        "sid": session_id,
        "exp": datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=JWT_EXPIRY_HOURS),
    }
    token = jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)
    _store_auth_session(session_id, user_id)
    return token


def _store_auth_session(session_id: str, user_id: str):
    """Store an active auth session in Redis or in-memory."""
    r = _get_redis()
    key = f"auth_session:{session_id}"
    ttl = JWT_EXPIRY_HOURS * 3600
    if r:
        r.setex(key, ttl, user_id)
    else:
        _auth_sessions[session_id] = {"user_id": user_id, "expires": time.time() + ttl}


def _invalidate_auth_session(session_id: str):
    """Remove an auth session (logout)."""
    r = _get_redis()
    key = f"auth_session:{session_id}"
    if r:
        r.delete(key)
    else:
        _auth_sessions.pop(session_id, None)


def _is_session_valid(session_id: str) -> bool:
    """Check if an auth session is still valid."""
    r = _get_redis()
    key = f"auth_session:{session_id}"
    if r:
        return r.exists(key) > 0
    else:
        entry = _auth_sessions.get(session_id)
        if not entry:
            return False
        if entry["expires"] < time.time():
            _auth_sessions.pop(session_id, None)
            return False
        return True


def _decode_token(token: str) -> str:
    try:
        data = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        session_id = data.get("sid")
        if session_id and not _is_session_valid(session_id):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired or logged out")
        return str(data["sub"])
    except (jwt.ExpiredSignatureError, jwt.InvalidTokenError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))


def _decode_token_full(token: str) -> dict:
    """Decode token and return full payload (sub + sid)."""
    try:
        data = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
        return data
    except (jwt.ExpiredSignatureError, jwt.InvalidTokenError) as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))


def _get_current_user_id(cred: HTTPAuthorizationCredentials = Depends(bearer_scheme)) -> str:
    return _decode_token(cred.credentials)

# ── Routes ──────────────────────────────────────────────────────────────────

@router.post("/register", response_model=AuthResponse)
def register(body: RegisterBody):
    user_id = str(uuid.uuid4())
    hashed = bcrypt.hashpw(body.password.encode(), bcrypt.gensalt()).decode()
    user_record = {
        "user_email": body.email,
        "id": user_id,
        "name": body.name,
        "password_hash": hashed,
        "created_at": int(time.time()),
    }
    _save_user(user_record)  # raises 400 if email already exists
    token = _create_token(user_id, body.email)
    return AuthResponse(token=token, user=UserOut(id=user_id, name=body.name, email=body.email))


@router.post("/login", response_model=AuthResponse)
def login(body: LoginBody):
    item = _get_user(body.email)
    if not item:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not bcrypt.checkpw(body.password.encode(), item["password_hash"].encode()):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    token = _create_token(item["id"], item["user_email"])
    return AuthResponse(token=token, user=UserOut(id=item["id"], name=item["name"], email=item["user_email"]))


@router.get("/me", response_model=UserOut)
def me(cred: HTTPAuthorizationCredentials = Depends(bearer_scheme)):
    _decode_token(cred.credentials)                  # validates session
    payload = _decode_token_full(cred.credentials)   # get full claims
    email = payload.get("email")
    if not email:
        raise HTTPException(status_code=401, detail="Token missing email claim")
    item = _get_user(email)
    if not item:
        raise HTTPException(status_code=404, detail="User not found")
    return UserOut(id=item["id"], name=item["name"], email=item["user_email"])


@router.post("/logout")
def logout(cred: HTTPAuthorizationCredentials = Depends(bearer_scheme)):
    """Invalidate the current session so the token cannot be reused."""
    data = _decode_token_full(cred.credentials)
    session_id = data.get("sid")
    if session_id:
        _invalidate_auth_session(session_id)
    return {"message": "Logged out"}
