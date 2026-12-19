from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class UploadLimitMiddleware:
    """Bound the entire multipart request before Starlette parses/spools files."""

    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope["method"] != "POST"
            or scope["path"]
            not in {"/api/v1/detect/image", "/api/v1/detect/image/annotated"}
            and not scope["path"].startswith("/api/v1/tracking/sessions")
        ):
            await self.app(scope, receive, send)
            return
        limit = self.max_bytes
        if scope["path"].startswith("/api/v1/tracking/sessions"):
            limit = 512 * 1024 + 64 * 1024 if scope["path"].endswith("/frame") else 4096
        headers = dict(scope.get("headers", []))
        length = headers.get(b"content-length")
        if length is not None:
            try:
                size = int(length)
                if size < 0:
                    raise ValueError("Negative length")
            except ValueError:
                await JSONResponse({"detail": "Invalid Content-Length"}, 400)(
                    scope, receive, send
                )
                return
            if size > limit:
                await self._too_large(scope, receive, send)
                return
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body.extend(message.get("body", b""))
            if len(body) > limit:
                await self._too_large(scope, receive, send)
                return
            if not message.get("more_body", False):
                break
        delivered = False

        async def bounded_receive() -> Message:
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, bounded_receive, send)

    async def _too_large(self, scope: Scope, receive: Receive, send: Send) -> None:
        await JSONResponse({"detail": "Multipart request exceeds upload limit"}, 413)(
            scope, receive, send
        )
