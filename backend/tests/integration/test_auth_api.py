"""Integration tests for authentication API endpoints."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi import APIRouter, Depends, FastAPI
from httpx import AsyncClient
from jose import jwt
from sqlalchemy.ext.asyncio import AsyncSession

from nexafreight.auth import TokenPayload, hash_password
from nexafreight.config import Settings
from nexafreight.dependencies import get_current_user, require_role
from nexafreight.enums import UserRole
from nexafreight.models.user import User


@pytest.fixture
async def seeded_user(
    db_session: AsyncSession,
    test_settings: Settings,
) -> dict[str, str]:
    """Create a test user directly in the test database."""
    user_data = {
        "email": "test@example.com",
        "password": "test_password_123",
        "full_name": "Test User",
        "role": UserRole.OPERATOR.value,
    }

    hashed_pw = hash_password(user_data["password"], test_settings)
    user = User(
        email=user_data["email"],
        hashed_password=hashed_pw,
        full_name=user_data["full_name"],
        role=UserRole(user_data["role"]),
        is_active=True,
    )
    db_session.add(user)
    await db_session.commit()

    return user_data


@pytest.mark.asyncio
async def test_login_success_with_correct_credentials(
    client: AsyncClient,
    seeded_user: dict[str, str],
) -> None:
    """User can log in with correct credentials and receive valid token."""
    response = await client.post(
        "/api/auth/login",
        json={
            "email": seeded_user["email"],
            "password": seeded_user["password"],
        },
    )

    assert response.status_code == 200
    data = response.json()

    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert data["user"]["email"] == seeded_user["email"]
    assert data["user"]["role"] == seeded_user["role"]
    assert "hashed_password" not in data["user"]


@pytest.mark.asyncio
async def test_login_fails_with_incorrect_password(
    client: AsyncClient,
    seeded_user: dict[str, str],
) -> None:
    """Login with incorrect password fails with generic error."""
    response = await client.post(
        "/api/auth/login",
        json={
            "email": seeded_user["email"],
            "password": "wrong_password",
        },
    )

    assert response.status_code == 401
    data = response.json()
    assert data["error"] == "Invalid credentials"


@pytest.mark.asyncio
async def test_login_fails_with_nonexistent_email(
    client: AsyncClient,
) -> None:
    """Login with non-existent email fails with same generic error."""
    response = await client.post(
        "/api/auth/login",
        json={
            "email": "nonexistent@example.com",
            "password": "any_password",
        },
    )

    assert response.status_code == 401
    data = response.json()
    assert data["error"] == "Invalid credentials"


@pytest.mark.asyncio
async def test_login_fails_with_inactive_account(
    db_session: AsyncSession,
    test_settings: Settings,
    client: AsyncClient,
) -> None:
    """Login with inactive account fails appropriately."""
    hashed_pw = hash_password("password123", test_settings)
    user = User(
        email="inactive@example.com",
        hashed_password=hashed_pw,
        full_name="Inactive User",
        role=UserRole.VIEWER,
        is_active=False,
    )
    db_session.add(user)
    await db_session.commit()

    response = await client.post(
        "/api/auth/login",
        json={
            "email": "inactive@example.com",
            "password": "password123",
        },
    )

    assert response.status_code == 401
    data = response.json()
    assert "inactive" in data["error"].lower()


@pytest.mark.asyncio
async def test_protected_endpoint_allows_valid_token(
    test_app: FastAPI,
    client: AsyncClient,
    seeded_user: dict[str, str],
) -> None:
    """Protected endpoint allows access with valid token."""
    test_router = APIRouter()

    @test_router.get("/protected")
    async def protected_endpoint(user: User = Depends(get_current_user)) -> dict[str, str]:
        return {"message": "success", "user_email": user.email}

    test_app.include_router(test_router, prefix="/test")

    login_response = await client.post(
        "/api/auth/login",
        json={
            "email": seeded_user["email"],
            "password": seeded_user["password"],
        },
    )
    token = login_response.json()["access_token"]

    response = await client.get(
        "/test/protected",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["message"] == "success"
    assert data["user_email"] == seeded_user["email"]


@pytest.mark.asyncio
async def test_protected_endpoint_rejects_missing_token(
    test_app: FastAPI,
    client: AsyncClient,
) -> None:
    """Protected endpoint rejects request with no token."""
    test_router = APIRouter()

    @test_router.get("/protected")
    async def protected_endpoint(user: User = Depends(get_current_user)) -> dict[str, str]:
        return {"message": "success"}

    test_app.include_router(test_router, prefix="/test")

    response = await client.get("/test/protected")

    assert response.status_code == 401
    data = response.json()
    assert "authentication" in data["error"].lower()


@pytest.mark.asyncio
async def test_protected_endpoint_rejects_malformed_token(
    test_app: FastAPI,
    client: AsyncClient,
) -> None:
    """Protected endpoint rejects malformed token."""
    test_router = APIRouter()

    @test_router.get("/protected")
    async def protected_endpoint(user: User = Depends(get_current_user)) -> dict[str, str]:
        return {"message": "success"}

    test_app.include_router(test_router, prefix="/test")

    response = await client.get(
        "/test/protected",
        headers={"Authorization": "Bearer not-a-valid-jwt-token"},
    )

    assert response.status_code == 401
    data = response.json()
    assert "invalid" in data["error"].lower()


@pytest.mark.asyncio
async def test_protected_endpoint_rejects_expired_token(
    test_settings: Settings,
    test_app: FastAPI,
    client: AsyncClient,
) -> None:
    """Protected endpoint rejects expired token."""
    now = datetime.now(UTC)
    past_exp = now - timedelta(hours=1)

    payload = TokenPayload(
        sub="test@example.com",
        role=UserRole.OPERATOR.value,
        exp=int(past_exp.timestamp()),
        iat=int((now - timedelta(hours=2)).timestamp()),
    )

    expired_token = jwt.encode(
        payload.model_dump(),
        test_settings.jwt_secret.get_secret_value(),
        algorithm=test_settings.jwt_algorithm,
    )

    test_router = APIRouter()

    @test_router.get("/protected")
    async def protected_endpoint(user: User = Depends(get_current_user)) -> dict[str, str]:
        return {"message": "success"}

    test_app.include_router(test_router, prefix="/test")

    response = await client.get(
        "/test/protected",
        headers={"Authorization": f"Bearer {expired_token}"},
    )

    assert response.status_code == 401


@pytest.mark.asyncio
async def test_role_based_access_control_allows_authorized_role(
    test_app: FastAPI,
    client: AsyncClient,
    seeded_user: dict[str, str],
) -> None:
    """Role-based dependency allows user with authorized role."""
    test_router = APIRouter()

    @test_router.get("/operator-only")
    async def operator_endpoint(
        user: User = Depends(require_role(UserRole.OPERATOR, UserRole.ADMIN)),
    ) -> dict[str, str]:
        role_val = user.role.value if hasattr(user.role, "value") else str(user.role)
        return {"message": "success", "role": role_val}

    test_app.include_router(test_router, prefix="/test")

    login_response = await client.post(
        "/api/auth/login",
        json={
            "email": seeded_user["email"],
            "password": seeded_user["password"],
        },
    )
    token = login_response.json()["access_token"]

    response = await client.get(
        "/test/operator-only",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    assert response.json()["role"] == UserRole.OPERATOR.value


@pytest.mark.asyncio
async def test_role_based_access_control_rejects_unauthorized_role(
    db_session: AsyncSession,
    test_settings: Settings,
    test_app: FastAPI,
    client: AsyncClient,
) -> None:
    """Role-based dependency rejects user without required role."""
    hashed_pw = hash_password("viewer_pass", test_settings)
    user = User(
        email="viewer@example.com",
        hashed_password=hashed_pw,
        full_name="Viewer User",
        role=UserRole.VIEWER,
        is_active=True,
    )
    db_session.add(user)
    await db_session.commit()

    test_router = APIRouter()

    @test_router.get("/admin-only")
    async def admin_endpoint(
        user: User = Depends(require_role(UserRole.ADMIN)),
    ) -> dict[str, str]:
        return {"message": "success"}

    test_app.include_router(test_router, prefix="/test")

    login_response = await client.post(
        "/api/auth/login",
        json={
            "email": "viewer@example.com",
            "password": "viewer_pass",
        },
    )
    token = login_response.json()["access_token"]

    response = await client.get(
        "/test/admin-only",
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 403
    data = response.json()
    assert "permission" in data["error"].lower() or "requires" in data["error"].lower()
