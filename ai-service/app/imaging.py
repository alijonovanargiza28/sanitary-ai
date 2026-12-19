from io import BytesIO
from typing import Any

import cv2
import numpy as np
from fastapi import HTTPException
from numpy.typing import NDArray
from PIL import Image, UnidentifiedImageError
from PIL.Image import open as open_image

from app.config import Settings

ImageArray = NDArray[np.uint8]


def decode_image(
    data: bytes, content_type: str | None, settings: Settings
) -> ImageArray:
    if content_type not in {"image/jpeg", "image/png"}:
        raise HTTPException(415, detail="Upload must declare image/jpeg or image/png")
    if not data:
        raise HTTPException(400, detail="Uploaded image is empty")
    if len(data) > settings.max_upload_bytes:
        raise HTTPException(413, detail="Image exceeds MAX_UPLOAD_BYTES")
    try:
        # Bind Pillow before YOLO initializes its global Image.open fallback patch.
        # JPEG/PNG validation must not trigger optional HEIF auto-install/imports.
        with open_image(BytesIO(data)) as image:
            expected = {"image/jpeg": "JPEG", "image/png": "PNG"}[content_type]
            if image.format != expected:
                raise HTTPException(
                    415, detail="Image content does not match its MIME type"
                )
            if image.width * image.height > settings.max_image_pixels:
                raise HTTPException(413, detail="Image exceeds MAX_IMAGE_PIXELS")
            image.verify()
        decoded: Any = cv2.imdecode(
            np.frombuffer(data, dtype=np.uint8),
            cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION,
        )
        if decoded is None:
            raise ValueError("OpenCV could not decode image")
    except Image.DecompressionBombError as error:
        raise HTTPException(413, detail="Image dimensions are too large") from error
    except (
        UnidentifiedImageError,
        OSError,
        ValueError,
        SyntaxError,
        cv2.error,
    ) as error:
        raise HTTPException(
            400, detail="Image is corrupt or cannot be decoded"
        ) from error
    return decoded  # type: ignore[no-any-return]
