"""API CENTRAL: autenticação, lojas, auditorias, anexos e histórico compartilhado."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, Table, Column, create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker


DATABASE_URL = os.environ.get("DATABASE_URL", "sqlite:///./both-central-dev.db")
JWT_SECRET = os.environ.get("BOTH_JWT_SECRET", "")
FILE_ROOT = Path(os.environ.get("BOTH_FILE_ROOT", "./data/audits")).resolve()
TOKEN_TTL_SECONDS = 8 * 60 * 60
MAX_UPLOAD_BYTES = 100 * 1024 * 1024

if not JWT_SECRET:
    if not DATABASE_URL.startswith("sqlite"):
        raise RuntimeError("BOTH_JWT_SECRET must be configured for a central database.")
    JWT_SECRET = secrets.token_urlsafe(48)

engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)
app = FastAPI(title="Both Central API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in os.environ.get(
        "BOTH_CORS_ORIGINS", "http://localhost:8000,http://127.0.0.1:8000,http://localhost:5500,https://hermes-ecaflip.github.io"
    ).split(",") if origin.strip()],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT"],
    allow_headers=["Authorization", "Content-Type"],
)
bearer = HTTPBearer(auto_error=False)

# Base declarativa usada pelo SQLAlchemy para mapear as tabelas.
class Base(DeclarativeBase):
    pass


user_shops = Table(
    "user_shops", Base.metadata,
    Column("user_id", ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Column("shop_id", ForeignKey("shops.id", ondelete="CASCADE"), primary_key=True),
)


# Representa uma loja cadastrada no serviço central.
class Shop(Base):
    __tablename__ = "shops"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    name: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    users: Mapped[list["User"]] = relationship(secondary=user_shops, back_populates="shops")


# Representa um usuário e seu vínculo de acesso à loja.
class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(256), nullable=False)
    role: Mapped[str] = mapped_column(String(20), default="auditor", nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    shops: Mapped[list[Shop]] = relationship(secondary=user_shops, back_populates="users")


# Armazena os metadados e o estado de uma auditoria central.
class Audit(Base):
    __tablename__ = "audits"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    shop_id: Mapped[str] = mapped_column(ForeignKey("shops.id"), index=True, nullable=False)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="created", index=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)
    total_sales: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duration_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    summary: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    results: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    revision: Mapped[int] = mapped_column(Integer, default=1, nullable=False)


# Registra arquivos anexados a uma auditoria.
class AuditFile(Base):
    __tablename__ = "audit_files"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    audit_id: Mapped[str] = mapped_column(ForeignKey("audits.id", ondelete="CASCADE"), index=True, nullable=False)
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    media_type: Mapped[str] = mapped_column(String(120), nullable=False)
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False)


# Armazena eventos e checkpoints do processamento.
class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    audit_id: Mapped[str] = mapped_column(ForeignKey("audits.id", ondelete="CASCADE"), index=True, nullable=False)
    actor_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    event_type: Mapped[str] = mapped_column(String(50), nullable=False)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)


# Fornece uma sessão de banco de dados para a requisição.
def get_db():
    with SessionLocal() as session:
        yield session


# Codifica bytes em Base64 para transporte pela API.
def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


# Gera o hash seguro usado para armazenar senhas.
def _password_hash(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return "scrypt$" + _b64(salt) + "$" + _b64(digest)


# Compara a senha informada com o hash armazenado.
def _verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, salt, expected = stored.split("$", 2)
        if algorithm != "scrypt":
            return False
        actual = hashlib.scrypt(password.encode(), salt=base64.urlsafe_b64decode(salt + "=="), n=2**14, r=8, p=1)
        return hmac.compare_digest(_b64(actual), expected)
    except (ValueError, TypeError):
        return False


# Gera o token de autenticação do usuário.
def _token(user: User) -> str:
    header = _b64(b'{"alg":"HS256","typ":"JWT"}')
    payload = _b64(json.dumps({"sub": user.id, "exp": int(time.time()) + TOKEN_TTL_SECONDS}, separators=(",", ":")).encode())
    signature = _b64(hmac.new(JWT_SECRET.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest())
    return f"{header}.{payload}.{signature}"


# Valida o token e identifica o usuário autenticado.
def _authenticated(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(401, "Autenticação necessária", headers={"WWW-Authenticate": "Bearer"})
    try:
        header, payload, signature = credentials.credentials.split(".")
        expected = _b64(hmac.new(JWT_SECRET.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, expected):
            raise ValueError("signature")
        claims = json.loads(base64.urlsafe_b64decode(payload + "=="))
        if int(claims["exp"]) < int(time.time()):
            raise ValueError("expired")
        user = db.get(User, claims["sub"])
        if not user or not user.active:
            raise ValueError("inactive")
        return user
    except Exception:
        raise HTTPException(401, "Sessão inválida ou expirada", headers={"WWW-Authenticate": "Bearer"})


# Restringe a operação aos usuários administradores.
def _admin(user: User = Depends(_authenticated)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "Permissão de administrador necessária")
    return user


# Confere a existência da auditoria e a permissão do usuário.
def _accessible_audit(db: Session, user: User, audit_id: str) -> Audit:
    audit = db.get(Audit, audit_id)
    if not audit or (user.role != "admin" and audit.shop_id not in {shop.id for shop in user.shops}):
        raise HTTPException(404, "Auditoria não encontrada")
    return audit


class LoginInput(BaseModel):
    email: str
    password: str


class ShopInput(BaseModel):
    name: str = Field(min_length=2, max_length=160)


class UserInput(BaseModel):
    email: str
    password: str = Field(min_length=12, max_length=256)
    role: str = "auditor"
    shop_ids: list[str] = []


class AuditInput(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    shop_id: str
    status: str = "running"
    total_sales: int = Field(ge=0)
    duration_seconds: int = Field(default=0, ge=0)
    summary: dict[str, Any] = {}
    results: list[dict[str, Any]] = []
    revision: int | None = Field(default=None, ge=1)


class AuditUpdate(BaseModel):
    status: str
    total_sales: int = Field(ge=0)
    duration_seconds: int = Field(default=0, ge=0)
    summary: dict[str, Any] = {}
    results: list[dict[str, Any]] = []
    revision: int | None = Field(default=None, ge=1)

class AuditCheckpoint(BaseModel):
    revision: int = Field(ge=1)
    status: str
    total_sales: int = Field(ge=0)
    duration_seconds: int = Field(default=0, ge=0)
    summary: dict[str, Any] = {}
    results: list[dict[str, Any]] = []


@app.on_event("startup")
# Cria as tabelas e prepara o banco do serviço central.
def initialize():
    # Local integration tests/dev bootstrap; deployed databases use Alembic.
    if DATABASE_URL.startswith("sqlite"):
        Base.metadata.create_all(engine)
    email, password = os.environ.get("BOTH_BOOTSTRAP_ADMIN_EMAIL"), os.environ.get("BOTH_BOOTSTRAP_ADMIN_PASSWORD")
    if email and password:
        with SessionLocal() as db:
            if not db.scalar(select(User).where(User.email == email.lower())):
                db.add(User(email=email.lower(), password_hash=_password_hash(password), role="admin"))
                db.commit()


@app.get("/health")
# Informa se a API central está respondendo.
def health():
    return {"ok": True, "service": "both-central-api"}


@app.post("/api/auth/login")
# Valida as credenciais e inicia uma sessão.
def login(payload: LoginInput, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == payload.email.strip().lower()))
    if not user or not user.active or not _verify_password(payload.password, user.password_hash):
        raise HTTPException(401, "E-mail ou senha inválidos")
    return {"access_token": _token(user), "token_type": "bearer", "expires_in": TOKEN_TTL_SECONDS,
            "user": {"id": user.id, "email": user.email, "role": user.role, "shop_ids": [shop.id for shop in user.shops]}}


@app.get("/api/auth/me")
# Retorna os dados básicos do usuário autenticado.
def current_user(user: User = Depends(_authenticated)):
    return {"id": user.id, "email": user.email, "role": user.role,
            "shop_ids": [shop.id for shop in user.shops]}


@app.get("/api/shops")
# Lista as lojas que o usuário atual pode acessar.
def list_shops(user: User = Depends(_authenticated), db: Session = Depends(get_db)):
    if user.role == "admin":
        shops = db.scalars(select(Shop).where(Shop.active.is_(True)).order_by(Shop.name)).all()
    else:
        shops = sorted((shop for shop in user.shops if shop.active), key=lambda shop: shop.name.casefold())
    return [{"id": shop.id, "name": shop.name} for shop in shops]


@app.post("/api/admin/shops")
# Cadastra uma nova loja no serviço central.
def create_shop(payload: ShopInput, _: User = Depends(_admin), db: Session = Depends(get_db)):
    if db.scalar(select(Shop).where(Shop.name == payload.name.strip())):
        raise HTTPException(409, "Loja já cadastrada")
    shop = Shop(name=payload.name.strip())
    db.add(shop)
    db.commit()
    return {"id": shop.id, "name": shop.name}


@app.post("/api/admin/users")
# Cadastra um usuário e define seu perfil de acesso.
def create_user(payload: UserInput, _: User = Depends(_admin), db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    if payload.role not in {"admin", "auditor"}:
        raise HTTPException(422, "Perfil inválido")
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "Usuário já cadastrado")
    shops = list(db.scalars(select(Shop).where(Shop.id.in_(payload.shop_ids)))) if payload.shop_ids else []
    if len(shops) != len(set(payload.shop_ids)):
        raise HTTPException(422, "Uma ou mais lojas não existem")
    user = User(email=email, password_hash=_password_hash(payload.password), role=payload.role, shops=shops)
    db.add(user)
    db.commit()
    return {"id": user.id, "email": user.email, "role": user.role, "shop_ids": [shop.id for shop in shops]}


@app.post("/api/audits")
# Cria uma auditoria central para o usuário e loja atuais.
def create_audit(payload: AuditInput, user: User = Depends(_authenticated), db: Session = Depends(get_db)):
    if user.role != "admin" and payload.shop_id not in {shop.id for shop in user.shops}:
        raise HTTPException(403, "Sem acesso à loja selecionada")
    shop = db.get(Shop, payload.shop_id)
    if not shop or not shop.active:
        raise HTTPException(422, "Loja selecionada não existe ou está inativa")
    existing = db.get(Audit, payload.id)
    if existing:
        if not (user.role == "admin" or existing.shop_id in {shop.id for shop in user.shops}):
            raise HTTPException(404, "Auditoria não encontrada")
        if existing.shop_id != payload.shop_id:
            raise HTTPException(409, "A auditoria pertence a outra loja")
        if payload.revision is not None:
            if payload.revision < existing.revision:
                return {"id": existing.id, "status": existing.status, "created_at": existing.created_at,
                        "revision": existing.revision, "idempotent": True}
            if payload.revision == existing.revision:
                return {"id": existing.id, "status": existing.status, "created_at": existing.created_at,
                        "revision": existing.revision, "idempotent": True}
            if payload.revision > existing.revision + 1:
                raise HTTPException(409, "Checkpoint recebido fora de sequência")
            existing.revision = payload.revision
        else:
            existing.revision += 1
        existing.status = payload.status
        existing.total_sales = payload.total_sales
        existing.duration_seconds = payload.duration_seconds
        existing.summary = payload.summary
        existing.results = payload.results
        db.add(AuditEvent(audit_id=existing.id, actor_id=user.id, event_type="checkpointed",
                          details={"status": existing.status, "revision": existing.revision, "idempotent": True}))
        db.commit()
        return {"id": existing.id, "status": existing.status, "created_at": existing.created_at,
                "revision": existing.revision, "idempotent": True}
    audit = Audit(id=payload.id, shop_id=payload.shop_id, created_by=user.id, status=payload.status,
                  total_sales=payload.total_sales, duration_seconds=payload.duration_seconds,
                  summary=payload.summary, results=payload.results, revision=1)
    db.add(audit)
    db.add(AuditEvent(audit_id=audit.id, actor_id=user.id, event_type="created", details={"status": audit.status}))
    db.commit()
    return {"id": audit.id, "status": audit.status, "created_at": audit.created_at}


@app.put("/api/audits/{audit_id}")
# Atualiza os dados e o estado de uma auditoria existente.
def update_audit(audit_id: str, payload: AuditUpdate, user: User = Depends(_authenticated), db: Session = Depends(get_db)):
    audit = _accessible_audit(db, user, audit_id)
    if payload.revision is not None:
        if payload.revision < audit.revision:
            return {"id": audit.id, "status": audit.status, "updated_at": audit.updated_at,
                    "revision": audit.revision, "idempotent": True}
        if payload.revision > audit.revision + 1:
            raise HTTPException(409, "Checkpoint recebido fora de sequência")
        if payload.revision == audit.revision:
            return {"id": audit.id, "status": audit.status, "updated_at": audit.updated_at,
                    "revision": audit.revision, "idempotent": True}
        audit.revision = payload.revision
    previous = audit.status
    audit.status, audit.total_sales = payload.status, payload.total_sales
    audit.duration_seconds = payload.duration_seconds
    audit.summary, audit.results = payload.summary, payload.results
    db.add(AuditEvent(audit_id=audit.id, actor_id=user.id, event_type="updated",
                      details={"from": previous, "to": payload.status, "total_sales": payload.total_sales}))
    db.commit()
    return {"id": audit.id, "status": audit.status, "updated_at": audit.updated_at, "revision": audit.revision}


@app.get("/api/audits")
# Lista as auditorias visíveis para o usuário.
def list_audits(user: User = Depends(_authenticated), db: Session = Depends(get_db)):
    query = select(Audit).order_by(Audit.created_at.desc())
    if user.role != "admin":
        shop_ids = [shop.id for shop in user.shops]
        if not shop_ids:
            return []
        query = query.where(Audit.shop_id.in_(shop_ids))
    audits = db.scalars(query).all()
    return [{"id": a.id, "shop_id": a.shop_id, "created_by": a.created_by, "status": a.status,
             "created_at": a.created_at, "updated_at": a.updated_at, "total_sales": a.total_sales,
             "duration_seconds": a.duration_seconds, "summary": a.summary, "revision": a.revision}
            for a in audits]


@app.get("/api/audits/{audit_id}")
# Retorna os dados completos de uma auditoria.
def get_audit(audit_id: str, user: User = Depends(_authenticated), db: Session = Depends(get_db)):
    audit = _accessible_audit(db, user, audit_id)
    return {"id": audit.id, "shop_id": audit.shop_id, "created_by": audit.created_by, "status": audit.status,
            "created_at": audit.created_at, "updated_at": audit.updated_at, "total_sales": audit.total_sales,
            "duration_seconds": audit.duration_seconds,
            "summary": audit.summary, "results": audit.results, "revision": audit.revision}


@app.get("/api/audits/{audit_id}/events")
# Lista o histórico de eventos da auditoria.
def list_audit_events(audit_id: str, user: User = Depends(_authenticated), db: Session = Depends(get_db)):
    audit = _accessible_audit(db, user, audit_id)
    events = db.scalars(select(AuditEvent).where(AuditEvent.audit_id == audit.id).order_by(AuditEvent.created_at)).all()
    return [{"id": event.id, "actor_id": event.actor_id, "event_type": event.event_type,
             "details": event.details, "created_at": event.created_at} for event in events]


@app.get("/api/audits/{audit_id}/files")
# Lista os arquivos anexados à auditoria.
def list_audit_files(audit_id: str, user: User = Depends(_authenticated), db: Session = Depends(get_db)):
    audit = _accessible_audit(db, user, audit_id)
    files = db.scalars(select(AuditFile).where(AuditFile.audit_id == audit.id).order_by(AuditFile.id)).all()
    return [{"id": item.id, "name": item.original_name, "media_type": item.media_type,
             "size": item.size, "sha256": item.sha256} for item in files]


@app.get("/api/audits/{audit_id}/files/{file_id}")
# Entrega o conteúdo de um arquivo da auditoria.
def download_audit_file(audit_id: str, file_id: str, user: User = Depends(_authenticated), db: Session = Depends(get_db)):
    audit = _accessible_audit(db, user, audit_id)
    record = db.scalar(select(AuditFile).where(AuditFile.id == file_id, AuditFile.audit_id == audit.id))
    if not record:
        raise HTTPException(404, "Arquivo não encontrado")
    path = (FILE_ROOT / record.storage_key).resolve()
    if not path.is_relative_to(FILE_ROOT) or not path.is_file():
        raise HTTPException(404, "Arquivo não encontrado no armazenamento")
    db.add(AuditEvent(audit_id=audit.id, actor_id=user.id, event_type="file_downloaded",
                      details={"file_id": record.id, "sha256": record.sha256}))
    db.commit()
    return FileResponse(path, media_type=record.media_type, filename=record.original_name)


@app.post("/api/audits/{audit_id}/files")
# Recebe e armazena um arquivo vinculado à auditoria.
async def upload_audit_file(audit_id: str, file: UploadFile = File(...),
                            user: User = Depends(_authenticated), db: Session = Depends(get_db)):
    audit = _accessible_audit(db, user, audit_id)
    name = Path(file.filename or "upload").name
    if Path(name).suffix.lower() not in {".xls", ".xlsx", ".csv"}:
        raise HTTPException(415, "Formato de arquivo não permitido")
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Arquivo excede o limite de 100 MB")
    sha = hashlib.sha256(data).hexdigest()
    existing = db.scalar(select(AuditFile).where(AuditFile.audit_id == audit.id, AuditFile.sha256 == sha))
    if existing:
        return {"id": existing.id, "name": existing.original_name, "size": existing.size, "sha256": sha, "duplicate": True}
    key = f"{audit.id}/{uuid.uuid4()}-{sha[:12]}{Path(name).suffix.lower()}"
    target = FILE_ROOT / key
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    record = AuditFile(audit_id=audit.id, original_name=name, media_type=file.content_type or "application/octet-stream",
                       size=len(data), sha256=sha, storage_key=key)
    db.add(record)
    db.add(AuditEvent(audit_id=audit.id, actor_id=user.id, event_type="file_uploaded",
                      details={"name": name, "size": len(data), "sha256": sha}))
    db.commit()
    return {"id": record.id, "name": record.original_name, "size": record.size, "sha256": sha}

