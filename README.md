# Sanitary AI

An experimental industrial hygiene and personal protective equipment (PPE) monitoring prototype. The project combines image inference and a browser-based live camera workflow with incident review. It is not a safety-certified system.

## Problem and capabilities

Food and manufacturing facilities need ways to assist human reviewers inspecting visible PPE. Sanitary AI experiments with detections for people, masks, hairnets and possible missing PPE. Image upload, camera sessions, incident history, and English/Korean UI are implemented. Predictions may be missed or duplicated; absence of a detection does not establish compliance or a violation. Human review is required.

## Architecture and stack

Next.js/React/TypeScript → NestJS REST API → FastAPI/Python inference service → Ultralytics YOLO/PyTorch and OpenCV. PostgreSQL and Prisma support configured backend data. The frontend uses port 3000; the backend and AI service default to 4000 and 8000 respectively. Check each service's configuration before starting.

## Getting started

Requirements: Node.js, Python, PostgreSQL, and an appropriately licensed compatible checkpoint. No model weights, datasets, private images, credentials or runtime databases are included. The source and redistribution rights of the original checkpoint and its training data have not been established. Inference will not work until an authorized operator supplies a compatible, trusted checkpoint under `ai-service/models/` and configures it as described in `ai-service/README.md`.

1. Copy `.env.example` to `.env` and configure non-default secrets and database connection for your environment. Individual services may need their own environment files; review `backend/src` and `ai-service/app/config.py` before use.
2. Install backend and frontend dependencies with `npm ci` in each directory. Install Python dependencies from `ai-service/requirements.txt` in an isolated environment.
3. Configure the database and migrations according to `backend/prisma/`; do not use an existing unrelated database. Start the AI service from `ai-service` with `uvicorn app.main:app --host 127.0.0.1 --port 8000`, then run `npm run dev` in backend and frontend.
4. Visit `http://127.0.0.1:3000`. Keep development services local. Setup and authentication details depend on local configuration; see the service README and scripts before creating an administrator.

## API examples

Backend: `GET /health`, `GET /health/engine`, `POST /api/v1/auth/login`, `POST /api/v1/detect/image`, `POST /api/v1/detect/image/annotated`, `POST /api/v1/detect/frame`, and `/api/v1/incidents`. AI service details and request formats are in `ai-service/README.md` and its `/docs` page.

## Model and evaluation

The local checkpoint has five reported classes: person, mask, hairnet, no_mask and no_hairnet. Training provenance, redistribution rights and independent labeled test performance are unverified. No accuracy claim is made. Raw predictions and human review safeguards should be retained.

## Screenshots

Screenshots are not included until their image rights and privacy are reviewed. Use only images you have permission to publish.

## Project structure

`frontend/` UI and tests; `backend/` API, Prisma schema and migrations; `ai-service/` inference, configuration and tests; `scripts/` development checks.

## Verification (20 December 2026)

In the prepared checkout, frontend TypeScript checks passed, along with 8 image-detection and 13 live-camera unit tests. Backend TypeScript checks, build, and 11 detection-proxy tests passed. These tests use mocked inputs and do not establish field accuracy or live inference with an excluded checkpoint. A nonbreaking lockfile update addressed an upload dependency advisory, but four high-severity npm findings remain in the Prisma dependency chain. Review and remediate them before deployment.

## License

The project is licensed under [AGPL-3.0](LICENSE). Third-party libraries, models and datasets have their own terms. No model weights or datasets are included.

## Limitations

Research prototype; not suitable for automated safety decisions. Live camera behavior, hardware integration and database-backed workflows require configuration and independent verification. Do not expose the service publicly without a security review. Model licensing, training data provenance and third-party dependency terms require separate review before distribution.

**Author:** Nargiza Alijonova · [GitHub](https://github.com/alijonovanargiza28)
