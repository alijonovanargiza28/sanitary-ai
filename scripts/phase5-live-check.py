"""Check local Nest -> FastAPI -> YOLO routing; pass a local permitted test image.

No server is started/stopped, no database writes occur, and accuracy is not measured.
"""

import argparse
import json
import os
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", type=Path)
    args = parser.parse_args()
    path = args.image.resolve()
    if not path.is_relative_to(ROOT):
        parser.error("Image must be inside SafeVision-AI")
    if path.stat().st_size > 5 * 1024 * 1024:
        parser.error("Image must not exceed 5 MiB")
    content = path.read_bytes()
    mime = "image/png" if content.startswith(b"\x89PNG\r\n\x1a\n") else "image/jpeg"
    base = os.environ.get("SAFEVISION_BACKEND_URL", "http://127.0.0.1:4000")
    with httpx.Client(base_url=base, timeout=35) as client:
        response = client.post(
            "/api/v1/detect/image", files={"file": (path.name, content, mime)}
        )
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["prediction_type"] == "raw_model_predictions"
        assert response.headers["cache-control"] == "no-store"
        assert "status" not in data and "worker_id" not in data
        annotation = client.post(
            "/api/v1/detect/image/annotated", files={"file": (path.name, content, mime)}
        )
        assert annotation.status_code == 200, annotation.text
        assert annotation.headers["content-type"].startswith("image/jpeg")
        assert annotation.content.startswith(b"\xff\xd8")
        assert client.post("/api/v1/detect/image").status_code == 400
        assert (
            client.post(
                "/api/v1/detect/image",
                files={"file": ("fake.png", b"not png", "image/png")},
            ).status_code
            == 415
        )
        assert (
            client.post(
                "/api/v1/detect/image",
                files={"file": ("fake.txt", b"text", "text/plain")},
            ).status_code
            == 415
        )
        large = b"\x89PNG\r\n\x1a\n" + b"x" * (5 * 1024 * 1024)
        assert (
            client.post(
                "/api/v1/detect/image",
                files={"file": ("large.png", large, "image/png")},
            ).status_code
            == 413
        )
        for origin, allowed in [
            ("http://127.0.0.1:3000", True),
            ("http://untrusted.invalid", False),
        ]:
            cors = client.options(
                "/api/v1/detect/image",
                headers={"Origin": origin, "Access-Control-Request-Method": "POST"},
            )
            assert (
                cors.headers.get("access-control-allow-origin") == origin
            ) is allowed
        print(
            json.dumps(
                {
                    "status": "passed",
                    "raw_predictions": data,
                    "annotated_bytes": len(annotation.content),
                    "input_and_cors_checks": "passed",
                },
                indent=2,
            )
        )


if __name__ == "__main__":
    main()
