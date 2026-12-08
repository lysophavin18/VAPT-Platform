"""Regression tests against a disposable application database and Redis."""
import asyncio
import os
from datetime import timedelta
from uuid import UUID, uuid4

import pytest
import httpx
from fastapi import HTTPException
from fastapi.testclient import TestClient

from api.ai_capacity import ai_chat_slot, reserve_ai_request
from api.rate_limit import _store
from auth import create_access_token
from config import settings
from jose import jwt
from sqlalchemy import select
from database import AsyncSessionLocal
from database.models import AIAgent, AIAgentRun, AuditLog, Finding, PatchRecord, Project, Scan
from main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def reset_login_window():
    _store.pop("testclient", None)
    yield
    _store.pop("testclient", None)


def _login(client, user, password):
    return client.post("/api/auth/login", data={"username": user, "password": password})


def _headers(tokens):
    return {"Authorization": f"Bearer {tokens['access_token']}"}


@pytest.fixture(scope="module")
def admin(client):
    response = _login(client, "admin", os.environ["INITIAL_ADMIN_PASSWORD"])
    assert response.status_code == 200
    return _headers(response.json())


def _account(client, admin, role):
    username = f"test-{uuid4().hex}"
    password = "DisposablePassword123"
    payload = dict(username=username, email=f"{username}@example.com", full_name=username, password=password, role=role)
    response = client.post("/api/auth/register", headers=admin, json=payload)
    assert response.status_code == 201, response.text
    user = response.json()
    assert user["is_verified"] and user["role"] == role
    login = _login(client, username, password)
    assert login.status_code == 200
    return user, password, login.json()


def test_account_creation_and_ai_role_boundaries(client, admin):
    payload = dict(username="unauthenticated", email="unauthed@example.com", full_name="Test", password="TestPassword123")
    assert client.post("/api/auth/register", json=payload).status_code == 401
    user, password, tokens = _account(client, admin, "viewer")
    headers = _headers(tokens)
    assert client.post("/api/auth/register", headers=headers, json=payload).status_code == 403
    assert client.post("/api/ai-agents/local-chat", headers=headers, json={"prompt": "hello"}).status_code == 403
    assert client.get("/api/ai-agents/local-model/health", headers=headers).status_code == 403
    assert client.post("/api/ai-agents/actions/stop-all", headers=headers).status_code == 403
    assert client.post("/api/ai-agents/engagement-planner/stop", headers=headers).status_code == 403

    async def seed_run():
        async with AsyncSessionLocal() as db:
            agent = await db.scalar(select(AIAgent).where(AIAgent.slug == "engagement-planner"))
            project = Project(name="AI control test", owner_id=UUID(user["id"]))
            db.add(project)
            await db.flush()
            run = AIAgentRun(project_id=project.id, agent_id=agent.id, status="queued")
            db.add(run)
            await db.commit()
            return run.id

    run_id = asyncio.run(seed_run())
    assert client.post("/api/ai-agents/actions/stop-all", headers=headers).status_code == 403
    stopped = client.post("/api/ai-agents/actions/stop-all", headers=admin)
    assert stopped.status_code == 200 and stopped.json()["stopped_runs"] >= 1
    assert client.get(f"/api/ai-agents/runs/{run_id}", headers=admin).json()["status"] == "stopped"
    profile = {key: user[key] for key in ("email", "username", "full_name", "role", "is_active")}
    profile["is_verified"] = False
    assert client.patch(f"/api/admin/users/{user['id']}/profile", headers=admin, json=profile).status_code == 200
    assert _login(client, user["username"], password).status_code == 401
    assert client.get("/api/auth/me", headers=headers).status_code == 401


def test_refresh_rotation_and_revocation(client, admin):
    user, password, original = _account(client, admin, "analyst")
    legacy = create_access_token({"sub": user["id"]})
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {legacy}"}).status_code == 401

    def refresh(tokens):
        return client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]})

    rotated = refresh(original)
    assert rotated.status_code == 200
    assert refresh(original).status_code == 401
    assert refresh(rotated.json()).status_code == 401
    logout_session = _login(client, user["username"], password).json()
    other = _login(client, user["username"], password).json()
    claims = jwt.decode(logout_session["access_token"], settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    expired = create_access_token(claims, expires_delta=timedelta(minutes=-1))
    assert client.post("/api/auth/logout", headers={"Authorization": f"Bearer {expired}"}).status_code == 200
    assert refresh(logout_session).status_code == 401
    assert client.get("/api/auth/me", headers=_headers(other)).status_code == 200
    changed = client.post("/api/auth/change-password", headers=_headers(other),
                          json={"current_password": password, "new_password": "ReplacementPassword456"})
    assert changed.status_code == 200
    assert refresh(other).status_code == 401
    assert client.get("/api/auth/me", headers=_headers(other)).status_code == 401


def test_audit_scope_and_independent_finding_review(client, admin):
    manager, _, tokens = _account(client, admin, "manager")
    analyst, _, _ = _account(client, admin, "analyst")
    marker = uuid4().hex

    async def seed():
        async with AsyncSessionLocal() as db:
            own = Project(name="Owned project", owner_id=UUID(manager["id"]))
            other = Project(name="Other project", owner_id=UUID(analyst["id"]))
            db.add_all([own, other])
            await db.flush()
            scan = Scan(project_id=own.id, name="Test", assessment_mode="black_box",
                        scan_category="website", scan_depth="quick", requested_by=UUID(analyst["id"]))
            db.add(scan)
            await db.flush()
            finding = Finding(scan_id=scan.id, title="Test", severity="high", status="confirmed")
            db.add_all([finding, AuditLog(project_id=own.id, event_type="own_" + marker, action="test"),
                        AuditLog(project_id=other.id, event_type="foreign_" + marker, action="test")])
            await db.commit()
            return finding.id

    finding_id = asyncio.run(seed())
    headers = _headers(tokens)
    response = client.get("/api/admin/audit-logs/search", headers=headers, params={"search": marker}).json()
    assert response["total"] == 1
    assert [item["event_type"] for item in response["items"]] == ["own_" + marker]
    assert "foreign_" + marker not in response["event_types"]
    assert client.get("/api/admin/audit-logs/search", headers=admin, params={"search": marker}).json()["total"] == 2
    url = f"/api/findings/{finding_id}/status"
    assert client.post(url, headers=headers, json={"status": "fixed"}).status_code == 409
    for state in ("ready_for_retest", "retesting"):
        assert client.post(url, headers=headers, json={"status": state}).status_code == 200
    assert client.post(url, headers=headers, json={"status": "fixed"}).status_code == 403
    fixed = client.post(url, headers=admin, json={"status": "fixed"})
    assert fixed.status_code == 200, fixed.text
    assert fixed.json()["integrity_status"] == "verified"


def test_shared_ai_limits():
    async def run():
        operation = uuid4().hex
        user = uuid4()
        await reserve_ai_request(user, operation, per_user=1, global_limit=2)
        with pytest.raises(HTTPException, match="429"):
            await reserve_ai_request(user, operation, per_user=1, global_limit=2)
        await reserve_ai_request(uuid4(), operation, per_user=1, global_limit=2)
        with pytest.raises(HTTPException, match="429"):
            await reserve_ai_request(uuid4(), operation, per_user=1, global_limit=2)
        async with ai_chat_slot(10), ai_chat_slot(10), ai_chat_slot(10), ai_chat_slot(10):
            with pytest.raises(HTTPException, match="429"):
                async with ai_chat_slot(10):
                    pytest.fail("An extra stream was admitted")
        async with ai_chat_slot(10):
            pass

    asyncio.run(run())


def test_patch_completion_requires_independent_review(client, admin):
    manager, _, tokens = _account(client, admin, "manager")

    async def seed_patch():
        async with AsyncSessionLocal() as db:
            owner = UUID(manager["id"])
            project = Project(name="Patch project", owner_id=owner)
            db.add(project)
            await db.flush()
            patch = PatchRecord(project_id=project.id, title="Regression patch", priority="high",
                                status="verification", requested_by=owner, deployment_evidence={"record": "test"})
            db.add(patch)
            await db.commit()
            return patch.id

    patch_id = asyncio.run(seed_patch())
    url = f"/api/patches/{patch_id}/transition"
    outcome = {"status": "completed", "verification_notes": "Independent test passed"}
    assert client.post(url, headers=_headers(tokens), json=outcome).status_code == 403
    assert client.post(url, headers=admin, json={"status": "completed"}).status_code == 400
    response = client.post(url, headers=admin, json=outcome)
    assert response.status_code == 200, response.text


def test_authorized_ai_chat_streams_with_provider_stub(client, admin, monkeypatch):
    _, _, tokens = _account(client, admin, "analyst")
    original = httpx.AsyncClient

    def upstream(request):
        assert request.url.path.endswith("/chat/completions")
        return httpx.Response(200, text='data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n')

    def model_client(**kwargs):
        return original(transport=httpx.MockTransport(upstream), **kwargs)

    monkeypatch.setattr("api.routes.ai_agents.httpx.AsyncClient", model_client)
    response = client.post("/api/ai-agents/local-chat", headers=_headers(tokens), json={"prompt": "hello"})
    assert response.status_code == 200
    assert '"token": "Hello"' in response.text
    assert '"type": "done"' in response.text
