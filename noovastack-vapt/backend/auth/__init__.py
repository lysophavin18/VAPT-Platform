"""
NoovaStack VAPT Platform - Authentication
"""
from datetime import datetime, timedelta
from typing import Optional
import uuid

from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from config import settings
from database import get_db
from database.models import AuthSession, User

import bcrypt

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return bcrypt.checkpw(
        plain_password.encode("utf-8"), hashed_password.encode("utf-8")
    )


def get_password_hash(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + (expires_delta or timedelta(seconds=settings.JWT_EXPIRATION))
    to_encode.update({"exp": expire, "type": "access"})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.utcnow() + timedelta(seconds=settings.REFRESH_TOKEN_EXPIRATION)
    to_encode.update({"exp": expire, "type": "refresh"})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


async def get_current_user(
    token: Optional[str] = Depends(oauth2_scheme),
    db: AsyncSession = Depends(get_db),
) -> Optional[User]:
    if token is None:
        return None
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
        if payload.get("type") != "access":
            return None
        user_id: str = payload.get("sub")
        if user_id is None:
            return None
        user_uuid = uuid.UUID(user_id)
        session_id = uuid.UUID(payload["sid"])
    except (JWTError, ValueError, TypeError, KeyError, AttributeError):
        return None

    result = await db.execute(
        select(User).join(AuthSession, AuthSession.user_id == User.id).where(
            User.id == user_uuid, User.is_active.is_(True), User.is_verified.is_(True),
            AuthSession.id == session_id, AuthSession.expires_at > datetime.utcnow(),
        )
    )
    return result.scalar_one_or_none()


async def require_user(current_user: Optional[User] = Depends(get_current_user)) -> User:
    if current_user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )
    return current_user


class RoleChecker:
    def __init__(self, role: str):
        self.role = role
        self.hierarchy = {"admin": 4, "manager": 3, "security_team": 3, "analyst": 2, "viewer": 1}
        self.aliases = {
            "platform_administrator": "admin",
            "platform_admin": "admin",
            "project_owner": "manager",
            "approver": "manager",
            "lead_tester": "analyst",
            "tester": "analyst",
            "developer": "analyst",
            "qa_tester": "analyst",
            "reviewer": "analyst",
            "client_viewer": "viewer",
        }

    async def __call__(self, current_user: User = Depends(require_user)) -> User:
        user_role = self.aliases.get(current_user.role, current_user.role)
        user_level = self.hierarchy.get(user_role, 0)
        required_level = self.hierarchy.get(self.role, 0)
        if user_level < required_level:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires {self.role} role or higher",
            )
        return current_user


require_admin = RoleChecker("admin")
require_manager = RoleChecker("manager")
require_analyst = RoleChecker("analyst")

from auth.authorization import (
    get_asset_or_404,
    get_engagement_or_404,
    get_finding_or_404,
    get_project_or_404,
    get_scan_or_404,
    get_schedule_or_404,
    has_global_project_access,
    project_access_clause,
)
