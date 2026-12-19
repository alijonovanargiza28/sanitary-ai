"""Deterministic IoU tracking + conservative, current-frame spatial verification."""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from threading import RLock
from time import monotonic
from typing import Any
from uuid import uuid4

from fastapi import HTTPException

from app.schemas import BoundingBox, DetectionResponse, Prediction
from app.tracking_policy import SUPPORTED, TrackingPolicy


def area(b: BoundingBox) -> float:
    return max(0, b.x2 - b.x1) * max(0, b.y2 - b.y1)


def intersection(a: BoundingBox, b: BoundingBox) -> float:
    return max(0, min(a.x2, b.x2) - max(a.x1, b.x1)) * max(
        0, min(a.y2, b.y2) - max(a.y1, b.y1)
    )


def iou(a: BoundingBox, b: BoundingBox) -> float:
    value = intersection(a, b)
    return value / max(1e-9, area(a) + area(b) - value)


@dataclass
class Evidence:
    candidate: str = "UNVERIFIED"
    streak: int = 0
    last_confirmed_at: str | None = None


@dataclass
class Track:
    number: int
    box: BoundingBox
    confidence: float
    last_seen: float
    hits: int = 1
    evidence: dict[str, Evidence] = field(default_factory=dict)
    last_confirmed_at: str | None = None
    state_confirmed_at: dict[str, str | None] = field(
        default_factory=lambda: {
            "COMPLIANT": None,
            "VIOLATION": None,
            "UNVERIFIED": None,
        }
    )
    last_observation: float = 0


@dataclass
class Session:
    room: str
    touched: float
    sequence: int = 0
    next_id: int = 1
    tracks: dict[int, Track] = field(default_factory=dict)
    dimensions: tuple[int, int] | None = None


class TrackingSessions:
    def __init__(self, policy: TrackingPolicy, clock: Callable[[], float] = monotonic):
        self.policy = policy
        self.clock = clock
        self.sessions: dict[str, Session] = {}
        # Inference is already serialized by Detector. This lock also orders session
        # mutation, TTL pruning and deletion so a late frame cannot recreate a session.
        self.lock = RLock()

    def prune(self) -> None:
        with self.lock:
            now = self.clock()
            self.sessions = {
                key: value
                for key, value in self.sessions.items()
                if now - value.touched <= self.policy.session_timeout
            }

            for session in self.sessions.values():
                session.tracks = {
                    key: t
                    for key, t in session.tracks.items()
                    if now - t.last_seen <= self.policy.track_timeout
                }
                for track in session.tracks.values():
                    if now - track.last_observation > self.policy.observation_timeout:
                        track.evidence.clear()
                        track.hits = 0

    def create(self, room: str) -> dict[str, Any]:
        with self.lock:
            self.prune()
            if room != 'DEMO_PPE' and room not in self.policy.room_requirements:
                raise HTTPException(400, "Unknown room code")
            if len(self.sessions) >= self.policy.max_sessions:
                raise HTTPException(429, "Tracking session capacity reached")
            token = str(uuid4())
            self.sessions[token] = Session(room, self.clock())
            required = ['MASK', 'HAIRNET'] if room == 'DEMO_PPE' else self.policy.room_requirements[room]
            return {
                "session_id": token,
                "room_code": room,
                "required_ppe": required,
                "unsupported_ppe": [item for item in required if item not in SUPPORTED],
            }

    def close(self, token: str) -> None:
        with self.lock:
            self.sessions.pop(token, None)

    def clear(self) -> None:
        with self.lock:
            self.sessions.clear()

    def process(
        self, token: str, sequence: int, predict: Callable[[], DetectionResponse]
    ) -> dict[str, Any]:
        with self.lock:
            self.prune()
            session = self.sessions.get(token)
            if session is None:
                raise HTTPException(404, "Tracking session expired or closed")
            if sequence <= session.sequence:
                raise HTTPException(409, "Frame sequence must increase")
            raw = predict()
            now = self.clock()
            stamp = datetime.now(UTC).isoformat()
            session.sequence, session.touched = sequence, now
            return self._update(session, raw, now, stamp)

    def _update(
        self, s: Session, raw: DetectionResponse, now: float, stamp: str
    ) -> dict[str, Any]:
        p = self.policy
        dimensions = (raw.image_width, raw.image_height)
        if s.dimensions is not None and s.dimensions != dimensions:
            s.tracks.clear()  # A changed coordinate system must not inherit PPE.
        s.dimensions = dimensions
        s.tracks = {
            key: t
            for key, t in s.tracks.items()
            if now - t.last_seen <= p.track_timeout
        }
        people: list[Prediction] = []
        debug: list[dict[str, Any]] = []
        for index, obj in sorted(
            enumerate(raw.objects), key=lambda pair: (-pair[1].confidence, pair[0])
        ):
            if obj.class_name != "person":
                continue
            reason = None
            if obj.confidence < p.person_confidence:
                reason = "LOW_PERSON_CONFIDENCE"
            elif (
                area(obj.bounding_box) / (raw.image_width * raw.image_height)
                < p.person_min_area
            ):
                reason = "SMALL_PERSON_BOX"
            elif any(
                iou(obj.bounding_box, old.bounding_box) >= p.duplicate_iou
                or intersection(obj.bounding_box, old.bounding_box)
                / max(1e-9, min(area(obj.bounding_box), area(old.bounding_box)))
                >= p.duplicate_containment
                for old in people
            ):
                reason = "DUPLICATE_PERSON_BOX"
            elif len(people) >= p.max_tracks:
                reason = "TRACK_CAPACITY"
            if reason:
                debug.append({"detection_index": index, "reason": reason})
            else:
                people.append(obj)
        pairs = sorted(
            (
                (iou(t.box, obj.bounding_box), key, index)
                for key, t in s.tracks.items()
                for index, obj in enumerate(people)
                if iou(t.box, obj.bounding_box) >= p.match_iou
            ),
            key=lambda pair: (-pair[0], pair[1], pair[2]),
        )
        used_tracks: set[int] = set()
        used_people: set[int] = set()
        current: list[tuple[Track, bool]] = []
        for score, key, index in pairs:
            if key in used_tracks or index in used_people:
                continue
            ambiguous = any(
                (other_key == key or other_index == index)
                and (other_key, other_index) != (key, index)
                and abs(score - other_score) < p.match_margin
                for other_score, other_key, other_index in pairs
            )
            t = s.tracks[key]
            if now - t.last_observation > p.observation_timeout or ambiguous:
                t.evidence.clear()
                t.hits = 0
            t.box, t.confidence = people[index].bounding_box, people[index].confidence
            t.hits += 1
            t.last_seen = now
            used_tracks.add(key)
            used_people.add(index)
            current.append((t, ambiguous))
        for index, person in enumerate(people):
            if index in used_people or len(s.tracks) >= p.max_tracks:
                continue
            key = s.next_id
            s.next_id += 1
            t = Track(key, person.bounding_box, person.confidence, now)
            s.tracks[key] = t
            used_tracks.add(key)
            current.append((t, False))
        assigned: dict[int, list[dict[str, Any]]] = {t.number: [] for t, _ in current}
        filtered_ppe: list[dict[str, Any]] = []
        uncertain: dict[int, set[str]] = {t.number: set() for t, _ in current}
        ambiguous_tracks = {t.number for t, ambiguous in current if ambiguous}
        for index, obj in enumerate(raw.objects):
            if obj.class_name == "person":
                continue
            item = "HAIRNET" if "hairnet" in obj.class_name else "MASK"
            cx = (obj.bounding_box.x1 + obj.bounding_box.x2) / 2
            cy = (obj.bounding_box.y1 + obj.bounding_box.y2) / 2
            eligible = []
            for t, _ in current:
                b = t.box
                relative_y = (cy - b.y1) / max(1e-9, b.y2 - b.y1)
                low, high = (0.0, 0.35) if item == "HAIRNET" else (0.1, 0.55)
                if (
                    b.x1 <= cx <= b.x2
                    and low <= relative_y <= high
                    and area(obj.bounding_box) / max(1e-9, area(b))
                    <= p.ppe_max_area_ratio
                    and (obj.bounding_box.y2 - obj.bounding_box.y1)
                    / max(1e-9, b.y2 - b.y1)
                    <= p.ppe_max_height_ratio
                    and intersection(obj.bounding_box, b)
                    / max(1e-9, area(obj.bounding_box))
                    >= p.ppe_containment
                ):
                    eligible.append(t.number)
            if (
                len(eligible) != 1
                or obj.confidence < p.ppe_confidence
                or eligible[0] in ambiguous_tracks
            ):
                reject_reason = ('NO_SPATIAL_MATCH' if not eligible else
                                 'MULTIPLE_PERSON_MATCHES' if len(eligible) > 1 else
                                 'LOW_PPE_CONFIDENCE' if obj.confidence < p.ppe_confidence else
                                 'AMBIGUOUS_TRACK')
                filtered_ppe.append({'detection_index': index, 'reason': reject_reason})
                for key in eligible:
                    uncertain[key].add(item)
                continue
            assigned[eligible[0]].append(
                {
                    "ppe": item,
                    "detection_index": index,
                    "class_name": obj.class_name,
                    "confidence": obj.confidence,
                    "bounding_box": obj.bounding_box.model_dump(),
                }
            )
        tracks = []
        for t, ambiguous in current:
            tracks.append(
                self._assess(
                    t,
                    s.room,
                    assigned[t.number],
                    uncertain[t.number],
                    ambiguous,
                    now,
                    stamp,
                )
            )
        # Unobserved tracks are UNVERIFIED; never inherit their old evidence.
        for key, t in s.tracks.items():
            if key not in used_tracks:
                t.evidence.clear()
                t.hits = 0
                tracks.append(
                    self._assess(
                        t, s.room, [], set(), False, now, stamp, observed=False
                    )
                )
        return {
            **raw.model_dump(),
            "safety_notice": (
                "Experimental AI assessment; not a certified safety decision."
            ),
            "tracking": {
                "room_code": s.room,
                "sequence": s.sequence,
                "active_tracks": len(tracks),
                "tracks": sorted(tracks, key=lambda t: t["tracking_id"]),
                "required_ppe": ['MASK', 'HAIRNET'] if s.room == 'DEMO_PPE' else self.policy.room_requirements[s.room],
                "unsupported_ppe": [
                    item
                    for item in (['MASK', 'HAIRNET'] if s.room == 'DEMO_PPE' else self.policy.room_requirements[s.room])
                    if item not in SUPPORTED
                ],
                "filtered_people": debug,
                "filtered_ppe": filtered_ppe,
                "observed_at": stamp,
                "experimental": True,
            },
        }

    def _assess(
        self,
        t: Track,
        room: str,
        associations: list[dict[str, Any]],
        uncertain: set[str],
        ambiguous: bool,
        now: float,
        stamp: str,
        observed: bool = True,
    ) -> dict[str, Any]:
        required = ['MASK', 'HAIRNET'] if room == 'DEMO_PPE' else self.policy.room_requirements[room]
        items: list[dict[str, Any]] = []
        for item in required:
            evidence = t.evidence.setdefault(item, Evidence())
            objects = [obj for obj in associations if obj["ppe"] == item]
            positive = [
                obj for obj in objects if not obj["class_name"].startswith("no_")
            ]
            negative = [obj for obj in objects if obj["class_name"].startswith("no_")]
            state, reason, confidence = "UNVERIFIED", "MISSING_EVIDENCE", None
            if not observed:
                reason = "NOT_OBSERVED"
            elif ambiguous:
                reason = "TRACK_AMBIGUOUS"
            elif item not in SUPPORTED:
                reason = "UNSUPPORTED_REQUIREMENT"
            elif item in uncertain:
                reason = "AMBIGUOUS_ASSOCIATION"
            elif positive and negative:
                reason = "CONFLICTING_EVIDENCE"
            elif positive or negative:
                state = "VIOLATION" if negative else "COMPLIANT"
                reason = "NEGATIVE_EVIDENCE" if negative else "POSITIVE_EVIDENCE"
                confidence = min(
                    t.confidence, max(obj["confidence"] for obj in negative or positive)
                )
            if state == "UNVERIFIED":
                evidence.candidate, evidence.streak = state, 0
            else:
                evidence.streak = (
                    evidence.streak + 1 if evidence.candidate == state else 1
                )
                evidence.candidate = state
                if evidence.streak < self.policy.confirmations:
                    state, reason, confidence = "UNVERIFIED", "STABILIZING", None
                else:
                    evidence.last_confirmed_at = stamp
            items.append(
                {
                    "ppe": item,
                    "supported": item in SUPPORTED,
                    "state": state,
                    "reason": reason,
                    "confidence": confidence,
                    "last_confirmed_at": evidence.last_confirmed_at,
                }
            )
        confirmed = observed and t.hits >= self.policy.track_hits and not ambiguous
        state, reason, confidence = "UNVERIFIED", "MISSING_EVIDENCE", None
        reasons = {item["reason"] for item in items}
        if not observed:
            reason = "NOT_OBSERVED"
        elif ambiguous:
            reason = "TRACK_AMBIGUOUS"
        elif not confirmed:
            reason = "PERSON_CANDIDATE"
        elif not required:
            reason = "NO_REQUIREMENTS"
        elif any(item["state"] == "VIOLATION" for item in items):
            state, reason = "VIOLATION", "NEGATIVE_EVIDENCE"
            confidence = min(
                item["confidence"] for item in items if item["state"] == state
            )
        elif reasons & {"CONFLICTING_EVIDENCE", "AMBIGUOUS_ASSOCIATION"}:
            reason = (
                "CONFLICTING_EVIDENCE"
                if "CONFLICTING_EVIDENCE" in reasons
                else "AMBIGUOUS_ASSOCIATION"
            )
        elif "UNSUPPORTED_REQUIREMENT" in reasons:
            reason = "UNSUPPORTED_REQUIREMENT"
        elif all(item["state"] == "COMPLIANT" for item in items):
            state, reason = "COMPLIANT", "POSITIVE_EVIDENCE"
            confidence = min(item["confidence"] for item in items)
        elif "STABILIZING" in reasons:
            reason = "STABILIZING"
        t.state_confirmed_at[state] = stamp
        if state != "UNVERIFIED":
            t.last_confirmed_at = stamp
        if observed:
            t.last_observation = now
        return {
            "tracking_id": f"P-{t.number:03d}",
            "bounding_box": t.box.model_dump(),
            "person_confidence": t.confidence,
            "confirmed": confirmed,
            "observed": observed,
            "state": state,
            "reason": reason,
            "confidence": confidence,
            "last_confirmed_at": t.last_confirmed_at,
            "state_confirmed_at": dict(t.state_confirmed_at),
            "ppe": items,
            "associations": associations,
        }
