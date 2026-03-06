"""
Auth module — DynamoDB + JWT + bcrypt
Mounted as /api/auth on the main FastAPI app.
Session tracking via Redis (or in-memory fallback).
"""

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

router = APIRouter(prefix="/api/auth", tags=["auth"])

# ── Config ──────────────────────────────────────────────────────────────────
JWT_SECRET = os.getenv("JWT_SECRET") or "change-me-in-production-please"
JWT_ALGORITHM = "HS256"
JWT_EXPIRY_HOURS = 72
TABLE_NAME = os.getenv("DYNAMO_AUTH_TABLE", "careertwin_users")
AWS_REGION = os.getenv("AWS_REGION", "us-east-1")

bearer_scheme = HTTPBearer()

# ── DynamoDB resource ──────────────────────────────────────────────────────
_dynamo = boto3.resource("dynamodb", region_name=AWS_REGION)
_table = _dynamo.Table(TABLE_NAME)

# ── In-memory auth session store (fallback when Redis is down) ─────────────
_auth_sessions: dict[str, dict] = {}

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
    # Track active session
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
    try:
        _table.put_item(
            Item={
                "user_email": body.email,
                "id": user_id,
                "name": body.name,
                "password_hash": hashed,
                "created_at": int(time.time()),
            },
            ConditionExpression="attribute_not_exists(user_email)",
        )
    except ClientError as exc:
        if exc.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise HTTPException(status_code=400, detail="Email already registered")
        raise
    token = _create_token(user_id, body.email)
    return AuthResponse(token=token, user=UserOut(id=user_id, name=body.name, email=body.email))


@router.post("/login", response_model=AuthResponse)
def login(body: LoginBody):
    resp = _table.get_item(Key={"user_email": body.email})
    item = resp.get("Item")
    if not item:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if not bcrypt.checkpw(body.password.encode(), item["password_hash"].encode()):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    token = _create_token(item["id"], item["user_email"])
    return AuthResponse(token=token, user=UserOut(id=item["id"], name=item["name"], email=item["user_email"]))


@router.get("/me", response_model=UserOut)
def me(cred: HTTPAuthorizationCredentials = Depends(bearer_scheme)):
    data = _decode_token(cred.credentials)          # validates session
    payload = _decode_token_full(cred.credentials)   # get full claims
    email = payload.get("email")
    if not email:
        raise HTTPException(status_code=401, detail="Token missing email claim")
    resp = _table.get_item(Key={"user_email": email})
    item = resp.get("Item")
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
