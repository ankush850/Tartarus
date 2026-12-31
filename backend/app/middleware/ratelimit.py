"""Check quotas before FastAPI reads the multipart stream."""

import logging
import math
import re
import time
from ipaddress import ip_address

from limits import parse
from redis.exceptions import RedisError
from slowapi import Limiter
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.config import settings
from app.workers import queue

logger = logging.getLogger(__name__)
READ_PATH = re.compile(r"/api/submissions/[^/]+(?:/files/.*)?")


def client_ip(request):
    # Uvicorn owns proxy trust. Never reinterpret X-Forwarded-For here.
    host = request.client.host if request.client else "unknown"
    try:
        address = ip_address(host)
    except ValueError:
        return host
    return str(getattr(address, "ipv4_mapped", None) or address)


def unavailable(full=False):
    delay = settings.queue_full_retry_after_seconds
    return JSONResponse(
        {
            "detail": "Analysis queue is full."
            if full
            else "Analysis service unavailable.",
            "error_code": "queue_full" if full else "service_unavailable",
            "retry_after": delay,
        },
        status_code=503,
        headers={"Retry-After": str(delay)},
    )


class QueueCapacityMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if (
            scope["type"] == "http"
            and scope["method"] == "POST"
            and scope["path"] == "/api/upload"
        ):
            try:
                await run_in_threadpool(queue.check_capacity)
            except (queue.QueueFullError, RedisError) as exc:
                return await unavailable(isinstance(exc, queue.QueueFullError))(
                    scope, receive, send
                )
        await self.app(scope, receive, send)


class RateLimitMiddleware:
    def __init__(self, app, config=settings):
        self.app = app
        self.config = config
        self.rules = {
            "upload": config.upload_rate_limit,
            "reads": config.read_rate_limit,
        }
        self.items = {name: parse(rule) for name, rule in self.rules.items()}
        self.strategy = Limiter(
            key_func=client_ip,
            storage_uri=config.redis_url,
            storage_options=queue.redis_options(),
            strategy="fixed-window",
        ).limiter

    def check(self, bucket, host):
        item = self.items[bucket]
        keys = (self.config.rate_limit_key_prefix, bucket, host)
        allowed = self.strategy.hit(item, *keys)
        reset, remaining = self.strategy.get_window_stats(item, *keys)
        headers = {
            "X-RateLimit-Limit": str(item.amount),
            "X-RateLimit-Remaining": str(remaining if allowed else 0),
            "X-RateLimit-Reset": str(math.ceil(reset)),
        }
        if allowed:
            return headers, None
        delay = max(1, math.ceil(reset - time.time()))
        headers["Retry-After"] = str(delay)
        return headers, JSONResponse(
            {
                "detail": "Too many requests. Please try again later.",
                "error_code": "rate_limited",
                "scope": bucket,
                "limit": self.rules[bucket],
                "retry_after": delay,
            },
            status_code=429,
            headers=headers,
        )

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not self.config.rate_limit_enabled:
            return await self.app(scope, receive, send)
        if scope["method"] == "POST" and scope["path"] == "/api/upload":
            bucket = "upload"
        elif scope["method"] == "GET" and READ_PATH.fullmatch(scope["path"]):
            bucket = "reads"
        else:
            return await self.app(scope, receive, send)

        try:
            headers, rejection = await run_in_threadpool(
                self.check, bucket, client_ip(Request(scope))
            )
        except RedisError:
            if bucket == "upload":
                return await unavailable()(scope, receive, send)
            logger.warning("Redis unavailable, allowing read without quota")
            return await self.app(scope, receive, send)
        if rejection:
            return await rejection(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(headers)
            await send(message)

        await self.app(scope, receive, send_with_headers)
