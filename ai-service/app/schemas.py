from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class BoundingBox(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    x1: float = Field(ge=0)
    y1: float = Field(ge=0)
    x2: float = Field(ge=0)
    y2: float = Field(ge=0)


class Prediction(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    class_id: int = Field(ge=0, le=4)
    class_name: Literal["hairnet", "mask", "no_hairnet", "no_mask", "person"]
    confidence: float = Field(ge=0, le=1)
    bounding_box: BoundingBox


class DetectionResponse(BaseModel):
    prediction_type: Literal["raw_model_predictions"] = "raw_model_predictions"
    image_width: int
    image_height: int
    inference_duration_ms: float = Field(ge=0, allow_inf_nan=False)
    objects: list[Prediction]
    safety_notice: str = (
        "Raw model predictions only; no person-to-PPE matching or safety verdict. "
        "Gloves, protective coats and safety footwear are unsupported."
    )
