from threading import Lock
from time import perf_counter
from typing import Any

import cv2
import numpy as np
from fastapi import HTTPException

from app.config import BASELINE_CLASSES, Settings
from app.imaging import ImageArray
from app.schemas import BoundingBox, DetectionResponse, Prediction


class Detector:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._model: Any = None
        self._mask_model: Any = None
        self._face_detector: Any = None
        self._lock = Lock()
        self._error = ("model_not_ready", "Model initialization has not completed")

    def load(self) -> None:
        path = self.settings.yolo_model_path
        if not path.is_file():
            self._error = (
                "model_missing",
                "Local YOLO model is missing; configure YOLO_MODEL_PATH and restart",
            )
            return
        try:
            from ultralytics import YOLO  # type: ignore[attr-defined]
            from ultralytics import settings as yolo_settings

            runtime_settings: Any = yolo_settings
            runtime_settings.update({"sync": False})

            model = YOLO(str(path), task="detect")
            if model.task != "detect" or model.names != dict(
                enumerate(BASELINE_CLASSES)
            ):
                raise ValueError("Unexpected task or class mapping")
            self._predict(model, np.zeros((64, 64, 3), dtype=np.uint8))
            self._model = model
            mask_path = path.parent / "mask-classifier.onnx"
            if mask_path.is_file():
                self._mask_model = cv2.dnn.readNetFromONNX(str(mask_path))
                cascade_path = (
                    cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
                )
                cascade = cv2.CascadeClassifier(cascade_path)
                if not cascade.empty():
                    self._face_detector = cascade
        except Exception:
            # Never return internal filesystem paths or checkpoint internals to clients.
            self._error = (
                "model_invalid",
                "Local YOLO model could not initialize; verify trusted weights, "
                "five-class mapping, dependencies and YOLO_DEVICE, then restart",
            )

    def _predict(self, model: Any, image: ImageArray) -> Any:
        return model.predict(
            source=image,
            conf=self.settings.yolo_confidence,
            iou=self.settings.yolo_iou,
            agnostic_nms=False,
            imgsz=self.settings.yolo_image_size,
            device=self.settings.yolo_device,
            verbose=False,
            save=False,
        )[0]

    def infer_image(
        self, image: ImageArray, annotated: bool = False
    ) -> tuple[DetectionResponse, bytes | None]:
        return self.infer(image, annotated, image_mask_demo=True)

    def infer(
        self, image: ImageArray, annotated: bool = False, image_mask_demo: bool = False
    ) -> tuple[DetectionResponse, bytes | None]:
        if self._model is None:
            code, message = self._error
            raise HTTPException(503, detail={"code": code, "message": message})
        try:
            # Ultralytics predictor mutates state. Serialize a shared model's calls.
            # Blocking work is run in FastAPI's thread pool, never the event loop.
            with self._lock:
                start = perf_counter()
                result = self._predict(self._model, image)
                duration = (perf_counter() - start) * 1000
                height, width = image.shape[:2]
                objects = []
                if result.boxes is not None:
                    rows = result.boxes.data.cpu().tolist()
                    for x1, y1, x2, y2, confidence, class_value in rows:
                        class_id = int(class_value)
                        if class_id not in range(len(BASELINE_CLASSES)):
                            raise ValueError("Unexpected class ID")
                        objects.append(
                            Prediction(
                                class_id=class_id,
                                class_name=BASELINE_CLASSES[class_id],  # type: ignore[arg-type]
                                confidence=confidence,
                                bounding_box=BoundingBox(
                                    x1=max(0.0, min(float(width), x1)),
                                    y1=max(0.0, min(float(height), y1)),
                                    x2=max(0.0, min(float(width), x2)),
                                    y2=max(0.0, min(float(height), y2)),
                                ),
                            )
                        )
                if (
                    image_mask_demo
                    and self._mask_model is not None
                    and self._face_detector is not None
                ):
                    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
                    faces = self._face_detector.detectMultiScale(
                        gray, 1.1, 5, minSize=(30, 30)
                    )
                    for x, y, w, h in faces:
                        crop = cv2.cvtColor(
                            image[y : y + h, x : x + w], cv2.COLOR_BGR2RGB
                        )
                        crop = (
                            cv2.resize(crop, (224, 224)).astype(np.float32) / 127.5
                            - 1.0
                        )
                        self._mask_model.setInput(crop[None])
                        scores = self._mask_model.forward().ravel()
                        if len(scores) != 2 or not np.isfinite(scores).all():
                            continue
                        selected = int(np.argmax(scores))
                        confidence = float(scores[selected])
                        if confidence < 0.9 or confidence > 1:
                            continue
                        class_id = 1 if selected == 0 else 3
                        objects.append(
                            Prediction(
                                class_id=class_id,
                                class_name=BASELINE_CLASSES[class_id],
                                confidence=confidence,
                                bounding_box=BoundingBox(
                                    x1=float(x),
                                    y1=float(y),
                                    x2=float(x + w),
                                    y2=float(y + h),
                                ),
                            )
                        )
                response = DetectionResponse(
                    image_width=width,
                    image_height=height,
                    inference_duration_ms=duration,
                    objects=objects,
                )
                encoded_image = None
                if annotated:
                    # Draw raw predictions only, using OpenCV; never infer compliance.
                    canvas = image.copy()
                    for obj in objects:
                        box = obj.bounding_box
                        cv2.rectangle(
                            canvas,
                            (int(box.x1), int(box.y1)),
                            (int(box.x2), int(box.y2)),
                            (80, 220, 160),
                            2,
                        )
                        cv2.putText(
                            canvas,
                            f"{obj.class_name} {obj.confidence:.2f}",
                            (int(box.x1), max(14, int(box.y1) - 5)),
                            cv2.FONT_HERSHEY_SIMPLEX,
                            0.5,
                            (80, 220, 160),
                            1,
                        )
                    ok, encoded = cv2.imencode(".jpg", canvas)
                    if not ok:
                        raise ValueError("Could not encode annotated image")
                    encoded_image = encoded.tobytes()
                return response, encoded_image
        except HTTPException:
            raise
        except Exception as error:
            raise HTTPException(
                500,
                detail={
                    "code": "inference_failed",
                    "message": "Image inference failed",
                },
            ) from error
