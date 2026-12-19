# Sanitary AI — local image inference and experimental tracking

Local YOLOv8 inference through FastAPI and OpenCV. All results are **raw model
predictions**, not confirmed PPE violations, compliance decisions or factory
alerts. Image endpoints remain stateless raw predictions. Phase 7 adds separate
in-memory anonymous tracking and conservative spatial PPE assessments. There is
no worker identity association, face recognition, three-second alarm, database
write or alert sender. See the Phase 7 section below.

Only these exact checkpoint classes are accepted:

| ID | Class |
| --- | --- |
| 0 | hairnet |
| 1 | mask |
| 2 | no_hairnet |
| 3 | no_mask |
| 4 | person |

Gloves, protective coats and safety footwear are unsupported. An empty result
means no predictions passed the model threshold; it does not mean PPE is absent.
PPE objects somewhere in an image do not establish that a person is compliant.
Even a `no_mask` or `no_hairnet` prediction is returned as a raw prediction only.

## Install and start

Use the existing project-local virtual environment, or create one in this
folder. Verified on macOS ARM64, Python 3.14.4, CPU. The exact dependency lock
records that environment; another Python/platform may require resolving from
`requirements-dev.txt` instead. No global Python packages are installed.

```sh
cd ai-service
# Only if .venv does not exist:
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.lock.txt --cache-dir .pip-cache
# Optional: cp .env.example .env
# Check port availability first; report conflicts and leave the process alone.
lsof -nP -iTCP:8000 -sTCP:LISTEN
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Development reload is optional (`--reload`); each reload restarts the process
and initializes its model again. Use one worker for one model instance. Multiple
workers each allocate their own model. No production service is changed here.
Swagger UI is available at `http://127.0.0.1:8000/docs`.

`YOLO_MODEL_PATH` defaults to `models/best.pt` relative to this service directory,
independently of the launch working directory. Only `.pt` files inside
`ai-service/` are accepted, including resolved symlink paths; model URLs and
external filesystem paths are rejected. Only load checkpoints from trusted
sources: PyTorch checkpoint deserialization is not an untrusted-upload format.
The model file is never accepted from an API caller, downloaded, trained,
modified, committed or pushed. Existing `*.pt` and `*.onnx` Git ignore rules
cover local weights.

Configuration is loaded from this directory's ignored `.env`, with environment
variables taking precedence. See `.env.example`:

| Variable | Default | Meaning |
| --- | --- | --- |
| YOLO_MODEL_PATH | models/best.pt | Existing local trusted checkpoint |
| YOLO_DEVICE | cpu | CPU baseline; other devices require compatible hardware |
| YOLO_CONFIDENCE | 0.25 | Minimum raw object prediction confidence |
| YOLO_IMAGE_SIZE | 640 | Inference size, multiple of 32, range 32–1280 |
| MAX_UPLOAD_BYTES | 5242880 | File cap, default 5 MiB, configurable up to 20 MiB |
| MAX_IMAGE_PIXELS | 16000000 | Decoded pixel cap, configurable up to 40 million |

The lifespan loads the model and performs one warm-up prediction before serving
requests. The exact class mapping and detection task are checked. Failed loading
is retained as an unavailable state; it is not retried on each request. Correct
the configuration/checkpoint and restart the service. The legacy health endpoint
remains a liveness check, so model failure does not change its response.

Prediction runs in a worker thread; a lock serializes access to the one shared
Ultralytics predictor per process. The event loop is not blocked by image decoding
or inference. Libraries' runtime/configuration caches and multipart spool files
stay in ignored `.runtime/` inside this service. Ultralytics auto-install and
online mode are disabled; settings synchronization is disabled before inference.
Uploads and annotations are not retained by application code. Temporary multipart
spool files are closed after the request. No API key is required.

## API and examples

### GET /health

```sh
curl --fail-with-body http://127.0.0.1:8000/health
```

Preserved response:

```json
{"status":"ok","service":"safevision-ai"}
```

This does not assert model readiness or database connectivity.

### POST /api/v1/detect/image

Multipart field `file` is required. JPEG and PNG only; declare the matching MIME
type. Filenames/extensions are not trusted or used to write files. The entire
multipart body is bounded before parsing (file cap plus 64 KiB framing allowance),
including requests without Content-Length; file bytes are checked separately.
Image format, declared MIME, readable content and pixel count are checked before
OpenCV decoding. EXIF orientation is not applied: coordinates refer to the encoded
image dimensions, with the top-left as origin. OpenCV returns a three-channel BGR
image for inference; grayscale/RGBA inputs are converted accordingly.

```sh
curl --fail-with-body \
  -F 'file=@/absolute/path/inside/SafeVision-AI/ai-service/test-image.jpg;type=image/jpeg' \
  http://127.0.0.1:8000/api/v1/detect/image
```

Response shape (illustrative values only, not a measured result):

```json
{
  "prediction_type": "raw_model_predictions",
  "image_width": 640,
  "image_height": 480,
  "inference_duration_ms": 40.0,
  "objects": [
    {
      "class_id": 4,
      "class_name": "person",
      "confidence": 0.91,
      "bounding_box": {"x1": 10.0, "y1": 20.0, "x2": 300.0, "y2": 460.0}
    }
  ],
  "safety_notice": "Raw model predictions only; no person-to-PPE matching or safety verdict. Gloves, protective coats and safety footwear are unsupported."
}
```

Boxes are absolute `xyxy` pixel coordinates in the original image dimensions,
clipped to image bounds. Confidence is the model's object confidence, not a
probability of safety. `inference_duration_ms` measures the wall-clock
`model.predict()` call, including its preprocessing/postprocessing; it excludes
upload parsing, decoding, lock wait, annotation and HTTP overhead. GPU timing is
not separately benchmarked. The response has no worker IDs or safety statuses.

### POST /api/v1/detect/image/annotated

Accepts the same upload and returns `image/jpeg` with raw class names,
confidence labels and boxes drawn using OpenCV. No person-to-PPE grouping or
compliance color coding is performed. `X-Inference-Duration-Ms` and
`X-Prediction-Type: raw_model_predictions` headers accompany the JPEG.

```sh
mkdir -p .verification
curl --fail-with-body \
  -F 'file=@test-image.png;type=image/png' \
  http://127.0.0.1:8000/api/v1/detect/image/annotated \
  --output .verification/annotated.jpg
```

### Errors

| HTTP status | Meaning |
| --- | --- |
| 400 | Empty, corrupt/unreadable image, malformed multipart or request length |
| 413 | File, multipart body or pixel dimensions exceed configured limits |
| 415 | Unsupported declared MIME or content/MIME mismatch |
| 422 | Missing required file or invalid request fields |
| 503 | `model_missing`, `model_invalid`, or model not ready |
| 500 | `inference_failed` (internal details are not returned) |

A missing checkpoint returns a structured detail code `model_missing`. Invalid
weights, a task/class mapping mismatch, unavailable device or failed warm-up
return `model_invalid` with corrective guidance. Invalid startup configuration
fails FastAPI import with configuration validation errors. Health remains
available for a missing/unloadable checkpoint, with detection requests returning
503. Correct valid image uploads are required to reach model-readiness errors.

## Tests and smoke checks

```sh
.venv/bin/ruff check app tests scripts
.venv/bin/ruff format --check app tests scripts
.venv/bin/mypy app tests scripts
.venv/bin/python -m pytest -q
.venv/bin/python -m pip check --cache-dir .pip-cache
```

Unit tests use lightweight model doubles and need no checkpoint. They exercise
JPEG/PNG handling, empty results, no-mask raw outputs, input limits (including
streamed bodies), MIME spoofing, corrupt/empty files, absent/invalid model,
wrong mapping, sanitized inference failures, single initialization, concurrent
prediction serialization, annotated JPEG output and unchanged health. Pytest's
temporary base directory is `.runtime/pytest`, not a system or other-project path.
Mypy follows the active interpreter, matching the installed NumPy type stubs.
The dynamic Ultralytics import has a narrow typing exception; model interaction
is isolated in `Detector`.

Run an opt-in real checkpoint smoke test:

```sh
.venv/bin/python scripts/smoke_inference.py
# Or supply a local image inside this ai-service directory:
.venv/bin/python scripts/smoke_inference.py --image test-image.jpg
```

This loads the real local model and checks health, JSON inference and JPEG
annotation through FastAPI's in-process HTTP client without opening a listening
port or fetching remote images. The default fixture is a synthetic 640×480 blank
image generated in memory; an empty object list is expected and says nothing
about PPE accuracy. Use labeled factory images later for accuracy evaluation;
no labeled evaluation dataset is included in this phase.

## Verification results (2026-10-26)

- Ruff lint and formatting checks passed for app, tests and smoke script.
- Strict mypy passed for all 10 Python source files.
- Pytest: **18 passed**; dependency consistency (`pip check`) passed.
- The supplied `models/best.pt` loaded and passed the exact detection-task and
  five-class mapping checks. Real CPU inference through both FastAPI endpoints
  succeeded using the synthetic 640×480 PNG; the JSON returned zero objects,
  about 44 ms for the warmed prediction call, and a valid 5,426-byte annotated
  JPEG. This is an execution smoke test, not an accuracy/performance benchmark.
- `/health` returned its preserved HTTP 200 JSON through the in-process HTTP
  client. No listening service or production process was started/stopped.
- Starlette emitted a non-blocking deprecation warning about TestClient's httpx
  support (it recommends httpx2). The installed client tests still pass.
- No labeled factory-image accuracy evaluation was possible with the supplied
  checkpoint alone. There is no blocker to local raw-image inference.

Installed versions: FastAPI 0.162.0, Uvicorn 0.54.0, Ultralytics 8.4.189,
OpenCV 4.14.0.94, PyTorch 2.14.1, torchvision 0.29.1, NumPy 2.5.4, Pillow 12.3.0,
python-multipart 0.0.32, pytest 9.1.1 and httpx 0.28.1. Exact transitive versions
are in `requirements-dev.lock.txt`. No checkpoint or image was downloaded.

## Phase 4 — manual real-image testing

Open the minimal local page at
[http://127.0.0.1:8000/test/image](http://127.0.0.1:8000/test/image) after starting
the service with the existing command above. The page is served by FastAPI;
there are no frontend dashboard changes, extra packages, CDNs or external
requests. Both `/docs` and the existing JSON/annotated endpoints remain available.

1. Obtain a real JPEG/PNG that you own, have consent to test, or whose license
   permits this use. Check it is absent from the training/validation dataset,
   including near-duplicates. Do not use training examples to claim accuracy.
2. Optionally keep it in `ai-service/test-images/`; record the source, permission,
   license and dataset-overlap check using the provenance example in that folder.
   Images and private provenance records there are Git-ignored. No real image
   was added by the agent.
3. Choose the file on `/test/image`, confirm permission and dataset separation,
   then press **Run image detection**. JPEG/PNG file types and the configured
   byte/pixel limits apply. Do not expose this unauthenticated development tool
   beyond loopback.
4. Inspect the original and annotated image side by side, then read the class,
   class ID, confidence (percent and numeric score), and x1/y1/x2/y2 pixel table.
   Prediction duration and original dimensions appear below the images.

The page sends **one** multipart request to `/api/v1/detect/image`, then draws
those exact returned boxes and labels in a browser canvas. It deliberately does
not make a second inference call for the annotated view, so the table and image
share the same predictions. All classes use the same annotation styling; there
is no safety color classification. The original uses browser image decoding
with EXIF orientation disabled to match the API. If browser/server dimensions
mismatch, the page refuses to overlay boxes and asks for an upright export.
Use a current browser supporting `createImageBitmap`. Browser color management
may differ from OpenCV, but no safety conclusion is derived from either view.

Images/results are kept only in page memory for this workflow. Choosing another
file clears prior results; errors also clear results and restore the controls.
No upload is automatically started on selection. Refresh/close the page to
clear browser results. The tool doesn't save evaluation metrics, images,
provenance, annotations or JSON. For automated metrics later, use independently
labeled holdout images and report false positives, misses and localization
quality; seeing a few boxes is not a measured accuracy result.

Additional dependency-free browser-logic checks (Node.js already exists in this
project's stack):

```sh
node --check app/static/image-test.js
node --test tests/test_image_page.cjs
```

Phase 4 verification: Python lint, formatting and strict types passed; **19 Python
tests** and **5 Node browser-logic tests** passed. Node tests use DOM doubles to
check a single request, original/annotated rendering calls, table values, empty
result wording, consent/file limits, error cleanup and text-only output. They
are workflow tests, not real-browser pixel or detection accuracy tests. The
local page was also opened in the in-app browser against the real model service;
its controls and limits rendered, and no browser errors/warnings were reported.
The unchanged health endpoint returned HTTP 200. No real photo was uploaded.

**Real-image evaluation remains pending:** no suitable permission-documented
local photo was available outside excluded training/runtime/package directories.
Please supply a real JPEG/PNG with permission to use it and confirmation that it
was not part of the training/validation dataset. No synthetic blank-image run
was performed or presented as accuracy evidence during Phase 4. Existing unit
fixtures still exercise transport and UI mechanics only. The known non-blocking
Starlette TestClient/httpx deprecation warning remains. No automatic safety
verdicts, alerts, tracking, webcam streaming, database changes or production
service changes were added.

## Phase 6 webcam frame reuse

The dashboard's live-camera page sends bounded JPEG frames through NestJS's
`/api/v1/detect/frame` proxy to the existing `/api/v1/detect/image` endpoint.
The same five-class best.pt instance is reused; no camera device is opened by
FastAPI. See the main README's Phase 6 section for controls and limitations.

JPEG/PNG validation now binds Pillow's original open function before Ultralytics
initialization so its global fallback patch cannot trigger an optional HEIF
import for corrupt JPEG input. A regression test covers this. Phase 6 Python
lint/strict types and all 20 AI tests passed. No HEIF package or new dependency
was installed. Three local non-photographic JPEG frame integration checks passed;
these do not establish physical webcam behavior or PPE accuracy. The approved
physical camera test remained blocked on the native permission prompt, and the
pending request was canceled with no video stream retained.

## Phase 7 — tracking session API

See the root README's Phase 7 section for policy, architecture, tests and manual
verification. New routes are `POST /api/v1/tracking/sessions`,
`POST /api/v1/tracking/sessions/{session_id}/frame?sequence=N`, and
`DELETE /api/v1/tracking/sessions/{session_id}`. Frames are JPEG only, ≤512 KiB;
existing image endpoints still accept JPEG/PNG as before.

Use one Uvicorn worker. The model is loaded once; anonymous tracking state is
isolated per session and bounded in memory. Defaults: person/PPE confidence 0.60,
YOLO IoU 0.45, two person hits, three consecutive PPE observations, evidence TTL
1.5s, track TTL 3s, idle session TTL 60s. Full room configuration example:
`room-requirements.example.json`; pass its complete mapping as the JSON environment
value `TRACKING__ROOM_REQUIREMENTS`. Default all-five mandatory policy prevents
COMPLIANT because three PPE classes are unsupported; an explicit stable required
negative may still yield experimental VIOLATION. Missing detections never do.

No recording, persistent identities, face recognition, database writes or alarms.

## Experimental still-image mask classifier

The optional local `models/mask-classifier.onnx` adds face-crop mask/no-mask
predictions to still-image endpoints only. OpenCV's frontal-face cascade must
find a face; an undetected face is unknown, not evidence of compliance. It does
not affect tracking. Classifier confidence is not calibrated, a 0.9 display
threshold does not guarantee correctness, and this model is not validated for
factory safety. In a five-image exploratory test it classified four detected
faces consistently with the sample labels; one image had no detected face.
The sample is too small and overlap with training data is unverified.

Model: https://huggingface.co/Dao-Dung/face-mask-detector-onnx, converted from
https://github.com/chandrikadeb7/Face-Mask-Detection (MIT, copyright 2021
Chandrika Deb). Its inference is for the demonstration, not safety decisions.

## Experimental construction PPE training (not enabled)

`models/construction-ppe-experimental.pt` is a three-epoch CPU experiment,
initialized from the existing baseline and trained at 320px on the Ultralytics
Construction-PPE dataset (CC BY 4.0, https://docs.ultralytics.com/datasets/detect/construction-ppe).
The training archive and derived data are in `/tmp/safevision-ppe-research/`
and may be removed by the operating system. The model uses 12 construction
classes; it is not compatible with the baseline five-class contract and must not
replace `models/best.pt`.

On the 200-image validation split, class AP50 / recall was gloves .372 / .409,
boots .313 / .422, no_gloves .090 / .057, no_boots .250 / .399. These are
validation results, not independent test or food-factory performance. In
particular no_gloves recall is insufficient for absence warnings. Hard hats and
boots must not be treated as equivalent to food hygiene hairnets or footwear.
The model is not integrated into the application.

### Further experimental training

The separate `models/construction-ppe-refined-experimental.pt` continues the
construction experiment for eight additional CPU epochs at 320px. On the same
200-image validation split used for checkpoint selection (not an independent
test), precision / recall / AP50 were gloves .694 / .514 / .567; boots .539 /
.496 / .439; no_gloves .641 / .271 / .314; no_boots .423 / .449 / .291.
These results do not validate performance on food-factory images. No new model
was integrated into the app or enabled for warnings.

### Out-of-domain glove check

An exploratory check used the first 10 test images containing glove annotations
from CPPE-5 (medical PPE, not food processing). At confidence 0.25 and 320px,
the refined construction model predicted four glove boxes; four matched 22
annotated glove boxes at IoU >= 0.5 (18% annotation recall). This convenience
sample is small and does not establish factory performance. CPPE-5 annotations
are Apache 2.0 but the dataset authors do not own image copyright; images remain
subject to their respective sources: https://www.cppedataset.tech/. Temporary
samples are not included in the repository.

### Mixed-domain glove experiment

`models/mixed-gloves-experimental.pt` was initialized from the refined
construction model and trained for four CPU epochs at 320px using the
construction training set plus 80 CPPE-5 medical images with glove annotations.
CPPE-5 images are not food-factory images; non-glove annotations in the added
training images were not converted. On 10 separate CPPE-5 test images containing
22 labeled gloves, the prior model produced 4 boxes matching at IoU >= 0.5;
the mixed model produced 15 glove boxes, of which 9 matched (13 misses, 6
unmatched predictions). This is an exploratory convenience sample, not a
factory benchmark or a measure of missing gloves. The model is not integrated.
Dataset source: https://www.cppedataset.tech/ (annotation license Apache 2.0;
images subject to their original source terms). Construction-PPE source:
https://docs.ultralytics.com/datasets/detect/construction-ppe (CC BY 4.0).
