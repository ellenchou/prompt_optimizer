"""SQLite study storage, hypothesis writes, and blind observation construction."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, NoReturn

SCHEMA_VERSION = 2
MAX_SAFE_INTEGER = 9_007_199_254_740_991
APPLICATION_ID = 0x50524F4D
STUDY_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
HYPOTHESIS_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
CLUSTER_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
IDEMPOTENCY_KEY_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
ARTIFACT_REF_PATTERN = re.compile(r"^artifact:sha256:[0-9a-f]{64}$")
WINDOWS_ABSOLUTE_PATH_PATTERN = re.compile(r"^[A-Za-z]:[\\/]")
TRIVIAL_FALSIFICATION_PATTERN = re.compile(
    r"^(?:falsif\w+|never|none|n/?a|unknown|任意|随便|无|没有)$"
)

MAX_STATEMENT_CHARS = 800
MAX_FALSIFICATION_CHARS = 600
MAX_RATIONALE_CHARS = 800
MAX_TARGET_CLUSTER_IDS = 8
MAX_EVIDENCE_REFS = 8
HYPOTHESIS_WRITE_STATES = ("ready", "exploring")

STUDY_STATES = {
    "ready",
    "exploring",
    "gate_ready",
    "completed",
    "exhausted",
    "blocked",
    "failed",
}
HYPOTHESIS_STATES = {"proposed", "active", "supported", "rejected", "inconclusive", "retired"}
MUTABLE_HYPOTHESIS_STATES = {"proposed", "active"}
HYPOTHESIS_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "hypothesis_id",
    "statement",
    "falsification_condition",
    "target_cluster_ids",
    "evidence_refs",
    "rationale",
}
FORBIDDEN_PUBLIC_KEYS = {
    "file_path",
    "filename",
    "path",
    "payload",
    "protected_evidence",
    "raw_sample",
    "sample_text",
    "output_text",
    "protected_samples",
}


class KernelError(Exception):
    """Stable error returned across the local RPC boundary."""

    def __init__(self, code: str, message: str, details: Mapping[str, Any] | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = dict(details or {})


def _fail(code: str, message: str, details: Mapping[str, Any] | None = None) -> NoReturn:
    raise KernelError(code, message, details)


def _object(value: Any, name: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        _fail("INVALID_SEED", f"{name} must be an object")
    return value


def _array(value: Any, name: str) -> list[Any]:
    if not isinstance(value, list):
        _fail("INVALID_SEED", f"{name} must be an array")
    return value


def _string(value: Any, name: str, *, non_empty: bool = True) -> str:
    if not isinstance(value, str) or (non_empty and not value.strip()):
        _fail("INVALID_SEED", f"{name} must be a non-empty string")
    return value


def _integer(value: Any, name: str, *, minimum: int = 0) -> int:
    if (
        isinstance(value, bool)
        or not isinstance(value, int)
        or value < minimum
        or value > MAX_SAFE_INTEGER
    ):
        _fail(
            "INVALID_SEED",
            f"{name} must be an integer between {minimum} and {MAX_SAFE_INTEGER}",
        )
    return value


def _canonical_hash(value: Any) -> str:
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(encoded).hexdigest()


def _create_private_file(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        return
    os.close(descriptor)


class StudyStore:
    """Owns durable study facts and validates single-atomic-action hypothesis writes."""

    def __init__(self, database: str):
        if database != ":memory:":
            _create_private_file(Path(database).resolve())
        self._connection = sqlite3.connect(database)
        self._connection.row_factory = sqlite3.Row
        self._configure()

    def __enter__(self) -> StudyStore:
        return self

    def __exit__(self, _type: object, _value: object, _traceback: object) -> None:
        self.close()

    def close(self) -> None:
        """Close the SQLite connection."""

        self._connection.close()

    def _configure(self) -> None:
        db = self._connection
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("PRAGMA journal_mode = WAL")
        on_disk = int(db.execute("PRAGMA user_version").fetchone()[0])
        application_id = int(db.execute("PRAGMA application_id").fetchone()[0])
        user_objects = int(
            db.execute(
                "SELECT COUNT(*) FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'"
            ).fetchone()[0]
        )
        if on_disk == 0 and (application_id != 0 or user_objects > 0):
            _fail("INCOMPATIBLE_DATABASE", "study database has an unversioned schema")
        if on_disk not in (0, SCHEMA_VERSION):
            _fail(
                "INCOMPATIBLE_DATABASE",
                f"study database schema version {on_disk} is incompatible with this runtime",
            )
        if on_disk == SCHEMA_VERSION and application_id != APPLICATION_ID:
            _fail("INCOMPATIBLE_DATABASE", "study database belongs to another application")

        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS studies (
              id                     TEXT PRIMARY KEY,
              revision               INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
              state                  TEXT NOT NULL CHECK (state IN ('ready', 'exploring', 'gate_ready', 'completed', 'exhausted', 'blocked', 'failed')),
              objective              TEXT NOT NULL,
              prompt_sha256          TEXT NOT NULL,
              aggregate_metrics_json TEXT NOT NULL,
              seed_sha256            TEXT NOT NULL
            ) STRICT;

            CREATE TABLE IF NOT EXISTS failure_clusters (
              study_id     TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position     INTEGER NOT NULL,
              cluster_id   TEXT NOT NULL,
              label        TEXT NOT NULL,
              count        INTEGER NOT NULL CHECK (count BETWEEN 0 AND 9007199254740991),
              rate_bps     INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
              evidence_ref TEXT NOT NULL,
              PRIMARY KEY (study_id, cluster_id),
              UNIQUE (study_id, position)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS hypotheses (
              study_id               TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position               INTEGER NOT NULL,
              hypothesis_id          TEXT NOT NULL,
              status                 TEXT NOT NULL CHECK (status IN ('proposed', 'active', 'supported', 'rejected', 'inconclusive', 'retired')),
              statement              TEXT NOT NULL,
              falsification_condition TEXT NOT NULL,
              target_cluster_ids_json TEXT NOT NULL,
              evidence_refs_json     TEXT NOT NULL,
              rationale              TEXT NOT NULL,
              PRIMARY KEY (study_id, hypothesis_id),
              UNIQUE (study_id, position)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS mutation_actions (
              study_id          TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id         TEXT NOT NULL,
              idempotency_key   TEXT NOT NULL,
              operation         TEXT NOT NULL CHECK (operation IN ('propose', 'revise', 'retire')),
              hypothesis_id     TEXT NOT NULL,
              expected_revision INTEGER NOT NULL CHECK (expected_revision BETWEEN 1 AND 9007199254740990),
              committed_revision INTEGER NOT NULL CHECK (committed_revision = expected_revision + 1 AND committed_revision <= 9007199254740991),
              request_sha256    TEXT NOT NULL,
              request_json      TEXT NOT NULL,
              result_json       TEXT NOT NULL,
              PRIMARY KEY (study_id, action_id),
              UNIQUE (study_id, idempotency_key)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS budget_counters (
              study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position INTEGER NOT NULL,
              name     TEXT NOT NULL,
              hard_limit INTEGER NOT NULL CHECK (hard_limit BETWEEN 0 AND 9007199254740991),
              used       INTEGER NOT NULL CHECK (used BETWEEN 0 AND 9007199254740991),
              PRIMARY KEY (study_id, name),
              UNIQUE (study_id, position),
              CHECK (used <= hard_limit)
            ) STRICT;


            CREATE TABLE IF NOT EXISTS artifact_refs (
              study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position INTEGER NOT NULL,
              ref      TEXT NOT NULL,
              PRIMARY KEY (study_id, ref),
              UNIQUE (study_id, position)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS protected_samples (
              study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              sample_id TEXT NOT NULL,
              payload   TEXT NOT NULL,
              PRIMARY KEY (study_id, sample_id)
            ) STRICT;
            """
        )
        if on_disk == 0:
            db.execute(f"PRAGMA application_id = {APPLICATION_ID}")
            db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
        db.commit()

    def bootstrap(self, seed: Mapping[str, Any]) -> dict[str, Any]:
        """Insert one trusted study seed idempotently."""

        normalized = self._normalize_seed(dict(seed))
        study = normalized["study"]
        study_id = study["id"]
        seed_hash = _canonical_hash(normalized)
        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            existing = db.execute(
                "SELECT revision, seed_sha256 FROM studies WHERE id = ?", (study_id,)
            ).fetchone()
            if existing is not None:
                if existing["seed_sha256"] != seed_hash:
                    _fail(
                        "STUDY_ALREADY_EXISTS",
                        "study already exists with a different trusted seed",
                        {"study_id": study_id},
                    )
                db.commit()
                return {"study_id": study_id, "revision": existing["revision"], "created": False}

            db.execute(
                """
                INSERT INTO studies
                  (id, revision, state, objective, prompt_sha256, aggregate_metrics_json, seed_sha256)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    study["revision"],
                    study["state"],
                    study["objective"],
                    study["prompt_sha256"],
                    json.dumps(study["aggregate_metrics"], sort_keys=True, separators=(",", ":")),
                    seed_hash,
                ),
            )
            self._insert_rows(study_id, normalized)
            db.commit()
            return {"study_id": study_id, "revision": study["revision"], "created": True}
        except Exception:
            db.rollback()
            raise

    def _insert_rows(self, study_id: str, seed: Mapping[str, Any]) -> None:
        db = self._connection
        for position, cluster in enumerate(seed["failure_clusters"]):
            db.execute(
                "INSERT INTO failure_clusters VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    study_id,
                    position,
                    cluster["cluster_id"],
                    cluster["label"],
                    cluster["count"],
                    cluster["rate_bps"],
                    cluster["evidence_ref"],
                ),
            )
        for position, hypothesis in enumerate(seed["hypotheses"]):
            db.execute(
                "INSERT INTO hypotheses VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    study_id,
                    position,
                    hypothesis["hypothesis_id"],
                    hypothesis["status"],
                    hypothesis["statement"],
                    hypothesis["falsification_condition"],
                    json.dumps(hypothesis["target_cluster_ids"], separators=(",", ":")),
                    json.dumps(hypothesis["evidence_refs"], separators=(",", ":")),
                    hypothesis["rationale"],
                ),
            )
        for position, budget in enumerate(seed["budgets"]):
            db.execute(
                "INSERT INTO budget_counters VALUES (?, ?, ?, ?, ?)",
                (study_id, position, budget["name"], budget["hard_limit"], budget["used"]),
            )
        for position, artifact_ref in enumerate(seed["artifact_refs"]):
            db.execute(
                "INSERT INTO artifact_refs VALUES (?, ?, ?)",
                (study_id, position, artifact_ref),
            )
        for sample in seed["protected_samples"]:
            db.execute(
                "INSERT INTO protected_samples VALUES (?, ?, ?)",
                (study_id, sample["sample_id"], sample["payload"]),
            )

    def _normalize_seed(self, raw: dict[str, Any]) -> dict[str, Any]:
        if raw.get("schema_version") != 1:
            _fail("INVALID_SEED", "schema_version must be 1")
        study = _object(raw.get("study"), "study")
        study_id = _string(study.get("id"), "study.id")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_SEED", "study.id has an invalid format")
        state = _string(study.get("state"), "study.state")
        if state not in STUDY_STATES:
            _fail("INVALID_SEED", "study.state is unsupported")
        prompt_sha256 = _string(study.get("prompt_sha256"), "study.prompt_sha256")
        if not SHA256_PATTERN.fullmatch(prompt_sha256):
            _fail("INVALID_SEED", "study.prompt_sha256 must be a lowercase SHA-256")
        aggregate_metrics = _object(study.get("aggregate_metrics"), "study.aggregate_metrics")
        normalized_metrics: dict[str, int] = {}
        for key, value in aggregate_metrics.items():
            if not isinstance(key, str) or not re.fullmatch(r"[a-z][a-z0-9_]{0,63}", key):
                _fail("INVALID_SEED", "aggregate metric names must be stable snake_case identifiers")
            normalized_metrics[key] = _integer(value, f"study.aggregate_metrics.{key}")

        normalized: dict[str, Any] = {
            "schema_version": 1,
            "study": {
                "id": study_id,
                "revision": _integer(study.get("revision"), "study.revision", minimum=1),
                "state": state,
                "objective": _string(study.get("objective"), "study.objective"),
                "prompt_sha256": prompt_sha256,
                "aggregate_metrics": normalized_metrics,
            },
            "failure_clusters": [],
            "hypotheses": [],
            "budgets": [],
            "artifact_refs": [],
            "protected_samples": [],
        }
        for index, value in enumerate(_array(raw.get("failure_clusters", []), "failure_clusters")):
            cluster = _object(value, f"failure_clusters[{index}]")
            cluster_id = _string(cluster.get("cluster_id"), f"failure_clusters[{index}].cluster_id")
            if not CLUSTER_ID_PATTERN.fullmatch(cluster_id):
                _fail("INVALID_SEED", f"failure_clusters[{index}].cluster_id has an invalid format")
            evidence_ref = _string(cluster.get("evidence_ref"), f"failure_clusters[{index}].evidence_ref")
            self._validate_artifact_ref(evidence_ref)
            normalized["failure_clusters"].append(
                {
                    "cluster_id": cluster_id,
                    "label": _string(cluster.get("label"), f"failure_clusters[{index}].label"),
                    "count": _integer(cluster.get("count"), f"failure_clusters[{index}].count"),
                    "rate_bps": _integer(cluster.get("rate_bps"), f"failure_clusters[{index}].rate_bps"),
                    "evidence_ref": evidence_ref,
                }
            )
            if normalized["failure_clusters"][-1]["rate_bps"] > 10_000:
                _fail("INVALID_SEED", "failure cluster rate_bps cannot exceed 10000")
        for index, value in enumerate(_array(raw.get("hypotheses", []), "hypotheses")):
            hypothesis = _object(value, f"hypotheses[{index}]")
            status = _string(hypothesis.get("status"), f"hypotheses[{index}].status")
            if status not in HYPOTHESIS_STATES:
                _fail("INVALID_SEED", "hypothesis status is unsupported")
            seeded_id = _string(
                hypothesis.get("hypothesis_id"), f"hypotheses[{index}].hypothesis_id"
            )
            if not HYPOTHESIS_ID_PATTERN.fullmatch(seeded_id):
                _fail("INVALID_SEED", f"hypotheses[{index}].hypothesis_id has an invalid format")
            target_cluster_ids = self._normalize_refs(
                hypothesis.get("target_cluster_ids", []),
                CLUSTER_ID_PATTERN,
                f"hypotheses[{index}].target_cluster_ids",
                "INVALID_SEED",
                MAX_TARGET_CLUSTER_IDS,
            )
            evidence_refs = self._normalize_refs(
                hypothesis.get("evidence_refs", []),
                ARTIFACT_REF_PATTERN,
                f"hypotheses[{index}].evidence_refs",
                "INVALID_SEED",
                MAX_EVIDENCE_REFS,
            )
            cluster_ids = {item["cluster_id"] for item in normalized["failure_clusters"]}
            unknown_clusters = sorted(set(target_cluster_ids) - cluster_ids)
            if unknown_clusters:
                _fail(
                    "INVALID_SEED",
                    f"hypotheses[{index}] targets unknown failure clusters",
                    {"cluster_ids": unknown_clusters},
                )
            normalized["hypotheses"].append(
                {
                    "hypothesis_id": seeded_id,
                    "status": status,
                    "statement": _string(hypothesis.get("statement"), f"hypotheses[{index}].statement"),
                    "falsification_condition": _string(
                        hypothesis.get("falsification_condition"),
                        f"hypotheses[{index}].falsification_condition",
                    ),
                    "target_cluster_ids": target_cluster_ids,
                    "evidence_refs": evidence_refs,
                    "rationale": str(hypothesis.get("rationale") or ""),
                }
            )
        for index, value in enumerate(_array(raw.get("budgets", []), "budgets")):
            budget = _object(value, f"budgets[{index}]")
            hard_limit = _integer(budget.get("hard_limit"), f"budgets[{index}].hard_limit")
            used = _integer(budget.get("used"), f"budgets[{index}].used")
            if used > hard_limit:
                _fail("INVALID_SEED", "budget used cannot exceed its hard limit")
            normalized["budgets"].append(
                {
                    "name": _string(budget.get("name"), f"budgets[{index}].name"),
                    "hard_limit": hard_limit,
                    "used": used,
                }
            )
        for index, value in enumerate(_array(raw.get("artifact_refs", []), "artifact_refs")):
            artifact_ref = _string(value, f"artifact_refs[{index}]")
            self._validate_artifact_ref(artifact_ref)
            normalized["artifact_refs"].append(artifact_ref)
        for index, value in enumerate(_array(raw.get("protected_samples", []), "protected_samples")):
            sample = _object(value, f"protected_samples[{index}]")
            normalized["protected_samples"].append(
                {
                    "sample_id": _string(sample.get("sample_id"), f"protected_samples[{index}].sample_id"),
                    "payload": _string(sample.get("payload"), f"protected_samples[{index}].payload"),
                }
            )
        return normalized

    @staticmethod
    def _validate_artifact_ref(value: str) -> None:
        if not ARTIFACT_REF_PATTERN.fullmatch(value):
            _fail("INVALID_SEED", "artifact references must be opaque SHA-256 identifiers")

    @staticmethod
    def _normalize_refs(
        value: Any,
        pattern: re.Pattern[str],
        name: str,
        error_code: str,
        limit: int,
        *,
        shape_error_code: str | None = None,
    ) -> list[str]:
        candidate = [] if value is None else value
        if not isinstance(candidate, list):
            _fail(shape_error_code or error_code, f"{name} must be an array")
        refs = candidate
        if len(refs) > limit:
            _fail(error_code, f"{name} cannot exceed {limit} entries")
        normalized: list[str] = []
        for index, item in enumerate(refs):
            if not isinstance(item, str) or not pattern.fullmatch(item):
                _fail(error_code, f"{name}[{index}] has an invalid format")
            if item not in normalized:
                normalized.append(item)
        return normalized

    @staticmethod
    def _bounded_text(value: Any, name: str, error_code: str, limit: int) -> str:
        if not isinstance(value, str):
            _fail(error_code, f"{name} must be a string")
        text = value.strip()
        if len(text) < 10 or len(text.encode("utf-8")) > limit:
            _fail(
                error_code,
                f"{name} must contain 10..{limit} characters of substance after trimming",
            )
        return text

    def _study_row(self, study_id: str) -> sqlite3.Row:
        """Read one raw study row or fail with the stable identity error."""

        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        row = self._connection.execute(
            """
            SELECT id, revision, state, objective, prompt_sha256, aggregate_metrics_json
            FROM studies WHERE id = ?
            """,
            (study_id,),
        ).fetchone()
        if row is None:
            _fail("STUDY_NOT_FOUND", "study does not exist", {"study_id": study_id})
        return row

    def commit_hypothesis(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Validate and atomically commit one propose/revise/retire hypothesis action."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "hypothesis request must be an object")
        unknown_fields = sorted(set(request) - HYPOTHESIS_REQUEST_FIELDS)
        if unknown_fields:
            _fail(
                "HYPOTHESIS_SCHEMA_INVALID",
                "hypothesis request has unknown fields",
                {"fields": unknown_fields},
            )
        study_id = str(request.get("study_id") or "")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        idempotency_key = str(request.get("idempotency_key") or "")
        if not IDEMPOTENCY_KEY_PATTERN.fullmatch(idempotency_key):
            _fail(
                "INVALID_IDEMPOTENCY_KEY",
                "idempotency_key has an invalid format; use 1-128 characters from [A-Za-z0-9._-]",
            )
        operation = str(request.get("operation") or "")
        if operation not in {"propose", "revise", "retire"}:
            _fail(
                "HYPOTHESIS_SCHEMA_INVALID",
                "operation must be propose, revise, or retire",
            )
        expected_revision = request.get("expected_revision")
        if (
            isinstance(expected_revision, bool)
            or not isinstance(expected_revision, int)
            or expected_revision < 1
            or expected_revision > MAX_SAFE_INTEGER
        ):
            _fail("INVALID_REVISION", "expected_revision must be a positive integer")

        request_json = json.dumps(
            dict(request), ensure_ascii=False, sort_keys=True, separators=(",", ":")
        )
        content_hash = hashlib.sha256(request_json.encode("utf-8")).hexdigest()
        action_id = f"hypothesis-action-{hashlib.sha256((study_id + chr(0) + idempotency_key).encode()).hexdigest()}"
        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            replay = db.execute(
                "SELECT request_sha256, result_json FROM mutation_actions "
                "WHERE study_id = ? AND idempotency_key = ?",
                (study_id, idempotency_key),
            ).fetchone()
            row = self._study_row(study_id)
            revision = int(row["revision"])
            if replay is not None:
                if replay["request_sha256"] == content_hash:
                    db.commit()
                    return json.loads(replay["result_json"])
                _fail(
                    "IDEMPOTENCY_CONFLICT",
                    "idempotency_key was already committed with a different hypothesis request",
                    {"study_id": study_id, "idempotency_key": idempotency_key, "actual_revision": revision},
                )
            if revision != expected_revision:
                _fail(
                    "STUDY_REVISION_MISMATCH",
                    "study revision does not match expected_revision",
                    {
                        "study_id": study_id,
                        "expected_revision": expected_revision,
                        "actual_revision": revision,
                    },
                )
            allowed = self._allowed_actions(study_id, str(row["state"]), revision)
            if not any(
                action["kind"] == "propose_hypothesis" and action["mode"] == "execute"
                for action in allowed
            ):
                _fail(
                    "ACTION_NOT_ALLOWED",
                    "hypothesis actions are not executable in the current study state",
                    {"study_id": study_id, "state": row["state"], "actual_revision": revision},
                )

            validated = self._validate_hypothesis_action(operation, study_id, request)
            ledger_row = db.execute(
                "SELECT position, status FROM hypotheses WHERE study_id = ? AND hypothesis_id = ?",
                (study_id, validated["hypothesis_id"]),
            ).fetchone()
            hypothesis_id = validated["hypothesis_id"]
            if operation == "propose":
                if ledger_row is not None:
                    _fail(
                        "HYPOTHESIS_ALREADY_EXISTS",
                        "hypothesis_id already exists; choose a different id or use revise",
                        {"study_id": study_id, "hypothesis_id": hypothesis_id, "actual_revision": revision},
                    )
                position_row = db.execute(
                    "SELECT COALESCE(MAX(position), -1) + 1 AS next_position FROM hypotheses WHERE study_id = ?",
                    (study_id,),
                ).fetchone()
                db.execute(
                    "INSERT INTO hypotheses VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        study_id,
                        int(position_row["next_position"]),
                        hypothesis_id,
                        "proposed",
                        validated["statement"],
                        validated["falsification_condition"],
                        json.dumps(validated["target_cluster_ids"], separators=(",", ":")),
                        json.dumps(validated["evidence_refs"], separators=(",", ":")),
                        validated["rationale"],
                    ),
                )
            else:
                if ledger_row is None:
                    _fail(
                        "HYPOTHESIS_NOT_FOUND",
                        "hypothesis_id does not exist for revise or retire",
                        {"study_id": study_id, "hypothesis_id": hypothesis_id, "actual_revision": revision},
                    )
                if ledger_row["status"] not in MUTABLE_HYPOTHESIS_STATES:
                    _fail(
                        "HYPOTHESIS_NOT_MUTABLE",
                        "only proposed or active hypotheses can be revised or retired",
                        {
                            "study_id": study_id,
                            "hypothesis_id": hypothesis_id,
                            "status": ledger_row["status"],
                            "actual_revision": revision,
                        },
                    )
                if operation == "revise":
                    db.execute(
                        """
                        UPDATE hypotheses
                        SET statement = ?, falsification_condition = ?,
                            target_cluster_ids_json = ?, evidence_refs_json = ?, rationale = ?
                        WHERE study_id = ? AND hypothesis_id = ?
                        """,
                        (
                            validated["statement"],
                            validated["falsification_condition"],
                            json.dumps(validated["target_cluster_ids"], separators=(",", ":")),
                            json.dumps(validated["evidence_refs"], separators=(",", ":")),
                            validated["rationale"],
                            study_id,
                            hypothesis_id,
                        ),
                    )
                else:
                    db.execute(
                        "UPDATE hypotheses SET status = 'retired' WHERE study_id = ? AND hypothesis_id = ?",
                        (study_id, hypothesis_id),
                    )

            result_status = (
                "proposed"
                if operation == "propose"
                else str(ledger_row["status"])
                if operation == "revise"
                else "retired"
            )
            result = {
                "schema_version": 1,
                "action_id": action_id,
                "study_id": study_id,
                "hypothesis_id": hypothesis_id,
                "operation": operation,
                "status": result_status,
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            db.execute("UPDATE studies SET revision = revision + 1 WHERE id = ?", (study_id,))
            db.execute(
                "INSERT INTO mutation_actions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    study_id,
                    action_id,
                    idempotency_key,
                    operation,
                    hypothesis_id,
                    revision,
                    revision + 1,
                    content_hash,
                    request_json,
                    json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                ),
            )
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise

    def _validate_hypothesis_action(
        self, operation: str, study_id: str, request: Mapping[str, Any]
    ) -> dict[str, Any]:
        """Validate one idempotent hypothesis payload against current study scope."""

        hypothesis_id = request.get("hypothesis_id")
        if not isinstance(hypothesis_id, str) or not HYPOTHESIS_ID_PATTERN.fullmatch(hypothesis_id):
            _fail(
                "INVALID_HYPOTHESIS_ID",
                "hypothesis_id must match [a-z0-9._-] and start with a letter or digit",
            )
        rationale = self._bounded_text(
            request.get("rationale"), "rationale", "HYPOTHESIS_SCHEMA_INVALID", MAX_RATIONALE_CHARS
        )
        evidence_refs = self._normalize_refs(
            request.get("evidence_refs"),
            ARTIFACT_REF_PATTERN,
            "evidence_refs",
            "FORBIDDEN_ARTIFACT_REF",
            MAX_EVIDENCE_REFS,
            shape_error_code="HYPOTHESIS_SCHEMA_INVALID",
        )
        if not evidence_refs:
            _fail(
                "HYPOTHESIS_SCHEMA_INVALID",
                "hypothesis actions must cite at least one opaque evidence artifact",
            )
        self._validate_evidence_scope(study_id, evidence_refs)

        if operation == "retire":
            irrelevant = [
                field
                for field in ("statement", "falsification_condition", "target_cluster_ids")
                if field in request
            ]
            if irrelevant:
                _fail(
                    "HYPOTHESIS_SCHEMA_INVALID",
                    "retire does not accept replacement hypothesis fields",
                    {"fields": irrelevant},
                )
            return {
                "hypothesis_id": hypothesis_id,
                "evidence_refs": evidence_refs,
                "rationale": rationale,
            }

        statement = self._bounded_text(
            request.get("statement"), "statement", "HYPOTHESIS_SCHEMA_INVALID", MAX_STATEMENT_CHARS
        )
        falsification_condition = self._bounded_text(
            request.get("falsification_condition"),
            "falsification_condition",
            "HYPOTHESIS_NOT_FALSIFIABLE",
            MAX_FALSIFICATION_CHARS,
        )
        if TRIVIAL_FALSIFICATION_PATTERN.fullmatch(falsification_condition.casefold()):
            _fail(
                "HYPOTHESIS_NOT_FALSIFIABLE",
                "falsification_condition must name an observable rejection signal",
            )
        target_cluster_ids = self._normalize_refs(
            request.get("target_cluster_ids"),
            CLUSTER_ID_PATTERN,
            "target_cluster_ids",
            "UNKNOWN_REFERENCE",
            MAX_TARGET_CLUSTER_IDS,
            shape_error_code="HYPOTHESIS_SCHEMA_INVALID",
        )
        if not target_cluster_ids:
            _fail(
                "HYPOTHESIS_SCHEMA_INVALID",
                "propose and revise require at least one target cluster",
            )
        cluster_ids = {
            str(item["cluster_id"])
            for item in self._rows(
                "SELECT cluster_id FROM failure_clusters WHERE study_id = ?", study_id
            )
        }
        unknown_clusters = sorted(set(target_cluster_ids) - cluster_ids)
        if unknown_clusters:
            _fail(
                "UNKNOWN_REFERENCE",
                "target_cluster_ids must reference failure clusters of this study",
                {"study_id": study_id, "cluster_ids": unknown_clusters},
            )
        return {
            "hypothesis_id": hypothesis_id,
            "statement": statement,
            "falsification_condition": falsification_condition,
            "target_cluster_ids": target_cluster_ids,
            "evidence_refs": evidence_refs,
            "rationale": rationale,
        }

    def _validate_evidence_scope(self, study_id: str, evidence_refs: Sequence[str]) -> None:
        """Require every evidence reference to belong to the current study."""

        artifact_scope = {
            str(item["ref"])
            for item in self._rows("SELECT ref FROM artifact_refs WHERE study_id = ?", study_id)
        }
        artifact_scope.update(
            str(item["evidence_ref"])
            for item in self._rows(
                "SELECT evidence_ref FROM failure_clusters WHERE study_id = ?", study_id
            )
        )
        artifact_scope.update(
            str(item["ref"])
            for item in self._rows(
                "SELECT json_each.value AS ref FROM hypotheses, json_each(hypotheses.evidence_refs_json) "
                "AS json_each WHERE hypotheses.study_id = ?",
                study_id,
            )
        )
        foreign_refs = sorted(set(evidence_refs) - artifact_scope)
        if foreign_refs:
            _fail(
                "FORBIDDEN_ARTIFACT_REF",
                "evidence_refs must stay within the opaque artifact scope of this study",
                {"study_id": study_id, "evidence_refs": foreign_refs},
            )

    def _allowed_actions(
        self, study_id: str, state: str, revision: int
    ) -> list[dict[str, str]]:
        """Derive current research permissions from authoritative study facts."""

        if state not in HYPOTHESIS_WRITE_STATES:
            return []
        actions: list[dict[str, str]] = []
        if revision < MAX_SAFE_INTEGER:
            actions.append({
                "kind": "propose_hypothesis",
                "mode": "execute",
                "reason": "The study accepts one revision-fenced hypothesis mutation.",
            })
        mutable_count = int(
            self._connection.execute(
                "SELECT COUNT(*) FROM hypotheses WHERE study_id = ? AND status IN ('proposed', 'active')",
                (study_id,),
            ).fetchone()[0]
        )
        if mutable_count > 0:
            actions.append({
                "kind": "request_experiment",
                "mode": "suggest_only",
                "reason": "A mutable hypothesis exists, but no experiment executor is installed.",
            })
        actions.append({
            "kind": "stop",
            "mode": "suggest_only",
            "reason": "The agent may recommend stopping, but this slice cannot terminate the study.",
        })
        return actions

    def observe(self, study_id: str, expected_revision: int | None = None) -> dict[str, Any]:
        """Build one revision-fenced, model-safe observation."""

        if expected_revision is not None and (
            isinstance(expected_revision, bool)
            or not isinstance(expected_revision, int)
            or expected_revision < 1
            or expected_revision > MAX_SAFE_INTEGER
        ):
            _fail("INVALID_REVISION", "expected_revision must be a positive safe integer")
        row = self._study_row(study_id)
        revision = int(row["revision"])
        if expected_revision is not None and expected_revision != revision:
            _fail(
                "STUDY_REVISION_MISMATCH",
                "study revision does not match expected_revision",
                {"study_id": study_id, "expected_revision": expected_revision, "actual_revision": revision},
            )

        observation: dict[str, Any] = {
            "schema_version": 1,
            "study_id": row["id"],
            "revision": revision,
            "state": row["state"],
            "objective": row["objective"],
            "prompt": {"sha256": row["prompt_sha256"]},
            "aggregate_metrics": json.loads(row["aggregate_metrics_json"]),
            "failure_clusters": [
                {
                    "cluster_id": item["cluster_id"],
                    "label": item["label"],
                    "count": item["count"],
                    "rate_bps": item["rate_bps"],
                    "evidence_ref": item["evidence_ref"],
                }
                for item in self._rows(
                    """
                    SELECT cluster_id, label, count, rate_bps, evidence_ref
                    FROM failure_clusters WHERE study_id = ? ORDER BY position
                    """,
                    study_id,
                )
            ],
            "hypotheses": [
                {
                    "hypothesis_id": item["hypothesis_id"],
                    "status": item["status"],
                    "statement": item["statement"],
                    "falsification_condition": item["falsification_condition"],
                    "target_cluster_ids": json.loads(item["target_cluster_ids_json"]),
                    "evidence_refs": json.loads(item["evidence_refs_json"]),
                }
                for item in self._rows(
                    """
                    SELECT hypothesis_id, status, statement, falsification_condition,
                           target_cluster_ids_json, evidence_refs_json
                    FROM hypotheses WHERE study_id = ? ORDER BY position
                    """,
                    study_id,
                )
            ],
            "budget": {
                "counters": [
                    {
                        "name": item["name"],
                        "hard_limit": item["hard_limit"],
                        "used": item["used"],
                        "remaining": item["hard_limit"] - item["used"],
                    }
                    for item in self._rows(
                        """
                        SELECT name, hard_limit, used
                        FROM budget_counters WHERE study_id = ? ORDER BY position
                        """,
                        study_id,
                    )
                ]
            },
            "allowed_actions": self._allowed_actions(study_id, str(row["state"]), revision),
            "artifact_refs": [
                item["ref"]
                for item in self._rows(
                    "SELECT ref FROM artifact_refs WHERE study_id = ? ORDER BY position", study_id
                )
            ],
            "protection": {
                "raw_examples_included": False,
                "per_example_outputs_included": False,
                "protected_metrics_included": False,
            },
        }
        validate_public_observation(observation)
        public_strings = list(_string_leaves(observation))
        protected_rows = self._rows(
            "SELECT payload FROM protected_samples WHERE study_id = ?", study_id
        )
        for protected_row in protected_rows:
            payload = str(protected_row["payload"])
            if any(payload in public_value for public_value in public_strings):
                _fail("OBSERVATION_LEAK", "observation contains protected sample content")
        return observation

    def _rows(self, statement: str, study_id: str) -> Sequence[sqlite3.Row]:
        return self._connection.execute(statement, (study_id,)).fetchall()


def _string_leaves(value: Any) -> Sequence[str]:
    """Return every string leaf without JSON escaping changing its contents."""

    found: list[str] = []

    def visit(item: Any) -> None:
        if isinstance(item, dict):
            for child in item.values():
                visit(child)
            return
        if isinstance(item, list):
            for child in item:
                visit(child)
            return
        if isinstance(item, str):
            found.append(item)

    visit(value)
    return found


def _contains_filesystem_locator(value: str) -> bool:
    """Recognize absolute, relative-traversal, UNC, and file-URI locators."""

    return (
        value.startswith(("/", "./", "../", ".\\", "..\\", "\\\\", "~/", "~\\"))
        or value.casefold().startswith("file:")
        or WINDOWS_ABSOLUTE_PATH_PATTERN.match(value) is not None
    )


def validate_public_observation(value: Any) -> None:
    """Reject fields or values that could expose protected or filesystem data."""

    def visit(item: Any) -> None:
        if isinstance(item, dict):
            for key, child in item.items():
                if key in FORBIDDEN_PUBLIC_KEYS:
                    _fail("OBSERVATION_LEAK", f"observation contains forbidden field {key}")
                visit(child)
            return
        if isinstance(item, list):
            for child in item:
                visit(child)
            return
        if isinstance(item, str) and (
            "protected_evidence" in item or _contains_filesystem_locator(item)
        ):
            _fail("OBSERVATION_LEAK", "observation contains a filesystem locator")

    visit(value)
