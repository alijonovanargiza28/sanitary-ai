import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import Annotated, Any
from uuid import UUID

from fastapi import FastAPI, File, HTTPException, Query, Response, UploadFile
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.config import Settings, get_settings
from app.detector import Detector
from app.imaging import decode_image
from app.schemas import DetectionResponse
from app.tracking import TrackingSessions
from app.upload_limit import UploadLimitMiddleware


class SessionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    room_code: str = Field(default="RAW_MATERIAL_PREPARATION", max_length=64)


def create_app(
    settings: Settings | None = None, detector: Detector | None = None
) -> FastAPI:
    config = settings or get_settings()
    engine = detector or Detector(config)
    sessions = TrackingSessions(config.tracking)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        await run_in_threadpool(engine.load)

        async def cleanup() -> None:
            while True:
                await asyncio.sleep(1)
                await run_in_threadpool(sessions.prune)

        cleaner = asyncio.create_task(cleanup())
        try:
            yield
        finally:
            cleaner.cancel()
            with suppress(asyncio.CancelledError):
                await cleaner
            sessions.clear()

    application = FastAPI(
        title="Sanitary AI Service", version="0.3.0", lifespan=lifespan
    )
    # Allow modest multipart framing overhead; file bytes are checked separately.
    application.add_middleware(
        UploadLimitMiddleware, max_bytes=config.max_upload_bytes + 64 * 1024
    )

    static_root = Path(__file__).resolve().parent / "static"

    @application.get(
        "/test/image", response_class=HTMLResponse, include_in_schema=False
    )
    def image_test_page() -> HTMLResponse:
        html = (static_root / "image-test.html").read_text()
        html = (
            html.replace("__MAX_BYTES__", str(config.max_upload_bytes))
            .replace("__MAX_MIB__", f"{config.max_upload_bytes / 1048576:g}")
            .replace("__MAX_PIXELS__", str(config.max_image_pixels))
        )
        return HTMLResponse(html, headers={"Cache-Control": "no-store"})

    @application.get("/test/image.js", include_in_schema=False)
    def image_test_script() -> Response:
        return Response(
            (static_root / "image-test.js").read_text(),
            media_type="application/javascript",
            headers={"Cache-Control": "no-store"},
        )

    @application.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "service": "safevision-ai"}

    @application.get("/ready")
    def readiness() -> dict[str, str]:
        if engine._model is None:
            raise HTTPException(status_code=503, detail="Model unavailable")
        return {"status": "ready", "service": "safevision-ai"}

    async def predict(
        file: UploadFile, annotated: bool
    ) -> tuple[DetectionResponse, bytes | None]:
        try:
            data = await file.read(config.max_upload_bytes + 1)
            image = await run_in_threadpool(
                decode_image, data, file.content_type, config
            )
            return await run_in_threadpool(engine.infer_image, image, annotated)
        finally:
            await file.close()

    @application.post("/api/v1/detect/image", response_model=DetectionResponse)
    async def detect_image(
        file: Annotated[
            UploadFile, File(description="JPEG or PNG; raw predictions only")
        ],
    ) -> DetectionResponse:
        result, _ = await predict(file, False)
        return result

    @application.post(
        "/api/v1/detect/image/annotated",
        response_class=Response,
        responses={200: {"content": {"image/jpeg": {}}}},
    )
    async def annotated_image(file: Annotated[UploadFile, File()]) -> Response:
        result, data = await predict(file, True)
        return Response(
            content=data,
            media_type="image/jpeg",
            headers={
                "X-Inference-Duration-Ms": f"{result.inference_duration_ms:.3f}",
                "X-Prediction-Type": "raw_model_predictions",
                "Cache-Control": "no-store",
            },
        )

    @application.post("/api/v1/tracking/sessions", status_code=201)
    async def start_session(body: SessionRequest, response: Response) -> dict[str, Any]:
        response.headers["Cache-Control"] = "no-store"
        return await run_in_threadpool(sessions.create, body.room_code)

    @application.delete("/api/v1/tracking/sessions/{session_id}", status_code=204)
    async def stop_session(session_id: UUID) -> Response:
        await run_in_threadpool(sessions.close, str(session_id))
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    @application.post("/api/v1/tracking/sessions/{session_id}/frame")
    async def track_frame(
        session_id: UUID,
        file: Annotated[UploadFile, File()],
        response: Response,
        sequence: Annotated[int, Query(ge=1, le=2147483647)],
    ) -> dict[str, Any]:
        try:
            data = await file.read(512 * 1024 + 1)
            if len(data) > 512 * 1024:
                raise HTTPException(413, "JPEG frame exceeds 512 KiB")
            if file.content_type != "image/jpeg":
                raise HTTPException(415, "Tracking accepts JPEG frames only")
            image = await run_in_threadpool(
                decode_image, data, file.content_type, config
            )
            response.headers["Cache-Control"] = "no-store"
            return await run_in_threadpool(
                sessions.process,
                str(session_id),
                sequence,
                lambda: engine.infer(image)[0],
            )
        finally:
            await file.close()

    return application


app = create_app()
