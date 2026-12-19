"""Check local tracking session routing with a permitted local still image.

Exercises the real model and HTTP chain, not real-person accuracy or motion.
No camera is opened; no image, prediction or tracking record is saved.
"""

import argparse
import os
from io import BytesIO
from pathlib import Path

import httpx
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", type=Path)
    args = parser.parse_args()
    path = args.image.resolve()
    if not path.is_relative_to(ROOT) or path.stat().st_size > 5 * 1024 * 1024:
        parser.error("Use a permitted image inside SafeVision-AI, at most 5 MiB")
    buffer = BytesIO()
    with Image.open(path) as image:
        if image.width * image.height > 16_000_000:
            parser.error("Image exceeds pixel limit")
        image.convert("RGB").save(buffer, format="JPEG", quality=80)
    jpeg = buffer.getvalue()
    if len(jpeg) > 512 * 1024:
        parser.error("Encoded frame exceeds 512 KiB; resize input first")
    base = os.environ.get("SAFEVISION_BACKEND_URL", "http://127.0.0.1:4000")
    tokens: list[str] = []
    with httpx.Client(base_url=base, timeout=35) as client:
        try:
            for room in ["RAW_MATERIAL_PREPARATION", "PACKAGING"]:
                response = client.post(
                    "/api/v1/tracking/sessions", json={"room_code": room}
                )
                assert response.status_code == 201, response.text
                tokens.append(response.json()["session_id"])
            assert tokens[0] != tokens[1]
            for sequence in range(1, 4):
                response = client.post(
                    f"/api/v1/tracking/sessions/{tokens[0]}/frame?sequence={sequence}",
                    files={"file": ("frame.jpg", jpeg, "image/jpeg")},
                )
                assert response.status_code == 200, response.text
                data = response.json()
                assert data["prediction_type"] == "raw_model_predictions"
                assert data["tracking"]["experimental"] is True
                assert data["tracking"]["sequence"] == sequence
                print(
                    "Frame",
                    sequence,
                    "raw objects",
                    len(data["objects"]),
                    "tracks",
                    data["tracking"]["active_tracks"],
                )
            duplicate = client.post(
                f"/api/v1/tracking/sessions/{tokens[0]}/frame?sequence=3",
                files={"file": ("frame.jpg", jpeg, "image/jpeg")},
            )
            assert duplicate.status_code == 409
            assert (
                client.delete(f"/api/v1/tracking/sessions/{tokens[0]}").status_code
                == 204
            )
            response = client.post(
                f"/api/v1/tracking/sessions/{tokens[0]}/frame?sequence=4",
                files={"file": ("frame.jpg", jpeg, "image/jpeg")},
            )
            assert response.status_code == 404
            response = client.post(
                f"/api/v1/tracking/sessions/{tokens[1]}/frame?sequence=1",
                files={"file": ("frame.jpg", jpeg, "image/jpeg")},
            )
            assert response.status_code == 200, response.text
            assert response.json()["tracking"]["room_code"] == "PACKAGING"
            print(
                "Independent sessions, ordered frames, deletion and closed-session rejection: passed"
            )
            print(
                "HTTP/model integration only; no PPE accuracy or motion tracking claim."
            )
        finally:
            for token in tokens:
                client.delete(f"/api/v1/tracking/sessions/{token}")


if __name__ == "__main__":
    main()
