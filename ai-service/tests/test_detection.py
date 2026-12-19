import asyncio
import sys
from io import BytesIO
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.config import BASELINE_CLASSES, Settings
from app.detector import Detector
from app.main import create_app
from app.upload_limit import UploadLimitMiddleware


def picture(format: str = "PNG", size: tuple[int, int] = (80, 60)) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", size, (90, 90, 90)).save(buffer, format=format)
    return buffer.getvalue()


class StubDetector(Detector):
    def __init__(self, settings: Settings, rows: list[list[float]] | None = None):
        super().__init__(settings)
        self.load_calls = 0
        self.rows = rows or []

    def load(self) -> None:
        self.load_calls += 1
        self._model = object()

    def _predict(self, model: Any, image: Any) -> Any:
        tensor = SimpleNamespace(cpu=lambda: SimpleNamespace(tolist=lambda: self.rows))
        return SimpleNamespace(boxes=SimpleNamespace(data=tensor))


@pytest.mark.parametrize("format,mime", [("PNG", "image/png"), ("JPEG", "image/jpeg")])
def test_predictions_are_raw_and_model_reused(format: str, mime: str) -> None:
    config = Settings()
    engine = StubDetector(config, [[1, 2, 30, 40, 0.9, 4], [40, 1, 60, 20, 0.8, 0]])
    with TestClient(create_app(config, engine)) as client:
        assert client.get("/ready").json() == {"status": "ready", "service": "safevision-ai"}
        for _ in range(2):
            response = client.post(
                "/api/v1/detect/image",
                files={"file": ("upload", picture(format), mime)},
            )
            assert response.status_code == 200
            data = response.json()
            assert data["prediction_type"] == "raw_model_predictions"
            assert data["image_width"] == 80 and data["image_height"] == 60
            assert data["inference_duration_ms"] >= 0
            assert data["objects"][0]["class_name"] == "person"
            assert data["objects"][0]["confidence"] == 0.9
            assert data["objects"][0]["bounding_box"] == {
                "x1": 1,
                "y1": 2,
                "x2": 30,
                "y2": 40,
            }
            assert "COMPLIANT" not in response.text
            assert "VIOLATION" not in response.text
        assert engine.load_calls == 1


def test_empty_predictions_do_not_imply_missing_ppe() -> None:
    config = Settings()
    with TestClient(create_app(config, StubDetector(config))) as client:
        data = client.post(
            "/api/v1/detect/image",
            files={"file": ("image.png", picture(), "image/png")},
        ).json()
        assert data["objects"] == []
        assert data["prediction_type"] == "raw_model_predictions"


def test_mask_classifier_is_limited_to_still_images() -> None:
    engine = StubDetector(Settings())
    engine.load()
    engine._face_detector = SimpleNamespace(
        detectMultiScale=lambda *args, **kwargs: np.array([[10, 10, 32, 32]])
    )
    engine._mask_model = SimpleNamespace(
        setInput=lambda value: None,
        forward=lambda: np.array([[0.02, 0.98]], dtype=np.float32),
    )
    image = np.zeros((60, 80, 3), dtype=np.uint8)
    still, _ = engine.infer_image(image)
    tracking, _ = engine.infer(image)
    assert [item.class_name for item in still.objects] == ["no_mask"]
    assert tracking.objects == []


def test_low_confidence_mask_classifier_does_not_claim_absence() -> None:
    engine = StubDetector(Settings())
    engine.load()
    engine._face_detector = SimpleNamespace(
        detectMultiScale=lambda *args, **kwargs: np.array([[10, 10, 32, 32]])
    )
    engine._mask_model = SimpleNamespace(
        setInput=lambda value: None,
        forward=lambda: np.array([[0.4, 0.6]], dtype=np.float32),
    )
    result, _ = engine.infer_image(np.zeros((60, 80, 3), dtype=np.uint8))
    assert result.objects == []


@pytest.mark.parametrize(
    "mime,data,status",
    [
        ("text/plain", b"text", 415),
        ("image/png", b"not an image", 400),
        ("image/png", b"", 400),
        ("image/jpeg", picture(), 415),
    ],
)
def test_invalid_uploads(mime: str, data: bytes, status: int) -> None:
    config = Settings()
    with TestClient(create_app(config, StubDetector(config))) as client:
        response = client.post(
            "/api/v1/detect/image", files={"file": ("untrusted-name.png", data, mime)}
        )
        assert response.status_code == status


def test_limits_and_required_file() -> None:
    config = Settings(max_upload_bytes=1024, max_image_pixels=100)
    with TestClient(create_app(config, StubDetector(config))) as client:
        assert client.post("/api/v1/detect/image").status_code == 422
        for content in [b"x" * 1025, b"x" * 70_000, picture()]:
            response = client.post(
                "/api/v1/detect/image",
                files={"file": ("image.png", content, "image/png")},
            )
            assert response.status_code == 413


def test_annotated_endpoint_is_jpeg() -> None:
    config = Settings()
    engine = StubDetector(config, [[1, 2, 30, 40, 0.9, 3]])
    with TestClient(create_app(config, engine)) as client:
        response = client.post(
            "/api/v1/detect/image/annotated",
            files={"file": ("image.png", picture(), "image/png")},
        )
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/jpeg"
        assert response.headers["x-prediction-type"] == "raw_model_predictions"
        image = cv2.imdecode(
            np.frombuffer(response.content, np.uint8), cv2.IMREAD_COLOR
        )
        assert image is not None and image.shape[:2] == (60, 80)


def test_missing_model_preserves_health(tmp_path: Path) -> None:
    config = Settings(yolo_model_path=tmp_path / "missing.pt")
    with TestClient(create_app(config)) as client:
        assert client.get("/health").json() == {
            "status": "ok",
            "service": "safevision-ai",
        }
        assert client.get("/ready").status_code == 503
        response = client.post(
            "/api/v1/detect/image",
            files={"file": ("image.png", picture(), "image/png")},
        )
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "model_missing"


@pytest.mark.parametrize("wrong_mapping", [False, True])
def test_invalid_model_or_mapping(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, wrong_mapping: bool
) -> None:
    weights = tmp_path / "invalid.pt"
    weights.write_bytes(b"invalid checkpoint")
    module = ModuleType("ultralytics")

    def loader(*args: Any, **kwargs: Any) -> Any:
        if wrong_mapping:
            return SimpleNamespace(task="detect", names={0: "wrong"})
        raise ValueError("Internal error including a private filesystem path")

    monkeypatch.setattr(module, "YOLO", loader, raising=False)
    monkeypatch.setattr(
        module, "settings", SimpleNamespace(update=lambda value: None), raising=False
    )
    monkeypatch.setitem(sys.modules, "ultralytics", module)
    with TestClient(create_app(Settings(yolo_model_path=weights))) as client:
        response = client.post(
            "/api/v1/detect/image",
            files={"file": ("image.png", picture(), "image/png")},
        )
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "model_invalid"
        assert "private filesystem" not in response.text


def test_inference_failure_has_clear_error() -> None:
    class BrokenDetector(StubDetector):
        def _predict(self, model: Any, image: Any) -> Any:
            raise RuntimeError("private internals")

    config = Settings()
    with TestClient(create_app(config, BrokenDetector(config))) as client:
        response = client.post(
            "/api/v1/detect/image",
            files={"file": ("image.png", picture(), "image/png")},
        )
        assert response.status_code == 500
        assert response.json()["detail"]["code"] == "inference_failed"
        assert "private internals" not in response.text


def test_model_path_cannot_be_remote_or_outside_service() -> None:
    for value in ["https://example.com/model.pt", "/outside/model.pt", "model.onnx"]:
        with pytest.raises(ValueError):
            Settings.model_validate({"yolo_model_path": value})


def test_body_limit_handles_stream_without_content_length() -> None:
    async def scenario() -> None:
        called = False
        messages = iter(
            [
                {"type": "http.request", "body": b"a" * 8, "more_body": True},
                {"type": "http.request", "body": b"b" * 8, "more_body": False},
            ]
        )
        sent: list[Any] = []

        async def inner(scope: Any, receive: Any, send: Any) -> None:
            nonlocal called
            called = True

        async def receive() -> Any:
            return next(messages)

        async def send(message: Any) -> None:
            sent.append(message)

        app = UploadLimitMiddleware(inner, max_bytes=10)
        await app(
            {
                "type": "http",
                "method": "POST",
                "path": "/api/v1/detect/image",
                "headers": [],
            },
            receive,
            send,
        )
        assert sent[0]["status"] == 413 and not called

    asyncio.run(scenario())


def test_baseline_classes_are_exact() -> None:
    assert BASELINE_CLASSES == ("hairnet", "mask", "no_hairnet", "no_mask", "person")


def test_shared_model_predictions_are_serialized() -> None:
    from concurrent.futures import ThreadPoolExecutor
    from threading import Lock
    from time import sleep

    class ConcurrentDetector(StubDetector):
        def __init__(self, settings: Settings) -> None:
            super().__init__(settings)
            self.active = 0
            self.maximum_active = 0
            self.counter_lock = Lock()

        def _predict(self, model: Any, image: Any) -> Any:
            with self.counter_lock:
                self.active += 1
                self.maximum_active = max(self.maximum_active, self.active)
            sleep(0.01)
            with self.counter_lock:
                self.active -= 1
            return super()._predict(model, image)

    detector = ConcurrentDetector(Settings())
    detector.load()
    image = np.zeros((60, 80, 3), dtype=np.uint8)
    with ThreadPoolExecutor(max_workers=4) as executor:
        results = list(executor.map(lambda _: detector.infer(image), range(8)))
    assert len(results) == 8 and detector.maximum_active == 1


def test_negative_ppe_classes_remain_raw_predictions() -> None:
    config = Settings()
    engine = StubDetector(config, [[1, 2, 30, 40, 0.9, 3]])
    with TestClient(create_app(config, engine)) as client:
        response = client.post(
            "/api/v1/detect/image",
            files={"file": ("image.png", picture(), "image/png")},
        )
        data = response.json()
        assert data["objects"][0]["class_name"] == "no_mask"
        assert "status" not in data and "alerts" not in data
        assert "worker_id" not in data["objects"][0]


def test_local_image_test_page_and_script() -> None:
    config = Settings(max_upload_bytes=2 * 1024 * 1024, max_image_pixels=4_000_000)
    with TestClient(create_app(config, StubDetector(config))) as client:
        response = client.get("/test/image")
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/html")
        assert response.headers["cache-control"] == "no-store"
        assert 'data-max-upload-bytes="2097152"' in response.text
        assert 'data-max-image-pixels="4000000"' in response.text
        assert "__MAX_" not in response.text
        assert "Original image" in response.text
        assert "Annotated raw predictions" in response.text
        assert "separate from the model's training data" in response.text
        script = client.get("/test/image.js")
        assert script.status_code == 200
        assert "application/javascript" in script.headers["content-type"]
        assert 'fetch("/api/v1/detect/image"' in script.text
        assert "innerHTML" not in script.text
        assert "/test/image" not in client.get("/openapi.json").json()["paths"]


def test_jpeg_validation_isolated_from_ultralytics_pillow_patch(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from fastapi import HTTPException

    from app.imaging import decode_image

    def patched_open(*args: Any, **kwargs: Any) -> Any:
        raise ModuleNotFoundError("optional HEIF plugin")

    monkeypatch.setattr(Image, "open", patched_open)
    decoded = decode_image(picture("JPEG"), "image/jpeg", Settings())
    assert decoded.shape[:2] == (60, 80)
    with pytest.raises(HTTPException) as error:
        decode_image(b"\xff\xd8\xffbroken", "image/jpeg", Settings())
    assert error.value.status_code == 400
