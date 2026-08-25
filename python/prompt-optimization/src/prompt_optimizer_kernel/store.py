"""SQLite study storage, hypothesis writes, and blind observation construction."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import tempfile
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, NoReturn

from .artifact_store import ArtifactRecord, ArtifactStore
from .evaluation import MAX_EVALUATION_EVIDENCE_BYTES, SUPPORTED_SCREEN_PROFILES, run_static_screen
from .selection import (
    MAX_SELECTION_EVIDENCE_BYTES,
    MAX_SELECTION_OUTPUT_BYTES,
    SELECTION_PROFILE,
    SELECTION_REQUEST_TEMPLATE,
    SUPPORTED_SELECTION_PROFILES,
    SelectionCall,
    SelectionSample,
    build_selection_work,
    score_selection_outputs,
)
from .store_errors import KernelError

SCHEMA_VERSION = 7
MIN_SAFE_INTEGER = -9_007_199_254_740_991
MAX_SAFE_INTEGER = 9_007_199_254_740_991
APPLICATION_ID = 0x50524F4D
STUDY_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
HYPOTHESIS_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
CANDIDATE_ID_PATTERN = re.compile(r"^candidate-[0-9a-f]{64}$")
EVALUATION_RUN_ID_PATTERN = re.compile(r"^evaluation-run-[0-9a-f]{64}$")
EVALUATION_ACTION_ID_PATTERN = re.compile(r"^evaluation-(?:action|recovery)-[0-9a-f]{64}$")
EVALUATION_CALL_ID_PATTERN = re.compile(r"^evaluation-call-[0-9a-f]{64}$")
HARNESS_JOB_ID_PATTERN = re.compile(r"^prompt-optimization-evaluation-[1-9][0-9]*$")
CLUSTER_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
SELECTION_MANIFEST_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
SELECTION_SAMPLE_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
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
MAX_PARENT_CANDIDATES = 8
MAX_CANDIDATE_PROMPT_BYTES = 131_072
MAX_SELECTION_MANIFEST_BYTES = 1_048_576
MAX_SELECTION_SAMPLES = 64
MAX_SELECTION_REPEAT_COUNT = 5
MAX_SELECTION_INPUT_BYTES = 8_192
MAX_SELECTION_SEGMENTS = 128
CANDIDATE_WRITE_STATES = ("ready", "exploring")
HYPOTHESIS_WRITE_STATES = ("ready", "exploring")
GOAL_PHASES = {"active", "paused", "blocked", "complete"}
CONTROLLER_LEASE_OPERATIONS = {"acquire", "transfer", "release"}
EXPERIMENT_OPERATIONS = {"materialize_candidate", "screen_candidate", "evaluate_candidate"}
EVALUATION_OUTCOMES = {"completed", "killed", "failed"}
EVALUATION_ACTIVE_STATUSES = {"prepared", "running"}
CANDIDATE_STATUSES = {"materialized"}

STUDY_STATES = {
    "ready",
    "exploring",
    "job_running",
    "gate_ready",
    "completed",
    "exhausted",
    "blocked",
    "failed",
}
HYPOTHESIS_STATES = {"proposed", "active", "supported", "rejected", "inconclusive", "retired"}
MUTABLE_HYPOTHESIS_STATES = {"proposed", "active"}
CONTROLLER_CONTEXT_FIELDS = {
    "harness_session_id",
    "goal_id",
    "goal_phase",
}
MATERIALIZE_EXPERIMENT_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "hypothesis_id",
    "parent_candidate_ids",
    "candidate_prompt",
    "evidence_refs",
    "rationale",
    *CONTROLLER_CONTEXT_FIELDS,
}
SCREEN_EXPERIMENT_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "candidate_id",
    "evaluation_profile",
    "evidence_refs",
    "rationale",
    *CONTROLLER_CONTEXT_FIELDS,
}
SELECTION_EXPERIMENT_REQUEST_FIELDS = {
    *SCREEN_EXPERIMENT_REQUEST_FIELDS,
    "evaluator_provider",
    "evaluator_model",
    "evaluator_max_tokens",
    "evaluator_reasoning_effort",
}
EVALUATION_BIND_REQUEST_FIELDS = {
    "study_id",
    "evaluation_run_id",
    "attempt",
    "job_id",
    *CONTROLLER_CONTEXT_FIELDS,
}
EVALUATION_SETTLE_REQUEST_FIELDS = {
    "study_id",
    "evaluation_run_id",
    "attempt",
    "job_id",
    "outcome",
    "reason_code",
}
EVALUATION_ABANDON_REQUEST_FIELDS = {
    "study_id",
    "evaluation_run_id",
    "action_id",
    "attempt",
    "reason_code",
}
EVALUATION_RECOVER_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "evaluation_run_id",
    "rationale",
    *CONTROLLER_CONTEXT_FIELDS,
}
EVALUATION_WORK_REQUEST_FIELDS = {
    "study_id",
    "evaluation_run_id",
    "attempt",
    "job_id",
}
EVALUATION_RECORD_CALL_REQUEST_FIELDS = {
    *EVALUATION_WORK_REQUEST_FIELDS,
    "call_id",
    "output_text",
}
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
    *CONTROLLER_CONTEXT_FIELDS,
}
CONTROLLER_LEASE_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    *CONTROLLER_CONTEXT_FIELDS,
}
FORBIDDEN_PUBLIC_KEYS = {
    "file_path",
    "filename",
    "path",
    "payload",
    "protected_evidence",
    "raw_sample",
    "sample_text",
    "input_text",
    "expected_segments",
    "output_text",
    "system_prompt",
    "user_prompt",
    "protected_samples",
}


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


def _utf8_bytes(value: str, name: str, error_code: str) -> bytes:
    try:
        return value.encode("utf-8")
    except UnicodeEncodeError as error:
        _fail(error_code, f"{name} must contain valid Unicode text")


def _canonical_hash(value: Any) -> str:
    serialized = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(_utf8_bytes(serialized, "seed", "INVALID_SEED")).hexdigest()


def _create_private_file(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        return
    os.close(descriptor)


class StudyStore:
    """Owns durable study, Candidate, and action facts plus blind observations."""

    def __init__(self, database: str, artifact_root: str | None = None):
        self._temporary_artifacts: tempfile.TemporaryDirectory[str] | None = None
        if database != ":memory:":
            database_path = Path(database).resolve()
            _create_private_file(database_path)
            resolved_artifact_root = Path(artifact_root) if artifact_root is not None else Path(f"{database_path}.artifacts")
        else:
            if artifact_root is None:
                self._temporary_artifacts = tempfile.TemporaryDirectory(prefix="prompt-optimizer-artifacts-")
                resolved_artifact_root = Path(self._temporary_artifacts.name)
            else:
                resolved_artifact_root = Path(artifact_root)
        self.artifacts = ArtifactStore(resolved_artifact_root)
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
        if self._temporary_artifacts is not None:
            self._temporary_artifacts.cleanup()
            self._temporary_artifacts = None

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
              state                  TEXT NOT NULL CHECK (state IN ('ready', 'exploring', 'job_running', 'gate_ready', 'completed', 'exhausted', 'blocked', 'failed')),
              objective              TEXT NOT NULL,
              prompt_artifact_ref    TEXT NOT NULL,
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

            CREATE TABLE IF NOT EXISTS controller_leases (
              study_id            TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              generation          INTEGER NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991),
              lease_id            TEXT NOT NULL UNIQUE,
              harness_session_id  TEXT NOT NULL,
              goal_id             TEXT NOT NULL,
              status              TEXT NOT NULL CHECK (status IN ('active', 'released', 'superseded')),
              acquired_revision   INTEGER NOT NULL CHECK (acquired_revision BETWEEN 1 AND 9007199254740991),
              ended_revision      INTEGER CHECK (ended_revision BETWEEN acquired_revision AND 9007199254740991),
              PRIMARY KEY (study_id, generation),
              CHECK ((status = 'active' AND ended_revision IS NULL) OR (status != 'active' AND ended_revision IS NOT NULL))
            ) STRICT;

            CREATE UNIQUE INDEX IF NOT EXISTS controller_leases_one_active
            ON controller_leases(study_id) WHERE status = 'active';

            CREATE TABLE IF NOT EXISTS controller_lease_actions (
              study_id           TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id          TEXT NOT NULL,
              idempotency_key    TEXT NOT NULL,
              operation          TEXT NOT NULL CHECK (operation IN ('acquire', 'transfer', 'release')),
              expected_revision  INTEGER NOT NULL CHECK (expected_revision BETWEEN 1 AND 9007199254740990),
              committed_revision INTEGER NOT NULL CHECK (committed_revision = expected_revision + 1 AND committed_revision <= 9007199254740991),
              request_sha256     TEXT NOT NULL,
              request_json       TEXT NOT NULL,
              result_json        TEXT NOT NULL,
              PRIMARY KEY (study_id, action_id),
              UNIQUE (study_id, idempotency_key)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS mutation_actions (
              study_id                  TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id                 TEXT NOT NULL,
              idempotency_key           TEXT NOT NULL,
              operation                 TEXT NOT NULL CHECK (operation IN ('propose', 'revise', 'retire')),
              hypothesis_id             TEXT NOT NULL,
              controller_lease_id       TEXT NOT NULL,
              controller_generation     INTEGER NOT NULL CHECK (controller_generation BETWEEN 1 AND 9007199254740991),
              harness_session_id        TEXT NOT NULL,
              goal_id                   TEXT NOT NULL,
              expected_revision         INTEGER NOT NULL CHECK (expected_revision BETWEEN 1 AND 9007199254740990),
              committed_revision        INTEGER NOT NULL CHECK (committed_revision = expected_revision + 1 AND committed_revision <= 9007199254740991),
              request_sha256            TEXT NOT NULL,
              request_json              TEXT NOT NULL,
              result_json               TEXT NOT NULL,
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


            CREATE TABLE IF NOT EXISTS artifact_objects (
              ref               TEXT PRIMARY KEY,
              sha256            TEXT NOT NULL UNIQUE,
              kind              TEXT NOT NULL CHECK (kind IN ('checkpoint_prompt', 'selection_manifest', 'candidate_prompt', 'evaluation_evidence')),
              media_type        TEXT NOT NULL,
              byte_size         INTEGER NOT NULL CHECK (byte_size BETWEEN 0 AND 1048576),
              created_action_id TEXT NOT NULL
            ) STRICT;

            CREATE TABLE IF NOT EXISTS artifact_refs (
              study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position INTEGER NOT NULL,
              ref      TEXT NOT NULL,
              PRIMARY KEY (study_id, ref),
              UNIQUE (study_id, position)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS candidate_actions (
              study_id                   TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id                  TEXT NOT NULL,
              idempotency_key            TEXT NOT NULL,
              operation                  TEXT NOT NULL CHECK (operation = 'materialize_candidate'),
              hypothesis_id              TEXT NOT NULL,
              candidate_id               TEXT NOT NULL,
              parent_candidate_ids_json  TEXT NOT NULL,
              prompt_artifact_ref        TEXT NOT NULL,
              prompt_sha256              TEXT NOT NULL,
              prompt_byte_size           INTEGER NOT NULL CHECK (prompt_byte_size BETWEEN 1 AND 131072),
              controller_lease_id        TEXT NOT NULL,
              controller_generation      INTEGER NOT NULL CHECK (controller_generation BETWEEN 1 AND 9007199254740991),
              harness_session_id         TEXT NOT NULL,
              goal_id                    TEXT NOT NULL,
              expected_revision          INTEGER NOT NULL CHECK (expected_revision BETWEEN 1 AND 9007199254740990),
              committed_revision         INTEGER CHECK (committed_revision = expected_revision + 1 AND committed_revision <= 9007199254740991),
              request_sha256              TEXT NOT NULL,
              request_json                TEXT NOT NULL,
              status                      TEXT NOT NULL CHECK (status IN ('prepared', 'committed')),
              result_json                 TEXT,
              PRIMARY KEY (study_id, action_id),
              UNIQUE (study_id, idempotency_key),
              UNIQUE (study_id, candidate_id),
              CHECK ((status = 'prepared' AND committed_revision IS NULL AND result_json IS NULL)
                  OR (status = 'committed' AND committed_revision IS NOT NULL AND result_json IS NOT NULL)),
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id)
            ) STRICT;

            CREATE UNIQUE INDEX IF NOT EXISTS candidate_actions_one_prepared
            ON candidate_actions(study_id) WHERE status = 'prepared';

            CREATE TABLE IF NOT EXISTS candidates (
              study_id             TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position             INTEGER NOT NULL,
              candidate_id         TEXT NOT NULL,
              hypothesis_id        TEXT NOT NULL,
              status               TEXT NOT NULL CHECK (status IN ('materialized')),
              generation           INTEGER NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991),
              prompt_artifact_ref  TEXT NOT NULL REFERENCES artifact_objects(ref),
              prompt_sha256        TEXT NOT NULL,
              created_action_id    TEXT NOT NULL,
              created_revision     INTEGER NOT NULL CHECK (created_revision BETWEEN 1 AND 9007199254740991),
              PRIMARY KEY (study_id, candidate_id),
              UNIQUE (study_id, position),
              UNIQUE (study_id, created_action_id),
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS candidate_parents (
              study_id            TEXT NOT NULL,
              candidate_id        TEXT NOT NULL,
              position            INTEGER NOT NULL,
              parent_candidate_id TEXT NOT NULL,
              PRIMARY KEY (study_id, candidate_id, parent_candidate_id),
              UNIQUE (study_id, candidate_id, position),
              FOREIGN KEY (study_id, candidate_id) REFERENCES candidates(study_id, candidate_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, parent_candidate_id) REFERENCES candidates(study_id, candidate_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS selection_manifests (
              study_id          TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              manifest_id       TEXT NOT NULL,
              manifest_ref      TEXT NOT NULL REFERENCES artifact_objects(ref),
              manifest_sha256   TEXT NOT NULL,
              task              TEXT NOT NULL CHECK (task = 'segmentation_boundaries'),
              repeat_count      INTEGER NOT NULL CHECK (repeat_count BETWEEN 1 AND 5),
              sample_count      INTEGER NOT NULL CHECK (sample_count BETWEEN 1 AND 64),
              PRIMARY KEY (study_id, manifest_id),
              UNIQUE (study_id, manifest_ref)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS selection_samples (
              study_id                TEXT NOT NULL,
              manifest_id             TEXT NOT NULL,
              position                INTEGER NOT NULL,
              sample_id               TEXT NOT NULL,
              input_text              TEXT NOT NULL,
              expected_segments_json  TEXT NOT NULL,
              cluster_id              TEXT,
              PRIMARY KEY (study_id, manifest_id, sample_id),
              UNIQUE (study_id, manifest_id, position),
              FOREIGN KEY (study_id, manifest_id) REFERENCES selection_manifests(study_id, manifest_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, cluster_id) REFERENCES failure_clusters(study_id, cluster_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS evaluation_runs (
              study_id            TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position            INTEGER NOT NULL,
              evaluation_run_id   TEXT NOT NULL,
              candidate_id        TEXT NOT NULL,
              evaluation_scope    TEXT NOT NULL CHECK (evaluation_scope IN ('screen', 'selection')),
              evaluation_profile  TEXT NOT NULL,
              checkpoint_prompt_ref TEXT,
              candidate_prompt_ref  TEXT,
              selection_manifest_id TEXT,
              selection_manifest_sha256 TEXT,
              evaluator_provider  TEXT,
              evaluator_model     TEXT,
              evaluator_max_tokens INTEGER CHECK (evaluator_max_tokens BETWEEN 1 AND 9007199254740991),
              evaluator_reasoning_effort TEXT,
              status              TEXT NOT NULL CHECK (status IN ('prepared', 'running', 'completed', 'killed', 'failed')),
              current_attempt     INTEGER NOT NULL CHECK (current_attempt BETWEEN 1 AND 9007199254740991),
              current_action_id   TEXT NOT NULL,
              metrics_json        TEXT,
              evidence_ref        TEXT,
              reason_code         TEXT,
              created_revision    INTEGER NOT NULL CHECK (created_revision BETWEEN 1 AND 9007199254740991),
              settled_revision    INTEGER CHECK (settled_revision BETWEEN created_revision AND 9007199254740991),
              PRIMARY KEY (study_id, evaluation_run_id),
              UNIQUE (study_id, position),
              UNIQUE (study_id, candidate_id, evaluation_scope, evaluation_profile),
              FOREIGN KEY (study_id, candidate_id) REFERENCES candidates(study_id, candidate_id),
              FOREIGN KEY (study_id, selection_manifest_id) REFERENCES selection_manifests(study_id, manifest_id),
              CHECK ((evaluation_scope = 'screen' AND evaluation_profile = 'static-v1'
                      AND checkpoint_prompt_ref IS NULL AND candidate_prompt_ref IS NULL
                      AND selection_manifest_id IS NULL AND selection_manifest_sha256 IS NULL
                      AND evaluator_provider IS NULL AND evaluator_model IS NULL
                      AND evaluator_max_tokens IS NULL AND evaluator_reasoning_effort IS NULL)
                  OR (evaluation_scope = 'selection' AND evaluation_profile = 'selection-v1'
                      AND checkpoint_prompt_ref IS NOT NULL AND candidate_prompt_ref IS NOT NULL
                      AND selection_manifest_id IS NOT NULL AND selection_manifest_sha256 IS NOT NULL
                      AND evaluator_provider IS NOT NULL AND evaluator_model IS NOT NULL
                      AND evaluator_max_tokens IS NOT NULL)),
              CHECK ((status IN ('prepared', 'running') AND settled_revision IS NULL AND metrics_json IS NULL AND evidence_ref IS NULL AND reason_code IS NULL)
                  OR (status = 'completed' AND settled_revision IS NOT NULL AND metrics_json IS NOT NULL AND evidence_ref IS NOT NULL AND reason_code IS NULL)
                  OR (status IN ('killed', 'failed') AND settled_revision IS NOT NULL AND metrics_json IS NULL AND evidence_ref IS NULL AND reason_code IS NOT NULL))
            ) STRICT;

            CREATE UNIQUE INDEX IF NOT EXISTS evaluation_runs_one_active
            ON evaluation_runs(study_id) WHERE status IN ('prepared', 'running');

            CREATE TABLE IF NOT EXISTS evaluation_actions (
              study_id                   TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id                  TEXT NOT NULL,
              idempotency_key            TEXT NOT NULL,
              operation                  TEXT NOT NULL CHECK (operation IN ('screen_candidate', 'evaluate_candidate', 'recover')),
              evaluation_run_id          TEXT NOT NULL,
              candidate_id               TEXT NOT NULL,
              evaluation_profile         TEXT NOT NULL,
              attempt                    INTEGER NOT NULL CHECK (attempt BETWEEN 1 AND 9007199254740991),
              controller_lease_id        TEXT NOT NULL,
              controller_generation      INTEGER NOT NULL CHECK (controller_generation BETWEEN 1 AND 9007199254740991),
              harness_session_id         TEXT NOT NULL,
              goal_id                    TEXT NOT NULL,
              expected_revision          INTEGER NOT NULL CHECK (expected_revision BETWEEN 1 AND 9007199254740990),
              committed_revision         INTEGER NOT NULL CHECK (committed_revision = expected_revision + 1 AND committed_revision <= 9007199254740991),
              request_sha256             TEXT NOT NULL,
              request_json               TEXT NOT NULL,
              status                     TEXT NOT NULL CHECK (status IN ('prepared', 'running', 'completed', 'killed', 'failed', 'lost')),
              job_id                     TEXT,
              launch_result_json         TEXT NOT NULL,
              settlement_result_json     TEXT,
              PRIMARY KEY (study_id, action_id),
              UNIQUE (study_id, idempotency_key),
              UNIQUE (study_id, evaluation_run_id, attempt),
              FOREIGN KEY (study_id, evaluation_run_id) REFERENCES evaluation_runs(study_id, evaluation_run_id) ON DELETE CASCADE,
              CHECK ((status = 'prepared' AND job_id IS NULL AND settlement_result_json IS NULL)
                  OR (status = 'running' AND job_id IS NOT NULL AND settlement_result_json IS NULL)
                  OR (status IN ('completed', 'killed') AND job_id IS NOT NULL AND settlement_result_json IS NOT NULL)
                  OR (status = 'failed' AND settlement_result_json IS NOT NULL)
                  OR (status = 'lost' AND settlement_result_json IS NULL))
            ) STRICT;

            CREATE TABLE IF NOT EXISTS budget_reservations (
              study_id            TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              reservation_id      TEXT NOT NULL,
              evaluation_run_id   TEXT NOT NULL,
              budget_name         TEXT NOT NULL,
              amount              INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 9007199254740991),
              committed_amount    INTEGER NOT NULL DEFAULT 0 CHECK (committed_amount BETWEEN 0 AND amount),
              released_amount     INTEGER NOT NULL DEFAULT 0 CHECK (released_amount BETWEEN 0 AND amount),
              status              TEXT NOT NULL CHECK (status IN ('reserved', 'committed', 'released', 'partially_committed')),
              created_revision    INTEGER NOT NULL CHECK (created_revision BETWEEN 1 AND 9007199254740991),
              settled_revision    INTEGER CHECK (settled_revision BETWEEN created_revision AND 9007199254740991),
              PRIMARY KEY (study_id, reservation_id),
              UNIQUE (study_id, evaluation_run_id, budget_name),
              FOREIGN KEY (study_id, evaluation_run_id) REFERENCES evaluation_runs(study_id, evaluation_run_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, budget_name) REFERENCES budget_counters(study_id, name),
              CHECK (committed_amount + released_amount <= amount),
              CHECK ((status = 'reserved' AND settled_revision IS NULL AND released_amount = 0)
                  OR (status = 'committed' AND settled_revision IS NOT NULL
                      AND committed_amount = amount AND released_amount = 0)
                  OR (status = 'released' AND settled_revision IS NOT NULL
                      AND committed_amount = 0 AND released_amount = amount)
                  OR (status = 'partially_committed' AND settled_revision IS NOT NULL
                      AND committed_amount > 0 AND released_amount > 0
                      AND committed_amount + released_amount = amount))
            ) STRICT;

            CREATE TABLE IF NOT EXISTS evaluation_call_results (
              study_id          TEXT NOT NULL,
              evaluation_run_id TEXT NOT NULL,
              call_id           TEXT NOT NULL,
              arm               TEXT NOT NULL CHECK (arm IN ('baseline', 'candidate')),
              repeat_index      INTEGER NOT NULL CHECK (repeat_index BETWEEN 1 AND 5),
              output_text       TEXT NOT NULL,
              output_sha256     TEXT NOT NULL,
              created_attempt   INTEGER NOT NULL CHECK (created_attempt BETWEEN 1 AND 9007199254740991),
              PRIMARY KEY (study_id, evaluation_run_id, call_id),
              UNIQUE (study_id, evaluation_run_id, arm, repeat_index),
              FOREIGN KEY (study_id, evaluation_run_id) REFERENCES evaluation_runs(study_id, evaluation_run_id) ON DELETE CASCADE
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
        checkpoint = self.artifacts.put_text(
            "checkpoint_prompt",
            study["checkpoint_prompt"],
            max_bytes=MAX_CANDIDATE_PROMPT_BYTES,
        )
        if checkpoint.sha256 != study["prompt_sha256"]:
            _fail(
                "INVALID_SEED",
                "study.prompt_sha256 does not match study.checkpoint_prompt",
            )
        manifest_payload = json.dumps(
            normalized["selection_manifest"],
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        manifest = self.artifacts.put_text(
            "selection_manifest",
            manifest_payload,
            max_bytes=MAX_SELECTION_MANIFEST_BYTES,
        )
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
                  (id, revision, state, objective, prompt_artifact_ref, prompt_sha256,
                   aggregate_metrics_json, seed_sha256)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    study["revision"],
                    study["state"],
                    study["objective"],
                    checkpoint.ref,
                    study["prompt_sha256"],
                    json.dumps(study["aggregate_metrics"], sort_keys=True, separators=(",", ":")),
                    seed_hash,
                ),
            )
            self._insert_rows(study_id, normalized, checkpoint, manifest)
            db.commit()
            return {"study_id": study_id, "revision": study["revision"], "created": True}
        except Exception:
            db.rollback()
            raise

    def _insert_rows(
        self,
        study_id: str,
        seed: Mapping[str, Any],
        checkpoint: ArtifactRecord,
        manifest: ArtifactRecord,
    ) -> None:
        db = self._connection
        for artifact, media_type, action_id in (
            (checkpoint, "text/plain; charset=utf-8", f"seed:{study_id}:checkpoint"),
            (manifest, "application/json; charset=utf-8", f"seed:{study_id}:selection-manifest"),
        ):
            db.execute(
                """
                INSERT INTO artifact_objects
                  (ref, sha256, kind, media_type, byte_size, created_action_id)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    artifact.ref,
                    artifact.sha256,
                    artifact.kind,
                    media_type,
                    artifact.byte_size,
                    action_id,
                ),
            )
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
        scoped_artifacts = [
            *seed["artifact_refs"],
            checkpoint.ref,
            manifest.ref,
        ]
        for position, artifact_ref in enumerate(dict.fromkeys(scoped_artifacts)):
            db.execute(
                "INSERT INTO artifact_refs VALUES (?, ?, ?)",
                (study_id, position, artifact_ref),
            )
        selection_manifest = seed["selection_manifest"]
        db.execute(
            """
            INSERT INTO selection_manifests
              (study_id, manifest_id, manifest_ref, manifest_sha256, task,
               repeat_count, sample_count)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                study_id,
                selection_manifest["manifest_id"],
                manifest.ref,
                manifest.sha256,
                selection_manifest["task"],
                selection_manifest["repeat_count"],
                len(selection_manifest["samples"]),
            ),
        )
        for position, sample in enumerate(selection_manifest["samples"]):
            db.execute(
                """
                INSERT INTO selection_samples
                  (study_id, manifest_id, position, sample_id, input_text,
                   expected_segments_json, cluster_id)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    selection_manifest["manifest_id"],
                    position,
                    sample["sample_id"],
                    sample["input"],
                    json.dumps(sample["expected_segments"], ensure_ascii=False, separators=(",", ":")),
                    sample["cluster_id"],
                ),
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
        checkpoint_prompt = _string(study.get("checkpoint_prompt"), "study.checkpoint_prompt")
        checkpoint_bytes = _utf8_bytes(
            checkpoint_prompt,
            "study.checkpoint_prompt",
            "INVALID_SEED",
        )
        if len(checkpoint_bytes) > MAX_CANDIDATE_PROMPT_BYTES:
            _fail(
                "INVALID_SEED",
                f"study.checkpoint_prompt cannot exceed {MAX_CANDIDATE_PROMPT_BYTES} UTF-8 bytes",
            )
        if hashlib.sha256(checkpoint_bytes).hexdigest() != prompt_sha256:
            _fail(
                "INVALID_SEED",
                "study.prompt_sha256 does not match study.checkpoint_prompt",
            )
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
                "checkpoint_prompt": checkpoint_prompt,
                "prompt_sha256": prompt_sha256,
                "aggregate_metrics": normalized_metrics,
            },
            "failure_clusters": [],
            "hypotheses": [],
            "budgets": [],
            "artifact_refs": [],
            "selection_manifest": {},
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
        selection_manifest = _object(raw.get("selection_manifest"), "selection_manifest")
        manifest_id = _string(
            selection_manifest.get("manifest_id"),
            "selection_manifest.manifest_id",
        )
        if not SELECTION_MANIFEST_ID_PATTERN.fullmatch(manifest_id):
            _fail("INVALID_SEED", "selection_manifest.manifest_id has an invalid format")
        task = _string(selection_manifest.get("task"), "selection_manifest.task")
        if task != "segmentation_boundaries":
            _fail("INVALID_SEED", "selection_manifest.task is unsupported")
        repeat_count = _integer(
            selection_manifest.get("repeat_count"),
            "selection_manifest.repeat_count",
            minimum=1,
        )
        if repeat_count > MAX_SELECTION_REPEAT_COUNT:
            _fail(
                "INVALID_SEED",
                f"selection_manifest.repeat_count cannot exceed {MAX_SELECTION_REPEAT_COUNT}",
            )
        raw_samples = _array(selection_manifest.get("samples"), "selection_manifest.samples")
        if not raw_samples or len(raw_samples) > MAX_SELECTION_SAMPLES:
            _fail(
                "INVALID_SEED",
                f"selection_manifest.samples must contain 1..{MAX_SELECTION_SAMPLES} entries",
            )
        cluster_ids = {item["cluster_id"] for item in normalized["failure_clusters"]}
        samples: list[dict[str, Any]] = []
        sample_ids: set[str] = set()
        for index, value in enumerate(raw_samples):
            sample = _object(value, f"selection_manifest.samples[{index}]")
            sample_id = _string(
                sample.get("sample_id"),
                f"selection_manifest.samples[{index}].sample_id",
            )
            if not SELECTION_SAMPLE_ID_PATTERN.fullmatch(sample_id) or sample_id in sample_ids:
                _fail(
                    "INVALID_SEED",
                    f"selection_manifest.samples[{index}].sample_id is invalid or duplicated",
                )
            sample_ids.add(sample_id)
            input_text = _string(
                sample.get("input"),
                f"selection_manifest.samples[{index}].input",
            )
            if len(_utf8_bytes(input_text, "selection sample input", "INVALID_SEED")) > MAX_SELECTION_INPUT_BYTES:
                _fail(
                    "INVALID_SEED",
                    f"selection_manifest.samples[{index}].input exceeds its byte limit",
                )
            expected_raw = _array(
                sample.get("expected_segments"),
                f"selection_manifest.samples[{index}].expected_segments",
            )
            if not expected_raw or len(expected_raw) > MAX_SELECTION_SEGMENTS:
                _fail(
                    "INVALID_SEED",
                    f"selection_manifest.samples[{index}].expected_segments has an invalid length",
                )
            expected_segments = [
                _string(segment, f"selection_manifest.samples[{index}].expected_segments[{position}]")
                for position, segment in enumerate(expected_raw)
            ]
            if "".join(expected_segments) != input_text:
                _fail(
                    "INVALID_SEED",
                    f"selection_manifest.samples[{index}].expected_segments must reconstruct input",
                )
            cluster_id = sample.get("cluster_id")
            if cluster_id is not None and (
                not isinstance(cluster_id, str) or cluster_id not in cluster_ids
            ):
                _fail(
                    "INVALID_SEED",
                    f"selection_manifest.samples[{index}].cluster_id is unknown",
                )
            samples.append(
                {
                    "sample_id": sample_id,
                    "input": input_text,
                    "expected_segments": expected_segments,
                    "cluster_id": cluster_id,
                }
            )
        normalized["selection_manifest"] = {
            "manifest_id": manifest_id,
            "task": task,
            "repeat_count": repeat_count,
            "samples": samples,
        }
        manifest_bytes = _utf8_bytes(
            json.dumps(
                normalized["selection_manifest"],
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            ),
            "selection_manifest",
            "INVALID_SEED",
        )
        if len(manifest_bytes) > MAX_SELECTION_MANIFEST_BYTES:
            _fail(
                "INVALID_SEED",
                f"selection_manifest cannot exceed {MAX_SELECTION_MANIFEST_BYTES} UTF-8 bytes",
            )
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
        if len(text) < 10 or len(_utf8_bytes(text, name, error_code)) > limit:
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
            SELECT id, revision, state, objective, prompt_artifact_ref, prompt_sha256,
                   aggregate_metrics_json
            FROM studies WHERE id = ?
            """,
            (study_id,),
        ).fetchone()
        if row is None:
            _fail("STUDY_NOT_FOUND", "study does not exist", {"study_id": study_id})
        return row

    @staticmethod
    def _controller_identity(value: Any, name: str, error_code: str) -> str:
        """Validate one opaque Harness-owned controller identity."""

        if (
            not isinstance(value, str)
            or not value
            or value != value.strip()
            or len(_utf8_bytes(value, name, error_code)) > 256
            or any(ord(character) < 32 for character in value)
        ):
            _fail(error_code, f"{name} must be a non-empty bounded opaque identity")
        return value

    def _controller_context(
        self, request: Mapping[str, Any], error_code: str
    ) -> tuple[str, str, str]:
        """Validate the Harness Session and Goal facts supplied by the trusted provider."""

        harness_session_id = self._controller_identity(
            request.get("harness_session_id"), "harness_session_id", error_code
        )
        goal_id = self._controller_identity(request.get("goal_id"), "goal_id", error_code)
        goal_phase = request.get("goal_phase")
        if not isinstance(goal_phase, str) or goal_phase not in GOAL_PHASES:
            _fail(error_code, "goal_phase is unsupported")
        return harness_session_id, goal_id, goal_phase

    def _active_controller_lease(self, study_id: str) -> sqlite3.Row | None:
        """Read the current active Controller Lease for one Study."""

        return self._connection.execute(
            """
            SELECT lease_id, generation, harness_session_id, goal_id, acquired_revision
            FROM controller_leases WHERE study_id = ? AND status = 'active'
            """,
            (study_id,),
        ).fetchone()

    @staticmethod
    def _controller_status(
        lease: sqlite3.Row | None, harness_session_id: str | None, goal_id: str | None
    ) -> str:
        """Classify one caller against the current durable Controller Lease."""

        if lease is None:
            return "unbound"
        if (
            harness_session_id is not None
            and goal_id is not None
            and lease["harness_session_id"] == harness_session_id
            and lease["goal_id"] == goal_id
        ):
            return "owned"
        return "held_by_other"

    def commit_controller_lease(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Atomically acquire, transfer, or release one durable Controller Lease."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "controller lease request must be an object")
        unknown_fields = sorted(set(request) - CONTROLLER_LEASE_REQUEST_FIELDS)
        if unknown_fields:
            _fail(
                "CONTROLLER_LEASE_OPERATION_INVALID",
                "controller lease request has unknown fields",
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
        if operation not in CONTROLLER_LEASE_OPERATIONS:
            _fail(
                "CONTROLLER_LEASE_OPERATION_INVALID",
                "operation must be acquire, transfer, or release",
            )
        expected_revision = request.get("expected_revision")
        if (
            isinstance(expected_revision, bool)
            or not isinstance(expected_revision, int)
            or expected_revision < 1
            or expected_revision > MAX_SAFE_INTEGER
        ):
            _fail("INVALID_REVISION", "expected_revision must be a positive integer")
        harness_session_id, goal_id, goal_phase = self._controller_context(
            request, "CONTROLLER_LEASE_OPERATION_INVALID"
        )

        request_json = json.dumps(
            dict(request), ensure_ascii=False, sort_keys=True, separators=(",", ":")
        )
        content_hash = hashlib.sha256(
            _utf8_bytes(request_json, "controller lease request", "CONTROLLER_LEASE_OPERATION_INVALID")
        ).hexdigest()
        action_id = (
            "controller-action-"
            + hashlib.sha256((study_id + chr(0) + idempotency_key).encode()).hexdigest()
        )
        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            replay = db.execute(
                "SELECT request_sha256, result_json FROM controller_lease_actions "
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
                    "idempotency_key was already committed with a different controller lease request",
                    {
                        "study_id": study_id,
                        "idempotency_key": idempotency_key,
                        "actual_revision": revision,
                    },
                )
            self._assert_no_prepared_candidate_action(study_id)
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
            if revision >= MAX_SAFE_INTEGER:
                _fail(
                    "ACTION_NOT_ALLOWED",
                    "controller lease cannot advance beyond the safe revision range",
                    {"study_id": study_id, "actual_revision": revision},
                )

            lease = self._active_controller_lease(study_id)
            if operation == "acquire":
                if lease is not None:
                    _fail(
                        "CONTROLLER_LEASE_HELD",
                        "study already has an active Controller Lease",
                        {"study_id": study_id, "generation": int(lease["generation"])},
                    )
                if str(row["state"]) not in HYPOTHESIS_WRITE_STATES or goal_phase == "complete":
                    _fail(
                        "ACTION_NOT_ALLOWED",
                        "controller acquisition is not allowed for the current Study or Goal state",
                        {"study_id": study_id, "state": row["state"], "goal_phase": goal_phase},
                    )
                latest = db.execute(
                    "SELECT COALESCE(MAX(generation), 0) FROM controller_leases WHERE study_id = ?",
                    (study_id,),
                ).fetchone()
                generation = int(latest[0]) + 1
            elif operation == "transfer":
                if lease is None:
                    _fail(
                        "CONTROLLER_LEASE_NOT_FOUND",
                        "study has no active Controller Lease to transfer",
                        {"study_id": study_id},
                    )
                if (
                    lease["harness_session_id"] == harness_session_id
                    and lease["goal_id"] == goal_id
                ):
                    _fail(
                        "CONTROLLER_LEASE_HELD",
                        "the current Session and Goal already own the Controller Lease",
                        {"study_id": study_id, "generation": int(lease["generation"])},
                    )
                if str(row["state"]) not in HYPOTHESIS_WRITE_STATES or goal_phase == "complete":
                    _fail(
                        "ACTION_NOT_ALLOWED",
                        "controller transfer is not allowed for the current Study or Goal state",
                        {"study_id": study_id, "state": row["state"], "goal_phase": goal_phase},
                    )
                db.execute(
                    """
                    UPDATE controller_leases SET status = 'superseded', ended_revision = ?
                    WHERE study_id = ? AND generation = ?
                    """,
                    (revision + 1, study_id, int(lease["generation"])),
                )
                generation = int(lease["generation"]) + 1
            else:
                if lease is None:
                    _fail(
                        "CONTROLLER_LEASE_NOT_FOUND",
                        "study has no active Controller Lease to release",
                        {"study_id": study_id},
                    )
                if (
                    lease["harness_session_id"] != harness_session_id
                    or lease["goal_id"] != goal_id
                ):
                    _fail(
                        "CONTROLLER_LEASE_MISMATCH",
                        "only the owning Session and Goal can release the Controller Lease",
                        {"study_id": study_id, "generation": int(lease["generation"])},
                    )
                generation = int(lease["generation"])

            if operation in {"acquire", "transfer"}:
                lease_id = (
                    "controller-lease-"
                    + hashlib.sha256(
                        (
                            study_id
                            + chr(0)
                            + str(generation)
                            + chr(0)
                            + harness_session_id
                            + chr(0)
                            + goal_id
                        ).encode()
                    ).hexdigest()
                )
                db.execute(
                    "INSERT INTO controller_leases VALUES (?, ?, ?, ?, ?, 'active', ?, NULL)",
                    (
                        study_id,
                        generation,
                        lease_id,
                        harness_session_id,
                        goal_id,
                        revision + 1,
                    ),
                )
                status = "active"
            else:
                lease_id = str(lease["lease_id"])
                db.execute(
                    """
                    UPDATE controller_leases SET status = 'released', ended_revision = ?
                    WHERE study_id = ? AND generation = ?
                    """,
                    (revision + 1, study_id, generation),
                )
                status = "released"

            result = {
                "schema_version": 1,
                "action_id": action_id,
                "study_id": study_id,
                "operation": operation,
                "lease_id": lease_id,
                "lease_generation": generation,
                "status": status,
                "harness_session_id": harness_session_id,
                "goal_id": goal_id,
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            db.execute("UPDATE studies SET revision = revision + 1 WHERE id = ?", (study_id,))
            db.execute(
                "INSERT INTO controller_lease_actions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    study_id,
                    action_id,
                    idempotency_key,
                    operation,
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
        harness_session_id, goal_id, goal_phase = self._controller_context(
            request, "HYPOTHESIS_SCHEMA_INVALID"
        )

        request_json = json.dumps(
            dict(request), ensure_ascii=False, sort_keys=True, separators=(",", ":")
        )
        content_hash = hashlib.sha256(
            _utf8_bytes(request_json, "hypothesis request", "HYPOTHESIS_SCHEMA_INVALID")
        ).hexdigest()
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
            self._assert_no_prepared_candidate_action(study_id)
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
            if str(row["state"]) not in HYPOTHESIS_WRITE_STATES or revision >= MAX_SAFE_INTEGER:
                _fail(
                    "ACTION_NOT_ALLOWED",
                    "hypothesis actions are not executable in the current study state",
                    {"study_id": study_id, "state": row["state"], "actual_revision": revision},
                )
            lease = self._active_controller_lease(study_id)
            if lease is None:
                _fail(
                    "CONTROLLER_LEASE_REQUIRED",
                    "hypothesis writes require an active Controller Lease",
                    {"study_id": study_id, "actual_revision": revision},
                )
            if (
                lease["harness_session_id"] != harness_session_id
                or lease["goal_id"] != goal_id
            ):
                _fail(
                    "CONTROLLER_LEASE_MISMATCH",
                    "the calling Session and Goal do not own the Controller Lease",
                    {
                        "study_id": study_id,
                        "generation": int(lease["generation"]),
                        "actual_revision": revision,
                    },
                )
            if goal_phase != "active":
                _fail(
                    "CONTROLLER_GOAL_NOT_WRITABLE",
                    "hypothesis writes require an active Goal",
                    {"study_id": study_id, "goal_phase": goal_phase},
                )
            allowed = self._allowed_actions(
                study_id,
                str(row["state"]),
                revision,
                "owned",
                goal_phase,
            )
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
                "controller_lease_id": str(lease["lease_id"]),
                "controller_lease_generation": int(lease["generation"]),
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            db.execute("UPDATE studies SET revision = revision + 1 WHERE id = ?", (study_id,))
            db.execute(
                "INSERT INTO mutation_actions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    study_id,
                    action_id,
                    idempotency_key,
                    operation,
                    hypothesis_id,
                    str(lease["lease_id"]),
                    int(lease["generation"]),
                    harness_session_id,
                    goal_id,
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

    def _prepared_candidate_action(self, study_id: str) -> sqlite3.Row | None:
        """Read the one recoverable Candidate action currently blocking Study mutation."""

        return self._connection.execute(
            """
            SELECT action_id, idempotency_key, request_sha256, status, result_json,
                   prompt_artifact_ref, prompt_byte_size
            FROM candidate_actions WHERE study_id = ? AND status = 'prepared'
            """,
            (study_id,),
        ).fetchone()

    def _assert_no_prepared_candidate_action(self, study_id: str) -> None:
        """Prevent another mutation from overtaking a recoverable Candidate commit."""

        prepared = self._prepared_candidate_action(study_id)
        if prepared is not None:
            _fail(
                "ACTION_IN_PROGRESS",
                "study has a prepared Candidate action; retry that action before another mutation",
                {"study_id": study_id, "action_id": str(prepared["action_id"])},
            )
        self._assert_no_active_evaluation(study_id)

    def _candidate_budget_row(self, study_id: str) -> sqlite3.Row:
        """Read the mandatory hard Candidate counter."""

        row = self._connection.execute(
            "SELECT hard_limit, used FROM budget_counters WHERE study_id = ? AND name = 'candidates'",
            (study_id,),
        ).fetchone()
        if row is None:
            _fail(
                "BUDGET_COUNTER_NOT_FOUND",
                "study has no candidates hard-budget counter",
                {"study_id": study_id, "budget_name": "candidates"},
            )
        return row

    def _validate_candidate_action(
        self, study_id: str, request: Mapping[str, Any]
    ) -> dict[str, Any]:
        """Validate one Candidate materialization request against current Study scope."""

        hypothesis_id = request.get("hypothesis_id")
        if not isinstance(hypothesis_id, str) or not HYPOTHESIS_ID_PATTERN.fullmatch(hypothesis_id):
            _fail(
                "INVALID_HYPOTHESIS_ID",
                "hypothesis_id must match [a-z0-9._-] and start with a letter or digit",
            )
        hypothesis = self._connection.execute(
            "SELECT status FROM hypotheses WHERE study_id = ? AND hypothesis_id = ?",
            (study_id, hypothesis_id),
        ).fetchone()
        if hypothesis is None:
            _fail(
                "HYPOTHESIS_NOT_FOUND",
                "candidate materialization requires an in-study hypothesis",
                {"study_id": study_id, "hypothesis_id": hypothesis_id},
            )
        if str(hypothesis["status"]) not in MUTABLE_HYPOTHESIS_STATES:
            _fail(
                "HYPOTHESIS_NOT_MUTABLE",
                "candidate materialization requires a proposed or active hypothesis",
                {
                    "study_id": study_id,
                    "hypothesis_id": hypothesis_id,
                    "status": str(hypothesis["status"]),
                },
            )

        parent_candidate_ids = self._normalize_refs(
            request.get("parent_candidate_ids", []),
            CANDIDATE_ID_PATTERN,
            "parent_candidate_ids",
            "UNKNOWN_REFERENCE",
            MAX_PARENT_CANDIDATES,
            shape_error_code="CANDIDATE_SCHEMA_INVALID",
        )
        if parent_candidate_ids:
            placeholders = ",".join("?" for _ in parent_candidate_ids)
            rows = self._connection.execute(
                f"SELECT candidate_id, generation FROM candidates "
                f"WHERE study_id = ? AND candidate_id IN ({placeholders})",
                (study_id, *parent_candidate_ids),
            ).fetchall()
            found = {str(row["candidate_id"]): int(row["generation"]) for row in rows}
            missing = sorted(set(parent_candidate_ids) - set(found))
            if missing:
                _fail(
                    "UNKNOWN_REFERENCE",
                    "parent_candidate_ids must reference Candidates of this study",
                    {"study_id": study_id, "candidate_ids": missing},
                )
            generation = max(found.values()) + 1
        else:
            generation = 1

        candidate_prompt = request.get("candidate_prompt")
        if not isinstance(candidate_prompt, str) or len(candidate_prompt.strip()) < 10:
            _fail(
                "INVALID_CANDIDATE_PROMPT",
                "candidate_prompt must contain at least 10 characters of substance",
            )
        if any(ord(character) == 0 for character in candidate_prompt):
            _fail("INVALID_CANDIDATE_PROMPT", "candidate_prompt cannot contain NUL characters")
        prompt_bytes = _utf8_bytes(candidate_prompt, "candidate_prompt", "INVALID_CANDIDATE_PROMPT")
        if len(prompt_bytes) > MAX_CANDIDATE_PROMPT_BYTES:
            _fail(
                "CANDIDATE_PROMPT_TOO_LARGE",
                f"candidate_prompt cannot exceed {MAX_CANDIDATE_PROMPT_BYTES} UTF-8 bytes",
            )
        protected_rows = self._rows(
            "SELECT payload FROM protected_samples WHERE study_id = ?", study_id
        )
        if any(str(row["payload"]) in candidate_prompt for row in protected_rows):
            _fail(
                "FORBIDDEN_CANDIDATE_CONTENT",
                "candidate_prompt contains protected sample content",
            )

        evidence_refs = self._normalize_refs(
            request.get("evidence_refs"),
            ARTIFACT_REF_PATTERN,
            "evidence_refs",
            "FORBIDDEN_ARTIFACT_REF",
            MAX_EVIDENCE_REFS,
            shape_error_code="CANDIDATE_SCHEMA_INVALID",
        )
        if not evidence_refs:
            _fail(
                "CANDIDATE_SCHEMA_INVALID",
                "candidate materialization must cite at least one in-study evidence artifact",
            )
        self._validate_evidence_scope(study_id, evidence_refs)
        rationale = self._bounded_text(
            request.get("rationale"),
            "rationale",
            "CANDIDATE_SCHEMA_INVALID",
            MAX_RATIONALE_CHARS,
        )
        return {
            "hypothesis_id": hypothesis_id,
            "parent_candidate_ids": parent_candidate_ids,
            "candidate_prompt": candidate_prompt,
            "prompt_bytes": prompt_bytes,
            "prompt_sha256": hashlib.sha256(prompt_bytes).hexdigest(),
            "generation": generation,
            "evidence_refs": evidence_refs,
            "rationale": rationale,
        }

    def _active_evaluation_run(self, study_id: str) -> sqlite3.Row | None:
        """Read the one non-terminal evaluation that owns Study execution."""

        return self._connection.execute(
            """
            SELECT evaluation_run_id, candidate_id, evaluation_profile, status,
                   current_attempt, current_action_id, created_revision
            FROM evaluation_runs
            WHERE study_id = ? AND status IN ('prepared', 'running')
            """,
            (study_id,),
        ).fetchone()

    def _assert_no_active_evaluation(self, study_id: str) -> None:
        """Prevent another mutation from overtaking an active evaluation."""

        active = self._active_evaluation_run(study_id)
        if active is not None:
            _fail(
                "ACTION_IN_PROGRESS",
                "study has an active Candidate evaluation",
                {
                    "study_id": study_id,
                    "evaluation_run_id": str(active["evaluation_run_id"]),
                    "status": str(active["status"]),
                },
            )

    def _budget_row(self, study_id: str, name: str) -> sqlite3.Row:
        """Read one mandatory hard-budget counter."""

        row = self._connection.execute(
            "SELECT hard_limit, used FROM budget_counters WHERE study_id = ? AND name = ?",
            (study_id, name),
        ).fetchone()
        if row is None:
            _fail(
                "BUDGET_COUNTER_NOT_FOUND",
                f"study has no {name} hard-budget counter",
                {"study_id": study_id, "budget_name": name},
            )
        return row

    def _reserved_budget(self, study_id: str, name: str) -> int:
        """Return units currently reserved but not committed for one counter."""

        row = self._connection.execute(
            """
            SELECT COALESCE(SUM(amount - committed_amount), 0) AS reserved
            FROM budget_reservations
            WHERE study_id = ? AND budget_name = ? AND status = 'reserved'
            """,
            (study_id, name),
        ).fetchone()
        return int(row["reserved"])

    def _budgets_available(
        self, study_id: str, requirements: Sequence[tuple[str, int]]
    ) -> bool:
        """Return whether every required hard resource can be reserved now."""

        for name, amount in requirements:
            row = self._connection.execute(
                "SELECT hard_limit, used FROM budget_counters WHERE study_id = ? AND name = ?",
                (study_id, name),
            ).fetchone()
            if row is None:
                return False
            if int(row["used"]) + self._reserved_budget(study_id, name) + amount > int(
                row["hard_limit"]
            ):
                return False
        return True

    def _evaluation_launch_result(self, action: sqlite3.Row) -> dict[str, Any]:
        """Project one persisted evaluation attempt launch with its latest status."""

        result = json.loads(str(action["launch_result_json"]))
        result["status"] = str(action["status"])
        result["budgets"] = self._reservation_projection(
            str(action["study_id"]),
            self._evaluation_reservations(
                str(action["study_id"]), str(action["evaluation_run_id"])
            ),
        )
        if action["job_id"] is not None:
            result["job_id"] = str(action["job_id"])
        return result

    def _commit_reserved_budget(
        self,
        study_id: str,
        evaluation_run_id: str,
        budget_name: str,
        amount: int,
    ) -> None:
        """Move units from one active reservation into durable usage."""

        reservation = self._connection.execute(
            """
            SELECT amount, committed_amount FROM budget_reservations
            WHERE study_id = ? AND evaluation_run_id = ? AND budget_name = ?
              AND status = 'reserved'
            """,
            (study_id, evaluation_run_id, budget_name),
        ).fetchone()
        if reservation is None or int(reservation["amount"]) - int(
            reservation["committed_amount"]
        ) < amount:
            _fail(
                "BUDGET_RESERVATION_INVALID",
                "evaluation consumed more budget than it reserved",
                {"budget_name": budget_name},
            )
        updated = self._connection.execute(
            """
            UPDATE budget_counters SET used = used + ?
            WHERE study_id = ? AND name = ? AND used + ? <= hard_limit
            """,
            (amount, study_id, budget_name, amount),
        )
        if updated.rowcount != 1:
            _fail(
                "BUDGET_EXHAUSTED",
                "reserved evaluation budget cannot be committed",
                {"budget_name": budget_name},
            )
        self._connection.execute(
            """
            UPDATE budget_reservations
            SET committed_amount = committed_amount + ?
            WHERE study_id = ? AND evaluation_run_id = ? AND budget_name = ?
              AND status = 'reserved'
            """,
            (amount, study_id, evaluation_run_id, budget_name),
        )

    def _evaluation_reservations(
        self, study_id: str, evaluation_run_id: str
    ) -> list[sqlite3.Row]:
        """Read all hard-budget reservations for one Evaluation Run."""

        return list(
            self._connection.execute(
                """
                SELECT reservation_id, budget_name, amount, committed_amount,
                       released_amount, status
                FROM budget_reservations
                WHERE study_id = ? AND evaluation_run_id = ?
                ORDER BY budget_name
                """,
                (study_id, evaluation_run_id),
            ).fetchall()
        )

    def _reservation_projection(
        self, study_id: str, reservations: Sequence[sqlite3.Row]
    ) -> list[dict[str, Any]]:
        """Project reservation amounts and current globally available balances."""

        projected: list[dict[str, Any]] = []
        for reservation in reservations:
            name = str(reservation["budget_name"])
            budget = self._budget_row(study_id, name)
            projected.append(
                {
                    "name": name,
                    "reserved": int(reservation["amount"]),
                    "remaining": int(budget["hard_limit"])
                    - int(budget["used"])
                    - self._reserved_budget(study_id, name),
                }
            )
        return projected

    @staticmethod
    def _evaluator_identity(value: Any, name: str) -> str:
        """Validate one frozen provider or model identifier from the trusted provider."""

        if (
            not isinstance(value, str)
            or not value
            or value != value.strip()
            or len(value.encode("utf-8")) > 256
            or any(ord(character) < 32 for character in value)
        ):
            _fail("EVALUATION_SCHEMA_INVALID", f"{name} must be a non-empty bounded identity")
        return value

    def _validate_screen_request(
        self, study_id: str, request: Mapping[str, Any]
    ) -> dict[str, Any]:
        """Validate one Screen Evaluation request against current Study scope."""

        candidate_id = request.get("candidate_id")
        if not isinstance(candidate_id, str) or not CANDIDATE_ID_PATTERN.fullmatch(candidate_id):
            _fail("INVALID_CANDIDATE_ID", "candidate_id must be a Kernel-generated Candidate identity")
        candidate = self._connection.execute(
            """
            SELECT status, prompt_artifact_ref, prompt_sha256
            FROM candidates WHERE study_id = ? AND candidate_id = ?
            """,
            (study_id, candidate_id),
        ).fetchone()
        if candidate is None:
            _fail(
                "CANDIDATE_NOT_FOUND",
                "screen evaluation requires an in-study Candidate",
                {"study_id": study_id, "candidate_id": candidate_id},
            )
        profile = request.get("evaluation_profile")
        if not isinstance(profile, str) or profile not in SUPPORTED_SCREEN_PROFILES:
            _fail(
                "EVALUATION_PROFILE_INVALID",
                "evaluation_profile is not supported",
                {"evaluation_profile": str(profile or "")},
            )
        existing = self._connection.execute(
            """
            SELECT evaluation_run_id FROM evaluation_runs
            WHERE study_id = ? AND candidate_id = ?
              AND evaluation_scope = 'screen' AND evaluation_profile = 'static-v1'
            """,
            (study_id, candidate_id),
        ).fetchone()
        if existing is not None:
            _fail(
                "EVALUATION_ALREADY_EXISTS",
                "Candidate already has a deterministic static-v1 Screen Run",
                {
                    "study_id": study_id,
                    "candidate_id": candidate_id,
                    "evaluation_run_id": str(existing["evaluation_run_id"]),
                },
            )
        evidence_refs = self._normalize_refs(
            request.get("evidence_refs"),
            ARTIFACT_REF_PATTERN,
            "evidence_refs",
            "FORBIDDEN_ARTIFACT_REF",
            MAX_EVIDENCE_REFS,
            shape_error_code="EVALUATION_SCHEMA_INVALID",
        )
        if not evidence_refs:
            _fail(
                "EVALUATION_SCHEMA_INVALID",
                "screen evaluation must cite at least one in-study evidence artifact",
            )
        self._validate_evidence_scope(study_id, evidence_refs)
        rationale = self._bounded_text(
            request.get("rationale"),
            "rationale",
            "EVALUATION_SCHEMA_INVALID",
            MAX_RATIONALE_CHARS,
        )
        artifact_ref = str(candidate["prompt_artifact_ref"])
        if artifact_ref != f"artifact:sha256:{candidate['prompt_sha256']}":
            _fail("ARTIFACT_INTEGRITY_ERROR", "Candidate Prompt metadata is inconsistent")
        self.artifacts.read_text(artifact_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        return {
            "candidate_id": candidate_id,
            "evaluation_scope": "screen",
            "evaluation_profile": profile,
            "candidate_prompt_ref": None,
            "checkpoint_prompt_ref": None,
            "selection_manifest_id": None,
            "selection_manifest_sha256": None,
            "evaluator_provider": None,
            "evaluator_model": None,
            "evaluator_max_tokens": None,
            "evaluator_reasoning_effort": None,
            "sample_count": 0,
            "repeat_count": 0,
            "evidence_refs": evidence_refs,
            "rationale": rationale,
        }

    def _validate_selection_request(
        self, study_id: str, request: Mapping[str, Any]
    ) -> dict[str, Any]:
        """Validate one Selection Evaluation and freeze its trusted inputs."""

        candidate_id = request.get("candidate_id")
        if not isinstance(candidate_id, str) or not CANDIDATE_ID_PATTERN.fullmatch(candidate_id):
            _fail("INVALID_CANDIDATE_ID", "candidate_id must be a Kernel-generated Candidate identity")
        candidate = self._connection.execute(
            """
            SELECT hypothesis_id, prompt_artifact_ref, prompt_sha256
            FROM candidates WHERE study_id = ? AND candidate_id = ?
            """,
            (study_id, candidate_id),
        ).fetchone()
        if candidate is None:
            _fail(
                "CANDIDATE_NOT_FOUND",
                "selection evaluation requires an in-study Candidate",
                {"study_id": study_id, "candidate_id": candidate_id},
            )
        profile = request.get("evaluation_profile")
        if not isinstance(profile, str) or profile not in SUPPORTED_SELECTION_PROFILES:
            _fail(
                "EVALUATION_PROFILE_INVALID",
                "evaluation_profile is not supported",
                {"evaluation_profile": str(profile or "")},
            )
        passed_screen = self._connection.execute(
            """
            SELECT metrics_json FROM evaluation_runs
            WHERE study_id = ? AND candidate_id = ?
              AND evaluation_scope = 'screen' AND evaluation_profile = 'static-v1'
              AND status = 'completed'
            ORDER BY position DESC LIMIT 1
            """,
            (study_id, candidate_id),
        ).fetchone()
        if passed_screen is None or json.loads(str(passed_screen["metrics_json"])).get(
            "static_screen_pass_bps"
        ) != 10_000:
            _fail(
                "EVALUATION_PREREQUISITE_MISSING",
                "selection evaluation requires a successful static-v1 Screen for this Candidate",
                {"study_id": study_id, "candidate_id": candidate_id},
            )
        existing = self._connection.execute(
            """
            SELECT evaluation_run_id FROM evaluation_runs
            WHERE study_id = ? AND candidate_id = ?
              AND evaluation_scope = 'selection' AND evaluation_profile = 'selection-v1'
            """,
            (study_id, candidate_id),
        ).fetchone()
        if existing is not None:
            _fail(
                "EVALUATION_ALREADY_EXISTS",
                "Candidate already has a Selection Evaluation Run",
                {
                    "study_id": study_id,
                    "candidate_id": candidate_id,
                    "evaluation_run_id": str(existing["evaluation_run_id"]),
                },
            )
        evidence_refs = self._normalize_refs(
            request.get("evidence_refs"),
            ARTIFACT_REF_PATTERN,
            "evidence_refs",
            "FORBIDDEN_ARTIFACT_REF",
            MAX_EVIDENCE_REFS,
            shape_error_code="EVALUATION_SCHEMA_INVALID",
        )
        if not evidence_refs:
            _fail(
                "EVALUATION_SCHEMA_INVALID",
                "selection evaluation must cite at least one in-study evidence artifact",
            )
        self._validate_evidence_scope(study_id, evidence_refs)
        rationale = self._bounded_text(
            request.get("rationale"),
            "rationale",
            "EVALUATION_SCHEMA_INVALID",
            MAX_RATIONALE_CHARS,
        )
        evaluator_provider = self._evaluator_identity(
            request.get("evaluator_provider"), "evaluator_provider"
        )
        evaluator_model = self._evaluator_identity(
            request.get("evaluator_model"), "evaluator_model"
        )
        evaluator_max_tokens = request.get("evaluator_max_tokens")
        if (
            isinstance(evaluator_max_tokens, bool)
            or not isinstance(evaluator_max_tokens, int)
            or evaluator_max_tokens < 1
            or evaluator_max_tokens > MAX_SAFE_INTEGER
        ):
            _fail(
                "EVALUATION_SCHEMA_INVALID",
                "evaluator_max_tokens must be a positive safe integer",
            )
        raw_reasoning_effort = request.get("evaluator_reasoning_effort")
        evaluator_reasoning_effort = (
            None
            if raw_reasoning_effort is None
            else self._evaluator_identity(
                raw_reasoning_effort, "evaluator_reasoning_effort"
            )
        )
        manifest_rows = self._connection.execute(
            "SELECT * FROM selection_manifests WHERE study_id = ?",
            (study_id,),
        ).fetchall()
        if len(manifest_rows) != 1:
            _fail(
                "SELECTION_MANIFEST_INVALID",
                "study must own exactly one trusted Selection manifest",
                {"study_id": study_id},
            )
        manifest = manifest_rows[0]
        study = self._study_row(study_id)
        checkpoint_ref = str(study["prompt_artifact_ref"])
        candidate_ref = str(candidate["prompt_artifact_ref"])
        self.artifacts.read_text(checkpoint_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        self.artifacts.read_text(candidate_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        samples = self._selection_samples(study_id, str(manifest["manifest_id"]))
        hypothesis = self._connection.execute(
            """
            SELECT target_cluster_ids_json FROM hypotheses
            WHERE study_id = ? AND hypothesis_id = ?
            """,
            (study_id, candidate["hypothesis_id"]),
        ).fetchone()
        if hypothesis is None:
            _fail("HYPOTHESIS_NOT_FOUND", "Selection Candidate hypothesis does not exist")
        target_cluster_ids = set(json.loads(str(hypothesis["target_cluster_ids_json"])))
        target_count = sum(sample.cluster_id in target_cluster_ids for sample in samples)
        if target_count == 0 or target_count == len(samples):
            _fail(
                "SELECTION_MANIFEST_INVALID",
                "Selection Evaluation requires at least one target and one guard sample",
            )
        return {
            "candidate_id": candidate_id,
            "evaluation_scope": "selection",
            "evaluation_profile": profile,
            "candidate_prompt_ref": candidate_ref,
            "checkpoint_prompt_ref": checkpoint_ref,
            "selection_manifest_id": str(manifest["manifest_id"]),
            "selection_manifest_ref": str(manifest["manifest_ref"]),
            "selection_manifest_sha256": str(manifest["manifest_sha256"]),
            "candidate_prompt_sha256": str(candidate["prompt_sha256"]),
            "evaluator_provider": evaluator_provider,
            "evaluator_model": evaluator_model,
            "evaluator_max_tokens": evaluator_max_tokens,
            "evaluator_reasoning_effort": evaluator_reasoning_effort,
            "sample_count": int(manifest["sample_count"]),
            "repeat_count": int(manifest["repeat_count"]),
            "evidence_refs": evidence_refs,
            "rationale": rationale,
        }

    @staticmethod
    def _evaluation_budget_requirements(validated: Mapping[str, Any]) -> list[tuple[str, int]]:
        """Return the exact hard resources reserved before Evaluation dispatch."""

        if validated["evaluation_scope"] == "screen":
            return [("episodes", 1)]
        repeat_count = int(validated["repeat_count"])
        sample_count = int(validated["sample_count"])
        return [
            ("episodes", 1),
            ("model_calls", 2 * repeat_count),
            ("selection_samples", 2 * sample_count * repeat_count),
        ]

    def _prepare_evaluation(self, request: Mapping[str, Any], *, selection: bool) -> dict[str, Any]:
        """Atomically freeze one Evaluation Run and reserve all required hard budgets."""

        allowed_fields = (
            SELECTION_EXPERIMENT_REQUEST_FIELDS if selection else SCREEN_EXPERIMENT_REQUEST_FIELDS
        )
        unknown_fields = sorted(set(request) - allowed_fields)
        if unknown_fields:
            _fail(
                "EVALUATION_SCHEMA_INVALID",
                "evaluation request has unknown fields",
                {"fields": unknown_fields},
            )
        study_id = str(request.get("study_id") or "")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        expected_revision = request.get("expected_revision")
        if (
            isinstance(expected_revision, bool)
            or not isinstance(expected_revision, int)
            or expected_revision < 1
            or expected_revision >= MAX_SAFE_INTEGER
        ):
            _fail("INVALID_REVISION", "expected_revision must permit one safe revision increment")
        idempotency_key = str(request.get("idempotency_key") or "")
        if not IDEMPOTENCY_KEY_PATTERN.fullmatch(idempotency_key):
            _fail(
                "INVALID_IDEMPOTENCY_KEY",
                "idempotency_key has an invalid format; use 1-128 characters from [A-Za-z0-9._-]",
            )
        harness_session_id, goal_id, goal_phase = self._controller_context(
            request, "EVALUATION_SCHEMA_INVALID"
        )
        request_json = json.dumps(
            dict(request), ensure_ascii=False, sort_keys=True, separators=(",", ":")
        )
        request_sha256 = hashlib.sha256(
            _utf8_bytes(request_json, "evaluation request", "EVALUATION_SCHEMA_INVALID")
        ).hexdigest()
        action_id = "evaluation-action-" + hashlib.sha256(
            (study_id + chr(0) + idempotency_key).encode()
        ).hexdigest()
        evaluation_run_id = "evaluation-run-" + hashlib.sha256(
            (study_id + chr(0) + action_id).encode()
        ).hexdigest()

        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            replay = db.execute(
                "SELECT * FROM evaluation_actions WHERE study_id = ? AND idempotency_key = ?",
                (study_id, idempotency_key),
            ).fetchone()
            row = self._study_row(study_id)
            revision = int(row["revision"])
            if replay is not None:
                if str(replay["request_sha256"]) != request_sha256:
                    _fail(
                        "IDEMPOTENCY_CONFLICT",
                        "idempotency_key was already used for a different evaluation request",
                        {
                            "study_id": study_id,
                            "idempotency_key": idempotency_key,
                            "actual_revision": revision,
                        },
                    )
                result = self._evaluation_launch_result(replay)
                db.commit()
                return result
            self._assert_no_prepared_candidate_action(study_id)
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
            if str(row["state"]) not in CANDIDATE_WRITE_STATES:
                _fail(
                    "ACTION_NOT_ALLOWED",
                    "Evaluation is not executable in the current Study state",
                    {"study_id": study_id, "state": str(row["state"])},
                )
            lease = self._active_controller_lease(study_id)
            if lease is None:
                _fail(
                    "CONTROLLER_LEASE_REQUIRED",
                    "Evaluation requires an active Controller Lease",
                    {"study_id": study_id, "actual_revision": revision},
                )
            if (
                str(lease["harness_session_id"]) != harness_session_id
                or str(lease["goal_id"]) != goal_id
            ):
                _fail(
                    "CONTROLLER_LEASE_MISMATCH",
                    "the calling Session and Goal do not own the Controller Lease",
                    {
                        "study_id": study_id,
                        "generation": int(lease["generation"]),
                        "actual_revision": revision,
                    },
                )
            if goal_phase != "active":
                _fail(
                    "CONTROLLER_GOAL_NOT_WRITABLE",
                    "Evaluation requires an active Goal",
                    {"study_id": study_id, "goal_phase": goal_phase},
                )
            validated = (
                self._validate_selection_request(study_id, request)
                if selection
                else self._validate_screen_request(study_id, request)
            )
            requirements = self._evaluation_budget_requirements(validated)
            budget_rows: dict[str, sqlite3.Row] = {}
            reserved_before: dict[str, int] = {}
            for name, amount in requirements:
                budget = self._budget_row(study_id, name)
                reserved = self._reserved_budget(study_id, name)
                if int(budget["used"]) + reserved + amount > int(budget["hard_limit"]):
                    _fail(
                        "BUDGET_EXHAUSTED",
                        f"{name} hard budget cannot reserve the required amount",
                        {"study_id": study_id, "budget_name": name},
                    )
                budget_rows[name] = budget
                reserved_before[name] = reserved
            position = int(
                db.execute(
                    "SELECT COALESCE(MAX(position), -1) + 1 FROM evaluation_runs WHERE study_id = ?",
                    (study_id,),
                ).fetchone()[0]
            )
            launch: dict[str, Any] = {
                "schema_version": 1,
                "action_id": action_id,
                "study_id": study_id,
                "operation": str(request["operation"]),
                "evaluation_run_id": evaluation_run_id,
                "candidate_id": validated["candidate_id"],
                "evaluation_scope": validated["evaluation_scope"],
                "evaluation_profile": validated["evaluation_profile"],
                "status": "prepared",
                "attempt": 1,
                "budgets": [
                    {
                        "name": name,
                        "reserved": amount,
                        "remaining": int(budget_rows[name]["hard_limit"])
                        - int(budget_rows[name]["used"])
                        - reserved_before[name]
                        - amount,
                    }
                    for name, amount in requirements
                ],
                "controller_lease_id": str(lease["lease_id"]),
                "controller_lease_generation": int(lease["generation"]),
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            if selection:
                launch["selection"] = {
                    "checkpoint_artifact_ref": validated["checkpoint_prompt_ref"],
                    "checkpoint_sha256": str(row["prompt_sha256"]),
                    "candidate_artifact_ref": validated["candidate_prompt_ref"],
                    "candidate_sha256": validated["candidate_prompt_sha256"],
                    "manifest_artifact_ref": validated["selection_manifest_ref"],
                    "manifest_sha256": validated["selection_manifest_sha256"],
                    "sample_count": validated["sample_count"],
                    "repeat_count": validated["repeat_count"],
                    "evaluator_provider": validated["evaluator_provider"],
                    "evaluator_model": validated["evaluator_model"],
                    "evaluator_max_tokens": validated["evaluator_max_tokens"],
                    **(
                        {}
                        if validated["evaluator_reasoning_effort"] is None
                        else {
                            "evaluator_reasoning_effort": validated[
                                "evaluator_reasoning_effort"
                            ]
                        }
                    ),
                }
            db.execute(
                """
                INSERT INTO evaluation_runs
                  (study_id, position, evaluation_run_id, candidate_id, evaluation_scope,
                   evaluation_profile, checkpoint_prompt_ref, candidate_prompt_ref,
                   selection_manifest_id, selection_manifest_sha256, evaluator_provider,
                   evaluator_model, evaluator_max_tokens, evaluator_reasoning_effort,
                   status, current_attempt,
                   current_action_id, metrics_json,
                   evidence_ref, reason_code, created_revision, settled_revision)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'prepared', 1, ?, NULL, NULL,
                        NULL, ?, NULL)
                """,
                (
                    study_id,
                    position,
                    evaluation_run_id,
                    validated["candidate_id"],
                    validated["evaluation_scope"],
                    validated["evaluation_profile"],
                    validated["checkpoint_prompt_ref"],
                    validated["candidate_prompt_ref"],
                    validated["selection_manifest_id"],
                    validated["selection_manifest_sha256"],
                    validated["evaluator_provider"],
                    validated["evaluator_model"],
                    validated["evaluator_max_tokens"],
                    validated["evaluator_reasoning_effort"],
                    action_id,
                    revision + 1,
                ),
            )
            db.execute(
                """
                INSERT INTO evaluation_actions
                  (study_id, action_id, idempotency_key, operation, evaluation_run_id,
                   candidate_id, evaluation_profile, attempt, controller_lease_id,
                   controller_generation, harness_session_id, goal_id, expected_revision,
                   committed_revision, request_sha256, request_json, status, job_id,
                   launch_result_json, settlement_result_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?,
                        'prepared', NULL, ?, NULL)
                """,
                (
                    study_id,
                    action_id,
                    idempotency_key,
                    request["operation"],
                    evaluation_run_id,
                    validated["candidate_id"],
                    validated["evaluation_profile"],
                    str(lease["lease_id"]),
                    int(lease["generation"]),
                    harness_session_id,
                    goal_id,
                    revision,
                    revision + 1,
                    request_sha256,
                    request_json,
                    json.dumps(launch, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                ),
            )
            for name, amount in requirements:
                reservation_id = "budget-reservation-" + hashlib.sha256(
                    (study_id + chr(0) + evaluation_run_id + chr(0) + name).encode()
                ).hexdigest()
                db.execute(
                    """
                    INSERT INTO budget_reservations
                      (study_id, reservation_id, evaluation_run_id, budget_name, amount,
                       committed_amount, released_amount, status, created_revision,
                       settled_revision)
                    VALUES (?, ?, ?, ?, ?, 0, 0, 'reserved', ?, NULL)
                    """,
                    (study_id, reservation_id, evaluation_run_id, name, amount, revision + 1),
                )
            db.execute(
                "UPDATE studies SET state = 'job_running', revision = revision + 1 WHERE id = ?",
                (study_id,),
            )
            db.commit()
            return launch
        except Exception:
            db.rollback()
            raise

    def _prepare_screen_evaluation(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Prepare one static Screen Evaluation."""

        return self._prepare_evaluation(request, selection=False)

    def _prepare_selection_evaluation(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Prepare one model-backed Selection Evaluation."""

        return self._prepare_evaluation(request, selection=True)

    def bind_evaluation_job(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Bind one process-local Harness Job id to a prepared durable attempt."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "evaluation bind request must be an object")
        unknown_fields = sorted(set(request) - EVALUATION_BIND_REQUEST_FIELDS)
        if unknown_fields:
            _fail("EVALUATION_SCHEMA_INVALID", "evaluation bind request has unknown fields", {"fields": unknown_fields})
        study_id = str(request.get("study_id") or "")
        evaluation_run_id = str(request.get("evaluation_run_id") or "")
        attempt = request.get("attempt")
        job_id = str(request.get("job_id") or "")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        if not EVALUATION_RUN_ID_PATTERN.fullmatch(evaluation_run_id):
            _fail("INVALID_EVALUATION_RUN_ID", "evaluation_run_id has an invalid format")
        if isinstance(attempt, bool) or not isinstance(attempt, int) or attempt < 1 or attempt > MAX_SAFE_INTEGER:
            _fail("EVALUATION_SCHEMA_INVALID", "attempt must be a positive safe integer")
        if not HARNESS_JOB_ID_PATTERN.fullmatch(job_id):
            _fail("EVALUATION_SCHEMA_INVALID", "job_id is not a Prompt Optimization evaluation Job identity")
        harness_session_id, goal_id, _goal_phase = self._controller_context(
            request, "EVALUATION_SCHEMA_INVALID"
        )
        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            run = db.execute(
                "SELECT * FROM evaluation_runs WHERE study_id = ? AND evaluation_run_id = ?",
                (study_id, evaluation_run_id),
            ).fetchone()
            if run is None:
                _fail("EVALUATION_NOT_FOUND", "evaluation run does not exist", {"study_id": study_id, "evaluation_run_id": evaluation_run_id})
            action = db.execute(
                "SELECT * FROM evaluation_actions WHERE study_id = ? AND action_id = ?",
                (study_id, run["current_action_id"]),
            ).fetchone()
            if action is None or int(action["attempt"]) != attempt:
                _fail("EVALUATION_ATTEMPT_STALE", "evaluation attempt is no longer current")
            if str(action["harness_session_id"]) != harness_session_id or str(action["goal_id"]) != goal_id:
                _fail("CONTROLLER_LEASE_MISMATCH", "evaluation attempt belongs to a different Session or Goal")
            lease = self._active_controller_lease(study_id)
            if lease is None or str(lease["lease_id"]) != str(action["controller_lease_id"]):
                _fail("CONTROLLER_LEASE_MISMATCH", "evaluation attempt lost its Controller Lease")
            status = str(action["status"])
            if status == "running":
                if str(action["job_id"]) != job_id:
                    _fail("EVALUATION_ATTEMPT_CONFLICT", "evaluation attempt is bound to a different Harness Job")
                result = self._evaluation_launch_result(action)
                db.commit()
                return result
            if status != "prepared":
                _fail("EVALUATION_ATTEMPT_STALE", "evaluation attempt can no longer be bound")
            launch = json.loads(str(action["launch_result_json"]))
            launch["status"] = "running"
            launch["job_id"] = job_id
            encoded = json.dumps(launch, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            db.execute(
                "UPDATE evaluation_actions SET status = 'running', job_id = ?, launch_result_json = ? WHERE study_id = ? AND action_id = ?",
                (job_id, encoded, study_id, action["action_id"]),
            )
            db.execute(
                "UPDATE evaluation_runs SET status = 'running' WHERE study_id = ? AND evaluation_run_id = ?",
                (study_id, evaluation_run_id),
            )
            db.commit()
            return launch
        except Exception:
            db.rollback()
            raise

    def abandon_evaluation(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Fail one prepared attempt and release all reservations before Job publication."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "evaluation abandon request must be an object")
        unknown_fields = sorted(set(request) - EVALUATION_ABANDON_REQUEST_FIELDS)
        if unknown_fields:
            _fail(
                "EVALUATION_RESULT_INVALID",
                "evaluation abandon request has unknown fields",
                {"fields": unknown_fields},
            )
        study_id = str(request.get("study_id") or "")
        evaluation_run_id = str(request.get("evaluation_run_id") or "")
        action_id = str(request.get("action_id") or "")
        attempt = request.get("attempt")
        reason_code = str(request.get("reason_code") or "")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        if not EVALUATION_RUN_ID_PATTERN.fullmatch(evaluation_run_id):
            _fail("INVALID_EVALUATION_RUN_ID", "evaluation_run_id has an invalid format")
        if not EVALUATION_ACTION_ID_PATTERN.fullmatch(action_id):
            _fail("EVALUATION_RESULT_INVALID", "action_id is not an Evaluation action identity")
        if (
            isinstance(attempt, bool)
            or not isinstance(attempt, int)
            or attempt < 1
            or attempt > MAX_SAFE_INTEGER
        ):
            _fail("EVALUATION_RESULT_INVALID", "attempt must be a positive safe integer")
        if re.fullmatch(r"[A-Z][A-Z0-9_]{0,63}", reason_code) is None:
            _fail("EVALUATION_RESULT_INVALID", "evaluation abandon requires a stable reason_code")

        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            run = db.execute(
                "SELECT * FROM evaluation_runs WHERE study_id = ? AND evaluation_run_id = ?",
                (study_id, evaluation_run_id),
            ).fetchone()
            if run is None:
                _fail(
                    "EVALUATION_NOT_FOUND",
                    "evaluation run does not exist",
                    {"study_id": study_id, "evaluation_run_id": evaluation_run_id},
                )
            action = db.execute(
                "SELECT * FROM evaluation_actions WHERE study_id = ? AND action_id = ?",
                (study_id, action_id),
            ).fetchone()
            if (
                action is None
                or str(run["current_action_id"]) != action_id
                or str(action["evaluation_run_id"]) != evaluation_run_id
                or int(action["attempt"]) != attempt
            ):
                _fail("EVALUATION_ATTEMPT_STALE", "evaluation abandon does not match the current attempt")
            if str(action["status"]) == "failed" and action["job_id"] is None:
                stored = action["settlement_result_json"]
                if stored is None:
                    _fail("INTERNAL", "abandoned evaluation action has no settlement result")
                db.commit()
                return json.loads(str(stored))
            if str(action["status"]) != "prepared":
                _fail("EVALUATION_ATTEMPT_STALE", "only a prepared evaluation attempt can be abandoned")
            row = self._study_row(study_id)
            revision = int(row["revision"])
            if str(row["state"]) != "job_running" or revision >= MAX_SAFE_INTEGER:
                _fail("INVALID_STATE", "Study cannot abandon the prepared evaluation")
            reservations = self._evaluation_reservations(study_id, evaluation_run_id)
            if not reservations or any(str(item["status"]) != "reserved" for item in reservations):
                _fail("BUDGET_RESERVATION_INVALID", "evaluation has invalid budget reservations")
            budgets = self._settle_evaluation_reservations(
                study_id,
                evaluation_run_id,
                reservations,
                completed=False,
                settled_revision=revision + 1,
            )
            settlement_id = "evaluation-settlement-" + hashlib.sha256(
                (evaluation_run_id + chr(0) + str(attempt)).encode()
            ).hexdigest()
            result = {
                "schema_version": 1,
                "settlement_id": settlement_id,
                "study_id": study_id,
                "evaluation_run_id": evaluation_run_id,
                "candidate_id": str(run["candidate_id"]),
                "evaluation_scope": str(run["evaluation_scope"]),
                "evaluation_profile": str(run["evaluation_profile"]),
                "status": "failed",
                "attempt": attempt,
                "reason_code": reason_code,
                "budgets": budgets,
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            encoded_result = json.dumps(
                result, ensure_ascii=False, sort_keys=True, separators=(",", ":")
            )
            db.execute(
                """
                UPDATE evaluation_actions
                SET status = 'failed', settlement_result_json = ?
                WHERE study_id = ? AND action_id = ? AND status = 'prepared'
                """,
                (encoded_result, study_id, action_id),
            )
            db.execute(
                """
                UPDATE evaluation_runs
                SET status = 'failed', reason_code = ?, settled_revision = ?
                WHERE study_id = ? AND evaluation_run_id = ?
                """,
                (reason_code, revision + 1, study_id, evaluation_run_id),
            )
            db.execute(
                "UPDATE studies SET state = 'exploring', revision = revision + 1 WHERE id = ?",
                (study_id,),
            )
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise

    def _settle_evaluation_reservations(
        self,
        study_id: str,
        evaluation_run_id: str,
        reservations: Sequence[sqlite3.Row],
        *,
        completed: bool,
        settled_revision: int,
    ) -> list[dict[str, Any]]:
        """Commit successful remainder or release unused terminal reservation units."""

        for reservation in reservations:
            name = str(reservation["budget_name"])
            amount = int(reservation["amount"])
            committed = int(reservation["committed_amount"])
            if completed:
                self._commit_reserved_budget(
                    study_id,
                    evaluation_run_id,
                    name,
                    amount - committed,
                )
                committed = amount
                released = 0
                status = "committed"
            else:
                released = amount - committed
                status = "released" if committed == 0 else "partially_committed"
            self._connection.execute(
                """
                UPDATE budget_reservations
                SET committed_amount = ?, released_amount = ?, status = ?, settled_revision = ?
                WHERE study_id = ? AND evaluation_run_id = ? AND budget_name = ?
                  AND status = 'reserved'
                """,
                (
                    committed,
                    released,
                    status,
                    settled_revision,
                    study_id,
                    evaluation_run_id,
                    name,
                ),
            )

        budgets: list[dict[str, Any]] = []
        for reservation in reservations:
            name = str(reservation["budget_name"])
            settled = self._connection.execute(
                """
                SELECT committed_amount, released_amount FROM budget_reservations
                WHERE study_id = ? AND evaluation_run_id = ? AND budget_name = ?
                """,
                (study_id, evaluation_run_id, name),
            ).fetchone()
            if settled is None:
                _fail("INTERNAL", "evaluation reservation disappeared during settlement")
            budget = self._budget_row(study_id, name)
            budgets.append(
                {
                    "name": name,
                    "committed": int(settled["committed_amount"]),
                    "released": int(settled["released_amount"]),
                    "remaining": int(budget["hard_limit"])
                    - int(budget["used"])
                    - self._reserved_budget(study_id, name),
                }
            )
        return budgets

    def settle_evaluation(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Derive and commit one terminal Evaluation fact exactly once."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "evaluation settlement request must be an object")
        unknown_fields = sorted(set(request) - EVALUATION_SETTLE_REQUEST_FIELDS)
        if unknown_fields:
            _fail(
                "EVALUATION_RESULT_INVALID",
                "evaluation settlement has unknown fields",
                {"fields": unknown_fields},
            )
        study_id = str(request.get("study_id") or "")
        evaluation_run_id = str(request.get("evaluation_run_id") or "")
        attempt = request.get("attempt")
        job_id = str(request.get("job_id") or "")
        outcome = str(request.get("outcome") or "")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        if not EVALUATION_RUN_ID_PATTERN.fullmatch(evaluation_run_id):
            _fail("INVALID_EVALUATION_RUN_ID", "evaluation_run_id has an invalid format")
        if (
            isinstance(attempt, bool)
            or not isinstance(attempt, int)
            or attempt < 1
            or attempt > MAX_SAFE_INTEGER
        ):
            _fail("EVALUATION_RESULT_INVALID", "attempt must be a positive safe integer")
        if not HARNESS_JOB_ID_PATTERN.fullmatch(job_id):
            _fail(
                "EVALUATION_RESULT_INVALID",
                "job_id is not a Prompt Optimization evaluation Job identity",
            )
        if outcome not in EVALUATION_OUTCOMES:
            _fail("EVALUATION_RESULT_INVALID", "outcome must be completed, killed, or failed")
        reason_code: str | None = None
        if outcome == "completed":
            if request.get("reason_code") is not None:
                _fail(
                    "EVALUATION_RESULT_INVALID",
                    "completed evaluation cannot carry a reason_code",
                )
        else:
            reason_code = str(request.get("reason_code") or "")
            if re.fullmatch(r"[A-Z][A-Z0-9_]{0,63}", reason_code) is None:
                _fail("EVALUATION_RESULT_INVALID", "terminal failure requires a stable reason_code")

        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            run = db.execute(
                "SELECT * FROM evaluation_runs WHERE study_id = ? AND evaluation_run_id = ?",
                (study_id, evaluation_run_id),
            ).fetchone()
            if run is None:
                _fail(
                    "EVALUATION_NOT_FOUND",
                    "evaluation run does not exist",
                    {"study_id": study_id, "evaluation_run_id": evaluation_run_id},
                )
            action = db.execute(
                "SELECT * FROM evaluation_actions WHERE study_id = ? AND action_id = ?",
                (study_id, run["current_action_id"]),
            ).fetchone()
            if (
                action is None
                or int(action["attempt"]) != attempt
                or str(action["job_id"] or "") != job_id
            ):
                _fail(
                    "EVALUATION_ATTEMPT_STALE",
                    "evaluation settlement does not match the current attempt",
                )
            if str(action["status"]) in EVALUATION_OUTCOMES:
                stored = action["settlement_result_json"]
                if stored is None:
                    _fail("INTERNAL", "terminal evaluation action has no settlement result")
                db.commit()
                return json.loads(str(stored))
            if str(action["status"]) != "running":
                _fail("EVALUATION_ATTEMPT_STALE", "only a running evaluation attempt can settle")
            row = self._study_row(study_id)
            revision = int(row["revision"])
            if str(row["state"]) != "job_running" or revision >= MAX_SAFE_INTEGER:
                _fail("INVALID_STATE", "Study cannot settle the active evaluation")
            reservations = self._evaluation_reservations(study_id, evaluation_run_id)
            if not reservations or any(str(item["status"]) != "reserved" for item in reservations):
                _fail("BUDGET_RESERVATION_INVALID", "evaluation has invalid budget reservations")

            completed_metrics: dict[str, int] | None = None
            evidence_ref: str | None = None
            evidence_sha256: str | None = None
            evidence_byte_size: int | None = None
            if outcome == "completed":
                if str(run["evaluation_scope"]) == "screen":
                    canonical = self.run_screen_evaluation(study_id, evaluation_run_id)
                else:
                    canonical = self.score_selection_evaluation(
                        {
                            "study_id": study_id,
                            "evaluation_run_id": evaluation_run_id,
                            "attempt": attempt,
                            "job_id": job_id,
                        }
                    )
                completed_metrics = dict(canonical["metrics"])
                evidence_ref = str(canonical["evidence_artifact_ref"])
                evidence_sha256 = str(canonical["evidence_sha256"])
                evidence_byte_size = int(canonical["evidence_byte_size"])
                self.artifacts.verify(
                    evidence_ref,
                    byte_size=evidence_byte_size,
                    max_bytes=max(
                        MAX_EVALUATION_EVIDENCE_BYTES,
                        MAX_SELECTION_EVIDENCE_BYTES,
                    ),
                )

            budgets = self._settle_evaluation_reservations(
                study_id,
                evaluation_run_id,
                reservations,
                completed=outcome == "completed",
                settled_revision=revision + 1,
            )
            if outcome == "completed":
                db.execute(
                    """
                    INSERT INTO artifact_objects
                      (ref, sha256, kind, media_type, byte_size, created_action_id)
                    VALUES (?, ?, 'evaluation_evidence', 'application/json; charset=utf-8', ?, ?)
                    ON CONFLICT(ref) DO NOTHING
                    """,
                    (evidence_ref, evidence_sha256, evidence_byte_size, action["action_id"]),
                )
                stored_artifact = db.execute(
                    "SELECT sha256, kind, byte_size FROM artifact_objects WHERE ref = ?",
                    (evidence_ref,),
                ).fetchone()
                if stored_artifact is None or (
                    str(stored_artifact["sha256"]) != evidence_sha256
                    or str(stored_artifact["kind"]) != "evaluation_evidence"
                    or int(stored_artifact["byte_size"]) != evidence_byte_size
                ):
                    _fail(
                        "ARTIFACT_INTEGRITY_ERROR",
                        "evaluation evidence metadata conflicts with its content identity",
                    )
                if db.execute(
                    "SELECT 1 FROM artifact_refs WHERE study_id = ? AND ref = ?",
                    (study_id, evidence_ref),
                ).fetchone() is None:
                    next_position = int(
                        db.execute(
                            "SELECT COALESCE(MAX(position), -1) + 1 FROM artifact_refs WHERE study_id = ?",
                            (study_id,),
                        ).fetchone()[0]
                    )
                    db.execute(
                        "INSERT INTO artifact_refs VALUES (?, ?, ?)",
                        (study_id, next_position, evidence_ref),
                    )
            settlement_id = "evaluation-settlement-" + hashlib.sha256(
                (evaluation_run_id + chr(0) + str(attempt)).encode()
            ).hexdigest()
            result: dict[str, Any] = {
                "schema_version": 1,
                "settlement_id": settlement_id,
                "study_id": study_id,
                "evaluation_run_id": evaluation_run_id,
                "candidate_id": str(run["candidate_id"]),
                "evaluation_scope": str(run["evaluation_scope"]),
                "evaluation_profile": str(run["evaluation_profile"]),
                "status": outcome,
                "attempt": attempt,
                "budgets": budgets,
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            if outcome == "completed":
                result["metrics"] = completed_metrics
                result["evidence_ref"] = evidence_ref
            else:
                result["reason_code"] = reason_code
            encoded_result = json.dumps(
                result,
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            )
            db.execute(
                """
                UPDATE evaluation_actions SET status = ?, settlement_result_json = ?
                WHERE study_id = ? AND action_id = ? AND status = 'running'
                """,
                (outcome, encoded_result, study_id, action["action_id"]),
            )
            db.execute(
                """
                UPDATE evaluation_runs
                SET status = ?, metrics_json = ?, evidence_ref = ?, reason_code = ?, settled_revision = ?
                WHERE study_id = ? AND evaluation_run_id = ?
                """,
                (
                    outcome,
                    None
                    if completed_metrics is None
                    else json.dumps(completed_metrics, sort_keys=True, separators=(",", ":")),
                    evidence_ref,
                    reason_code,
                    revision + 1,
                    study_id,
                    evaluation_run_id,
                ),
            )
            db.execute(
                "UPDATE studies SET state = 'exploring', revision = revision + 1 WHERE id = ?",
                (study_id,),
            )
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise

    def recover_evaluation(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Create one retry attempt for a durable non-terminal evaluation run."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "evaluation recovery request must be an object")
        unknown_fields = sorted(set(request) - EVALUATION_RECOVER_REQUEST_FIELDS)
        if unknown_fields:
            _fail("EVALUATION_SCHEMA_INVALID", "evaluation recovery request has unknown fields", {"fields": unknown_fields})
        study_id = str(request.get("study_id") or "")
        evaluation_run_id = str(request.get("evaluation_run_id") or "")
        expected_revision = request.get("expected_revision")
        idempotency_key = str(request.get("idempotency_key") or "")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        if not EVALUATION_RUN_ID_PATTERN.fullmatch(evaluation_run_id):
            _fail("INVALID_EVALUATION_RUN_ID", "evaluation_run_id has an invalid format")
        if isinstance(expected_revision, bool) or not isinstance(expected_revision, int) or expected_revision < 1 or expected_revision >= MAX_SAFE_INTEGER:
            _fail("INVALID_REVISION", "expected_revision must permit one safe revision increment")
        if not IDEMPOTENCY_KEY_PATTERN.fullmatch(idempotency_key):
            _fail("INVALID_IDEMPOTENCY_KEY", "idempotency_key has an invalid format; use 1-128 characters from [A-Za-z0-9._-]")
        rationale = self._bounded_text(request.get("rationale"), "rationale", "EVALUATION_SCHEMA_INVALID", MAX_RATIONALE_CHARS)
        harness_session_id, goal_id, goal_phase = self._controller_context(request, "EVALUATION_SCHEMA_INVALID")
        request_json = json.dumps(dict(request), ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        request_sha256 = hashlib.sha256(_utf8_bytes(request_json, "evaluation recovery request", "EVALUATION_SCHEMA_INVALID")).hexdigest()
        action_id = "evaluation-recovery-" + hashlib.sha256((study_id + chr(0) + idempotency_key).encode()).hexdigest()
        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            replay = db.execute(
                "SELECT * FROM evaluation_actions WHERE study_id = ? AND idempotency_key = ?",
                (study_id, idempotency_key),
            ).fetchone()
            row = self._study_row(study_id)
            revision = int(row["revision"])
            if replay is not None:
                if str(replay["request_sha256"]) != request_sha256:
                    _fail("IDEMPOTENCY_CONFLICT", "idempotency_key was already used for a different recovery request")
                result = self._evaluation_launch_result(replay)
                db.commit()
                return result
            if revision != expected_revision:
                _fail("STUDY_REVISION_MISMATCH", "study revision does not match expected_revision", {"study_id": study_id, "expected_revision": expected_revision, "actual_revision": revision})
            run = db.execute(
                "SELECT * FROM evaluation_runs WHERE study_id = ? AND evaluation_run_id = ?",
                (study_id, evaluation_run_id),
            ).fetchone()
            if run is None:
                _fail("EVALUATION_NOT_FOUND", "evaluation run does not exist", {"study_id": study_id, "evaluation_run_id": evaluation_run_id})
            if str(run["status"]) not in EVALUATION_ACTIVE_STATUSES:
                _fail("EVALUATION_NOT_RECOVERABLE", "only a non-terminal evaluation can be recovered")
            lease = self._active_controller_lease(study_id)
            if lease is None or str(lease["harness_session_id"]) != harness_session_id or str(lease["goal_id"]) != goal_id:
                _fail("CONTROLLER_LEASE_MISMATCH", "the calling Session and Goal do not own the Controller Lease")
            if goal_phase != "active":
                _fail("CONTROLLER_GOAL_NOT_WRITABLE", "evaluation recovery requires an active Goal")
            current_action = db.execute(
                "SELECT * FROM evaluation_actions WHERE study_id = ? AND action_id = ?",
                (study_id, run["current_action_id"]),
            ).fetchone()
            if current_action is None:
                _fail("INTERNAL", "evaluation run has no current attempt")
            next_attempt = int(run["current_attempt"]) + 1
            reservations = self._evaluation_reservations(study_id, evaluation_run_id)
            if not reservations or any(str(item["status"]) != "reserved" for item in reservations):
                _fail("BUDGET_RESERVATION_INVALID", "recoverable Evaluation has invalid reservations")
            launch: dict[str, Any] = {
                "schema_version": 1,
                "action_id": action_id,
                "study_id": study_id,
                "operation": "recover",
                "evaluation_run_id": evaluation_run_id,
                "candidate_id": str(run["candidate_id"]),
                "evaluation_scope": str(run["evaluation_scope"]),
                "evaluation_profile": str(run["evaluation_profile"]),
                "status": "prepared",
                "attempt": next_attempt,
                "budgets": self._reservation_projection(study_id, reservations),
                "controller_lease_id": str(lease["lease_id"]),
                "controller_lease_generation": int(lease["generation"]),
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            if str(run["evaluation_scope"]) == "selection":
                manifest = db.execute(
                    """
                    SELECT sample_count, repeat_count FROM selection_manifests
                    WHERE study_id = ? AND manifest_id = ?
                    """,
                    (study_id, run["selection_manifest_id"]),
                ).fetchone()
                if manifest is None:
                    _fail("SELECTION_MANIFEST_INVALID", "Selection manifest disappeared before recovery")
                launch["selection"] = {
                    "checkpoint_artifact_ref": str(run["checkpoint_prompt_ref"]),
                    "checkpoint_sha256": ArtifactStore.digest_from_ref(str(run["checkpoint_prompt_ref"])),
                    "candidate_artifact_ref": str(run["candidate_prompt_ref"]),
                    "candidate_sha256": ArtifactStore.digest_from_ref(str(run["candidate_prompt_ref"])),
                    "manifest_artifact_ref": f"artifact:sha256:{run['selection_manifest_sha256']}",
                    "manifest_sha256": str(run["selection_manifest_sha256"]),
                    "sample_count": int(manifest["sample_count"]),
                    "repeat_count": int(manifest["repeat_count"]),
                    "evaluator_provider": str(run["evaluator_provider"]),
                    "evaluator_model": str(run["evaluator_model"]),
                    "evaluator_max_tokens": int(run["evaluator_max_tokens"]),
                    **(
                        {}
                        if run["evaluator_reasoning_effort"] is None
                        else {
                            "evaluator_reasoning_effort": str(
                                run["evaluator_reasoning_effort"]
                            )
                        }
                    ),
                }
            db.execute(
                "UPDATE evaluation_actions SET status = 'lost' WHERE study_id = ? AND action_id = ? AND status IN ('prepared', 'running')",
                (study_id, current_action["action_id"]),
            )
            db.execute(
                """
                INSERT INTO evaluation_actions
                  (study_id, action_id, idempotency_key, operation, evaluation_run_id,
                   candidate_id, evaluation_profile, attempt, controller_lease_id,
                   controller_generation, harness_session_id, goal_id, expected_revision,
                   committed_revision, request_sha256, request_json, status, job_id,
                   launch_result_json, settlement_result_json)
                VALUES (?, ?, ?, 'recover', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                        'prepared', NULL, ?, NULL)
                """,
                (
                    study_id,
                    action_id,
                    idempotency_key,
                    evaluation_run_id,
                    run["candidate_id"],
                    run["evaluation_profile"],
                    next_attempt,
                    lease["lease_id"],
                    int(lease["generation"]),
                    harness_session_id,
                    goal_id,
                    revision,
                    revision + 1,
                    request_sha256,
                    request_json,
                    json.dumps(launch, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                ),
            )
            db.execute(
                """
                UPDATE evaluation_runs
                SET status = 'prepared', current_attempt = ?, current_action_id = ?
                WHERE study_id = ? AND evaluation_run_id = ?
                """,
                (next_attempt, action_id, study_id, evaluation_run_id),
            )
            db.execute("UPDATE studies SET revision = revision + 1 WHERE id = ?", (study_id,))
            db.commit()
            _ = rationale
            return launch
        except Exception:
            db.rollback()
            raise

    def _bound_evaluation_attempt(
        self,
        request: Mapping[str, Any],
        allowed_fields: set[str],
    ) -> tuple[str, str, int, str, sqlite3.Row, sqlite3.Row]:
        """Validate one private worker operation against the current bound attempt."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "evaluation worker request must be an object")
        unknown_fields = sorted(set(request) - allowed_fields)
        if unknown_fields:
            _fail(
                "EVALUATION_RESULT_INVALID",
                "evaluation worker request has unknown fields",
                {"fields": unknown_fields},
            )
        study_id = str(request.get("study_id") or "")
        evaluation_run_id = str(request.get("evaluation_run_id") or "")
        attempt = request.get("attempt")
        job_id = str(request.get("job_id") or "")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        if not EVALUATION_RUN_ID_PATTERN.fullmatch(evaluation_run_id):
            _fail("INVALID_EVALUATION_RUN_ID", "evaluation_run_id has an invalid format")
        if (
            isinstance(attempt, bool)
            or not isinstance(attempt, int)
            or attempt < 1
            or attempt > MAX_SAFE_INTEGER
        ):
            _fail("EVALUATION_RESULT_INVALID", "attempt must be a positive safe integer")
        if not HARNESS_JOB_ID_PATTERN.fullmatch(job_id):
            _fail("EVALUATION_RESULT_INVALID", "job_id is not a Prompt Optimization evaluation Job identity")
        run = self._connection.execute(
            "SELECT * FROM evaluation_runs WHERE study_id = ? AND evaluation_run_id = ?",
            (study_id, evaluation_run_id),
        ).fetchone()
        if run is None:
            _fail(
                "EVALUATION_NOT_FOUND",
                "evaluation run does not exist",
                {"study_id": study_id, "evaluation_run_id": evaluation_run_id},
            )
        action = self._connection.execute(
            "SELECT * FROM evaluation_actions WHERE study_id = ? AND action_id = ?",
            (study_id, run["current_action_id"]),
        ).fetchone()
        if (
            action is None
            or str(run["status"]) != "running"
            or str(action["status"]) != "running"
            or int(action["attempt"]) != attempt
            or str(action["job_id"] or "") != job_id
        ):
            _fail("EVALUATION_ATTEMPT_STALE", "evaluation worker does not match the current bound attempt")
        return study_id, evaluation_run_id, attempt, job_id, run, action

    def _selection_samples(self, study_id: str, manifest_id: str) -> list[SelectionSample]:
        """Load and verify one frozen trusted Selection dataset without projecting it publicly."""

        manifest = self._connection.execute(
            """
            SELECT manifest_ref, manifest_sha256, task, repeat_count, sample_count
            FROM selection_manifests
            WHERE study_id = ? AND manifest_id = ?
            """,
            (study_id, manifest_id),
        ).fetchone()
        if manifest is None:
            _fail("SELECTION_MANIFEST_INVALID", "Selection manifest does not exist")
        rows = self._connection.execute(
            """
            SELECT sample_id, input_text, expected_segments_json, cluster_id
            FROM selection_samples
            WHERE study_id = ? AND manifest_id = ?
            ORDER BY position
            """,
            (study_id, manifest_id),
        ).fetchall()
        if not rows or len(rows) != int(manifest["sample_count"]):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "Selection manifest sample rows do not match their recorded count",
            )

        samples: list[SelectionSample] = []
        payload_samples: list[dict[str, Any]] = []
        for row in rows:
            try:
                expected_raw = json.loads(str(row["expected_segments_json"]))
            except json.JSONDecodeError as error:
                raise KernelError(
                    "ARTIFACT_INTEGRITY_ERROR",
                    "Selection manifest sample metadata is not valid JSON",
                ) from error
            input_text = str(row["input_text"])
            if (
                not isinstance(expected_raw, list)
                or not expected_raw
                or any(not isinstance(segment, str) or not segment for segment in expected_raw)
                or "".join(expected_raw) != input_text
            ):
                _fail(
                    "ARTIFACT_INTEGRITY_ERROR",
                    "Selection manifest sample metadata is inconsistent",
                )
            sample_id = str(row["sample_id"])
            cluster_id = None if row["cluster_id"] is None else str(row["cluster_id"])
            expected_segments = tuple(expected_raw)
            samples.append(
                SelectionSample(
                    sample_id=sample_id,
                    input_text=input_text,
                    expected_segments=expected_segments,
                    cluster_id=cluster_id,
                )
            )
            payload_samples.append(
                {
                    "sample_id": sample_id,
                    "input": input_text,
                    "expected_segments": list(expected_segments),
                    "cluster_id": cluster_id,
                }
            )

        canonical = json.dumps(
            {
                "manifest_id": manifest_id,
                "task": str(manifest["task"]),
                "repeat_count": int(manifest["repeat_count"]),
                "samples": payload_samples,
            },
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        canonical_bytes = _utf8_bytes(
            canonical,
            "Selection manifest",
            "ARTIFACT_INTEGRITY_ERROR",
        )
        manifest_ref = str(manifest["manifest_ref"])
        manifest_sha256 = str(manifest["manifest_sha256"])
        if (
            hashlib.sha256(canonical_bytes).hexdigest() != manifest_sha256
            or manifest_ref != f"artifact:sha256:{manifest_sha256}"
        ):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "Selection manifest rows do not match their frozen content identity",
            )
        artifact = self._connection.execute(
            "SELECT sha256, kind, media_type, byte_size FROM artifact_objects WHERE ref = ?",
            (manifest_ref,),
        ).fetchone()
        if artifact is None:
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "Selection manifest Artifact metadata is missing",
            )
        if (
            str(artifact["sha256"]) != manifest_sha256
            or str(artifact["kind"]) != "selection_manifest"
            or str(artifact["media_type"]) != "application/json; charset=utf-8"
            or int(artifact["byte_size"]) != len(canonical_bytes)
        ):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "Selection manifest Artifact metadata is inconsistent",
            )
        self.artifacts.verify(
            manifest_ref,
            byte_size=len(canonical_bytes),
            max_bytes=MAX_SELECTION_MANIFEST_BYTES,
        )
        return samples

    @staticmethod
    def _selection_call_id(evaluation_run_id: str, arm: str, repeat_index: int) -> str:
        """Derive one stable model-call identity from its frozen run coordinates."""

        return "evaluation-call-" + hashlib.sha256(
            (evaluation_run_id + chr(0) + arm + chr(0) + str(repeat_index)).encode()
        ).hexdigest()

    def evaluation_work(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Return only missing private model calls for one bound Selection attempt."""

        study_id, evaluation_run_id, _attempt, _job_id, run, _action = self._bound_evaluation_attempt(
            request, EVALUATION_WORK_REQUEST_FIELDS
        )
        if str(run["evaluation_scope"]) != "selection":
            _fail("EVALUATION_PROFILE_INVALID", "evaluation_work is only available for Selection runs")
        manifest_id = str(run["selection_manifest_id"])
        manifest = self._connection.execute(
            """
            SELECT repeat_count, sample_count, manifest_ref, manifest_sha256
            FROM selection_manifests
            WHERE study_id = ? AND manifest_id = ?
            """,
            (study_id, manifest_id),
        ).fetchone()
        if manifest is None or str(manifest["manifest_sha256"]) != str(run["selection_manifest_sha256"]):
            _fail("SELECTION_MANIFEST_INVALID", "Selection manifest identity changed after preparation")
        samples = self._selection_samples(study_id, manifest_id)
        completed = {
            str(row["call_id"])
            for row in self._connection.execute(
                """
                SELECT call_id FROM evaluation_call_results
                WHERE study_id = ? AND evaluation_run_id = ?
                """,
                (study_id, evaluation_run_id),
            ).fetchall()
        }
        calls: list[dict[str, Any]] = []
        checkpoint_ref = str(run["checkpoint_prompt_ref"])
        candidate_ref = str(run["candidate_prompt_ref"])
        baseline_work = build_selection_work(
            self.artifacts.read_text(
                checkpoint_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES
            ),
            samples,
        )
        candidate_work = build_selection_work(
            self.artifacts.read_text(
                candidate_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES
            ),
            samples,
        )
        if baseline_work["user_prompt"] != candidate_work["user_prompt"]:
            _fail("INTERNAL", "Selection arms produced different shared inputs")
        for repeat_index in range(1, int(manifest["repeat_count"]) + 1):
            for arm in ("baseline", "candidate"):
                call_id = self._selection_call_id(evaluation_run_id, arm, repeat_index)
                if call_id in completed:
                    continue
                calls.append(
                    {
                        "call_id": call_id,
                        "arm": arm,
                        "repeat_index": repeat_index,
                    }
                )
        return {
            "schema_version": 1,
            "study_id": study_id,
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": str(run["candidate_id"]),
            "evaluation_profile": str(run["evaluation_profile"]),
            "request_template": SELECTION_REQUEST_TEMPLATE,
            "evaluator_provider": str(run["evaluator_provider"]),
            "evaluator_model": str(run["evaluator_model"]),
            "evaluator_max_tokens": int(run["evaluator_max_tokens"]),
            **(
                {}
                if run["evaluator_reasoning_effort"] is None
                else {
                    "evaluator_reasoning_effort": str(
                        run["evaluator_reasoning_effort"]
                    )
                }
            ),
            "checkpoint_prompt": {
                "artifact_ref": checkpoint_ref,
                "sha256": ArtifactStore.digest_from_ref(checkpoint_ref),
                "system_prompt": baseline_work["system_prompt"],
            },
            "candidate_prompt": {
                "artifact_ref": candidate_ref,
                "sha256": ArtifactStore.digest_from_ref(candidate_ref),
                "system_prompt": candidate_work["system_prompt"],
            },
            "selection_manifest": {
                "artifact_ref": str(manifest["manifest_ref"]),
                "sha256": str(manifest["manifest_sha256"]),
                "sample_count": int(manifest["sample_count"]),
                "repeat_count": int(manifest["repeat_count"]),
            },
            "user_prompt": baseline_work["user_prompt"],
            "calls": calls,
        }

    def record_evaluation_call(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Persist one private Selection model output idempotently."""

        study_id, evaluation_run_id, attempt, _job_id, run, _action = self._bound_evaluation_attempt(
            request, EVALUATION_RECORD_CALL_REQUEST_FIELDS
        )
        if str(run["evaluation_scope"]) != "selection":
            _fail("EVALUATION_PROFILE_INVALID", "evaluation_record_call is only available for Selection runs")
        call_id = str(request.get("call_id") or "")
        output_text = request.get("output_text")
        if not EVALUATION_CALL_ID_PATTERN.fullmatch(call_id):
            _fail("EVALUATION_RESULT_INVALID", "call_id is not a Selection call identity")
        if not isinstance(output_text, str) or not output_text:
            _fail("EVALUATION_OUTPUT_INVALID", "Selection output must be non-empty text")
        output_bytes = _utf8_bytes(output_text, "output_text", "EVALUATION_OUTPUT_INVALID")
        if len(output_bytes) > MAX_SELECTION_OUTPUT_BYTES:
            _fail(
                "EVALUATION_OUTPUT_INVALID",
                f"Selection output cannot exceed {MAX_SELECTION_OUTPUT_BYTES} UTF-8 bytes",
            )
        manifest = self._connection.execute(
            """
            SELECT repeat_count, sample_count FROM selection_manifests
            WHERE study_id = ? AND manifest_id = ?
            """,
            (study_id, run["selection_manifest_id"]),
        ).fetchone()
        if manifest is None:
            _fail("SELECTION_MANIFEST_INVALID", "Selection manifest disappeared during execution")
        coordinates = {
            self._selection_call_id(evaluation_run_id, arm, repeat_index): (arm, repeat_index)
            for repeat_index in range(1, int(manifest["repeat_count"]) + 1)
            for arm in ("baseline", "candidate")
        }
        if call_id not in coordinates:
            _fail("EVALUATION_RESULT_INVALID", "call_id is outside the frozen Selection plan")
        arm, repeat_index = coordinates[call_id]
        output_sha256 = hashlib.sha256(output_bytes).hexdigest()
        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            existing = db.execute(
                """
                SELECT output_sha256 FROM evaluation_call_results
                WHERE study_id = ? AND evaluation_run_id = ? AND call_id = ?
                """,
                (study_id, evaluation_run_id, call_id),
            ).fetchone()
            if existing is not None:
                if str(existing["output_sha256"]) != output_sha256:
                    _fail(
                        "EVALUATION_CALL_CONFLICT",
                        "Selection call identity already has different output",
                        {"evaluation_run_id": evaluation_run_id, "call_id": call_id},
                    )
                db.commit()
                return {
                    "schema_version": 1,
                    "study_id": study_id,
                    "evaluation_run_id": evaluation_run_id,
                    "call_id": call_id,
                    "output_sha256": output_sha256,
                    "recorded": False,
                }
            db.execute(
                """
                INSERT INTO evaluation_call_results
                  (study_id, evaluation_run_id, call_id, arm, repeat_index,
                   output_text, output_sha256, created_attempt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    evaluation_run_id,
                    call_id,
                    arm,
                    repeat_index,
                    output_text,
                    output_sha256,
                    attempt,
                ),
            )
            self._commit_reserved_budget(
                study_id,
                evaluation_run_id,
                "model_calls",
                1,
            )
            self._commit_reserved_budget(
                study_id,
                evaluation_run_id,
                "selection_samples",
                int(manifest["sample_count"]),
            )
            db.commit()
            return {
                "schema_version": 1,
                "study_id": study_id,
                "evaluation_run_id": evaluation_run_id,
                "call_id": call_id,
                "output_sha256": output_sha256,
                "recorded": True,
            }
        except Exception:
            db.rollback()
            raise

    def score_selection_evaluation(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Score all durable private Selection outputs and persist aggregate evidence."""

        study_id, evaluation_run_id, _attempt, _job_id, run, _action = self._bound_evaluation_attempt(
            request, EVALUATION_WORK_REQUEST_FIELDS
        )
        if str(run["evaluation_scope"]) != "selection":
            _fail("EVALUATION_PROFILE_INVALID", "evaluation_score is only available for Selection runs")
        manifest = self._connection.execute(
            """
            SELECT repeat_count, manifest_sha256 FROM selection_manifests
            WHERE study_id = ? AND manifest_id = ?
            """,
            (study_id, run["selection_manifest_id"]),
        ).fetchone()
        if manifest is None or str(manifest["manifest_sha256"]) != str(run["selection_manifest_sha256"]):
            _fail("SELECTION_MANIFEST_INVALID", "Selection manifest identity changed before scoring")
        candidate = self._connection.execute(
            """
            SELECT hypothesis_id, prompt_sha256 FROM candidates
            WHERE study_id = ? AND candidate_id = ?
            """,
            (study_id, run["candidate_id"]),
        ).fetchone()
        if candidate is None:
            _fail("CANDIDATE_NOT_FOUND", "Selection Candidate disappeared before scoring")
        hypothesis = self._connection.execute(
            """
            SELECT target_cluster_ids_json FROM hypotheses
            WHERE study_id = ? AND hypothesis_id = ?
            """,
            (study_id, candidate["hypothesis_id"]),
        ).fetchone()
        if hypothesis is None:
            _fail("HYPOTHESIS_NOT_FOUND", "Selection Candidate hypothesis disappeared before scoring")
        calls = [
            SelectionCall(
                call_id=str(row["call_id"]),
                arm=str(row["arm"]),
                repeat_index=int(row["repeat_index"]),
                output_text=str(row["output_text"]),
            )
            for row in self._connection.execute(
                """
                SELECT call_id, arm, repeat_index, output_text
                FROM evaluation_call_results
                WHERE study_id = ? AND evaluation_run_id = ?
                ORDER BY repeat_index, arm
                """,
                (study_id, evaluation_run_id),
            ).fetchall()
        ]
        result = score_selection_outputs(
            self.artifacts,
            evaluation_run_id=evaluation_run_id,
            candidate_id=str(run["candidate_id"]),
            checkpoint_sha256=ArtifactStore.digest_from_ref(str(run["checkpoint_prompt_ref"])),
            candidate_sha256=str(candidate["prompt_sha256"]),
            manifest_sha256=str(manifest["manifest_sha256"]),
            target_cluster_ids=json.loads(str(hypothesis["target_cluster_ids_json"])),
            samples=self._selection_samples(study_id, str(run["selection_manifest_id"])),
            calls=calls,
            repeat_count=int(manifest["repeat_count"]),
        )
        return {
            "schema_version": 1,
            "study_id": study_id,
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": str(run["candidate_id"]),
            "evaluation_profile": str(run["evaluation_profile"]),
            "metrics": result.metrics,
            "evidence_artifact_ref": result.evidence.ref,
            "evidence_sha256": result.evidence.sha256,
            "evidence_byte_size": result.evidence.byte_size,
        }

    def run_screen_evaluation(self, study_id: str, evaluation_run_id: str) -> dict[str, Any]:
        """Run the deterministic static screen and persist only its evidence Artifact."""

        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        if not EVALUATION_RUN_ID_PATTERN.fullmatch(evaluation_run_id):
            _fail("INVALID_EVALUATION_RUN_ID", "evaluation_run_id has an invalid format")
        run = self._connection.execute(
            "SELECT candidate_id, evaluation_scope, evaluation_profile, status FROM evaluation_runs WHERE study_id = ? AND evaluation_run_id = ?",
            (study_id, evaluation_run_id),
        ).fetchone()
        if run is None:
            _fail("EVALUATION_NOT_FOUND", "evaluation run does not exist", {"study_id": study_id, "evaluation_run_id": evaluation_run_id})
        if str(run["status"]) not in EVALUATION_ACTIVE_STATUSES:
            _fail("EVALUATION_NOT_RECOVERABLE", "evaluation run is already terminal")
        if str(run["evaluation_scope"]) != "screen":
            _fail("EVALUATION_PROFILE_INVALID", "evaluation_execute is only available for Screen runs")
        candidate = self._connection.execute(
            "SELECT prompt_artifact_ref FROM candidates WHERE study_id = ? AND candidate_id = ?",
            (study_id, run["candidate_id"]),
        ).fetchone()
        if candidate is None:
            _fail("CANDIDATE_NOT_FOUND", "evaluation Candidate no longer exists")
        prompt = self.artifacts.read_text(str(candidate["prompt_artifact_ref"]), max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        try:
            result = run_static_screen(
                self.artifacts,
                str(run["candidate_id"]),
                prompt,
                str(run["evaluation_profile"]),
            )
        except ValueError as error:
            raise KernelError("EVALUATION_PROFILE_INVALID", "evaluation_profile is not supported") from error
        return {
            "schema_version": 1,
            "study_id": study_id,
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": str(run["candidate_id"]),
            "evaluation_profile": str(run["evaluation_profile"]),
            "metrics": result.metrics,
            "evidence_artifact_ref": result.evidence.ref,
            "evidence_sha256": result.evidence.sha256,
            "evidence_byte_size": result.evidence.byte_size,
        }

    def _evaluation_summaries(self, study_id: str) -> list[dict[str, Any]]:
        """Project durable aggregate evaluation facts without worker or sample detail."""

        summaries: list[dict[str, Any]] = []
        for row in self._rows(
            """
            SELECT evaluation_run_id, candidate_id, evaluation_scope, evaluation_profile,
                   selection_manifest_sha256, status, current_attempt, metrics_json,
                   evidence_ref, reason_code
            FROM evaluation_runs WHERE study_id = ? ORDER BY position
            """,
            study_id,
        ):
            item: dict[str, Any] = {
                "evaluation_run_id": str(row["evaluation_run_id"]),
                "candidate_id": str(row["candidate_id"]),
                "evaluation_scope": str(row["evaluation_scope"]),
                "evaluation_profile": str(row["evaluation_profile"]),
                "status": str(row["status"]),
                "attempt": int(row["current_attempt"]),
            }
            if row["selection_manifest_sha256"] is not None:
                item["selection_manifest_sha256"] = str(row["selection_manifest_sha256"])
            if row["metrics_json"] is not None:
                item["aggregate_metrics"] = json.loads(str(row["metrics_json"]))
            if row["evidence_ref"] is not None:
                item["evidence_ref"] = str(row["evidence_ref"])
            if row["reason_code"] is not None:
                item["reason_code"] = str(row["reason_code"])
            item["budgets"] = [
                {
                    "name": str(reservation["budget_name"]),
                    "amount": int(reservation["amount"]),
                    "committed": int(reservation["committed_amount"]),
                    "released": int(reservation["released_amount"]),
                    "reserved": int(reservation["amount"])
                    - int(reservation["committed_amount"])
                    - int(reservation["released_amount"]),
                    "status": str(reservation["status"]),
                }
                for reservation in self._evaluation_reservations(
                    study_id, str(row["evaluation_run_id"])
                )
            ]
            summaries.append(item)
        return summaries

    def commit_experiment(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Prepare, materialize, and commit one bounded Candidate artifact."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "experiment request must be an object")
        operation = str(request.get("operation") or "")
        if operation not in EXPERIMENT_OPERATIONS:
            _fail(
                "EVALUATION_SCHEMA_INVALID",
                "operation must be materialize_candidate, screen_candidate, or evaluate_candidate",
            )
        if operation == "screen_candidate":
            return self._prepare_screen_evaluation(request)
        if operation == "evaluate_candidate":
            return self._prepare_selection_evaluation(request)
        unknown_fields = sorted(set(request) - MATERIALIZE_EXPERIMENT_REQUEST_FIELDS)
        if unknown_fields:
            _fail(
                "CANDIDATE_SCHEMA_INVALID",
                "Candidate materialization request has unknown fields",
                {"fields": unknown_fields},
            )
        study_id = str(request.get("study_id") or "")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        expected_revision = request.get("expected_revision")
        if (
            isinstance(expected_revision, bool)
            or not isinstance(expected_revision, int)
            or expected_revision < 1
            or expected_revision >= MAX_SAFE_INTEGER
        ):
            _fail("INVALID_REVISION", "expected_revision must permit one safe revision increment")
        idempotency_key = str(request.get("idempotency_key") or "")
        if not IDEMPOTENCY_KEY_PATTERN.fullmatch(idempotency_key):
            _fail(
                "INVALID_IDEMPOTENCY_KEY",
                "idempotency_key has an invalid format; use 1-128 characters from [A-Za-z0-9._-]",
            )
        harness_session_id, goal_id, goal_phase = self._controller_context(
            request, "CANDIDATE_SCHEMA_INVALID"
        )
        candidate_prompt = request.get("candidate_prompt")
        if isinstance(candidate_prompt, str):
            _utf8_bytes(candidate_prompt, "candidate_prompt", "INVALID_CANDIDATE_PROMPT")
        request_json = json.dumps(
            dict(request), ensure_ascii=False, sort_keys=True, separators=(",", ":")
        )
        request_sha256 = hashlib.sha256(
            _utf8_bytes(request_json, "experiment request", "CANDIDATE_SCHEMA_INVALID")
        ).hexdigest()
        action_id = (
            "candidate-action-"
            + hashlib.sha256((study_id + chr(0) + idempotency_key).encode()).hexdigest()
        )
        candidate_id = (
            "candidate-"
            + hashlib.sha256((study_id + chr(0) + action_id + chr(0) + "0").encode()).hexdigest()
        )

        prepared: sqlite3.Row | None = None
        validated: dict[str, Any] | None = None
        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            replay = db.execute(
                "SELECT * FROM candidate_actions WHERE study_id = ? AND idempotency_key = ?",
                (study_id, idempotency_key),
            ).fetchone()
            row = self._study_row(study_id)
            revision = int(row["revision"])
            if replay is not None:
                if str(replay["request_sha256"]) != request_sha256:
                    _fail(
                        "IDEMPOTENCY_CONFLICT",
                        "idempotency_key was already used for a different Candidate request",
                        {
                            "study_id": study_id,
                            "idempotency_key": idempotency_key,
                            "actual_revision": revision,
                        },
                    )
                if str(replay["status"]) == "committed":
                    result = json.loads(str(replay["result_json"]))
                    artifact_ref = str(replay["prompt_artifact_ref"])
                    byte_size = int(replay["prompt_byte_size"])
                    db.commit()
                    self.artifacts.verify(
                        artifact_ref,
                        byte_size=byte_size,
                        max_bytes=MAX_CANDIDATE_PROMPT_BYTES,
                    )
                    return result
                prepared = replay
                db.commit()
            else:
                existing_prepared = self._prepared_candidate_action(study_id)
                if existing_prepared is not None:
                    _fail(
                        "ACTION_IN_PROGRESS",
                        "study has another prepared Candidate action",
                        {
                            "study_id": study_id,
                            "action_id": str(existing_prepared["action_id"]),
                        },
                    )
                self._assert_no_active_evaluation(study_id)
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
                if str(row["state"]) not in CANDIDATE_WRITE_STATES:
                    _fail(
                        "ACTION_NOT_ALLOWED",
                        "Candidate materialization is not executable in the current Study state",
                        {"study_id": study_id, "state": str(row["state"])},
                    )
                lease = self._active_controller_lease(study_id)
                if lease is None:
                    _fail(
                        "CONTROLLER_LEASE_REQUIRED",
                        "Candidate materialization requires an active Controller Lease",
                        {"study_id": study_id, "actual_revision": revision},
                    )
                if (
                    str(lease["harness_session_id"]) != harness_session_id
                    or str(lease["goal_id"]) != goal_id
                ):
                    _fail(
                        "CONTROLLER_LEASE_MISMATCH",
                        "the calling Session and Goal do not own the Controller Lease",
                        {
                            "study_id": study_id,
                            "generation": int(lease["generation"]),
                            "actual_revision": revision,
                        },
                    )
                if goal_phase != "active":
                    _fail(
                        "CONTROLLER_GOAL_NOT_WRITABLE",
                        "Candidate materialization requires an active Goal",
                        {"study_id": study_id, "goal_phase": goal_phase},
                    )
                validated = self._validate_candidate_action(study_id, request)
                duplicate = db.execute(
                    "SELECT candidate_id FROM candidates WHERE study_id = ? AND prompt_sha256 = ?",
                    (study_id, validated["prompt_sha256"]),
                ).fetchone()
                if duplicate is not None:
                    _fail(
                        "CANDIDATE_ALREADY_EXISTS",
                        "study already contains a Candidate with the same Prompt content",
                        {
                            "study_id": study_id,
                            "candidate_id": str(duplicate["candidate_id"]),
                        },
                    )
                budget = self._candidate_budget_row(study_id)
                if int(budget["used"]) >= int(budget["hard_limit"]):
                    _fail(
                        "BUDGET_EXHAUSTED",
                        "candidates hard budget is exhausted",
                        {"study_id": study_id, "budget_name": "candidates"},
                    )
                artifact_ref = f"artifact:sha256:{validated['prompt_sha256']}"
                audited_request = {
                    key: value for key, value in request.items() if key != "candidate_prompt"
                }
                audited_request["candidate_prompt_sha256"] = validated["prompt_sha256"]
                audited_request["candidate_prompt_byte_size"] = len(validated["prompt_bytes"])
                db.execute(
                    """
                    INSERT INTO candidate_actions
                      (study_id, action_id, idempotency_key, operation, hypothesis_id, candidate_id,
                       parent_candidate_ids_json, prompt_artifact_ref, prompt_sha256, prompt_byte_size,
                       controller_lease_id, controller_generation, harness_session_id, goal_id,
                       expected_revision, committed_revision, request_sha256, request_json, status, result_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'prepared', NULL)
                    """,
                    (
                        study_id,
                        action_id,
                        idempotency_key,
                        operation,
                        validated["hypothesis_id"],
                        candidate_id,
                        json.dumps(validated["parent_candidate_ids"], separators=(",", ":")),
                        artifact_ref,
                        validated["prompt_sha256"],
                        len(validated["prompt_bytes"]),
                        str(lease["lease_id"]),
                        int(lease["generation"]),
                        harness_session_id,
                        goal_id,
                        revision,
                        request_sha256,
                        json.dumps(
                            audited_request,
                            ensure_ascii=False,
                            sort_keys=True,
                            separators=(",", ":"),
                        ),
                    ),
                )
                prepared = db.execute(
                    "SELECT * FROM candidate_actions WHERE study_id = ? AND action_id = ?",
                    (study_id, action_id),
                ).fetchone()
                db.commit()
        except Exception:
            db.rollback()
            raise

        if prepared is None:
            _fail("INTERNAL", "Candidate action preparation produced no durable record")
        if validated is None:
            validated = self._validate_candidate_action(study_id, request)
        artifact = self.artifacts.put_text(
            "candidate_prompt",
            validated["candidate_prompt"],
            max_bytes=MAX_CANDIDATE_PROMPT_BYTES,
        )
        if artifact.ref != str(prepared["prompt_artifact_ref"]):
            _fail("ARTIFACT_INTEGRITY_ERROR", "Candidate artifact identity changed during materialization")

        db.execute("BEGIN IMMEDIATE")
        try:
            current_action = db.execute(
                "SELECT * FROM candidate_actions WHERE study_id = ? AND action_id = ?",
                (study_id, action_id),
            ).fetchone()
            if current_action is None:
                _fail("INTERNAL", "prepared Candidate action disappeared before commit")
            if str(current_action["status"]) == "committed":
                result = json.loads(str(current_action["result_json"]))
                db.commit()
                return result
            row = self._study_row(study_id)
            revision = int(row["revision"])
            if revision != expected_revision:
                _fail(
                    "STUDY_REVISION_MISMATCH",
                    "prepared Candidate action lost its revision fence",
                    {
                        "study_id": study_id,
                        "expected_revision": expected_revision,
                        "actual_revision": revision,
                    },
                )
            lease = self._active_controller_lease(study_id)
            if (
                lease is None
                or str(lease["lease_id"]) != str(current_action["controller_lease_id"])
                or int(lease["generation"]) != int(current_action["controller_generation"])
                or str(lease["harness_session_id"]) != harness_session_id
                or str(lease["goal_id"]) != goal_id
            ):
                _fail(
                    "CONTROLLER_LEASE_MISMATCH",
                    "prepared Candidate action lost its Controller Lease",
                    {"study_id": study_id, "actual_revision": revision},
                )
            budget = self._candidate_budget_row(study_id)
            if int(budget["used"]) >= int(budget["hard_limit"]):
                _fail(
                    "BUDGET_EXHAUSTED",
                    "candidates hard budget is exhausted",
                    {"study_id": study_id, "budget_name": "candidates"},
                )
            db.execute(
                """
                INSERT INTO artifact_objects
                  (ref, sha256, kind, media_type, byte_size, created_action_id)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(ref) DO NOTHING
                """,
                (
                    artifact.ref,
                    artifact.sha256,
                    artifact.kind,
                    artifact.media_type,
                    artifact.byte_size,
                    action_id,
                ),
            )
            stored_artifact = db.execute(
                "SELECT sha256, kind, media_type, byte_size FROM artifact_objects WHERE ref = ?",
                (artifact.ref,),
            ).fetchone()
            if stored_artifact is None or (
                str(stored_artifact["sha256"]) != artifact.sha256
                or str(stored_artifact["kind"]) != artifact.kind
                or str(stored_artifact["media_type"]) != artifact.media_type
                or int(stored_artifact["byte_size"]) != artifact.byte_size
            ):
                _fail("ARTIFACT_INTEGRITY_ERROR", "artifact metadata conflicts with its content identity")
            artifact_scope = db.execute(
                "SELECT 1 FROM artifact_refs WHERE study_id = ? AND ref = ?",
                (study_id, artifact.ref),
            ).fetchone()
            if artifact_scope is None:
                next_artifact = db.execute(
                    "SELECT COALESCE(MAX(position), -1) + 1 FROM artifact_refs WHERE study_id = ?",
                    (study_id,),
                ).fetchone()
                db.execute(
                    "INSERT INTO artifact_refs VALUES (?, ?, ?)",
                    (study_id, int(next_artifact[0]), artifact.ref),
                )
            next_candidate = db.execute(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM candidates WHERE study_id = ?",
                (study_id,),
            ).fetchone()
            db.execute(
                """
                INSERT INTO candidates
                  (study_id, position, candidate_id, hypothesis_id, status, generation,
                   prompt_artifact_ref, prompt_sha256, created_action_id, created_revision)
                VALUES (?, ?, ?, ?, 'materialized', ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    int(next_candidate[0]),
                    candidate_id,
                    validated["hypothesis_id"],
                    validated["generation"],
                    artifact.ref,
                    artifact.sha256,
                    action_id,
                    revision + 1,
                ),
            )
            for position, parent_candidate_id in enumerate(validated["parent_candidate_ids"]):
                db.execute(
                    "INSERT INTO candidate_parents VALUES (?, ?, ?, ?)",
                    (study_id, candidate_id, position, parent_candidate_id),
                )
            updated = db.execute(
                """
                UPDATE budget_counters SET used = used + 1
                WHERE study_id = ? AND name = 'candidates' AND used < hard_limit
                """,
                (study_id,),
            )
            if updated.rowcount != 1:
                _fail(
                    "BUDGET_EXHAUSTED",
                    "candidates hard budget is exhausted",
                    {"study_id": study_id, "budget_name": "candidates"},
                )
            remaining = int(budget["hard_limit"]) - int(budget["used"]) - 1
            result = {
                "schema_version": 1,
                "action_id": action_id,
                "study_id": study_id,
                "operation": operation,
                "candidate_id": candidate_id,
                "hypothesis_id": validated["hypothesis_id"],
                "status": "materialized",
                "generation": validated["generation"],
                "parent_candidate_ids": validated["parent_candidate_ids"],
                "prompt_artifact_ref": artifact.ref,
                "prompt_sha256": artifact.sha256,
                "budget": {
                    "name": "candidates",
                    "committed": 1,
                    "remaining": remaining,
                },
                "controller_lease_id": str(lease["lease_id"]),
                "controller_lease_generation": int(lease["generation"]),
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            db.execute("UPDATE studies SET revision = revision + 1 WHERE id = ?", (study_id,))
            db.execute(
                """
                UPDATE candidate_actions
                SET status = 'committed', committed_revision = ?, result_json = ?
                WHERE study_id = ? AND action_id = ? AND status = 'prepared'
                """,
                (
                    revision + 1,
                    json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                    study_id,
                    action_id,
                ),
            )
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise

    def _candidate_summaries(self, study_id: str) -> list[dict[str, Any]]:
        """Project durable Candidates without reading their Prompt artifacts."""

        summaries: list[dict[str, Any]] = []
        for row in self._rows(
            """
            SELECT candidate_id, hypothesis_id, status, generation,
                   prompt_artifact_ref, prompt_sha256
            FROM candidates WHERE study_id = ? ORDER BY position
            """,
            study_id,
        ):
            parents = [
                str(parent["parent_candidate_id"])
                for parent in self._connection.execute(
                    """
                    SELECT parent_candidate_id FROM candidate_parents
                    WHERE study_id = ? AND candidate_id = ? ORDER BY position
                    """,
                    (study_id, row["candidate_id"]),
                ).fetchall()
            ]
            summaries.append({
                "candidate_id": str(row["candidate_id"]),
                "hypothesis_id": str(row["hypothesis_id"]),
                "status": str(row["status"]),
                "generation": int(row["generation"]),
                "parent_candidate_ids": parents,
                "prompt": {
                    "sha256": str(row["prompt_sha256"]),
                    "artifact_ref": str(row["prompt_artifact_ref"]),
                },
            })
        return summaries

    def _allowed_actions(
        self,
        study_id: str,
        state: str,
        revision: int,
        controller_status: str,
        goal_phase: str | None,
    ) -> list[dict[str, str]]:
        """Derive current research permissions from Study, budget, and Controller facts."""

        active_evaluation = self._active_evaluation_run(study_id)
        if state == "job_running":
            if active_evaluation is None:
                return [{
                    "kind": "stop",
                    "mode": "suggest_only",
                    "reason": "The Study reports a running Job without a durable Evaluation Run.",
                }]
            recover_mode = (
                "execute"
                if revision < MAX_SAFE_INTEGER
                and controller_status == "owned"
                and goal_phase == "active"
                else "suggest_only"
            )
            recover_reason = (
                "Recover this Evaluation Run only when its recorded Harness Job is no longer available."
                if recover_mode == "execute"
                else "Evaluation recovery requires the active owning Session and Goal."
            )
            return [
                {
                    "kind": "recover",
                    "mode": recover_mode,
                    "reason": recover_reason,
                },
                {
                    "kind": "stop",
                    "mode": "suggest_only",
                    "reason": "The active evaluation must settle or recover before another research mutation.",
                },
            ]
        if state not in HYPOTHESIS_WRITE_STATES:
            return []
        actions: list[dict[str, str]] = []
        prepared = self._prepared_candidate_action(study_id)
        writable = revision < MAX_SAFE_INTEGER and prepared is None and active_evaluation is None
        if writable and controller_status == "owned" and goal_phase == "active":
            actions.append({
                "kind": "propose_hypothesis",
                "mode": "execute",
                "reason": "The active Goal owns the Study Controller Lease for one revision-fenced hypothesis mutation.",
            })
        elif prepared is not None:
            actions.append({
                "kind": "propose_hypothesis",
                "mode": "suggest_only",
                "reason": "A prepared Candidate action must be recovered before another Study mutation.",
            })
        elif controller_status == "unbound":
            actions.append({
                "kind": "propose_hypothesis",
                "mode": "suggest_only",
                "reason": "A human must attach this Study to the current Session and Goal before hypothesis writes.",
            })
        elif controller_status == "held_by_other":
            actions.append({
                "kind": "propose_hypothesis",
                "mode": "suggest_only",
                "reason": "Another Session or Goal owns the Study Controller Lease.",
            })
        else:
            actions.append({
                "kind": "propose_hypothesis",
                "mode": "suggest_only",
                "reason": "The owning Goal is not active or the Study revision cannot advance.",
            })

        mutable_count = int(
            self._connection.execute(
                "SELECT COUNT(*) FROM hypotheses WHERE study_id = ? AND status IN ('proposed', 'active')",
                (study_id,),
            ).fetchone()[0]
        )
        candidate_count = int(
            self._connection.execute(
                "SELECT COUNT(*) FROM candidates WHERE study_id = ?", (study_id,)
            ).fetchone()[0]
        )
        candidate_budget = self._connection.execute(
            "SELECT hard_limit, used FROM budget_counters WHERE study_id = ? AND name = 'candidates'",
            (study_id,),
        ).fetchone()
        can_materialize = (
            mutable_count > 0
            and candidate_budget is not None
            and int(candidate_budget["used"]) < int(candidate_budget["hard_limit"])
        )
        screenable_count = int(
            self._connection.execute(
                """
                SELECT COUNT(*) FROM candidates AS candidate
                WHERE candidate.study_id = ?
                  AND NOT EXISTS (
                    SELECT 1 FROM evaluation_runs AS screen
                    WHERE screen.study_id = candidate.study_id
                      AND screen.candidate_id = candidate.candidate_id
                      AND screen.evaluation_scope = 'screen'
                      AND screen.evaluation_profile = 'static-v1'
                  )
                """,
                (study_id,),
            ).fetchone()[0]
        )
        can_screen = screenable_count > 0 and self._budgets_available(
            study_id, [("episodes", 1)]
        )
        manifest = self._connection.execute(
            "SELECT sample_count, repeat_count FROM selection_manifests WHERE study_id = ?",
            (study_id,),
        ).fetchone()
        selectable_count = int(
            self._connection.execute(
                """
                SELECT COUNT(*) FROM candidates AS candidate
                WHERE candidate.study_id = ?
                  AND EXISTS (
                    SELECT 1 FROM evaluation_runs AS screen
                    WHERE screen.study_id = candidate.study_id
                      AND screen.candidate_id = candidate.candidate_id
                      AND screen.evaluation_scope = 'screen'
                      AND screen.evaluation_profile = 'static-v1'
                      AND screen.status = 'completed'
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM evaluation_runs AS selection
                    WHERE selection.study_id = candidate.study_id
                      AND selection.candidate_id = candidate.candidate_id
                      AND selection.evaluation_scope = 'selection'
                      AND selection.evaluation_profile = 'selection-v1'
                  )
                """,
                (study_id,),
            ).fetchone()[0]
        )
        can_select = False
        if selectable_count > 0 and manifest is not None:
            repeat_count = int(manifest["repeat_count"])
            sample_count = int(manifest["sample_count"])
            can_select = self._budgets_available(
                study_id,
                [
                    ("episodes", 1),
                    ("model_calls", 2 * repeat_count),
                    ("selection_samples", 2 * sample_count * repeat_count),
                ],
            )
        if mutable_count > 0 or candidate_count > 0:
            if prepared is not None:
                mode = "suggest_only"
                reason = "A prepared Candidate action must be retried with its original idempotency key."
            elif writable and controller_status == "owned" and goal_phase == "active" and (can_materialize or can_screen or can_select):
                mode = "execute"
                available = []
                if can_materialize:
                    available.append("materialize one Candidate")
                if can_screen:
                    available.append("screen one materialized Candidate")
                if can_select:
                    available.append("evaluate one screened Candidate on selection-v1")
                reason = "The active Goal may " + " or ".join(available) + "."
            elif controller_status == "unbound":
                mode = "suggest_only"
                reason = "A human must attach this Study before Candidate or evaluation actions."
            elif controller_status == "held_by_other":
                mode = "suggest_only"
                reason = "Another Session or Goal owns Candidate and evaluation authority."
            elif not can_materialize and candidate_count == 0:
                mode = "suggest_only"
                reason = "The candidates hard budget is exhausted."
            elif not can_screen and not can_materialize and not can_select:
                mode = "suggest_only"
                reason = "The available hard budgets do not permit another Candidate, Screen, or Selection Evaluation."
            else:
                mode = "suggest_only"
                reason = "Experiment actions require an active owning Goal and an advanceable revision."
            actions.append({"kind": "request_experiment", "mode": mode, "reason": reason})
        actions.append({
            "kind": "stop",
            "mode": "suggest_only",
            "reason": "The agent may recommend stopping, but this slice cannot terminate the study.",
        })
        return actions

    def observe(
        self,
        study_id: str,
        expected_revision: int | None = None,
        *,
        harness_session_id: str | None = None,
        goal_id: str | None = None,
        goal_phase: str | None = None,
    ) -> dict[str, Any]:
        """Build one revision-fenced, model-safe caller-relative observation."""

        if expected_revision is not None and (
            isinstance(expected_revision, bool)
            or not isinstance(expected_revision, int)
            or expected_revision < 1
            or expected_revision > MAX_SAFE_INTEGER
        ):
            _fail("INVALID_REVISION", "expected_revision must be a positive safe integer")
        controller_values = (harness_session_id, goal_id, goal_phase)
        if any(value is not None for value in controller_values):
            if any(value is None for value in controller_values):
                _fail(
                    "INVALID_CONTROLLER_CONTEXT",
                    "harness_session_id, goal_id, and goal_phase must be supplied together",
                )
            harness_session_id = self._controller_identity(
                harness_session_id, "harness_session_id", "INVALID_CONTROLLER_CONTEXT"
            )
            goal_id = self._controller_identity(
                goal_id, "goal_id", "INVALID_CONTROLLER_CONTEXT"
            )
            if goal_phase not in GOAL_PHASES:
                _fail("INVALID_CONTROLLER_CONTEXT", "goal_phase is unsupported")
        row = self._study_row(study_id)
        revision = int(row["revision"])
        if expected_revision is not None and expected_revision != revision:
            _fail(
                "STUDY_REVISION_MISMATCH",
                "study revision does not match expected_revision",
                {"study_id": study_id, "expected_revision": expected_revision, "actual_revision": revision},
            )

        lease = self._active_controller_lease(study_id)
        controller_status = self._controller_status(lease, harness_session_id, goal_id)
        controller = {"status": controller_status}
        if lease is not None:
            controller["lease_generation"] = int(lease["generation"])

        observation: dict[str, Any] = {
            "schema_version": 5,
            "study_id": row["id"],
            "revision": revision,
            "state": row["state"],
            "objective": row["objective"],
            "prompt": {
                "sha256": row["prompt_sha256"],
                "artifact_ref": row["prompt_artifact_ref"],
            },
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
            "frontier": {"candidates": self._candidate_summaries(study_id)},
            "evaluations": self._evaluation_summaries(study_id),
            "budget": {
                "counters": [
                    {
                        "name": item["name"],
                        "hard_limit": item["hard_limit"],
                        "used": item["used"],
                        "reserved": self._reserved_budget(study_id, str(item["name"])),
                        "remaining": item["hard_limit"]
                        - item["used"]
                        - self._reserved_budget(study_id, str(item["name"])),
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
            "controller": controller,
            "allowed_actions": self._allowed_actions(
                study_id,
                str(row["state"]),
                revision,
                controller_status,
                goal_phase,
            ),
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
                "selection_inputs_included": False,
                "selection_outputs_included": False,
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
        private_rows = self._connection.execute(
            "SELECT input_text FROM selection_samples WHERE study_id = ?",
            (study_id,),
        ).fetchall()
        private_rows.extend(
            self._connection.execute(
                "SELECT output_text AS input_text FROM evaluation_call_results WHERE study_id = ?",
                (study_id,),
            ).fetchall()
        )
        for private_row in private_rows:
            payload = str(private_row["input_text"])
            if any(payload in public_value for public_value in public_strings):
                _fail("OBSERVATION_LEAK", "observation contains private Selection content")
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
