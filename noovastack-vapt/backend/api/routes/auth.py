"""
NoovaStack VAPT Platform - Auth Routes
"""
from datetime import datetime, timedelta
from uuid import UUID, uuid4
from fastapi import APIRouter, Body, Depends, HTTPException, Request, status
from jose import JWTError, jwt
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from database import get_db
from database.models import AuditLog, AuthSession, User
from auth import (
    verify_password, get_password_hash, create_access_token,
    create_refresh_token, oauth2_scheme, require_admin, require_user,
)
from api.schemas import TokenResponse, LoginRequest, RegisterRequest, UserResponse, UpdateProfileRequest, ChangePasswordRequest
from config import settings
from api.rate_limit import check_auth_rate_limit

router = APIRouter()


def _token_response(session: AuthSession) -> TokenResponse:
    claims = {"sub": str(session.user_id), "sid": str(session.id)}
    return TokenResponse(
        access_token=create_access_token(claims),
        refresh_token=create_refresh_token({**claims, "jti": str(session.refresh_id)}),
        expires_in=settings.JWT_EXPIRATION,
    )


@router.post("/login", response_model=TokenResponse)
async def login(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession = Depends(get_db),
):
    await check_auth_rate_limit(request)
    result = await db.execute(
        select(User).where(
            (User.email == form_data.username) | (User.username == form_data.username)
        ).with_for_update()
    )
    user = result.scalar_one_or_none()

    if not user or not verify_password(form_data.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
        )

    if not user.is_active or not user.is_verified:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is disabled or awaiting administrator verification",
        )

    user.last_login = datetime.utcnow()
    await db.execute(delete(AuthSession).where(AuthSession.expires_at <= user.last_login))
    session = AuthSession(
        id=uuid4(), user_id=user.id, refresh_id=uuid4(),
        expires_at=user.last_login + timedelta(seconds=settings.REFRESH_TOKEN_EXPIRATION),
    )
    db.add(session)
    tokens = _token_response(session)
    await db.commit()
    return tokens


@router.post("/register", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
async def register(request: RegisterRequest, db: AsyncSession = Depends(get_db), admin: User = Depends(require_admin)):
    existing = await db.execute(select(User).where(
        (User.email == request.email) | (User.username == request.username)
    ))
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email or username already registered",
        )

    user = User(
        email=request.email,
        username=request.username,
        password_hash=get_password_hash(request.password),
        full_name=request.full_name,
        role=request.role,
        is_active=True,
        is_verified=True,
    )
    db.add(user)
    await db.flush()
    db.add(AuditLog(actor_id=admin.id, event_type="administration", action="user_created",
                    details={"user_id": str(user.id), "role": user.role}))
    await db.commit()
    await db.refresh(user)
    return user


@router.post("/refresh", response_model=TokenResponse)
async def refresh_token(refresh_token: str = Body(embed=True), db: AsyncSession = Depends(get_db)):
    try:
        payload = jwt.decode(refresh_token, settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        if payload.get("type") != "refresh":
            raise ValueError("Invalid token type")
        user_id = UUID(payload["sub"])
        session_id = UUID(payload["sid"])
        refresh_id = UUID(payload["jti"])
    except (JWTError, KeyError, ValueError, TypeError, AttributeError):
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    session = (await db.execute(
        select(AuthSession).join(User).where(
            AuthSession.id == session_id, AuthSession.user_id == user_id,
            AuthSession.expires_at > datetime.utcnow(),
            User.is_active.is_(True), User.is_verified.is_(True),
        ).with_for_update(of=AuthSession)
    )).scalar_one_or_none()
    if session is None:
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    if session.refresh_id != refresh_id:
        await db.delete(session)
        await db.commit()
        raise HTTPException(status_code=401, detail="Refresh token reuse detected")
    session.refresh_id = uuid4()
    tokens = _token_response(session)
    await db.commit()
    return tokens


@router.get("/me", response_model=UserResponse)
async def get_me(current_user: User = Depends(require_user)):
    return current_user


@router.patch("/me", response_model=UserResponse)
async def update_me(
    request: UpdateProfileRequest,
    current_user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    if request.email and request.email != current_user.email:
        existing = await db.execute(select(User).where(User.email == request.email))
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Email already in use")
        current_user.email = request.email

    if request.username and request.username != current_user.username:
        existing = await db.execute(select(User).where(User.username == request.username))
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Username already taken")
        current_user.username = request.username

    if request.full_name is not None:
        current_user.full_name = request.full_name

    await db.commit()
    await db.refresh(current_user)
    return current_user


@router.post("/change-password")
async def change_password(
    request: ChangePasswordRequest,
    current_user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    user = (await db.execute(
        select(User).where(User.id == current_user.id).with_for_update().execution_options(populate_existing=True)
    )).scalar_one()
    if not verify_password(request.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    user.password_hash = get_password_hash(request.new_password)
    await db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
    await db.commit()
    return {"message": "Password changed successfully"}


@router.post("/logout")
async def logout(token: str | None = Depends(oauth2_scheme), db: AsyncSession = Depends(get_db)):
    try:
        if not token:
            raise ValueError("Missing access token")
        # An expired access token can still revoke its own session.
        claims = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM], options={"verify_exp": False})
        if claims.get("type") != "access":
            raise ValueError("Invalid token type")
        session_id = UUID(claims["sid"])
        user_id = UUID(claims["sub"])
    except (JWTError, KeyError, ValueError, TypeError, AttributeError):
        raise HTTPException(status_code=401, detail="Invalid access token") from None
    await db.execute(delete(AuthSession).where(
        AuthSession.id == session_id, AuthSession.user_id == user_id,
    ))
    await db.commit()
    return {"message": "Session revoked"}
