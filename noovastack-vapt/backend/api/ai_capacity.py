"""Shared AI request limits across API processes."""
import logging
from contextlib import asynccontextmanager
from uuid import UUID, uuid4

from fastapi import HTTPException
from redis.asyncio import Redis
from redis.exceptions import RedisError

from config import settings

logger = logging.getLogger(__name__)
_CHAT_LEASES = "vapt:assistant:chat:active"
_CLAIM_CHAT = """
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZCARD', KEYS[1]) >= 4 then return 0 end
redis.call('ZADD', KEYS[1], now + tonumber(ARGV[2]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1
"""
_RESERVE = """
for i = 1, #KEYS do
    if tonumber(redis.call('GET', KEYS[i]) or '0') >= tonumber(ARGV[i]) then
        return 0
    end
end
for i = 1, #KEYS do
    if redis.call('INCR', KEYS[i]) == 1 then
        redis.call('EXPIRE', KEYS[i], 60)
    end
end
return 1
"""


async def reserve_ai_request(user_id: UUID, operation: str, *, per_user: int, global_limit: int) -> None:
    key = f"vapt:assistant:{operation}"
    try:
        async with Redis.from_url(settings.REDIS_URL, socket_timeout=2, socket_connect_timeout=2) as redis:
            allowed = await redis.eval(_RESERVE, 2, f"{key}:user:{user_id}", f"{key}:global", per_user, global_limit)
    except RedisError as exc:
        raise HTTPException(status_code=503, detail="AI usage controls are temporarily unavailable") from exc
    if not allowed:
        raise HTTPException(status_code=429, detail="AI request limit reached", headers={"Retry-After": "60"})
    logger.info("AI request admitted operation=%s user_id=%s", operation, user_id)


@asynccontextmanager
async def ai_chat_slot(timeout_seconds: int):
    lease = uuid4().hex
    async with Redis.from_url(settings.REDIS_URL, socket_timeout=2, socket_connect_timeout=2) as redis:
        try:
            allowed = await redis.eval(_CLAIM_CHAT, 1, _CHAT_LEASES, lease, (timeout_seconds + 15) * 1000)
        except RedisError as exc:
            raise HTTPException(status_code=503, detail="AI usage controls are temporarily unavailable") from exc
        if not allowed:
            raise HTTPException(status_code=429, detail="AI Assistant is busy. Try again shortly.")
        try:
            yield
        finally:
            try:
                await redis.zrem(_CHAT_LEASES, lease)
            except RedisError:
                logger.warning("AI chat lease could not be released early")
