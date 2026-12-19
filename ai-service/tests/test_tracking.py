from typing import Any, cast

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from test_detection import StubDetector, picture

from app.config import Settings
from app.main import create_app
from app.schemas import DetectionResponse, Prediction
from app.tracking import TrackingSessions
from app.tracking_policy import ROOMS, TrackingPolicy


class Clock:
    def __init__(self) -> None:
        self.time = 0.0

    def __call__(self) -> float:
        return self.time


def obj(
    name: str, box: tuple[float, float, float, float], confidence: float = 0.9
) -> Prediction:
    classes = ("hairnet", "mask", "no_hairnet", "no_mask", "person")
    return Prediction.model_validate(
        {
            "class_id": classes.index(name),
            "class_name": name,
            "confidence": confidence,
            "bounding_box": dict(zip(("x1", "y1", "x2", "y2"), box)),
        }
    )


def person(x: float = 0, confidence: float = 0.9) -> Prediction:
    return obj("person", (x, 0, x + 100, 300), confidence)


def ppe(x: float = 0, negative: bool = False) -> list[Prediction]:
    return [
        obj("hairnet", (x + 20, 5, x + 80, 45)),
        obj("no_mask" if negative else "mask", (x + 30, 55, x + 70, 90)),
    ]


def raw(objects: list[Prediction]) -> DetectionResponse:
    return DetectionResponse(
        image_width=400, image_height=400, inference_duration_ms=10, objects=objects
    )


def setup(
    required: list[str] | None = None, **overrides: Any
) -> tuple[TrackingSessions, Clock, str]:
    policy = TrackingPolicy.model_validate(
        {
            "room_requirements": {
                room: required if required is not None else ["HAIRNET", "MASK"]
                for room in ROOMS
            },
            **overrides,
        }
    )
    clock = Clock()
    manager = TrackingSessions(policy, clock)
    token = manager.create(ROOMS[0])["session_id"]
    return manager, clock, token


def step(
    manager: TrackingSessions,
    clock: Clock,
    token: str,
    objects: list[Prediction],
    sequence: int,
) -> dict[str, Any]:
    clock.time = sequence * 0.5
    return cast(
        dict[str, Any],
        manager.process(token, sequence, lambda: raw(objects))["tracking"],
    )


def test_one_person_stable_id_and_consecutive_compliance() -> None:
    m, c, token = setup()
    states = []
    for n in range(1, 5):
        track = step(m, c, token, [person(n), *ppe(n)], n)["tracks"][0]
        assert track["tracking_id"] == "P-001"
        states.append(track["state"])
    assert states == ["UNVERIFIED", "UNVERIFIED", "COMPLIANT", "COMPLIANT"]
    assert track["last_confirmed_at"] is not None


def test_two_people_enter_leave_and_expire() -> None:
    m, c, token = setup()
    step(m, c, token, [person()], 1)
    result = step(m, c, token, [person(), person(200)], 2)
    assert [t["tracking_id"] for t in result["tracks"]] == ["P-001", "P-002"]
    result = step(m, c, token, [person(200)], 3)
    assert result["tracks"][0]["observed"] is False
    assert result["tracks"][0]["state"] == "UNVERIFIED"
    result = step(m, c, token, [person(200)], 10)
    assert all(t["tracking_id"] != "P-001" for t in result["tracks"])


def test_duplicates_low_confidence_and_small_candidates_preserve_raw() -> None:
    m, c, token = setup()
    objects = [
        person(),
        person(2, 0.8),
        person(200, 0.3),
        obj("person", (350, 350, 355, 355)),
    ]
    result = m.process(token, 1, lambda: raw(objects))
    assert len(result["objects"]) == 4
    assert result["tracking"]["active_tracks"] == 1
    assert {d["reason"] for d in result["tracking"]["filtered_people"]} == {
        "DUPLICATE_PERSON_BOX",
        "LOW_PERSON_CONFIDENCE",
        "SMALL_PERSON_BOX",
    }
    assert result["tracking"]["tracks"][0]["reason"] == "PERSON_CANDIDATE"


def test_single_frame_false_candidate_never_becomes_compliant() -> None:
    m, c, token = setup()
    track = step(m, c, token, [person(), *ppe()], 1)["tracks"][0]
    assert not track["confirmed"] and track["state"] == "UNVERIFIED"
    assert step(m, c, token, [], 8)["active_tracks"] == 0


def test_ppe_outside_head_regions_is_not_assigned() -> None:
    m, c, token = setup()
    objects = [person(), obj("mask", (30, 240, 70, 290)), *ppe(200)]
    for n in range(1, 5):
        track = step(m, c, token, objects, n)["tracks"][0]
        assert track["associations"] == [] and track["state"] == "UNVERIFIED"


def test_ppe_ambiguous_between_two_people_is_not_assigned() -> None:
    m, c, token = setup(duplicate_iou=0.9, duplicate_containment=1.0)
    objects = [person(), person(60), obj("mask", (65, 55, 95, 90))]
    for n in range(1, 4):
        tracks = step(m, c, token, objects, n)["tracks"]
        assert len(tracks) == 2
        assert all(not t["associations"] for t in tracks)
        assert all(t["state"] == "UNVERIFIED" for t in tracks)


def test_positive_negative_conflict_immediately_withdraws_compliance() -> None:
    m, c, token = setup()
    for n in range(1, 4):
        step(m, c, token, [person(), *ppe()], n)
    track = step(m, c, token, [person(), *ppe(), *ppe(negative=True)], 4)["tracks"][0]
    assert track["state"] == "UNVERIFIED" and track["reason"] == "CONFLICTING_EVIDENCE"


def test_missing_positive_is_never_violation_and_stale_evidence_expires() -> None:
    m, c, token = setup()
    for n in range(1, 4):
        step(m, c, token, [person(), *ppe()], n)
    track = step(m, c, token, [person()], 4)["tracks"][0]
    assert track["state"] == "UNVERIFIED"
    assert (
        track["last_confirmed_at"] is not None
    )  # Historical only, not current evidence.
    track = step(m, c, token, [person(), *ppe()], 8)["tracks"][0]
    assert track["state"] == "UNVERIFIED"


def test_explicit_negative_requires_repeated_observations() -> None:
    m, c, token = setup()
    for n in range(1, 4):
        track = step(m, c, token, [person(), *ppe(negative=True)], n)["tracks"][0]
        assert track["state"] == ("VIOLATION" if n == 3 else "UNVERIFIED")
    assert track["reason"] == "NEGATIVE_EVIDENCE"


def test_demo_policy_is_separate_from_factory_rooms() -> None:
    m, c, _ = setup(['HAIRNET', 'MASK', 'GLOVES'])
    demo = m.create('DEMO_PPE')
    assert demo['required_ppe'] == ['MASK', 'HAIRNET']
    assert demo['unsupported_ppe'] == []
    assert m.policy.room_requirements[ROOMS[0]] == ['HAIRNET', 'MASK', 'GLOVES']
    for n in range(1, 4):
        track = step(m, c, demo['session_id'], [person(), *ppe()], n)['tracks'][0]
    assert track['state'] == 'COMPLIANT'


def test_unsupported_mandatory_ppe_prevents_full_compliance() -> None:
    m, c, token = setup(["HAIRNET", "MASK", "GLOVES"])
    for n in range(1, 5):
        track = step(m, c, token, [person(), *ppe()], n)["tracks"][0]
        assert track["state"] == "UNVERIFIED"
    assert track["reason"] == "UNSUPPORTED_REQUIREMENT"
    assert track["ppe"][2]["supported"] is False


def test_insufficient_confidence_blocks_assessment() -> None:
    m, c, token = setup()
    objects = [person(), obj("mask", (30, 55, 70, 90), 0.4), ppe()[0]]
    for n in range(1, 4):
        track = step(m, c, token, objects, n)["tracks"][0]
        assert track["state"] == "UNVERIFIED"


def test_session_isolation_stop_restart_sequence_and_ttl() -> None:
    m, c, a = setup()
    b = m.create(ROOMS[1])["session_id"]
    assert a != b
    assert step(m, c, a, [person()], 1)["active_tracks"] == 1
    assert step(m, c, b, [], 1)["active_tracks"] == 0
    with pytest.raises(HTTPException) as error:
        step(m, c, a, [person()], 1)
    assert error.value.status_code == 409
    m.close(a)
    with pytest.raises(HTTPException):
        step(m, c, a, [person()], 2)
    fresh = m.create(ROOMS[0])["session_id"]
    assert step(m, c, fresh, [person()], 2)["tracks"][0]["tracking_id"] == "P-001"
    c.time = 100
    m.prune()
    assert not m.sessions


def test_policy_and_capacity_guards() -> None:
    with pytest.raises(ValueError):
        TrackingPolicy(room_requirements={})
    m, _, _ = setup(max_sessions=1)
    with pytest.raises(HTTPException) as error:
        m.create(ROOMS[0])
    assert error.value.status_code == 429


def test_tracking_http_session_lifecycle_and_upload_limits() -> None:
    config = Settings()
    with TestClient(create_app(config, StubDetector(config))) as client:
        session = client.post("/api/v1/tracking/sessions", json={"room_code": ROOMS[0]})
        assert session.status_code == 201
        token = session.json()["session_id"]
        endpoint = f"/api/v1/tracking/sessions/{token}/frame?sequence=1"
        response = client.post(
            endpoint, files={"file": ("frame.jpg", picture("JPEG"), "image/jpeg")}
        )
        assert response.status_code == 200
        assert response.json()["tracking"]["experimental"] is True
        assert (
            client.post(
                endpoint, files={"file": ("frame.jpg", picture("JPEG"), "image/jpeg")}
            ).status_code
            == 409
        )
        assert (
            client.post(
                endpoint, files={"file": ("frame.png", picture(), "image/png")}
            ).status_code
            == 415
        )
        assert (
            client.post(
                endpoint, files={"file": ("frame.jpg", b"x" * 600000, "image/jpeg")}
            ).status_code
            == 413
        )
        assert client.delete(f"/api/v1/tracking/sessions/{token}").status_code == 204
        assert (
            client.post(
                endpoint, files={"file": ("frame.jpg", picture("JPEG"), "image/jpeg")}
            ).status_code
            == 404
        )


def test_stale_gap_requires_fresh_consecutive_observations() -> None:
    m, c, token = setup()
    for n in range(1, 4):
        step(m, c, token, [person(), *ppe()], n)
    # Still within track TTL, but older than evidence TTL.
    track = step(m, c, token, [person(), *ppe()], 7)["tracks"][0]
    assert track["tracking_id"] == "P-001"
    assert track["state"] == "UNVERIFIED"
    assert track["state_confirmed_at"]["COMPLIANT"] is not None
    assert track["state_confirmed_at"]["UNVERIFIED"] is not None


def test_empty_policy_never_claims_vacuous_compliance() -> None:
    m, c, token = setup([])
    for n in range(1, 4):
        track = step(m, c, token, [person(), *ppe()], n)["tracks"][0]
    assert track["state"] == "UNVERIFIED" and track["reason"] == "NO_REQUIREMENTS"


def test_ambiguous_track_identity_withdraws_evidence() -> None:
    m, c, token = setup(duplicate_iou=0.99, duplicate_containment=1.0, match_margin=0.3)
    step(m, c, token, [person(), person(80)], 1)
    result = step(m, c, token, [person(35), person(45)], 2)
    assert any(t["reason"] == "TRACK_AMBIGUOUS" for t in result["tracks"])
    assert all(t["state"] == "UNVERIFIED" for t in result["tracks"])
    assert all(not t["associations"] for t in result["tracks"])


def test_http_consecutive_person_assessments_preserve_raw_objects() -> None:
    policy = TrackingPolicy.model_validate(
        {"room_requirements": {room: ["HAIRNET", "MASK"] for room in ROOMS}}
    )
    settings = Settings(tracking=policy)
    engine = StubDetector(
        settings,
        [[0, 0, 100, 300, 0.95, 4], [20, 5, 80, 45, 0.9, 0], [30, 55, 70, 90, 0.9, 1]],
    )
    with TestClient(create_app(settings, engine)) as client:
        token = client.post(
            "/api/v1/tracking/sessions", json={"room_code": ROOMS[0]}
        ).json()["session_id"]
        for sequence in range(1, 4):
            response = client.post(
                f"/api/v1/tracking/sessions/{token}/frame?sequence={sequence}",
                files={
                    "file": ("frame.jpg", picture("JPEG", (400, 400)), "image/jpeg")
                },
            )
            assert response.status_code == 200
        payload = response.json()
        track = payload["tracking"]["tracks"][0]
        assert track["state"] == "COMPLIANT"
        assert track["state_confirmed_at"]["COMPLIANT"] is not None
        assert len(payload["objects"]) == 3
        assert engine.load_calls == 1


def test_environment_configuration_is_nested_and_validated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import json

    monkeypatch.setenv("YOLO_IOU", "0.4")
    monkeypatch.setenv("TRACKING__PERSON_CONFIDENCE", "0.7")
    monkeypatch.setenv(
        "TRACKING__ROOM_REQUIREMENTS", json.dumps({room: ["MASK"] for room in ROOMS})
    )
    config = Settings()
    assert config.yolo_iou == 0.4
    assert config.tracking.person_confidence == 0.7
    assert config.tracking.room_requirements[ROOMS[0]] == ["MASK"]


def test_explicit_known_violation_is_not_hidden_by_other_unsupported_requirements() -> (
    None
):
    m, c, token = setup(["HAIRNET", "MASK", "GLOVES"])
    for n in range(1, 4):
        track = step(m, c, token, [person(), *ppe(negative=True)], n)["tracks"][0]
    assert track["state"] == "VIOLATION"
    assert track["ppe"][2]["state"] == "UNVERIFIED"


def test_confirmed_mask_violation_survives_conflicting_hairnet_evidence() -> None:
    m, c, token = setup()
    objects = [person(), obj("no_mask", (30, 55, 70, 90)),
               obj("hairnet", (20, 5, 80, 45)),
               obj("no_hairnet", (20, 5, 80, 45))]
    for n in range(1, 5):
        track = step(m, c, token, objects, n)["tracks"][0]
    assert track["state"] == "VIOLATION"
    assert next(x for x in track["ppe"] if x["ppe"] == "HAIRNET")["state"] == "UNVERIFIED"


def test_whole_body_negative_ppe_box_is_not_a_head_association() -> None:
    m, c, token = setup()
    objects = [person(), ppe()[0], obj("no_mask", (0, 0, 100, 300))]
    for n in range(1, 4):
        track = step(m, c, token, objects, n)["tracks"][0]
    assert track["state"] == "UNVERIFIED"
    assert all(a["class_name"] != "no_mask" for a in track["associations"])


def test_phase8_negative_positive_contract_without_incident_side_effect() -> None:
    """Incident timing belongs to authenticated NestJS; Python stays memory-only."""
    manager, clock, token = setup()
    result: dict[str, Any] = {}
    for sequence in range(1, 5):
        result = step(manager, clock, token, [person(), *ppe(negative=True)], sequence)
    track = result["tracks"][0]
    assert track["state"] == "VIOLATION"
    mask = next(item for item in track["ppe"] if item["ppe"] == "MASK")
    assert mask["reason"] == "NEGATIVE_EVIDENCE"
    assert any(item["class_name"] == "no_mask" for item in track["associations"])
    for sequence in range(5, 8):
        result = step(manager, clock, token, [person(), *ppe()], sequence)
    assert result["tracks"][0]["state"] == "COMPLIANT"
    assert "incidents" not in result
    manager.close(token)
    assert token not in manager.sessions
