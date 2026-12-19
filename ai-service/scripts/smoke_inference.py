"""Opt-in real-model API smoke test; no external image or listening port required."""

import argparse
import json
import sys
from io import BytesIO
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app.main import create_app  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--image", type=Path, help="Optional local JPEG/PNG in ai-service"
    )
    args = parser.parse_args()
    if args.image:
        path = args.image.resolve()
        root = Path(__file__).resolve().parents[1]
        if not path.is_relative_to(root):
            parser.error("Smoke image must be inside ai-service")
        payload = path.read_bytes()
        with Image.open(BytesIO(payload)) as image:
            mime = {"JPEG": "image/jpeg", "PNG": "image/png"}[image.format or ""]
    else:
        buffer = BytesIO()
        Image.new("RGB", (640, 480), (120, 120, 120)).save(buffer, format="PNG")
        payload, mime = buffer.getvalue(), "image/png"
    with TestClient(create_app()) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json() == {"status": "ok", "service": "safevision-ai"}
        response = client.post(
            "/api/v1/detect/image", files={"file": ("smoke-image", payload, mime)}
        )
        if response.status_code != 200:
            raise RuntimeError(
                f"Inference failed: {response.status_code} {response.text}"
            )
        result = response.json()
        assert result["prediction_type"] == "raw_model_predictions"
        assert result["inference_duration_ms"] >= 0
        annotated = client.post(
            "/api/v1/detect/image/annotated",
            files={"file": ("smoke-image", payload, mime)},
        )
        assert annotated.status_code == 200, annotated.text
        with Image.open(BytesIO(annotated.content)) as image:
            assert image.format == "JPEG"
            assert image.size == (result["image_width"], result["image_height"])
        print(
            json.dumps(
                {
                    "health": health.json(),
                    "detection": result,
                    "annotated_image_bytes": len(annotated.content),
                },
                indent=2,
            )
        )
        if not args.image:
            print("Synthetic blank-image smoke: verifies execution, not PPE accuracy.")


if __name__ == "__main__":
    main()
