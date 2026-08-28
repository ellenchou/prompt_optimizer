"""SQLite study storage, hypothesis writes, and blind observation construction."""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import secrets
import sqlite3
import tempfile
import time
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, NoReturn

from .artifact_store import ArtifactRecord, ArtifactStore
from .causal import build_causal_ledger, build_reflection_summary
from .certificate import (
    artifact_manifest_sha256,
    budget_audit_sha256,
    build_completion_certificate,
    build_exhaustion_certificate,
    exhaustion_summary_sha256,
    metrics_summary_sha256,
    public_completion_certificate,
    public_exhaustion_certificate,
)
from .exhaustion import (
    ExhaustionAssessment,
    FunnelProfile,
    assess_hard_budget_exhaustion,
    minimum_funnel_requirements,
)
from .dataset_import import (
    DATASET_IMPORT_PREVIEW_PATTERN,
    DATASET_SOURCE_HANDLE_PATTERN,
    MAX_DATASET_FILES,
    DatasetFile,
    ParsedDataset,
    inspect_workspace_file,
    list_workspace_datasets,
    overlap_summary,
    parse_dataset_jsonl,
    read_workspace_dataset,
    source_fingerprint,
)
from .evaluation import (
    MAX_EVALUATION_EVIDENCE_BYTES,
    MODEL_SCREEN_PROFILE,
    STATIC_SCREEN_PROFILE,
    SUPPORTED_SCREEN_PROFILES,
    run_static_screen,
)
from .screen import MAX_SCREEN_EVIDENCE_BYTES, ScreenPolicy, score_screen_outputs
from .protected import (
    MAX_PROTECTED_EVIDENCE_BYTES,
    PROTECTED_PROFILE,
    SUPPORTED_PROTECTED_PROFILES,
    ProtectedGatePolicy,
    score_protected_outputs,
)
from .pareto import CandidateEvidence, ParetoPolicy, select_pareto_finalist
from .finalist import AdaptiveGatePolicy, evaluate_finalist_gate
from .selection import (
    DEVELOPMENT_PROFILE,
    MAX_SELECTION_EVIDENCE_BYTES,
    MAX_SELECTION_OUTPUT_BYTES,
    SELECTION_PROFILE,
    SELECTION_REQUEST_TEMPLATE,
    SUPPORTED_DEVELOPMENT_PROFILES,
    SUPPORTED_SELECTION_PROFILES,
    SelectionCall,
    SelectionSample,
    build_selection_work,
    score_selection_outputs,
)
from .store_errors import KernelError

SCHEMA_VERSION = 18
MIN_SAFE_INTEGER = -9_007_199_254_740_991
MAX_SAFE_INTEGER = 9_007_199_254_740_991
APPLICATION_ID = 0x50524F4D
STUDY_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
HYPOTHESIS_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
EPISODE_ID_PATTERN = re.compile(r"^episode-[0-9a-f]{64}$")
CANDIDATE_ID_PATTERN = re.compile(r"^candidate-[0-9a-f]{64}$")
EVALUATION_RUN_ID_PATTERN = re.compile(r"^evaluation-run-[0-9a-f]{64}$")
EVALUATION_ACTION_ID_PATTERN = re.compile(r"^evaluation-(?:action|recovery)-[0-9a-f]{64}$")
EVALUATION_CALL_ID_PATTERN = re.compile(r"^evaluation-call-[0-9a-f]{64}$")
HARNESS_JOB_ID_PATTERN = re.compile(r"^prompt-optimization-evaluation-[1-9][0-9]*$")
CLUSTER_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
SCREEN_MANIFEST_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
SCREEN_SAMPLE_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
SELECTION_MANIFEST_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
SELECTION_SAMPLE_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
DEV_MANIFEST_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
DEV_SAMPLE_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
PROTECTED_MANIFEST_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
PROTECTED_SAMPLE_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
IDEMPOTENCY_KEY_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
ARTIFACT_REF_PATTERN = re.compile(r"^artifact:sha256:[0-9a-f]{64}$")
EVALUATOR_BACKEND_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
EVALUATOR_EXECUTION_IDENTITY_KEY_PATTERN = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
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
MAX_EPISODE_CANDIDATES = 8
MAX_CANDIDATE_PROMPT_BYTES = 131_072
MAX_EVALUATOR_EXECUTION_IDENTITY_BYTES = 8_192
MAX_SCREEN_MANIFEST_BYTES = 33_554_432
MAX_SCREEN_SAMPLES = 20_000
MAX_SCREEN_REPEAT_COUNT = 1
MAX_SELECTION_MANIFEST_BYTES = 33_554_432
MAX_SELECTION_SAMPLES = 20_000
MAX_SELECTION_REPEAT_COUNT = 5
MAX_SELECTION_INPUT_BYTES = 8_192
MAX_SELECTION_SEGMENTS = 128
MAX_DEV_MANIFEST_BYTES = 33_554_432
MAX_DEV_SAMPLES = 20_000
MAX_DEV_REPEAT_COUNT = 5
MAX_PROTECTED_MANIFEST_BYTES = 33_554_432
MAX_PROTECTED_SAMPLES = 20_000
MAX_PROTECTED_REPEAT_COUNT = 5
DATASET_SPLITS = ("opt_train", "opt_val", "dev", "protected")
DATASET_HANDLE_TTL_SECONDS = 86_400
DATASET_PREVIEW_TTL_SECONDS = 3_600
CANDIDATE_WRITE_STATES = ("ready", "exploring")
HYPOTHESIS_WRITE_STATES = ("ready", "exploring")
GOAL_PHASES = {"active", "paused", "blocked", "complete"}
CONTROLLER_LEASE_OPERATIONS = {"acquire", "transfer", "release"}
DIRECTIVE_OPERATIONS = {"continue", "reframe_hypothesis", "switch_domain", "mark_exhausted"}
EXPERIMENT_OPERATIONS = {
    "open_episode",
    "materialize_candidate",
    "screen_candidate",
    "select_candidates",
    "evaluate_candidate",
    "select_finalist",
    "evaluate_finalist",
}
EVALUATION_OUTCOMES = {"completed", "killed", "failed"}
EVALUATION_ACTIVE_STATUSES = {"prepared", "running"}
EVALUATION_RETRYABLE_TERMINAL_STATUSES = {"killed", "failed"}
EVALUATION_RETRY_FORBIDDEN_REASON_CODES = {"EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS"}
EVALUATOR_EVIDENCE_GRADES = {"advisory", "authoritative"}
EVALUATOR_EXECUTION_MODES = {"online", "batch"}
CANDIDATE_STATUSES = {
    "materialized",
    "screen_passed",
    "screen_rejected",
    "shortlisted",
    "screened_out",
    "evaluated",
    "pareto_rejected",
    "finalist",
    "ineligible",
    "gate_ready",
    "promoted",
    "vetoed",
}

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
GOAL_COMPLETION_AUTHORIZATION_FIELDS = {
    "harness_session_id",
    "goal_id",
    "goal_phase",
    "goal_objective_sha256",
}
DIRECTIVE_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "episode_id",
    "target_cluster_ids",
    "evidence_refs",
    "rationale",
    "goal_objective_sha256",
    *CONTROLLER_CONTEXT_FIELDS,
}
MATERIALIZE_EXPERIMENT_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "episode_id",
    "hypothesis_id",
    "parent_candidate_ids",
    "candidate_prompt",
    "evidence_refs",
    "rationale",
    *CONTROLLER_CONTEXT_FIELDS,
}
OPEN_EPISODE_EXPERIMENT_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "hypothesis_id",
    "candidate_limit",
    "evidence_refs",
    "rationale",
    *CONTROLLER_CONTEXT_FIELDS,
}
CANDIDATE_POOL_EXPERIMENT_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "episode_id",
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
    "evaluator_backend_id",
    "evaluator_evidence_grade",
    "evaluator_execution_mode",
    "evaluator_execution_identity",
    "evaluator_provider",
    "evaluator_model",
    "evaluator_max_tokens",
    "evaluator_temperature",
    "evaluator_reasoning_effort",
    *CONTROLLER_CONTEXT_FIELDS,
}
SELECTION_EXPERIMENT_REQUEST_FIELDS = {*SCREEN_EXPERIMENT_REQUEST_FIELDS}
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
GATE_REQUEST_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "candidate_id",
    "evidence_refs",
    "rationale",
    "evaluator_backend_id",
    "evaluator_evidence_grade",
    "evaluator_execution_mode",
    "evaluator_execution_identity",
    "evaluator_provider",
    "evaluator_model",
    "evaluator_max_tokens",
    "evaluator_temperature",
    "evaluator_reasoning_effort",
    "goal_objective_sha256",
    *CONTROLLER_CONTEXT_FIELDS,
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


def _reject_unknown_fields(value: Mapping[str, Any], allowed: set[str], name: str) -> None:
    unknown = sorted(set(value) - allowed)
    if unknown:
        _fail("INVALID_REQUEST", f"{name} contain unsupported fields", {"fields": unknown})


def _request_string(value: Any, name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        _fail("INVALID_REQUEST", f"{name} must be a non-empty string")
    return value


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


def _non_empty_literal_string(value: Any, name: str) -> str:
    if not isinstance(value, str) or value == "":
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

            CREATE TABLE IF NOT EXISTS episode_actions (
              study_id                   TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id                  TEXT NOT NULL,
              idempotency_key            TEXT NOT NULL,
              operation                  TEXT NOT NULL CHECK (operation = 'open_episode'),
              episode_id                 TEXT NOT NULL,
              hypothesis_id              TEXT NOT NULL,
              candidate_limit            INTEGER NOT NULL CHECK (candidate_limit BETWEEN 2 AND 8),
              controller_lease_id        TEXT NOT NULL,
              controller_generation      INTEGER NOT NULL CHECK (controller_generation BETWEEN 1 AND 9007199254740991),
              harness_session_id         TEXT NOT NULL,
              goal_id                    TEXT NOT NULL,
              expected_revision          INTEGER NOT NULL CHECK (expected_revision BETWEEN 1 AND 9007199254740990),
              committed_revision         INTEGER NOT NULL CHECK (committed_revision = expected_revision + 1 AND committed_revision <= 9007199254740991),
              request_sha256             TEXT NOT NULL,
              request_json               TEXT NOT NULL,
              result_json                TEXT NOT NULL,
              PRIMARY KEY (study_id, action_id),
              UNIQUE (study_id, idempotency_key),
              UNIQUE (study_id, episode_id),
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS episodes (
              study_id             TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position             INTEGER NOT NULL,
              episode_id           TEXT NOT NULL,
              hypothesis_id        TEXT NOT NULL,
              status               TEXT NOT NULL CHECK (status IN ('open', 'selection', 'finalist_selected', 'closed')),
              candidate_limit      INTEGER NOT NULL CHECK (candidate_limit BETWEEN 2 AND 8),
              selected_candidate_id TEXT,
              created_action_id    TEXT NOT NULL,
              created_revision     INTEGER NOT NULL CHECK (created_revision BETWEEN 1 AND 9007199254740991),
              closed_revision      INTEGER CHECK (closed_revision BETWEEN created_revision AND 9007199254740991),
              PRIMARY KEY (study_id, episode_id),
              UNIQUE (study_id, position),
              UNIQUE (study_id, created_action_id),
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id),
              CHECK ((status IN ('open', 'selection') AND selected_candidate_id IS NULL AND closed_revision IS NULL)
                  OR (status = 'finalist_selected' AND selected_candidate_id IS NOT NULL AND closed_revision IS NULL)
                  OR (status = 'closed' AND closed_revision IS NOT NULL))
            ) STRICT;

            CREATE TABLE IF NOT EXISTS pareto_policies (
              study_id                       TEXT PRIMARY KEY REFERENCES studies(id) ON DELETE CASCADE,
              top_k                          INTEGER NOT NULL CHECK (top_k BETWEEN 2 AND 3),
              min_guard_f1_lcb_bps           INTEGER NOT NULL CHECK (min_guard_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_guard_combined_lcb_bps     INTEGER NOT NULL CHECK (min_guard_combined_lcb_bps BETWEEN -10000 AND 10000),
              min_hard_validity_bps          INTEGER NOT NULL CHECK (min_hard_validity_bps BETWEEN 0 AND 10000),
              max_parse_failure_count        INTEGER NOT NULL CHECK (max_parse_failure_count BETWEEN 0 AND 9007199254740991)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS finalist_policies (
              study_id                           TEXT PRIMARY KEY REFERENCES studies(id) ON DELETE CASCADE,
              band_low_mid_boundary_bps           INTEGER NOT NULL CHECK (band_low_mid_boundary_bps BETWEEN 0 AND 10000),
              band_mid_high_enter_bps             INTEGER NOT NULL CHECK (band_mid_high_enter_bps BETWEEN 0 AND 10000),
              band_mid_high_exit_bps              INTEGER NOT NULL CHECK (band_mid_high_exit_bps BETWEEN 0 AND 10000),
              low_band_target_f1_lcb_bps          INTEGER NOT NULL CHECK (low_band_target_f1_lcb_bps BETWEEN -10000 AND 10000),
              mid_band_target_f1_lcb_bps          INTEGER NOT NULL CHECK (mid_band_target_f1_lcb_bps BETWEEN -10000 AND 10000),
              high_band_target_f1_lcb_bps         INTEGER NOT NULL CHECK (high_band_target_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_opt_val_overall_f1_lcb_bps      INTEGER NOT NULL CHECK (min_opt_val_overall_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_opt_val_guard_f1_lcb_bps        INTEGER NOT NULL CHECK (min_opt_val_guard_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_opt_val_overall_combined_lcb_bps INTEGER NOT NULL CHECK (min_opt_val_overall_combined_lcb_bps BETWEEN -10000 AND 10000),
              min_dev_overall_f1_lcb_bps          INTEGER NOT NULL CHECK (min_dev_overall_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_dev_target_f1_lcb_bps           INTEGER NOT NULL CHECK (min_dev_target_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_dev_guard_f1_lcb_bps            INTEGER NOT NULL CHECK (min_dev_guard_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_dev_overall_combined_lcb_bps    INTEGER NOT NULL CHECK (min_dev_overall_combined_lcb_bps BETWEEN -10000 AND 10000),
              min_hard_validity_bps               INTEGER NOT NULL CHECK (min_hard_validity_bps BETWEEN 0 AND 10000),
              max_parse_failure_count             INTEGER NOT NULL CHECK (max_parse_failure_count BETWEEN 0 AND 9007199254740991),
              late_target_f1_lcb_bps              INTEGER NOT NULL CHECK (late_target_f1_lcb_bps BETWEEN -10000 AND 10000),
              late_overall_f1_lcb_bps             INTEGER NOT NULL CHECK (late_overall_f1_lcb_bps BETWEEN -10000 AND 10000),
              late_overall_combined_lcb_bps       INTEGER NOT NULL CHECK (late_overall_combined_lcb_bps BETWEEN -10000 AND 10000),
              late_min_fixed_badcases             INTEGER NOT NULL CHECK (late_min_fixed_badcases BETWEEN 0 AND 9007199254740991),
              late_max_new_regressions            INTEGER NOT NULL CHECK (late_max_new_regressions BETWEEN 0 AND 9007199254740991),
              CHECK (band_mid_high_exit_bps <= band_mid_high_enter_bps),
              CHECK (band_low_mid_boundary_bps <= band_mid_high_exit_bps)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS candidate_pool_actions (
              study_id                   TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id                  TEXT NOT NULL,
              idempotency_key            TEXT NOT NULL,
              operation                  TEXT NOT NULL CHECK (operation IN ('select_candidates', 'select_finalist')),
              episode_id                 TEXT NOT NULL,
              controller_lease_id        TEXT NOT NULL,
              controller_generation      INTEGER NOT NULL CHECK (controller_generation BETWEEN 1 AND 9007199254740991),
              harness_session_id         TEXT NOT NULL,
              goal_id                    TEXT NOT NULL,
              expected_revision          INTEGER NOT NULL CHECK (expected_revision BETWEEN 1 AND 9007199254740990),
              committed_revision         INTEGER NOT NULL CHECK (committed_revision = expected_revision + 1 AND committed_revision <= 9007199254740991),
              request_sha256             TEXT NOT NULL,
              request_json               TEXT NOT NULL,
              result_json                TEXT NOT NULL,
              report_ref                 TEXT NOT NULL REFERENCES artifact_objects(ref),
              report_sha256              TEXT NOT NULL,
              PRIMARY KEY (study_id, action_id),
              UNIQUE (study_id, idempotency_key),
              UNIQUE (study_id, episode_id, operation),
              FOREIGN KEY (study_id, episode_id) REFERENCES episodes(study_id, episode_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS candidate_rankings (
              study_id        TEXT NOT NULL,
              episode_id      TEXT NOT NULL,
              stage           TEXT NOT NULL CHECK (stage IN ('screen', 'pareto')),
              candidate_id    TEXT NOT NULL,
              rank            INTEGER,
              selected        INTEGER NOT NULL CHECK (selected IN (0, 1)),
              frontier        INTEGER NOT NULL CHECK (frontier IN (0, 1)),
              metrics_json    TEXT NOT NULL,
              reason_codes_json TEXT NOT NULL,
              action_id       TEXT NOT NULL,
              PRIMARY KEY (study_id, episode_id, stage, candidate_id),
              UNIQUE (study_id, episode_id, stage, rank),
              FOREIGN KEY (study_id, episode_id) REFERENCES episodes(study_id, episode_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, candidate_id) REFERENCES candidates(study_id, candidate_id)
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
              kind              TEXT NOT NULL CHECK (kind IN ('checkpoint_prompt', 'dataset_source', 'screen_manifest', 'selection_manifest', 'dev_manifest', 'protected_manifest', 'candidate_prompt', 'evaluation_evidence', 'finalist_evaluation_evidence', 'protected_evaluation_evidence', 'causal_evidence', 'pareto_report', 'finalist_report')),
              media_type        TEXT NOT NULL,
              byte_size         INTEGER NOT NULL CHECK (byte_size BETWEEN 0 AND 67108864),
              created_action_id TEXT NOT NULL
            ) STRICT;

            CREATE TABLE IF NOT EXISTS artifact_refs (
              study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position INTEGER NOT NULL,
              ref      TEXT NOT NULL,
              PRIMARY KEY (study_id, ref),
              UNIQUE (study_id, position)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS dataset_source_handles (
              handle_id          TEXT PRIMARY KEY,
              harness_session_id TEXT NOT NULL,
              workspace_id       TEXT NOT NULL,
              workspace_root     TEXT NOT NULL,
              canonical_path     TEXT NOT NULL,
              relative_path      TEXT NOT NULL,
              size_bytes         INTEGER NOT NULL CHECK (size_bytes BETWEEN 0 AND 67108864),
              mtime_ns           INTEGER NOT NULL,
              device             INTEGER NOT NULL,
              inode              INTEGER NOT NULL,
              stat_fingerprint   TEXT NOT NULL,
              created_at         INTEGER NOT NULL,
              expires_at         INTEGER NOT NULL CHECK (expires_at > created_at),
              UNIQUE (harness_session_id, workspace_id, canonical_path, stat_fingerprint)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS dataset_import_previews (
              preview_id          TEXT PRIMARY KEY,
              study_id            TEXT NOT NULL,
              harness_session_id  TEXT NOT NULL,
              workspace_id        TEXT NOT NULL,
              source_handles_json TEXT NOT NULL,
              source_fingerprint  TEXT NOT NULL,
              template_sha256     TEXT NOT NULL,
              summary_json        TEXT NOT NULL,
              created_at          INTEGER NOT NULL,
              expires_at          INTEGER NOT NULL CHECK (expires_at > created_at),
              status              TEXT NOT NULL CHECK (status IN ('ready', 'committed', 'expired'))
            ) STRICT;

            CREATE TABLE IF NOT EXISTS dataset_import_actions (
              study_id            TEXT NOT NULL,
              action_id           TEXT NOT NULL,
              idempotency_key     TEXT NOT NULL,
              preview_id          TEXT NOT NULL REFERENCES dataset_import_previews(preview_id),
              harness_session_id  TEXT NOT NULL,
              workspace_id        TEXT NOT NULL,
              request_sha256      TEXT NOT NULL,
              result_json         TEXT NOT NULL,
              committed_revision  INTEGER NOT NULL CHECK (committed_revision BETWEEN 1 AND 9007199254740991),
              PRIMARY KEY (study_id, action_id),
              UNIQUE (study_id, idempotency_key),
              UNIQUE (preview_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS study_dataset_sources (
              study_id            TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              split               TEXT NOT NULL CHECK (split IN ('opt_train', 'opt_val', 'dev', 'protected')),
              source_artifact_ref TEXT NOT NULL REFERENCES artifact_objects(ref),
              source_sha256       TEXT NOT NULL,
              sample_count        INTEGER NOT NULL CHECK (sample_count BETWEEN 1 AND 20000),
              line_count          INTEGER NOT NULL CHECK (line_count BETWEEN sample_count AND 9007199254740991),
              byte_size           INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 67108864),
              PRIMARY KEY (study_id, split),
              UNIQUE (study_id, source_artifact_ref)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS candidate_actions (
              study_id                   TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id                  TEXT NOT NULL,
              idempotency_key            TEXT NOT NULL,
              operation                  TEXT NOT NULL CHECK (operation = 'materialize_candidate'),
              episode_id                 TEXT NOT NULL,
              hypothesis_id              TEXT NOT NULL,
              candidate_id               TEXT NOT NULL,
              candidate_ordinal          INTEGER NOT NULL CHECK (candidate_ordinal BETWEEN 1 AND 8),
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
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id),
              FOREIGN KEY (study_id, episode_id) REFERENCES episodes(study_id, episode_id)
            ) STRICT;

            CREATE UNIQUE INDEX IF NOT EXISTS candidate_actions_one_prepared
            ON candidate_actions(study_id) WHERE status = 'prepared';

            CREATE TABLE IF NOT EXISTS candidates (
              study_id             TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position             INTEGER NOT NULL,
              candidate_id         TEXT NOT NULL,
              episode_id           TEXT NOT NULL,
              candidate_ordinal    INTEGER NOT NULL CHECK (candidate_ordinal BETWEEN 1 AND 8),
              hypothesis_id        TEXT NOT NULL,
              status               TEXT NOT NULL CHECK (status IN ('materialized', 'screen_passed', 'screen_rejected', 'shortlisted', 'screened_out', 'evaluated', 'pareto_rejected', 'finalist', 'ineligible', 'gate_ready', 'promoted', 'vetoed')),
              generation           INTEGER NOT NULL CHECK (generation BETWEEN 1 AND 9007199254740991),
              prompt_artifact_ref  TEXT NOT NULL REFERENCES artifact_objects(ref),
              prompt_sha256        TEXT NOT NULL,
              created_action_id    TEXT NOT NULL,
              created_revision     INTEGER NOT NULL CHECK (created_revision BETWEEN 1 AND 9007199254740991),
              PRIMARY KEY (study_id, candidate_id),
              UNIQUE (study_id, position),
              UNIQUE (study_id, created_action_id),
              UNIQUE (study_id, episode_id, candidate_ordinal),
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id),
              FOREIGN KEY (study_id, episode_id) REFERENCES episodes(study_id, episode_id)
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

            CREATE TABLE IF NOT EXISTS screen_manifests (
              study_id          TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              manifest_id       TEXT NOT NULL,
              manifest_ref      TEXT NOT NULL REFERENCES artifact_objects(ref),
              manifest_sha256   TEXT NOT NULL,
              task              TEXT NOT NULL CHECK (task = 'segmentation_boundaries'),
              repeat_count      INTEGER NOT NULL CHECK (repeat_count = 1),
              sample_count      INTEGER NOT NULL CHECK (sample_count BETWEEN 1 AND 64),
              min_overall_f1_delta_bps INTEGER NOT NULL CHECK (min_overall_f1_delta_bps BETWEEN -10000 AND 10000),
              min_target_f1_delta_bps INTEGER NOT NULL CHECK (min_target_f1_delta_bps BETWEEN -10000 AND 10000),
              min_guard_f1_delta_bps INTEGER NOT NULL CHECK (min_guard_f1_delta_bps BETWEEN -10000 AND 10000),
              min_hard_validity_delta_bps INTEGER NOT NULL CHECK (min_hard_validity_delta_bps BETWEEN -10000 AND 10000),
              max_parse_failure_count INTEGER NOT NULL CHECK (max_parse_failure_count BETWEEN 0 AND 9007199254740991),
              max_new_regression_rate_bps INTEGER NOT NULL CHECK (max_new_regression_rate_bps BETWEEN 0 AND 10000),
              new_regression_policy TEXT NOT NULL CHECK (new_regression_policy IN ('hard_veto', 'advisory')),
              require_positive_direction INTEGER NOT NULL CHECK (require_positive_direction IN (0, 1)),
              PRIMARY KEY (study_id, manifest_id),
              UNIQUE (study_id, manifest_ref)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS screen_samples (
              study_id                TEXT NOT NULL,
              manifest_id             TEXT NOT NULL,
              position                INTEGER NOT NULL,
              sample_id               TEXT NOT NULL,
              input_text              TEXT NOT NULL,
              expected_segments_json  TEXT NOT NULL,
              cluster_id              TEXT,
              PRIMARY KEY (study_id, manifest_id, sample_id),
              UNIQUE (study_id, manifest_id, position),
              FOREIGN KEY (study_id, manifest_id) REFERENCES screen_manifests(study_id, manifest_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, cluster_id) REFERENCES failure_clusters(study_id, cluster_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS selection_manifests (
              study_id          TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              manifest_id       TEXT NOT NULL,
              manifest_ref      TEXT NOT NULL REFERENCES artifact_objects(ref),
              manifest_sha256   TEXT NOT NULL,
              task              TEXT NOT NULL CHECK (task = 'segmentation_boundaries'),
              repeat_count      INTEGER NOT NULL CHECK (repeat_count BETWEEN 3 AND 5),
              sample_count      INTEGER NOT NULL CHECK (sample_count BETWEEN 1 AND 64),
              min_overall_f1_lcb_bps INTEGER NOT NULL CHECK (min_overall_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_target_f1_lcb_bps INTEGER NOT NULL CHECK (min_target_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_guard_f1_lcb_bps INTEGER NOT NULL CHECK (min_guard_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_overall_combined_lcb_bps INTEGER NOT NULL CHECK (min_overall_combined_lcb_bps BETWEEN -10000 AND 10000),
              min_hard_validity_bps INTEGER NOT NULL CHECK (min_hard_validity_bps BETWEEN 0 AND 10000),
              max_parse_failure_count INTEGER NOT NULL CHECK (max_parse_failure_count BETWEEN 0 AND 9007199254740991),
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

            CREATE TABLE IF NOT EXISTS dev_manifests (
              study_id          TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              manifest_id       TEXT NOT NULL,
              manifest_ref      TEXT NOT NULL REFERENCES artifact_objects(ref),
              manifest_sha256   TEXT NOT NULL,
              task              TEXT NOT NULL CHECK (task = 'segmentation_boundaries'),
              repeat_count      INTEGER NOT NULL CHECK (repeat_count BETWEEN 3 AND 5),
              sample_count      INTEGER NOT NULL CHECK (sample_count BETWEEN 1 AND 64),
              PRIMARY KEY (study_id, manifest_id),
              UNIQUE (study_id, manifest_ref)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS dev_samples (
              study_id                TEXT NOT NULL,
              manifest_id             TEXT NOT NULL,
              position                INTEGER NOT NULL,
              sample_id               TEXT NOT NULL,
              input_text              TEXT NOT NULL,
              expected_segments_json  TEXT NOT NULL,
              cluster_id              TEXT,
              PRIMARY KEY (study_id, manifest_id, sample_id),
              UNIQUE (study_id, manifest_id, position),
              FOREIGN KEY (study_id, manifest_id) REFERENCES dev_manifests(study_id, manifest_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, cluster_id) REFERENCES failure_clusters(study_id, cluster_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS protected_manifests (
              study_id                    TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              manifest_id                 TEXT NOT NULL,
              manifest_ref                TEXT NOT NULL REFERENCES artifact_objects(ref),
              manifest_sha256             TEXT NOT NULL,
              task                        TEXT NOT NULL CHECK (task = 'segmentation_boundaries'),
              repeat_count                INTEGER NOT NULL CHECK (repeat_count BETWEEN 3 AND 5),
              sample_count                INTEGER NOT NULL CHECK (sample_count BETWEEN 1 AND 64),
              min_overall_f1_lcb_bps      INTEGER NOT NULL CHECK (min_overall_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_target_f1_lcb_bps       INTEGER NOT NULL CHECK (min_target_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_guard_f1_lcb_bps        INTEGER NOT NULL CHECK (min_guard_f1_lcb_bps BETWEEN -10000 AND 10000),
              min_overall_combined_lcb_bps INTEGER NOT NULL CHECK (min_overall_combined_lcb_bps BETWEEN -10000 AND 10000),
              min_hard_validity_bps       INTEGER NOT NULL CHECK (min_hard_validity_bps BETWEEN 0 AND 10000),
              max_parse_failure_count     INTEGER NOT NULL CHECK (max_parse_failure_count BETWEEN 0 AND 9007199254740991),
              PRIMARY KEY (study_id, manifest_id),
              UNIQUE (study_id, manifest_ref)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS protected_samples (
              study_id                TEXT NOT NULL,
              manifest_id             TEXT NOT NULL,
              position                INTEGER NOT NULL,
              sample_id               TEXT NOT NULL,
              input_text              TEXT NOT NULL,
              expected_segments_json  TEXT NOT NULL,
              cluster_id              TEXT,
              PRIMARY KEY (study_id, manifest_id, sample_id),
              UNIQUE (study_id, manifest_id, position),
              FOREIGN KEY (study_id, manifest_id) REFERENCES protected_manifests(study_id, manifest_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, cluster_id) REFERENCES failure_clusters(study_id, cluster_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS evaluation_runs (
              study_id            TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position            INTEGER NOT NULL,
              evaluation_run_id   TEXT NOT NULL,
              candidate_id        TEXT NOT NULL,
              evaluation_scope    TEXT NOT NULL CHECK (evaluation_scope IN ('screen', 'selection', 'development', 'protected')),
              evaluation_profile  TEXT NOT NULL,
              checkpoint_prompt_ref TEXT,
              candidate_prompt_ref  TEXT,
              screen_manifest_id TEXT,
              screen_manifest_sha256 TEXT,
              selection_manifest_id TEXT,
              selection_manifest_sha256 TEXT,
              dev_manifest_id TEXT,
              dev_manifest_sha256 TEXT,
              protected_manifest_id TEXT,
              protected_manifest_sha256 TEXT,
              goal_objective_sha256 TEXT,
              evaluator_backend_id TEXT,
              evaluator_evidence_grade TEXT CHECK (evaluator_evidence_grade IS NULL OR evaluator_evidence_grade IN ('advisory', 'authoritative')),
              evaluator_execution_mode TEXT CHECK (evaluator_execution_mode IS NULL OR evaluator_execution_mode IN ('online', 'batch')),
              evaluator_execution_identity_json TEXT,
              evaluator_provider  TEXT,
              evaluator_model     TEXT,
              evaluator_max_tokens INTEGER CHECK (evaluator_max_tokens BETWEEN 1 AND 9007199254740991),
              evaluator_temperature REAL CHECK (evaluator_temperature IS NULL OR (evaluator_temperature >= 0.0 AND evaluator_temperature <= 2.0)),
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
              FOREIGN KEY (study_id, candidate_id) REFERENCES candidates(study_id, candidate_id),
              FOREIGN KEY (study_id, screen_manifest_id) REFERENCES screen_manifests(study_id, manifest_id),
              FOREIGN KEY (study_id, selection_manifest_id) REFERENCES selection_manifests(study_id, manifest_id),
              FOREIGN KEY (study_id, dev_manifest_id) REFERENCES dev_manifests(study_id, manifest_id),
              FOREIGN KEY (study_id, protected_manifest_id) REFERENCES protected_manifests(study_id, manifest_id),
              CHECK ((evaluation_scope = 'screen' AND evaluation_profile = 'static-v1'
                      AND checkpoint_prompt_ref IS NULL AND candidate_prompt_ref IS NULL
                      AND screen_manifest_id IS NULL AND screen_manifest_sha256 IS NULL
                      AND selection_manifest_id IS NULL AND selection_manifest_sha256 IS NULL
                      AND dev_manifest_id IS NULL AND dev_manifest_sha256 IS NULL
                      AND protected_manifest_id IS NULL AND protected_manifest_sha256 IS NULL
                      AND goal_objective_sha256 IS NULL
                      AND evaluator_backend_id IS NULL AND evaluator_evidence_grade IS NULL
                      AND evaluator_execution_mode IS NULL AND evaluator_execution_identity_json IS NULL
                      AND evaluator_provider IS NULL AND evaluator_model IS NULL
                      AND evaluator_max_tokens IS NULL AND evaluator_temperature IS NULL
                      AND evaluator_reasoning_effort IS NULL)
                  OR (evaluation_scope = 'screen' AND evaluation_profile = 'opt-train-screen-v1'
                      AND checkpoint_prompt_ref IS NOT NULL AND candidate_prompt_ref IS NOT NULL
                      AND screen_manifest_id IS NOT NULL AND screen_manifest_sha256 IS NOT NULL
                      AND selection_manifest_id IS NULL AND selection_manifest_sha256 IS NULL
                      AND dev_manifest_id IS NULL AND dev_manifest_sha256 IS NULL
                      AND protected_manifest_id IS NULL AND protected_manifest_sha256 IS NULL
                      AND goal_objective_sha256 IS NULL
                      AND evaluator_backend_id IS NOT NULL AND evaluator_evidence_grade IS NOT NULL
                      AND evaluator_execution_mode IS NOT NULL AND evaluator_execution_identity_json IS NOT NULL
                      AND evaluator_provider IS NOT NULL AND evaluator_model IS NOT NULL
                      AND evaluator_max_tokens IS NOT NULL)
                  OR (evaluation_scope = 'selection' AND evaluation_profile = 'selection-v1'
                      AND checkpoint_prompt_ref IS NOT NULL AND candidate_prompt_ref IS NOT NULL
                      AND screen_manifest_id IS NULL AND screen_manifest_sha256 IS NULL
                      AND selection_manifest_id IS NOT NULL AND selection_manifest_sha256 IS NOT NULL
                      AND dev_manifest_id IS NULL AND dev_manifest_sha256 IS NULL
                      AND protected_manifest_id IS NULL AND protected_manifest_sha256 IS NULL
                      AND goal_objective_sha256 IS NULL
                      AND evaluator_backend_id IS NOT NULL AND evaluator_evidence_grade IS NOT NULL
                      AND evaluator_execution_mode IS NOT NULL AND evaluator_execution_identity_json IS NOT NULL
                      AND evaluator_provider IS NOT NULL AND evaluator_model IS NOT NULL
                      AND evaluator_max_tokens IS NOT NULL)
                  OR (evaluation_scope = 'development' AND evaluation_profile = 'dev-v1'
                      AND checkpoint_prompt_ref IS NOT NULL AND candidate_prompt_ref IS NOT NULL
                      AND screen_manifest_id IS NULL AND screen_manifest_sha256 IS NULL
                      AND selection_manifest_id IS NULL AND selection_manifest_sha256 IS NULL
                      AND dev_manifest_id IS NOT NULL AND dev_manifest_sha256 IS NOT NULL
                      AND protected_manifest_id IS NULL AND protected_manifest_sha256 IS NULL
                      AND goal_objective_sha256 IS NULL
                      AND evaluator_backend_id IS NOT NULL AND evaluator_evidence_grade IS NOT NULL
                      AND evaluator_execution_mode IS NOT NULL AND evaluator_execution_identity_json IS NOT NULL
                      AND evaluator_provider IS NOT NULL AND evaluator_model IS NOT NULL
                      AND evaluator_max_tokens IS NOT NULL)
                  OR (evaluation_scope = 'protected' AND evaluation_profile = 'protected-v1'
                      AND checkpoint_prompt_ref IS NOT NULL AND candidate_prompt_ref IS NOT NULL
                      AND screen_manifest_id IS NULL AND screen_manifest_sha256 IS NULL
                      AND selection_manifest_id IS NULL AND selection_manifest_sha256 IS NULL
                      AND dev_manifest_id IS NULL AND dev_manifest_sha256 IS NULL
                      AND protected_manifest_id IS NOT NULL AND protected_manifest_sha256 IS NOT NULL
                      AND goal_objective_sha256 IS NOT NULL
                      AND evaluator_backend_id IS NOT NULL AND evaluator_evidence_grade IS NOT NULL
                      AND evaluator_execution_mode IS NOT NULL AND evaluator_execution_identity_json IS NOT NULL
                      AND evaluator_provider IS NOT NULL AND evaluator_model IS NOT NULL
                      AND evaluator_max_tokens IS NOT NULL)),
              CHECK ((status IN ('prepared', 'running') AND settled_revision IS NULL AND metrics_json IS NULL AND evidence_ref IS NULL AND reason_code IS NULL)
                  OR (status = 'completed' AND settled_revision IS NOT NULL AND metrics_json IS NOT NULL AND evidence_ref IS NOT NULL AND reason_code IS NULL)
                  OR (status IN ('killed', 'failed') AND settled_revision IS NOT NULL AND metrics_json IS NULL AND evidence_ref IS NULL AND reason_code IS NOT NULL))
            ) STRICT;

            CREATE UNIQUE INDEX IF NOT EXISTS evaluation_runs_one_active
            ON evaluation_runs(study_id) WHERE status IN ('prepared', 'running');

            CREATE UNIQUE INDEX IF NOT EXISTS evaluation_runs_one_screen
            ON evaluation_runs(study_id, candidate_id, evaluation_profile, COALESCE(evaluator_evidence_grade, 'static'))
            WHERE evaluation_scope = 'screen';

            CREATE UNIQUE INDEX IF NOT EXISTS evaluation_runs_one_selection
            ON evaluation_runs(study_id, candidate_id, evaluation_profile)
            WHERE evaluation_scope = 'selection';

            CREATE UNIQUE INDEX IF NOT EXISTS evaluation_runs_one_development
            ON evaluation_runs(study_id, candidate_id, evaluation_profile)
            WHERE evaluation_scope = 'development';

            CREATE TABLE IF NOT EXISTS evaluation_actions (
              study_id                   TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id                  TEXT NOT NULL,
              idempotency_key            TEXT NOT NULL,
              operation                  TEXT NOT NULL CHECK (operation IN ('screen_candidate', 'evaluate_candidate', 'evaluate_finalist', 'request_gate', 'recover')),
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

            CREATE TABLE IF NOT EXISTS causal_ledger_entries (
              study_id             TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              evaluation_run_id    TEXT NOT NULL,
              candidate_id         TEXT NOT NULL,
              hypothesis_id        TEXT NOT NULL,
              hypothesis_outcome   TEXT NOT NULL CHECK (hypothesis_outcome IN ('supported', 'rejected', 'inconclusive')),
              aligned_sample_count INTEGER NOT NULL CHECK (aligned_sample_count BETWEEN 1 AND 9007199254740991),
              outcome_counts_json  TEXT NOT NULL,
              cluster_outcomes_json TEXT NOT NULL,
              evidence_ref         TEXT NOT NULL REFERENCES artifact_objects(ref),
              evidence_sha256      TEXT NOT NULL,
              committed_revision   INTEGER NOT NULL CHECK (committed_revision BETWEEN 1 AND 9007199254740991),
              PRIMARY KEY (study_id, evaluation_run_id),
              FOREIGN KEY (study_id, evaluation_run_id) REFERENCES evaluation_runs(study_id, evaluation_run_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, candidate_id) REFERENCES candidates(study_id, candidate_id),
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS finalist_decisions (
              study_id             TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              evaluation_run_id    TEXT NOT NULL,
              candidate_id         TEXT NOT NULL,
              episode_id           TEXT NOT NULL,
              decision             TEXT NOT NULL CHECK (decision IN ('eligible', 'reject')),
              reason_code          TEXT NOT NULL,
              gate_band            TEXT NOT NULL CHECK (gate_band IN ('low', 'mid', 'high')),
              reason_codes_json    TEXT NOT NULL,
              opt_val_evidence_ref TEXT NOT NULL REFERENCES artifact_objects(ref),
              dev_evidence_ref     TEXT NOT NULL REFERENCES artifact_objects(ref),
              decision_hash        TEXT NOT NULL,
              report_ref           TEXT NOT NULL REFERENCES artifact_objects(ref),
              committed_revision   INTEGER NOT NULL CHECK (committed_revision BETWEEN 1 AND 9007199254740991),
              PRIMARY KEY (study_id, evaluation_run_id),
              FOREIGN KEY (study_id, evaluation_run_id) REFERENCES evaluation_runs(study_id, evaluation_run_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, candidate_id) REFERENCES candidates(study_id, candidate_id),
              FOREIGN KEY (study_id, episode_id) REFERENCES episodes(study_id, episode_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS directive_actions (
              study_id                   TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              action_id                  TEXT NOT NULL,
              idempotency_key            TEXT NOT NULL,
              operation                  TEXT NOT NULL CHECK (operation IN ('continue', 'reframe_hypothesis', 'switch_domain', 'mark_exhausted')),
              directive_id               TEXT NOT NULL,
              episode_id                 TEXT NOT NULL,
              hypothesis_id              TEXT NOT NULL,
              controller_lease_id        TEXT NOT NULL,
              controller_generation      INTEGER NOT NULL CHECK (controller_generation BETWEEN 1 AND 9007199254740991),
              harness_session_id         TEXT NOT NULL,
              goal_id                    TEXT NOT NULL,
              expected_revision          INTEGER NOT NULL CHECK (expected_revision BETWEEN 1 AND 9007199254740990),
              committed_revision         INTEGER NOT NULL CHECK (committed_revision = expected_revision + 1 AND committed_revision <= 9007199254740991),
              request_sha256             TEXT NOT NULL,
              request_json               TEXT NOT NULL,
              result_json                TEXT NOT NULL,
              PRIMARY KEY (study_id, action_id),
              UNIQUE (study_id, idempotency_key),
              UNIQUE (study_id, directive_id),
              FOREIGN KEY (study_id, episode_id) REFERENCES episodes(study_id, episode_id),
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS continuation_directives (
              study_id                   TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              position                   INTEGER NOT NULL,
              directive_id               TEXT NOT NULL,
              action_id                  TEXT NOT NULL,
              operation                  TEXT NOT NULL CHECK (operation IN ('continue', 'reframe_hypothesis', 'switch_domain', 'mark_exhausted')),
              episode_id                 TEXT NOT NULL,
              hypothesis_id              TEXT NOT NULL,
              target_cluster_ids_json    TEXT NOT NULL,
              evidence_refs_json         TEXT NOT NULL,
              rationale                  TEXT NOT NULL,
              next_action                TEXT NOT NULL CHECK (next_action IN ('open_episode', 'revise_hypothesis', 'propose_hypothesis', 'stop')),
              committed_revision         INTEGER NOT NULL CHECK (committed_revision BETWEEN 1 AND 9007199254740991),
              PRIMARY KEY (study_id, directive_id),
              UNIQUE (study_id, position),
              UNIQUE (study_id, action_id),
              FOREIGN KEY (study_id, episode_id) REFERENCES episodes(study_id, episode_id),
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS gate_decisions (
              study_id                 TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
              evaluation_run_id        TEXT NOT NULL,
              candidate_id             TEXT NOT NULL,
              decision                 TEXT NOT NULL CHECK (decision IN ('pass', 'veto')),
              reason_code              TEXT NOT NULL,
              repeat_count             INTEGER NOT NULL CHECK (repeat_count BETWEEN 3 AND 5),
              metrics_json             TEXT NOT NULL,
              decision_hash            TEXT NOT NULL,
              evidence_ref             TEXT NOT NULL REFERENCES artifact_objects(ref),
              committed_revision       INTEGER NOT NULL CHECK (committed_revision BETWEEN 1 AND 9007199254740991),
              PRIMARY KEY (study_id, evaluation_run_id),
              FOREIGN KEY (study_id, evaluation_run_id) REFERENCES evaluation_runs(study_id, evaluation_run_id) ON DELETE CASCADE,
              FOREIGN KEY (study_id, candidate_id) REFERENCES candidates(study_id, candidate_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS promotions (
              study_id             TEXT PRIMARY KEY REFERENCES studies(id) ON DELETE CASCADE,
              candidate_id         TEXT NOT NULL,
              evaluation_run_id    TEXT NOT NULL,
              prompt_artifact_ref  TEXT NOT NULL REFERENCES artifact_objects(ref),
              prompt_sha256        TEXT NOT NULL,
              protected_decision_hash TEXT NOT NULL,
              promoted_revision    INTEGER NOT NULL CHECK (promoted_revision BETWEEN 1 AND 9007199254740991),
              FOREIGN KEY (study_id, candidate_id) REFERENCES candidates(study_id, candidate_id),
              FOREIGN KEY (study_id, evaluation_run_id) REFERENCES evaluation_runs(study_id, evaluation_run_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS completion_certificates (
              study_id                  TEXT PRIMARY KEY REFERENCES studies(id) ON DELETE CASCADE,
              certificate_id            TEXT NOT NULL UNIQUE,
              certificate_sha256        TEXT NOT NULL UNIQUE,
              study_revision            INTEGER NOT NULL CHECK (study_revision BETWEEN 1 AND 9007199254740991),
              terminal_state            TEXT NOT NULL CHECK (terminal_state = 'completed'),
              outcome                   TEXT NOT NULL CHECK (outcome = 'promoted'),
              candidate_id              TEXT NOT NULL,
              evaluation_run_id         TEXT NOT NULL,
              harness_session_id        TEXT NOT NULL,
              goal_id                   TEXT NOT NULL,
              goal_objective_sha256     TEXT NOT NULL,
              metrics_summary_sha256    TEXT NOT NULL,
              protected_decision_sha256 TEXT NOT NULL,
              budget_audit_sha256       TEXT NOT NULL,
              artifact_manifest_sha256  TEXT NOT NULL,
              payload_json              TEXT NOT NULL,
              FOREIGN KEY (study_id, candidate_id) REFERENCES candidates(study_id, candidate_id),
              FOREIGN KEY (study_id, evaluation_run_id) REFERENCES evaluation_runs(study_id, evaluation_run_id)
            ) STRICT;

            CREATE TABLE IF NOT EXISTS exhaustion_certificates (
              study_id                       TEXT PRIMARY KEY REFERENCES studies(id) ON DELETE CASCADE,
              certificate_id                 TEXT NOT NULL UNIQUE,
              certificate_sha256             TEXT NOT NULL UNIQUE,
              study_revision                 INTEGER NOT NULL CHECK (study_revision BETWEEN 1 AND 9007199254740991),
              terminal_state                 TEXT NOT NULL CHECK (terminal_state = 'exhausted'),
              outcome                        TEXT NOT NULL CHECK (outcome = 'exhausted'),
              directive_id                   TEXT NOT NULL,
              episode_id                     TEXT NOT NULL,
              hypothesis_id                  TEXT NOT NULL,
              reason_codes_json              TEXT NOT NULL,
              insufficient_budget_names_json TEXT NOT NULL,
              harness_session_id             TEXT NOT NULL,
              goal_id                        TEXT NOT NULL,
              goal_objective_sha256          TEXT NOT NULL,
              exhaustion_summary_sha256      TEXT NOT NULL,
              budget_audit_sha256            TEXT NOT NULL,
              artifact_manifest_sha256       TEXT NOT NULL,
              payload_json                   TEXT NOT NULL,
              UNIQUE (study_id, directive_id),
              FOREIGN KEY (study_id, directive_id) REFERENCES continuation_directives(study_id, directive_id),
              FOREIGN KEY (study_id, episode_id) REFERENCES episodes(study_id, episode_id),
              FOREIGN KEY (study_id, hypothesis_id) REFERENCES hypotheses(study_id, hypothesis_id)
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
        screen_manifest = self.artifacts.put_text(
            "screen_manifest",
            json.dumps(
                normalized["screen_manifest"],
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            ),
            max_bytes=MAX_SCREEN_MANIFEST_BYTES,
        )
        manifest = self.artifacts.put_text(
            "selection_manifest",
            json.dumps(
                normalized["selection_manifest"],
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            ),
            max_bytes=MAX_SELECTION_MANIFEST_BYTES,
        )
        dev_manifest = self.artifacts.put_text(
            "dev_manifest",
            json.dumps(
                normalized["dev_manifest"],
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            ),
            max_bytes=MAX_DEV_MANIFEST_BYTES,
        )
        protected_manifest = self.artifacts.put_text(
            "protected_manifest",
            json.dumps(
                normalized["protected_manifest"],
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            ),
            max_bytes=MAX_PROTECTED_MANIFEST_BYTES,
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
            self._insert_rows(
                study_id, normalized, checkpoint, screen_manifest, manifest, dev_manifest, protected_manifest
            )
            db.commit()
            return {"study_id": study_id, "revision": study["revision"], "created": True}
        except Exception:
            db.rollback()
            raise

    def list_dataset_sources(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Register bounded opaque handles for JSONL files in one owned Workspace."""

        _reject_unknown_fields(
            request,
            {"workspace_root", "workspace_id", "harness_session_id", "query"},
            "dataset_sources request",
        )
        workspace_root = _request_string(request.get("workspace_root"), "workspace_root")
        workspace_id = self._controller_identity(request.get("workspace_id"), "workspace_id", "INVALID_REQUEST")
        harness_session_id = self._controller_identity(
            request.get("harness_session_id"), "harness_session_id", "INVALID_REQUEST"
        )
        query = request.get("query", "")
        if not isinstance(query, str) or len(query) > 256:
            _fail("INVALID_REQUEST", "dataset source query must be a string of at most 256 characters")
        discovered = list_workspace_datasets(
            workspace_root, query, max_results=MAX_DATASET_FILES + 1
        )
        truncated = len(discovered) > MAX_DATASET_FILES
        files = discovered[:MAX_DATASET_FILES]
        now = int(time.time())
        results: list[dict[str, Any]] = []
        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            for source in files:
                existing = db.execute(
                    """
                    SELECT handle_id FROM dataset_source_handles
                    WHERE harness_session_id = ? AND workspace_id = ?
                      AND canonical_path = ? AND stat_fingerprint = ?
                    """,
                    (
                        harness_session_id,
                        workspace_id,
                        source.canonical_path,
                        source.stat_fingerprint,
                    ),
                ).fetchone()
                handle_id = (
                    str(existing["handle_id"])
                    if existing is not None
                    else f"dataset-source-{secrets.token_hex(32)}"
                )
                db.execute(
                    """
                    INSERT INTO dataset_source_handles
                      (handle_id, harness_session_id, workspace_id, workspace_root,
                       canonical_path, relative_path, size_bytes, mtime_ns, device,
                       inode, stat_fingerprint, created_at, expires_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(harness_session_id, workspace_id, canonical_path, stat_fingerprint)
                    DO UPDATE SET expires_at = excluded.expires_at
                    """,
                    (
                        handle_id,
                        harness_session_id,
                        workspace_id,
                        workspace_root,
                        source.canonical_path,
                        source.relative_path,
                        source.size_bytes,
                        source.mtime_ns,
                        source.device,
                        source.inode,
                        source.stat_fingerprint,
                        now,
                        now + DATASET_HANDLE_TTL_SECONDS,
                    ),
                )
                results.append(
                    {
                        "handle_id": handle_id,
                        "relative_path": source.relative_path,
                        "size_bytes": source.size_bytes,
                        "stat_fingerprint": source.stat_fingerprint,
                    }
                )
            db.commit()
        except Exception:
            db.rollback()
            raise
        return {"sources": results, "truncated": truncated}

    def preview_dataset_import(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Validate four selected JSONL sources and persist a short-lived import fence."""

        _reject_unknown_fields(
            request,
            {
                "study_id",
                "workspace_id",
                "harness_session_id",
                "source_handle_ids",
                "template_file",
            },
            "dataset_import_preview request",
        )
        study_id = _request_string(request.get("study_id"), "study_id")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        workspace_id = self._controller_identity(request.get("workspace_id"), "workspace_id", "INVALID_REQUEST")
        harness_session_id = self._controller_identity(
            request.get("harness_session_id"), "harness_session_id", "INVALID_REQUEST"
        )
        template_file = _request_string(request.get("template_file"), "template_file")
        handles = self._normalize_dataset_source_handles(request.get("source_handle_ids"))
        if self._connection.execute("SELECT 1 FROM studies WHERE id = ?", (study_id,)).fetchone() is not None:
            _fail("STUDY_ALREADY_EXISTS", "study already exists", {"study_id": study_id})
        parsed = self._read_dataset_sources(
            handles,
            harness_session_id=harness_session_id,
            workspace_id=workspace_id,
        )
        template = self._load_import_template(template_file)
        template_sha256 = _canonical_hash(template)
        overlaps = overlap_summary(parsed)
        source_hash = source_fingerprint(parsed)
        split_summaries = {
            split: {
                "sample_count": len(dataset.samples),
                "line_count": dataset.line_count,
                "byte_size": dataset.byte_size,
                "issue_count": len(dataset.issues),
                "issues": list(dataset.issues),
                "source_sha256": dataset.source_sha256,
            }
            for split, dataset in parsed.items()
        }
        source_valid = all(dataset.valid for dataset in parsed.values()) and not overlaps
        if source_valid:
            self._build_import_seed(study_id, template, parsed)
        estimated_budget, budget_requirements = self._estimate_import_budget(parsed, template)
        budget_shortfalls = (
            self._import_budget_shortfalls(template, budget_requirements)
            if source_valid
            else []
        )
        valid = source_valid and not budget_shortfalls
        preview_id = f"dataset-preview-{secrets.token_hex(32)}"
        now = int(time.time())
        summary = {
            "schema_version": 2,
            "preview_id": preview_id,
            "study_id": study_id,
            "workspace_id": workspace_id,
            "source_fingerprint": source_hash,
            "valid": valid,
            "splits": split_summaries,
            "overlaps": list(overlaps),
            "estimated_minimum_budget": estimated_budget,
            "budget_shortfalls": budget_shortfalls,
            "expires_at": now + DATASET_PREVIEW_TTL_SECONDS,
        }
        self._connection.execute(
            """
            INSERT INTO dataset_import_previews
              (preview_id, study_id, harness_session_id, workspace_id,
               source_handles_json, source_fingerprint, template_sha256, summary_json,
               created_at, expires_at, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready')
            """,
            (
                preview_id,
                study_id,
                harness_session_id,
                workspace_id,
                json.dumps(handles, sort_keys=True, separators=(",", ":")),
                source_hash,
                template_sha256,
                json.dumps(summary, sort_keys=True, separators=(",", ":")),
                now,
                now + DATASET_PREVIEW_TTL_SECONDS,
            ),
        )
        self._connection.commit()
        return summary

    def commit_dataset_import(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Create one Study atomically from a validated dataset import preview."""

        _reject_unknown_fields(
            request,
            {
                "study_id",
                "workspace_id",
                "harness_session_id",
                "preview_id",
                "source_fingerprint",
                "idempotency_key",
                "template_file",
            },
            "dataset_import_commit request",
        )
        study_id = _request_string(request.get("study_id"), "study_id")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        workspace_id = self._controller_identity(request.get("workspace_id"), "workspace_id", "INVALID_REQUEST")
        harness_session_id = self._controller_identity(
            request.get("harness_session_id"), "harness_session_id", "INVALID_REQUEST"
        )
        preview_id = _request_string(request.get("preview_id"), "preview_id")
        if not DATASET_IMPORT_PREVIEW_PATTERN.fullmatch(preview_id):
            _fail("INVALID_REQUEST", "preview_id has an invalid format")
        expected_fingerprint = _request_string(
            request.get("source_fingerprint"), "source_fingerprint"
        )
        if not SHA256_PATTERN.fullmatch(expected_fingerprint):
            _fail("INVALID_REQUEST", "source_fingerprint must be a lowercase SHA-256")
        idempotency_key = _request_string(request.get("idempotency_key"), "idempotency_key")
        if not IDEMPOTENCY_KEY_PATTERN.fullmatch(idempotency_key):
            _fail("INVALID_IDEMPOTENCY_KEY", "idempotency_key has an invalid format")
        template_file = _request_string(request.get("template_file"), "template_file")
        canonical_request = {
            "study_id": study_id,
            "workspace_id": workspace_id,
            "harness_session_id": harness_session_id,
            "preview_id": preview_id,
            "source_fingerprint": expected_fingerprint,
            "idempotency_key": idempotency_key,
        }
        request_hash = _canonical_hash(canonical_request)
        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            replay = db.execute(
                "SELECT request_sha256, result_json FROM dataset_import_actions WHERE study_id = ? AND idempotency_key = ?",
                (study_id, idempotency_key),
            ).fetchone()
            if replay is not None:
                if str(replay["request_sha256"]) != request_hash:
                    _fail("IDEMPOTENCY_CONFLICT", "idempotency key was already used with another request")
                result = json.loads(str(replay["result_json"]))
                db.commit()
                return result
            if db.execute("SELECT 1 FROM studies WHERE id = ?", (study_id,)).fetchone() is not None:
                _fail("STUDY_ALREADY_EXISTS", "study already exists", {"study_id": study_id})
            preview = db.execute(
                "SELECT * FROM dataset_import_previews WHERE preview_id = ?",
                (preview_id,),
            ).fetchone()
            now = int(time.time())
            if preview is None:
                _fail("DATASET_IMPORT_PREVIEW_STALE", "dataset import preview does not exist")
            if (
                str(preview["study_id"]) != study_id
                or str(preview["workspace_id"]) != workspace_id
                or str(preview["harness_session_id"]) != harness_session_id
                or str(preview["status"]) != "ready"
                or int(preview["expires_at"]) < now
                or str(preview["source_fingerprint"]) != expected_fingerprint
            ):
                _fail("DATASET_IMPORT_PREVIEW_STALE", "dataset import preview is stale or belongs to another owner")
            summary = json.loads(str(preview["summary_json"]))
            if not isinstance(summary, dict) or summary.get("valid") is not True:
                if isinstance(summary, dict) and summary.get("budget_shortfalls"):
                    _fail(
                        "DATASET_BUDGET_INSUFFICIENT",
                        "dataset import template cannot fund the minimum complete Candidate funnel",
                        {
                            "budget_names": [
                                str(item["name"])
                                for item in summary["budget_shortfalls"]
                                if isinstance(item, dict) and "name" in item
                            ]
                        },
                    )
                _fail("DATASET_SCHEMA_INVALID", "dataset import preview contains validation failures")
            handles = json.loads(str(preview["source_handles_json"]))
            parsed = self._read_dataset_sources(
                self._normalize_dataset_source_handles(handles),
                harness_session_id=harness_session_id,
                workspace_id=workspace_id,
            )
            if source_fingerprint(parsed) != expected_fingerprint:
                _fail("DATASET_SOURCE_CHANGED", "dataset sources changed after preview")
            template = self._load_import_template(template_file)
            if _canonical_hash(template) != str(preview["template_sha256"]):
                _fail("DATASET_IMPORT_PREVIEW_STALE", "dataset import template changed after preview")
            normalized = self._build_import_seed(study_id, template, parsed)
            source_artifacts: dict[str, ArtifactRecord] = {}
            for split, dataset in parsed.items():
                source_row = self._dataset_source_row(handles[split])
                data = read_workspace_dataset(self._dataset_file_from_row(source_row))
                if hashlib.sha256(data).hexdigest() != dataset.source_sha256:
                    _fail(
                        "DATASET_SOURCE_CHANGED",
                        "dataset source changed while the import was committing",
                    )
                source_artifacts[split] = self.artifacts.put_text(
                    "dataset_source",
                    data.decode("utf-8"),
                    max_bytes=67_108_864,
                )
            checkpoint = self.artifacts.put_text(
                "checkpoint_prompt",
                normalized["study"]["checkpoint_prompt"],
                max_bytes=MAX_CANDIDATE_PROMPT_BYTES,
            )
            screen_manifest = self._put_manifest_artifact("screen_manifest", normalized["screen_manifest"], MAX_SCREEN_MANIFEST_BYTES)
            selection_manifest = self._put_manifest_artifact("selection_manifest", normalized["selection_manifest"], MAX_SELECTION_MANIFEST_BYTES)
            dev_manifest = self._put_manifest_artifact("dev_manifest", normalized["dev_manifest"], MAX_DEV_MANIFEST_BYTES)
            protected_manifest = self._put_manifest_artifact("protected_manifest", normalized["protected_manifest"], MAX_PROTECTED_MANIFEST_BYTES)
            seed_hash = _canonical_hash(normalized)
            db.execute(
                """
                INSERT INTO studies
                  (id, revision, state, objective, prompt_artifact_ref, prompt_sha256,
                   aggregate_metrics_json, seed_sha256)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    normalized["study"]["revision"],
                    normalized["study"]["state"],
                    normalized["study"]["objective"],
                    checkpoint.ref,
                    normalized["study"]["prompt_sha256"],
                    json.dumps(normalized["study"]["aggregate_metrics"], sort_keys=True, separators=(",", ":")),
                    seed_hash,
                ),
            )
            action_id = f"dataset-import-action-{hashlib.sha256(request_hash.encode('ascii')).hexdigest()}"
            for split, artifact in source_artifacts.items():
                self._register_artifact(artifact, "application/x-ndjson; charset=utf-8", action_id)
                dataset = parsed[split]
                db.execute(
                    """
                    INSERT INTO study_dataset_sources
                      (study_id, split, source_artifact_ref, source_sha256,
                       sample_count, line_count, byte_size)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        study_id, split, artifact.ref, dataset.source_sha256,
                        len(dataset.samples), dataset.line_count, dataset.byte_size,
                    ),
                )
            self._insert_rows(
                study_id,
                normalized,
                checkpoint,
                screen_manifest,
                selection_manifest,
                dev_manifest,
                protected_manifest,
            )
            result = {
                "schema_version": 1,
                "action_id": action_id,
                "study_id": study_id,
                "revision": int(normalized["study"]["revision"]),
                "workspace_id": workspace_id,
                "sample_counts": {
                    split: len(dataset.samples) for split, dataset in parsed.items()
                },
                "source_fingerprint": expected_fingerprint,
            }
            db.execute(
                """
                INSERT INTO dataset_import_actions
                  (study_id, action_id, idempotency_key, preview_id,
                   harness_session_id, workspace_id, request_sha256,
                   result_json, committed_revision)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    action_id,
                    idempotency_key,
                    preview_id,
                    harness_session_id,
                    workspace_id,
                    request_hash,
                    json.dumps(result, sort_keys=True, separators=(",", ":")),
                    int(normalized["study"]["revision"]),
                ),
            )
            db.execute(
                "UPDATE dataset_import_previews SET status = 'committed' WHERE preview_id = ?",
                (preview_id,),
            )
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise

    def _dataset_source_row(self, handle_id: Any) -> sqlite3.Row:
        handle = _request_string(handle_id, "dataset source handle")
        if not DATASET_SOURCE_HANDLE_PATTERN.fullmatch(handle):
            _fail("INVALID_REQUEST", "dataset source handle has an invalid format")
        row = self._connection.execute(
            "SELECT * FROM dataset_source_handles WHERE handle_id = ?", (handle,)
        ).fetchone()
        if row is None:
            _fail("DATASET_SOURCE_NOT_FOUND", "dataset source handle does not exist")
        return row

    @staticmethod
    def _dataset_file_from_row(row: Mapping[str, Any]) -> DatasetFile:
        return DatasetFile(
            relative_path=str(row["relative_path"]),
            canonical_path=str(row["canonical_path"]),
            size_bytes=int(row["size_bytes"]),
            mtime_ns=int(row["mtime_ns"]),
            device=int(row["device"]),
            inode=int(row["inode"]),
            stat_fingerprint=str(row["stat_fingerprint"]),
        )

    @staticmethod
    def _normalize_dataset_source_handles(value: Any) -> dict[str, str]:
        handles = _object(value, "source_handle_ids")
        if set(handles) != set(DATASET_SPLITS):
            _fail("INVALID_REQUEST", "source_handle_ids must contain exactly opt_train, opt_val, dev, and protected")
        normalized = {split: _request_string(handles.get(split), f"source_handle_ids.{split}") for split in DATASET_SPLITS}
        if len(set(normalized.values())) != len(DATASET_SPLITS):
            _fail("DATASET_SPLIT_OVERLAP", "each dataset split must use a distinct source handle")
        return normalized

    def _read_dataset_sources(
        self,
        handles: Mapping[str, str],
        *,
        harness_session_id: str,
        workspace_id: str,
    ) -> dict[str, ParsedDataset]:
        parsed: dict[str, ParsedDataset] = {}
        now = int(time.time())
        for split in DATASET_SPLITS:
            row = self._dataset_source_row(handles[split])
            if (
                str(row["harness_session_id"]) != harness_session_id
                or str(row["workspace_id"]) != workspace_id
                or int(row["expires_at"]) < now
            ):
                _fail("DATASET_SOURCE_EXPIRED", "dataset source handle is expired or belongs to another owner")
            current = inspect_workspace_file(str(row["workspace_root"]), str(row["relative_path"]))
            if (
                current.canonical_path != str(row["canonical_path"])
                or current.stat_fingerprint != str(row["stat_fingerprint"])
            ):
                _fail("DATASET_SOURCE_CHANGED", "dataset source changed after it was selected")
            parsed[split] = parse_dataset_jsonl(read_workspace_dataset(current))
        return parsed

    def _load_import_template(self, template_file: str) -> dict[str, Any]:
        try:
            value = json.loads(Path(template_file).read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise KernelError("INVALID_SEED", "dataset import template cannot be read") from error
        if not isinstance(value, dict):
            _fail("INVALID_SEED", "dataset import template must be an object")
        return value

    def _build_import_seed(
        self,
        study_id: str,
        template: Mapping[str, Any],
        parsed: Mapping[str, ParsedDataset],
    ) -> dict[str, Any]:
        study_template = _object(template.get("study"), "study")
        checkpoint_prompt = _string(study_template.get("checkpoint_prompt"), "study.checkpoint_prompt")
        prompt_sha256 = hashlib.sha256(checkpoint_prompt.encode("utf-8")).hexdigest()
        cluster_counts: dict[str, int] = {}
        manifests: dict[str, dict[str, Any]] = {}
        manifest_map = {
            "opt_train": ("screen_manifest", "screen"),
            "opt_val": ("selection_manifest", "selection"),
            "dev": ("dev_manifest", "dev"),
            "protected": ("protected_manifest", "protected"),
        }
        for split, (template_key, prefix) in manifest_map.items():
            source = parsed[split]
            if not source.valid:
                _fail("DATASET_SCHEMA_INVALID", f"{split} contains invalid JSONL records")
            rows = [
                {
                    "sample_id": str(sample["sample_id"]),
                    "input": str(sample["input"]),
                    "expected_segments": list(sample["expected_segments"]),
                    "cluster_id": sample["cluster_id"],
                }
                for sample in source.samples
            ]
            if len(rows) < 2:
                _fail("DATASET_SCHEMA_INVALID", f"{split} requires at least two valid samples")
            if all(row["cluster_id"] is not None for row in rows):
                rows[-1]["cluster_id"] = None
            elif all(row["cluster_id"] is None for row in rows):
                rows[0]["cluster_id"] = "cluster-imported"
            for row in rows:
                cluster_id = row["cluster_id"]
                if cluster_id is not None:
                    cluster_counts[str(cluster_id)] = cluster_counts.get(str(cluster_id), 0) + (1 if split == "opt_train" else 0)
            source_manifest = dict(_object(template.get(template_key), template_key))
            source_manifest["manifest_id"] = f"{prefix}-{study_id}"
            source_manifest["samples"] = rows
            manifests[template_key] = source_manifest
        if not cluster_counts:
            cluster_counts["cluster-imported"] = len(parsed["opt_train"].samples)
        total_train = len(parsed["opt_train"].samples)
        evidence_ref = f"artifact:sha256:{hashlib.sha256(f'import:{study_id}:clusters'.encode('utf-8')).hexdigest()}"
        failure_clusters = [
            {
                "cluster_id": cluster_id,
                "label": cluster_id.removeprefix("cluster-").replace("-", " "),
                "count": count,
                "rate_bps": (count * 10_000 + total_train // 2) // total_train,
                "evidence_ref": evidence_ref,
            }
            for cluster_id, count in sorted(cluster_counts.items())
        ]
        raw = {
            "schema_version": 1,
            "study": {
                "id": study_id,
                "revision": 1,
                "state": "ready",
                "objective": _string(study_template.get("objective"), "study.objective"),
                "checkpoint_prompt": checkpoint_prompt,
                "prompt_sha256": prompt_sha256,
                "aggregate_metrics": {
                    "imported_opt_train_samples": len(parsed["opt_train"].samples),
                    "imported_opt_val_samples": len(parsed["opt_val"].samples),
                    "imported_dev_samples": len(parsed["dev"].samples),
                    "imported_protected_samples": len(parsed["protected"].samples),
                },
            },
            "failure_clusters": failure_clusters,
            "hypotheses": [],
            "episodes": [],
            "pareto_policy": template.get("pareto_policy"),
            "finalist_policy": template.get("finalist_policy"),
            "budgets": [
                {**dict(_object(value, "budgets[]")), "used": 0}
                for value in _array(template.get("budgets"), "budgets")
            ],
            "artifact_refs": [evidence_ref],
            **manifests,
        }
        return self._normalize_seed(raw)

    @staticmethod
    def _estimate_import_budget(
        parsed: Mapping[str, ParsedDataset],
        template: Mapping[str, Any],
    ) -> tuple[dict[str, int], tuple[tuple[str, int], ...]]:
        """Estimate the minimum complete two-Candidate funnel for imported data."""

        repeat_counts = {
            name: _integer(
                _object(template.get(key), key).get("repeat_count"),
                f"{key}.repeat_count",
            )
            for name, key in (
                ("screen", "screen_manifest"),
                ("selection", "selection_manifest"),
                ("development", "dev_manifest"),
                ("protected", "protected_manifest"),
            )
        }
        profile = FunnelProfile(
            candidate_limit=2,
            top_k=_integer(
                _object(template.get("pareto_policy"), "pareto_policy").get("top_k"),
                "pareto_policy.top_k",
            ),
            screen_sample_count=len(parsed["opt_train"].samples),
            screen_repeat_count=repeat_counts["screen"],
            selection_sample_count=len(parsed["opt_val"].samples),
            selection_repeat_count=repeat_counts["selection"],
            dev_sample_count=len(parsed["dev"].samples),
            dev_repeat_count=repeat_counts["development"],
            protected_sample_count=len(parsed["protected"].samples),
            protected_repeat_count=repeat_counts["protected"],
        )
        requirements = minimum_funnel_requirements(profile)
        required = dict(requirements)
        protected_samples = (
            2 * profile.protected_sample_count * profile.protected_repeat_count
        )
        estimate = {
            "screening_samples": required["screening_samples"],
            "selection_samples": required["selection_samples"],
            "development_samples": required["development_samples"],
            "protected_samples": protected_samples,
            "inference_requests": (
                required["screening_samples"]
                + required["selection_samples"]
                + required["development_samples"]
                + protected_samples
            ),
        }
        return estimate, requirements

    @staticmethod
    def _import_budget_shortfalls(
        template: Mapping[str, Any],
        requirements: Sequence[tuple[str, int]],
    ) -> list[dict[str, int | str]]:
        """Compare the trusted template limits with one minimum complete funnel."""

        configured: dict[str, tuple[int, int]] = {}
        for index, value in enumerate(_array(template.get("budgets"), "budgets")):
            budget = _object(value, f"budgets[{index}]")
            name = _string(budget.get("name"), f"budgets[{index}].name")
            hard_limit = _integer(
                budget.get("hard_limit"), f"budgets[{index}].hard_limit"
            )
            used = _integer(budget.get("used", 0), f"budgets[{index}].used")
            configured[name] = (hard_limit, used)
        shortfalls: list[dict[str, int | str]] = []
        for name, required in requirements:
            hard_limit, _used = configured.get(name, (0, 0))
            available = hard_limit
            if available < required:
                shortfalls.append({
                    "name": name,
                    "required": required,
                    "available": available,
                    "shortfall": required - available,
                })
        return shortfalls

    def _put_manifest_artifact(self, kind: str, manifest: Mapping[str, Any], max_bytes: int) -> ArtifactRecord:
        return self.artifacts.put_text(
            kind,
            json.dumps(manifest, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
            max_bytes=max_bytes,
        )

    def _register_artifact(self, artifact: ArtifactRecord, media_type: str, action_id: str) -> None:
        existing = self._connection.execute(
            "SELECT sha256, kind, media_type, byte_size FROM artifact_objects WHERE ref = ?",
            (artifact.ref,),
        ).fetchone()
        if existing is not None:
            if (
                str(existing["sha256"]) != artifact.sha256
                or str(existing["kind"]) != artifact.kind
                or str(existing["media_type"]) != media_type
                or int(existing["byte_size"]) != artifact.byte_size
            ):
                _fail("ARTIFACT_INTEGRITY_ERROR", "Artifact metadata conflicts with existing content")
            return
        self._connection.execute(
            """
            INSERT INTO artifact_objects
              (ref, sha256, kind, media_type, byte_size, created_action_id)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (artifact.ref, artifact.sha256, artifact.kind, media_type, artifact.byte_size, action_id),
        )

    def _insert_rows(
        self,
        study_id: str,
        seed: Mapping[str, Any],
        checkpoint: ArtifactRecord,
        screen_manifest: ArtifactRecord,
        manifest: ArtifactRecord,
        dev_manifest: ArtifactRecord,
        protected_manifest: ArtifactRecord,
    ) -> None:
        db = self._connection
        for artifact, media_type, action_id in (
            (checkpoint, "text/plain; charset=utf-8", f"seed:{study_id}:checkpoint"),
            (screen_manifest, "application/json; charset=utf-8", f"seed:{study_id}:screen-manifest"),
            (manifest, "application/json; charset=utf-8", f"seed:{study_id}:selection-manifest"),
            (dev_manifest, "application/json; charset=utf-8", f"seed:{study_id}:dev-manifest"),
            (protected_manifest, "application/json; charset=utf-8", f"seed:{study_id}:protected-manifest"),
        ):
            self._register_artifact(artifact, media_type, action_id)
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
        for position, episode in enumerate(seed["episodes"]):
            db.execute(
                """
                INSERT INTO episodes
                  (study_id, position, episode_id, hypothesis_id, status,
                   candidate_limit, selected_candidate_id, created_action_id,
                   created_revision, closed_revision)
                VALUES (?, ?, ?, ?, 'open', ?, NULL, ?, ?, NULL)
                """,
                (
                    study_id,
                    position,
                    episode["episode_id"],
                    episode["hypothesis_id"],
                    episode["candidate_limit"],
                    f"seed:{study_id}:episode:{position}",
                    episode["created_revision"],
                ),
            )
        pareto = seed["pareto_policy"]
        db.execute(
            "INSERT INTO pareto_policies VALUES (?, ?, ?, ?, ?, ?)",
            (
                study_id,
                pareto["top_k"],
                pareto["min_guard_f1_lcb_bps"],
                pareto["min_guard_combined_lcb_bps"],
                pareto["min_hard_validity_bps"],
                pareto["max_parse_failure_count"],
            ),
        )
        finalist = seed["finalist_policy"]
        db.execute(
            """
            INSERT INTO finalist_policies VALUES (
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            )
            """,
            (
                study_id,
                finalist["band_low_mid_boundary_bps"],
                finalist["band_mid_high_enter_bps"],
                finalist["band_mid_high_exit_bps"],
                finalist["low_band_target_f1_lcb_bps"],
                finalist["mid_band_target_f1_lcb_bps"],
                finalist["high_band_target_f1_lcb_bps"],
                finalist["min_opt_val_overall_f1_lcb_bps"],
                finalist["min_opt_val_guard_f1_lcb_bps"],
                finalist["min_opt_val_overall_combined_lcb_bps"],
                finalist["min_dev_overall_f1_lcb_bps"],
                finalist["min_dev_target_f1_lcb_bps"],
                finalist["min_dev_guard_f1_lcb_bps"],
                finalist["min_dev_overall_combined_lcb_bps"],
                finalist["min_hard_validity_bps"],
                finalist["max_parse_failure_count"],
                finalist["late_target_f1_lcb_bps"],
                finalist["late_overall_f1_lcb_bps"],
                finalist["late_overall_combined_lcb_bps"],
                finalist["late_min_fixed_badcases"],
                finalist["late_max_new_regressions"],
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
        screen = seed["screen_manifest"]
        screen_policy = screen["policy"]
        db.execute(
            """
            INSERT INTO screen_manifests
              (study_id, manifest_id, manifest_ref, manifest_sha256, task,
               repeat_count, sample_count, min_overall_f1_delta_bps,
               min_target_f1_delta_bps, min_guard_f1_delta_bps,
               min_hard_validity_delta_bps, max_parse_failure_count,
               max_new_regression_rate_bps, new_regression_policy,
               require_positive_direction)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                study_id,
                screen["manifest_id"],
                screen_manifest.ref,
                screen_manifest.sha256,
                screen["task"],
                screen["repeat_count"],
                len(screen["samples"]),
                screen_policy["min_overall_f1_delta_bps"],
                screen_policy["min_target_f1_delta_bps"],
                screen_policy["min_guard_f1_delta_bps"],
                screen_policy["min_hard_validity_delta_bps"],
                screen_policy["max_parse_failure_count"],
                screen_policy["max_new_regression_rate_bps"],
                screen_policy["new_regression_policy"],
                int(screen_policy["require_positive_direction"]),
            ),
        )
        for position, sample in enumerate(screen["samples"]):
            db.execute(
                """
                INSERT INTO screen_samples
                  (study_id, manifest_id, position, sample_id, input_text,
                   expected_segments_json, cluster_id)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    screen["manifest_id"],
                    position,
                    sample["sample_id"],
                    sample["input"],
                    json.dumps(sample["expected_segments"], ensure_ascii=False, separators=(",", ":")),
                    sample["cluster_id"],
                ),
            )
        selection_manifest = seed["selection_manifest"]
        db.execute(
            """
            INSERT INTO selection_manifests
              (study_id, manifest_id, manifest_ref, manifest_sha256, task,
               repeat_count, sample_count, min_overall_f1_lcb_bps,
               min_target_f1_lcb_bps, min_guard_f1_lcb_bps,
               min_overall_combined_lcb_bps, min_hard_validity_bps,
               max_parse_failure_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                study_id,
                selection_manifest["manifest_id"],
                manifest.ref,
                manifest.sha256,
                selection_manifest["task"],
                selection_manifest["repeat_count"],
                len(selection_manifest["samples"]),
                selection_manifest["policy"]["min_overall_f1_lcb_bps"],
                selection_manifest["policy"]["min_target_f1_lcb_bps"],
                selection_manifest["policy"]["min_guard_f1_lcb_bps"],
                selection_manifest["policy"]["min_overall_combined_lcb_bps"],
                selection_manifest["policy"]["min_hard_validity_bps"],
                selection_manifest["policy"]["max_parse_failure_count"],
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
        dev = seed["dev_manifest"]
        db.execute(
            """
            INSERT INTO dev_manifests
              (study_id, manifest_id, manifest_ref, manifest_sha256, task,
               repeat_count, sample_count)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                study_id,
                dev["manifest_id"],
                dev_manifest.ref,
                dev_manifest.sha256,
                dev["task"],
                dev["repeat_count"],
                len(dev["samples"]),
            ),
        )
        for position, sample in enumerate(dev["samples"]):
            db.execute(
                """
                INSERT INTO dev_samples
                  (study_id, manifest_id, position, sample_id, input_text,
                   expected_segments_json, cluster_id)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    dev["manifest_id"],
                    position,
                    sample["sample_id"],
                    sample["input"],
                    json.dumps(sample["expected_segments"], ensure_ascii=False, separators=(",", ":")),
                    sample["cluster_id"],
                ),
            )
        protected = seed["protected_manifest"]
        policy = protected["policy"]
        db.execute(
            """
            INSERT INTO protected_manifests
              (study_id, manifest_id, manifest_ref, manifest_sha256, task,
               repeat_count, sample_count, min_overall_f1_lcb_bps,
               min_target_f1_lcb_bps, min_guard_f1_lcb_bps,
               min_overall_combined_lcb_bps, min_hard_validity_bps,
               max_parse_failure_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                study_id,
                protected["manifest_id"],
                protected_manifest.ref,
                protected_manifest.sha256,
                protected["task"],
                protected["repeat_count"],
                len(protected["samples"]),
                policy["min_overall_f1_lcb_bps"],
                policy["min_target_f1_lcb_bps"],
                policy["min_guard_f1_lcb_bps"],
                policy["min_overall_combined_lcb_bps"],
                policy["min_hard_validity_bps"],
                policy["max_parse_failure_count"],
            ),
        )
        for position, sample in enumerate(protected["samples"]):
            db.execute(
                """
                INSERT INTO protected_samples
                  (study_id, manifest_id, position, sample_id, input_text,
                   expected_segments_json, cluster_id)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    protected["manifest_id"],
                    position,
                    sample["sample_id"],
                    sample["input"],
                    json.dumps(sample["expected_segments"], ensure_ascii=False, separators=(",", ":")),
                    sample["cluster_id"],
                ),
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
            "episodes": [],
            "pareto_policy": {},
            "finalist_policy": {},
            "budgets": [],
            "artifact_refs": [],
            "screen_manifest": {},
            "selection_manifest": {},
            "dev_manifest": {},
            "protected_manifest": {},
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
        hypothesis_ids = {item["hypothesis_id"] for item in normalized["hypotheses"]}
        episode_ids: set[str] = set()
        for index, value in enumerate(_array(raw.get("episodes", []), "episodes")):
            episode = _object(value, f"episodes[{index}]")
            episode_id = _string(episode.get("episode_id"), f"episodes[{index}].episode_id")
            if not EPISODE_ID_PATTERN.fullmatch(episode_id) or episode_id in episode_ids:
                _fail("INVALID_SEED", f"episodes[{index}].episode_id is invalid or duplicated")
            episode_ids.add(episode_id)
            hypothesis_id = _string(
                episode.get("hypothesis_id"), f"episodes[{index}].hypothesis_id"
            )
            if hypothesis_id not in hypothesis_ids:
                _fail("INVALID_SEED", f"episodes[{index}] references an unknown hypothesis")
            candidate_limit = _integer(
                episode.get("candidate_limit"),
                f"episodes[{index}].candidate_limit",
                minimum=2,
            )
            if candidate_limit > MAX_EPISODE_CANDIDATES:
                _fail(
                    "INVALID_SEED",
                    f"episodes[{index}].candidate_limit cannot exceed {MAX_EPISODE_CANDIDATES}",
                )
            created_revision = _integer(
                episode.get("created_revision"),
                f"episodes[{index}].created_revision",
                minimum=1,
            )
            if created_revision > normalized["study"]["revision"]:
                _fail("INVALID_SEED", f"episodes[{index}].created_revision exceeds Study revision")
            normalized["episodes"].append(
                {
                    "episode_id": episode_id,
                    "hypothesis_id": hypothesis_id,
                    "candidate_limit": candidate_limit,
                    "created_revision": created_revision,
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
        cluster_ids = {item["cluster_id"] for item in normalized["failure_clusters"]}
        normalized["screen_manifest"] = self._normalize_dataset_manifest(
            raw.get("screen_manifest"),
            name="screen_manifest",
            manifest_pattern=SCREEN_MANIFEST_ID_PATTERN,
            sample_pattern=SCREEN_SAMPLE_ID_PATTERN,
            minimum_repeat_count=1,
            maximum_repeat_count=MAX_SCREEN_REPEAT_COUNT,
            maximum_samples=MAX_SCREEN_SAMPLES,
            maximum_bytes=MAX_SCREEN_MANIFEST_BYTES,
            cluster_ids=cluster_ids,
            require_target_guard=True,
            policy=self._normalize_screen_policy(
                _object(raw.get("screen_manifest"), "screen_manifest").get("policy"),
                "screen_manifest.policy",
            ),
        )
        normalized["selection_manifest"] = self._normalize_dataset_manifest(
            raw.get("selection_manifest"),
            name="selection_manifest",
            manifest_pattern=SELECTION_MANIFEST_ID_PATTERN,
            sample_pattern=SELECTION_SAMPLE_ID_PATTERN,
            minimum_repeat_count=3,
            maximum_repeat_count=MAX_SELECTION_REPEAT_COUNT,
            maximum_samples=MAX_SELECTION_SAMPLES,
            maximum_bytes=MAX_SELECTION_MANIFEST_BYTES,
            cluster_ids=cluster_ids,
            require_target_guard=False,
            policy=self._normalize_paired_gate_policy(
                _object(raw.get("selection_manifest"), "selection_manifest").get("policy"),
                "selection_manifest.policy",
            ),
        )
        normalized["dev_manifest"] = self._normalize_dataset_manifest(
            raw.get("dev_manifest"),
            name="dev_manifest",
            manifest_pattern=DEV_MANIFEST_ID_PATTERN,
            sample_pattern=DEV_SAMPLE_ID_PATTERN,
            minimum_repeat_count=3,
            maximum_repeat_count=MAX_DEV_REPEAT_COUNT,
            maximum_samples=MAX_DEV_SAMPLES,
            maximum_bytes=MAX_DEV_MANIFEST_BYTES,
            cluster_ids=cluster_ids,
            require_target_guard=True,
            policy=None,
        )
        normalized["protected_manifest"] = self._normalize_dataset_manifest(
            raw.get("protected_manifest"),
            name="protected_manifest",
            manifest_pattern=PROTECTED_MANIFEST_ID_PATTERN,
            sample_pattern=PROTECTED_SAMPLE_ID_PATTERN,
            minimum_repeat_count=3,
            maximum_repeat_count=MAX_PROTECTED_REPEAT_COUNT,
            maximum_samples=MAX_PROTECTED_SAMPLES,
            maximum_bytes=MAX_PROTECTED_MANIFEST_BYTES,
            cluster_ids=cluster_ids,
            require_target_guard=True,
            policy=self._normalize_paired_gate_policy(
                _object(raw.get("protected_manifest"), "protected_manifest").get("policy"),
                "protected_manifest.policy",
            ),
        )
        self._validate_dataset_split_isolation({
            "screen": normalized["screen_manifest"],
            "selection": normalized["selection_manifest"],
            "development": normalized["dev_manifest"],
            "protected": normalized["protected_manifest"],
        })
        pareto = _object(raw.get("pareto_policy"), "pareto_policy")
        top_k = _integer(pareto.get("top_k"), "pareto_policy.top_k", minimum=2)
        if top_k > 3:
            _fail("INVALID_SEED", "pareto_policy.top_k cannot exceed 3")
        normalized_pareto: dict[str, int] = {"top_k": top_k}
        for field in ("min_guard_f1_lcb_bps", "min_guard_combined_lcb_bps"):
            threshold = pareto.get(field)
            if isinstance(threshold, bool) or not isinstance(threshold, int) or not -10_000 <= threshold <= 10_000:
                _fail("INVALID_SEED", f"pareto_policy.{field} must be between -10000 and 10000")
            normalized_pareto[field] = threshold
        normalized_pareto["min_hard_validity_bps"] = _integer(
            pareto.get("min_hard_validity_bps"), "pareto_policy.min_hard_validity_bps"
        )
        if normalized_pareto["min_hard_validity_bps"] > 10_000:
            _fail("INVALID_SEED", "pareto_policy.min_hard_validity_bps cannot exceed 10000")
        normalized_pareto["max_parse_failure_count"] = _integer(
            pareto.get("max_parse_failure_count"), "pareto_policy.max_parse_failure_count"
        )
        normalized["pareto_policy"] = normalized_pareto
        finalist = _object(raw.get("finalist_policy"), "finalist_policy")
        signed_fields = (
            "low_band_target_f1_lcb_bps",
            "mid_band_target_f1_lcb_bps",
            "high_band_target_f1_lcb_bps",
            "min_opt_val_overall_f1_lcb_bps",
            "min_opt_val_guard_f1_lcb_bps",
            "min_opt_val_overall_combined_lcb_bps",
            "min_dev_overall_f1_lcb_bps",
            "min_dev_target_f1_lcb_bps",
            "min_dev_guard_f1_lcb_bps",
            "min_dev_overall_combined_lcb_bps",
            "late_target_f1_lcb_bps",
            "late_overall_f1_lcb_bps",
            "late_overall_combined_lcb_bps",
        )
        normalized_finalist: dict[str, int] = {}
        for field in (
            "band_low_mid_boundary_bps",
            "band_mid_high_enter_bps",
            "band_mid_high_exit_bps",
            "min_hard_validity_bps",
        ):
            value = _integer(finalist.get(field), f"finalist_policy.{field}")
            if value > 10_000:
                _fail("INVALID_SEED", f"finalist_policy.{field} cannot exceed 10000")
            normalized_finalist[field] = value
        if not (
            normalized_finalist["band_low_mid_boundary_bps"]
            <= normalized_finalist["band_mid_high_exit_bps"]
            <= normalized_finalist["band_mid_high_enter_bps"]
        ):
            _fail("INVALID_SEED", "finalist_policy band thresholds are inconsistent")
        for field in signed_fields:
            value = finalist.get(field)
            if isinstance(value, bool) or not isinstance(value, int) or not -10_000 <= value <= 10_000:
                _fail("INVALID_SEED", f"finalist_policy.{field} must be between -10000 and 10000")
            normalized_finalist[field] = value
        for field in (
            "max_parse_failure_count",
            "late_min_fixed_badcases",
            "late_max_new_regressions",
        ):
            normalized_finalist[field] = _integer(
                finalist.get(field), f"finalist_policy.{field}"
            )
        normalized["finalist_policy"] = normalized_finalist
        return normalized

    def _normalize_dataset_manifest(
        self,
        value: Any,
        *,
        name: str,
        manifest_pattern: re.Pattern[str],
        sample_pattern: re.Pattern[str],
        minimum_repeat_count: int,
        maximum_repeat_count: int,
        maximum_samples: int,
        maximum_bytes: int,
        cluster_ids: set[str],
        require_target_guard: bool,
        policy: dict[str, Any] | None,
    ) -> dict[str, Any]:
        """Normalize one trusted segmentation dataset manifest."""

        manifest = _object(value, name)
        manifest_id = _string(manifest.get("manifest_id"), f"{name}.manifest_id")
        if not manifest_pattern.fullmatch(manifest_id):
            _fail("INVALID_SEED", f"{name}.manifest_id has an invalid format")
        task = _string(manifest.get("task"), f"{name}.task")
        if task != "segmentation_boundaries":
            _fail("INVALID_SEED", f"{name}.task is unsupported")
        repeat_count = _integer(
            manifest.get("repeat_count"), f"{name}.repeat_count", minimum=minimum_repeat_count
        )
        if repeat_count > maximum_repeat_count:
            _fail(
                "INVALID_SEED",
                f"{name}.repeat_count cannot exceed {maximum_repeat_count}",
            )
        raw_samples = _array(manifest.get("samples"), f"{name}.samples")
        if not raw_samples or len(raw_samples) > maximum_samples:
            _fail(
                "INVALID_SEED",
                f"{name}.samples must contain 1..{maximum_samples} entries",
            )
        samples: list[dict[str, Any]] = []
        sample_ids: set[str] = set()
        for index, value in enumerate(raw_samples):
            sample = _object(value, f"{name}.samples[{index}]")
            sample_id = _string(sample.get("sample_id"), f"{name}.samples[{index}].sample_id")
            if not sample_pattern.fullmatch(sample_id) or sample_id in sample_ids:
                _fail(
                    "INVALID_SEED",
                    f"{name}.samples[{index}].sample_id is invalid or duplicated",
                )
            sample_ids.add(sample_id)
            input_text = _string(sample.get("input"), f"{name}.samples[{index}].input")
            if len(_utf8_bytes(input_text, f"{name} sample input", "INVALID_SEED")) > MAX_SELECTION_INPUT_BYTES:
                _fail(
                    "INVALID_SEED",
                    f"{name}.samples[{index}].input exceeds its byte limit",
                )
            expected_raw = _array(
                sample.get("expected_segments"),
                f"{name}.samples[{index}].expected_segments",
            )
            if not expected_raw or len(expected_raw) > MAX_SELECTION_SEGMENTS:
                _fail(
                    "INVALID_SEED",
                    f"{name}.samples[{index}].expected_segments has an invalid length",
                )
            expected_segments = [
                _non_empty_literal_string(
                    segment, f"{name}.samples[{index}].expected_segments[{position}]"
                )
                for position, segment in enumerate(expected_raw)
            ]
            if "".join(expected_segments) != input_text:
                _fail(
                    "INVALID_SEED",
                    f"{name}.samples[{index}].expected_segments must reconstruct input",
                )
            cluster_id = sample.get("cluster_id")
            if cluster_id is not None and (
                not isinstance(cluster_id, str) or cluster_id not in cluster_ids
            ):
                _fail(
                    "INVALID_SEED",
                    f"{name}.samples[{index}].cluster_id is unknown",
                )
            samples.append(
                {
                    "sample_id": sample_id,
                    "input": input_text,
                    "expected_segments": expected_segments,
                    "cluster_id": cluster_id,
                }
            )
        target_count = sum(sample["cluster_id"] is not None for sample in samples)
        if require_target_guard and (target_count == 0 or target_count == len(samples)):
            _fail(
                "INVALID_SEED",
                f"{name} requires at least one clustered target and one guard sample",
            )
        normalized = {
            "manifest_id": manifest_id,
            "task": task,
            "repeat_count": repeat_count,
            **({} if policy is None else {"policy": policy}),
            "samples": samples,
        }
        encoded = _utf8_bytes(
            json.dumps(normalized, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
            name,
            "INVALID_SEED",
        )
        if len(encoded) > maximum_bytes:
            _fail("INVALID_SEED", f"{name} cannot exceed {maximum_bytes} UTF-8 bytes")
        return normalized

    @staticmethod
    def _validate_dataset_split_isolation(
        manifests: Mapping[str, Mapping[str, Any]],
    ) -> None:
        """Reject input reuse across trusted evaluation splits without exposing content."""

        seen: dict[str, tuple[str, str]] = {}
        for split_name, manifest in manifests.items():
            for sample in manifest["samples"]:
                input_text = str(sample["input"])
                previous = seen.get(input_text)
                if previous is not None and previous[0] != split_name:
                    previous_split, previous_sample_id = previous
                    _fail(
                        "INVALID_SEED",
                        "evaluation dataset inputs must be disjoint across splits",
                        {
                            "first_split": previous_split,
                            "first_sample_id": previous_sample_id,
                            "second_split": split_name,
                            "second_sample_id": str(sample["sample_id"]),
                            "input_sha256": hashlib.sha256(input_text.encode("utf-8")).hexdigest(),
                        },
                    )
                if previous is None:
                    seen[input_text] = (split_name, str(sample["sample_id"]))

    @staticmethod
    def _normalize_screen_policy(value: Any, name: str) -> dict[str, Any]:
        """Normalize the trusted fixed-point opt_train Screen policy."""

        policy = _object(value, name)
        normalized: dict[str, Any] = {}
        for field in (
            "min_overall_f1_delta_bps",
            "min_target_f1_delta_bps",
            "min_guard_f1_delta_bps",
            "min_hard_validity_delta_bps",
        ):
            threshold = policy.get(field)
            if (
                isinstance(threshold, bool)
                or not isinstance(threshold, int)
                or threshold < -10_000
                or threshold > 10_000
            ):
                _fail("INVALID_SEED", f"{name}.{field} must be between -10000 and 10000")
            normalized[field] = threshold
        normalized["max_parse_failure_count"] = _integer(
            policy.get("max_parse_failure_count"), f"{name}.max_parse_failure_count"
        )
        max_regression = _integer(
            policy.get("max_new_regression_rate_bps"),
            f"{name}.max_new_regression_rate_bps",
        )
        if max_regression > 10_000:
            _fail("INVALID_SEED", f"{name}.max_new_regression_rate_bps cannot exceed 10000")
        normalized["max_new_regression_rate_bps"] = max_regression
        regression_policy = policy.get("new_regression_policy")
        if regression_policy not in {"hard_veto", "advisory"}:
            _fail("INVALID_SEED", f"{name}.new_regression_policy is unsupported")
        normalized["new_regression_policy"] = regression_policy
        require_positive = policy.get("require_positive_direction")
        if not isinstance(require_positive, bool):
            _fail("INVALID_SEED", f"{name}.require_positive_direction must be a boolean")
        normalized["require_positive_direction"] = require_positive
        return normalized

    @staticmethod
    def _normalize_paired_gate_policy(value: Any, name: str) -> dict[str, int]:
        """Normalize one trusted fixed-point paired Evaluation policy."""

        policy = _object(value, name)
        normalized: dict[str, int] = {}
        for field in (
            "min_overall_f1_lcb_bps",
            "min_target_f1_lcb_bps",
            "min_guard_f1_lcb_bps",
            "min_overall_combined_lcb_bps",
        ):
            threshold = policy.get(field)
            if (
                isinstance(threshold, bool)
                or not isinstance(threshold, int)
                or threshold < -10_000
                or threshold > 10_000
            ):
                _fail(
                    "INVALID_SEED",
                    f"{name}.{field} must be between -10000 and 10000",
                )
            normalized[field] = threshold
        normalized["min_hard_validity_bps"] = _integer(
            policy.get("min_hard_validity_bps"),
            f"{name}.min_hard_validity_bps",
        )
        if normalized["min_hard_validity_bps"] > 10_000:
            _fail(
                "INVALID_SEED",
                f"{name}.min_hard_validity_bps cannot exceed 10000",
            )
        normalized["max_parse_failure_count"] = _integer(
            policy.get("max_parse_failure_count"),
            f"{name}.max_parse_failure_count",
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

    def _pending_continuation_episode(
        self, study_id: str, hypothesis_id: str
    ) -> sqlite3.Row | None:
        """Return the oldest unsuccessful Episode awaiting its continuation directive."""

        return self._connection.execute(
            """
            SELECT episode.episode_id
            FROM episodes AS episode
            WHERE episode.study_id = ? AND episode.hypothesis_id = ?
              AND (episode.status = 'closed'
                OR (episode.status = 'finalist_selected' AND EXISTS (
                  SELECT 1 FROM candidates AS candidate
                  WHERE candidate.study_id = episode.study_id
                    AND candidate.candidate_id = episode.selected_candidate_id
                    AND candidate.status = 'vetoed'
                )))
              AND NOT EXISTS (
                SELECT 1 FROM continuation_directives AS directive
                WHERE directive.study_id = episode.study_id
                  AND directive.episode_id = episode.episode_id
              )
            ORDER BY episode.position
            LIMIT 1
            """,
            (study_id, hypothesis_id),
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

    def commit_directive(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Commit one evidence-grounded continuation decision without executing its next action."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "directive request must be an object")
        unknown_fields = sorted(set(request) - DIRECTIVE_REQUEST_FIELDS)
        if unknown_fields:
            _fail(
                "DIRECTIVE_SCHEMA_INVALID",
                "directive request has unknown fields",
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
        operation = str(request.get("operation") or "")
        if operation not in DIRECTIVE_OPERATIONS:
            _fail(
                "DIRECTIVE_SCHEMA_INVALID",
                "operation must be continue, reframe_hypothesis, switch_domain, or mark_exhausted",
            )
        episode_id = str(request.get("episode_id") or "")
        if not EPISODE_ID_PATTERN.fullmatch(episode_id):
            _fail("INVALID_EPISODE_ID", "episode_id must be a Kernel-generated Episode identity")
        raw_clusters = request.get("target_cluster_ids")
        if not isinstance(raw_clusters, list) or any(
            not isinstance(item, str) or not CLUSTER_ID_PATTERN.fullmatch(item)
            for item in raw_clusters
        ):
            _fail("DIRECTIVE_SCHEMA_INVALID", "target_cluster_ids must contain valid cluster identities")
        target_cluster_ids = list(dict.fromkeys(raw_clusters))
        if len(target_cluster_ids) != len(raw_clusters) or len(target_cluster_ids) > MAX_TARGET_CLUSTER_IDS:
            _fail("DIRECTIVE_SCHEMA_INVALID", "target_cluster_ids must be unique and bounded")
        if operation == "mark_exhausted":
            if target_cluster_ids:
                _fail("DIRECTIVE_SCHEMA_INVALID", "mark_exhausted cannot select target clusters")
        elif not target_cluster_ids:
            _fail("DIRECTIVE_SCHEMA_INVALID", "continuation directives require at least one target cluster")
        evidence_refs = self._normalize_refs(
            request.get("evidence_refs"),
            ARTIFACT_REF_PATTERN,
            "evidence_refs",
            "FORBIDDEN_ARTIFACT_REF",
            MAX_EVIDENCE_REFS,
            shape_error_code="DIRECTIVE_SCHEMA_INVALID",
        )
        if not evidence_refs:
            _fail("DIRECTIVE_SCHEMA_INVALID", "directive must cite aggregate CandidatePool evidence")
        rationale = self._bounded_text(
            request.get("rationale"), "rationale", "DIRECTIVE_SCHEMA_INVALID", MAX_RATIONALE_CHARS
        )
        harness_session_id, goal_id, goal_phase = self._controller_context(
            request, "DIRECTIVE_SCHEMA_INVALID"
        )
        goal_objective_sha256 = request.get("goal_objective_sha256")
        if goal_objective_sha256 is not None and (
            not isinstance(goal_objective_sha256, str)
            or SHA256_PATTERN.fullmatch(goal_objective_sha256) is None
        ):
            _fail(
                "DIRECTIVE_SCHEMA_INVALID",
                "goal_objective_sha256 must be a lowercase SHA-256",
            )
        if operation == "mark_exhausted" and goal_objective_sha256 is None:
            _fail(
                "DIRECTIVE_SCHEMA_INVALID",
                "mark_exhausted requires goal_objective_sha256",
            )
        request_json = json.dumps(
            {**dict(request), "target_cluster_ids": target_cluster_ids, "evidence_refs": evidence_refs, "rationale": rationale},
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        request_sha256 = hashlib.sha256(
            _utf8_bytes(request_json, "directive request", "DIRECTIVE_SCHEMA_INVALID")
        ).hexdigest()
        action_id = "directive-action-" + hashlib.sha256(
            (study_id + chr(0) + idempotency_key).encode()
        ).hexdigest()
        directive_id = "directive-" + hashlib.sha256(
            (study_id + chr(0) + action_id).encode()
        ).hexdigest()

        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            replay = db.execute(
                "SELECT request_sha256, result_json FROM directive_actions WHERE study_id = ? AND idempotency_key = ?",
                (study_id, idempotency_key),
            ).fetchone()
            study = self._study_row(study_id)
            revision = int(study["revision"])
            if replay is not None:
                if str(replay["request_sha256"]) != request_sha256:
                    _fail(
                        "IDEMPOTENCY_CONFLICT",
                        "idempotency_key was already used for a different continuation directive",
                        {"study_id": study_id, "idempotency_key": idempotency_key, "actual_revision": revision},
                    )
                result = json.loads(str(replay["result_json"]))
                db.commit()
                return result
            self._assert_no_prepared_candidate_action(study_id)
            self._assert_no_active_evaluation(study_id)
            if revision != expected_revision:
                _fail(
                    "STUDY_REVISION_MISMATCH",
                    "study revision does not match expected_revision",
                    {"study_id": study_id, "expected_revision": expected_revision, "actual_revision": revision},
                )
            if str(study["state"]) != "exploring":
                _fail(
                    "DIRECTIVE_NOT_ALLOWED",
                    "continuation directives require an exploring Study",
                    {"study_id": study_id, "state": str(study["state"])},
                )
            lease = self._active_controller_lease(study_id)
            if lease is None:
                _fail("CONTROLLER_LEASE_REQUIRED", "continuation directives require an active Controller Lease")
            if str(lease["harness_session_id"]) != harness_session_id or str(lease["goal_id"]) != goal_id:
                _fail("CONTROLLER_LEASE_MISMATCH", "the calling Session and Goal do not own the Controller Lease")
            if goal_phase != "active":
                _fail("CONTROLLER_GOAL_NOT_WRITABLE", "continuation directives require an active Goal")
            episode = db.execute(
                "SELECT hypothesis_id, status, selected_candidate_id, closed_revision FROM episodes WHERE study_id = ? AND episode_id = ?",
                (study_id, episode_id),
            ).fetchone()
            if episode is None:
                _fail("EPISODE_NOT_FOUND", "continuation directive requires an in-study Episode")
            episode_status = str(episode["status"])
            if episode_status not in {"closed", "finalist_selected"}:
                _fail("EPISODE_NOT_CONTINUABLE", "continuation directive requires a settled Episode")
            if episode_status == "finalist_selected":
                selected = db.execute(
                    "SELECT status FROM candidates WHERE study_id = ? AND candidate_id = ?",
                    (study_id, episode["selected_candidate_id"]),
                ).fetchone()
                if selected is None or str(selected["status"]) != "vetoed":
                    _fail("EPISODE_NOT_CONTINUABLE", "a selected Episode is continuable only after protected veto")
            hypothesis_id = str(episode["hypothesis_id"])
            if db.execute(
                "SELECT 1 FROM continuation_directives WHERE study_id = ? AND episode_id = ?",
                (study_id, episode_id),
            ).fetchone() is not None:
                _fail("DIRECTIVE_NOT_ALLOWED", "Episode already has a continuation directive")
            if db.execute(
                """
                SELECT 1 FROM episodes
                WHERE study_id = ? AND hypothesis_id = ? AND episode_id != ?
                  AND status IN ('open', 'selection')
                """,
                (study_id, hypothesis_id, episode_id),
            ).fetchone() is not None:
                _fail(
                    "DIRECTIVE_NOT_ALLOWED",
                    "the continuation source hypothesis still has unfinished CandidatePool work",
                )
            hypothesis = db.execute(
                "SELECT status FROM hypotheses WHERE study_id = ? AND hypothesis_id = ?",
                (study_id, hypothesis_id),
            ).fetchone()
            if hypothesis is None or str(hypothesis["status"]) == "retired":
                _fail("HYPOTHESIS_NOT_MUTABLE", "continuation source hypothesis is unavailable")
            if target_cluster_ids:
                placeholders = ",".join("?" for _ in target_cluster_ids)
                rows = db.execute(
                    f"SELECT cluster_id FROM failure_clusters WHERE study_id = ? AND cluster_id IN ({placeholders})",
                    (study_id, *target_cluster_ids),
                ).fetchall()
                known = {str(row["cluster_id"]) for row in rows}
                unknown = [cluster_id for cluster_id in target_cluster_ids if cluster_id not in known]
                if unknown:
                    _fail("UNKNOWN_REFERENCE", "directive references unknown failure clusters", {"cluster_ids": unknown})
            self._validate_evidence_scope(study_id, evidence_refs)
            placeholders = ",".join("?" for _ in evidence_refs)
            evidence_match = db.execute(
                f"""
                SELECT 1 FROM candidate_pool_actions
                WHERE study_id = ? AND episode_id = ? AND report_ref IN ({placeholders})
                UNION ALL
                SELECT 1 FROM causal_ledger_entries AS causal
                JOIN candidates AS candidate
                  ON candidate.study_id = causal.study_id AND candidate.candidate_id = causal.candidate_id
                WHERE causal.study_id = ? AND candidate.episode_id = ? AND causal.evidence_ref IN ({placeholders})
                UNION ALL
                SELECT 1 FROM finalist_decisions
                WHERE study_id = ? AND episode_id = ? AND report_ref IN ({placeholders})
                LIMIT 1
                """,
                (study_id, episode_id, *evidence_refs, study_id, episode_id, *evidence_refs, study_id, episode_id, *evidence_refs),
            ).fetchone()
            if evidence_match is None:
                _fail(
                    "DIRECTIVE_EVIDENCE_REQUIRED",
                    "directive must cite CandidatePool, opt_val causal, or finalist evidence from its Episode",
                )

            other_active_episodes = db.execute(
                """
                SELECT episode_id FROM episodes
                WHERE study_id = ? AND episode_id != ? AND status != 'closed'
                ORDER BY position
                """,
                (study_id, episode_id),
            ).fetchall()
            if operation == "mark_exhausted" and other_active_episodes:
                _fail(
                    "EXHAUSTION_NOT_PROVEN",
                    "hard-budget exhaustion requires every other Episode to be terminal",
                    {
                        "study_id": study_id,
                        "episode_ids": [
                            str(item["episode_id"]) for item in other_active_episodes
                        ],
                    },
                )
            exhaustion = self._exhaustion_assessment(study_id)
            if operation == "mark_exhausted" and not exhaustion.eligible:
                _fail(
                    "EXHAUSTION_NOT_PROVEN",
                    "remaining hard budgets can still fund one complete Candidate funnel",
                    {"study_id": study_id},
                )
            if operation != "mark_exhausted" and exhaustion.eligible:
                _fail(
                    "EXHAUSTION_REQUIRED",
                    "remaining hard budgets cannot fund another complete Candidate funnel",
                    {
                        "study_id": study_id,
                        "reason_codes": list(exhaustion.reason_codes),
                        "insufficient_budget_names": list(
                            exhaustion.insufficient_budget_names
                        ),
                    },
                )

            next_action = {
                "continue": "open_episode",
                "reframe_hypothesis": "revise_hypothesis",
                "switch_domain": "propose_hypothesis",
                "mark_exhausted": "stop",
            }[operation]
            position = int(db.execute(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM continuation_directives WHERE study_id = ?",
                (study_id,),
            ).fetchone()[0])
            if episode_status != "closed":
                db.execute(
                    "UPDATE episodes SET status = 'closed', closed_revision = ? WHERE study_id = ? AND episode_id = ?",
                    (revision + 1, study_id, episode_id),
                )
            if operation in {"continue", "reframe_hypothesis"}:
                db.execute(
                    "UPDATE hypotheses SET status = 'active' WHERE study_id = ? AND hypothesis_id = ?",
                    (study_id, hypothesis_id),
                )
            next_state = "exhausted" if operation == "mark_exhausted" else "exploring"
            result = {
                "schema_version": 1,
                "action_id": action_id,
                "directive_id": directive_id,
                "study_id": study_id,
                "operation": operation,
                "episode_id": episode_id,
                "hypothesis_id": hypothesis_id,
                "target_cluster_ids": target_cluster_ids,
                "evidence_refs": evidence_refs,
                "next_action": next_action,
                "study_state": next_state,
                "controller_lease_id": str(lease["lease_id"]),
                "controller_lease_generation": int(lease["generation"]),
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            encoded_result = json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            db.execute(
                """
                INSERT INTO directive_actions
                  (study_id, action_id, idempotency_key, operation, directive_id,
                   episode_id, hypothesis_id, controller_lease_id, controller_generation,
                   harness_session_id, goal_id, expected_revision, committed_revision,
                   request_sha256, request_json, result_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id, action_id, idempotency_key, operation, directive_id,
                    episode_id, hypothesis_id, str(lease["lease_id"]), int(lease["generation"]),
                    harness_session_id, goal_id, revision, revision + 1,
                    request_sha256, request_json, encoded_result,
                ),
            )
            db.execute(
                """
                INSERT INTO continuation_directives
                  (study_id, position, directive_id, action_id, operation, episode_id,
                   hypothesis_id, target_cluster_ids_json, evidence_refs_json, rationale,
                   next_action, committed_revision)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id, position, directive_id, action_id, operation, episode_id,
                    hypothesis_id, json.dumps(target_cluster_ids, separators=(",", ":")),
                    json.dumps(evidence_refs, separators=(",", ":")), rationale,
                    next_action, revision + 1,
                ),
            )
            db.execute(
                "UPDATE studies SET state = ?, revision = revision + 1 WHERE id = ?",
                (next_state, study_id),
            )
            if operation == "mark_exhausted":
                certificate = self._build_exhaustion_certificate(study_id)
                db.execute(
                    """
                    INSERT INTO exhaustion_certificates
                      (study_id, certificate_id, certificate_sha256, study_revision,
                       terminal_state, outcome, directive_id, episode_id, hypothesis_id,
                       reason_codes_json, insufficient_budget_names_json,
                       harness_session_id, goal_id, goal_objective_sha256,
                       exhaustion_summary_sha256, budget_audit_sha256,
                       artifact_manifest_sha256, payload_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        study_id,
                        certificate["certificate_id"],
                        certificate["certificate_sha256"],
                        certificate["study_revision"],
                        certificate["terminal_state"],
                        certificate["outcome"],
                        certificate["directive_id"],
                        certificate["episode_id"],
                        certificate["hypothesis_id"],
                        json.dumps(certificate["reason_codes"], separators=(",", ":")),
                        json.dumps(
                            certificate["insufficient_budget_names"],
                            separators=(",", ":"),
                        ),
                        certificate["harness_session_id"],
                        certificate["goal_id"],
                        certificate["goal_objective_sha256"],
                        certificate["exhaustion_summary_sha256"],
                        certificate["budget_audit_sha256"],
                        certificate["artifact_manifest_sha256"],
                        json.dumps(
                            certificate,
                            ensure_ascii=False,
                            sort_keys=True,
                            separators=(",", ":"),
                        ),
                    ),
                )
                result["completion_certificate"] = public_exhaustion_certificate(
                    certificate
                )
                db.execute(
                    """
                    UPDATE directive_actions SET result_json = ?
                    WHERE study_id = ? AND action_id = ?
                    """,
                    (
                        json.dumps(
                            result,
                            ensure_ascii=False,
                            sort_keys=True,
                            separators=(",", ":"),
                        ),
                        study_id,
                        action_id,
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
                pending_episode = self._pending_continuation_episode(study_id, hypothesis_id)
                if pending_episode is not None:
                    _fail(
                        "CONTINUATION_DIRECTIVE_REQUIRED",
                        "the failed source Hypothesis requires a continuation directive before mutation",
                        {
                            "study_id": study_id,
                            "hypothesis_id": hypothesis_id,
                            "episode_id": str(pending_episode["episode_id"]),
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

        episode_id = request.get("episode_id")
        if not isinstance(episode_id, str) or not EPISODE_ID_PATTERN.fullmatch(episode_id):
            _fail(
                "INVALID_EPISODE_ID",
                "episode_id must be a Kernel-generated Episode identity",
            )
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
        episode = self._connection.execute(
            """
            SELECT hypothesis_id, status, candidate_limit
            FROM episodes WHERE study_id = ? AND episode_id = ?
            """,
            (study_id, episode_id),
        ).fetchone()
        if episode is None:
            _fail(
                "EPISODE_NOT_FOUND",
                "candidate materialization requires an in-study Episode",
                {"study_id": study_id, "episode_id": episode_id},
            )
        if str(episode["status"]) != "open":
            _fail(
                "EPISODE_NOT_OPEN",
                "candidate materialization requires an open Episode",
                {"study_id": study_id, "episode_id": episode_id, "status": str(episode["status"])},
            )
        if str(episode["hypothesis_id"]) != hypothesis_id:
            _fail(
                "EPISODE_HYPOTHESIS_MISMATCH",
                "Candidate hypothesis must match its Episode hypothesis",
                {"study_id": study_id, "episode_id": episode_id},
            )
        candidate_count = int(
            self._connection.execute(
                "SELECT COUNT(*) FROM candidates WHERE study_id = ? AND episode_id = ?",
                (study_id, episode_id),
            ).fetchone()[0]
        )
        if candidate_count >= int(episode["candidate_limit"]):
            _fail(
                "CANDIDATE_POOL_FULL",
                "Episode CandidatePool has reached its candidate limit",
                {"study_id": study_id, "episode_id": episode_id},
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
            "SELECT input_text AS payload FROM protected_samples WHERE study_id = ?", study_id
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
            "episode_id": episode_id,
            "hypothesis_id": hypothesis_id,
            "candidate_ordinal": candidate_count + 1,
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

    def _minimum_funnel_requirements(
        self, study_id: str, candidate_limit: int
    ) -> tuple[tuple[str, int], ...]:
        """Return the trusted worst-case hard budget for one complete Episode."""

        manifest_rows: dict[str, sqlite3.Row] = {}
        for name, table, error_code in (
            ("screen", "screen_manifests", "SCREEN_MANIFEST_INVALID"),
            ("selection", "selection_manifests", "SELECTION_MANIFEST_INVALID"),
            ("development", "dev_manifests", "DEV_MANIFEST_INVALID"),
            ("protected", "protected_manifests", "PROTECTED_MANIFEST_INVALID"),
        ):
            rows = self._connection.execute(
                f"SELECT sample_count, repeat_count FROM {table} WHERE study_id = ?",
                (study_id,),
            ).fetchall()
            if len(rows) != 1:
                _fail(
                    error_code,
                    f"study must own exactly one trusted {name} manifest",
                    {"study_id": study_id},
                )
            manifest_rows[name] = rows[0]
        pareto_rows = self._connection.execute(
            "SELECT top_k FROM pareto_policies WHERE study_id = ?",
            (study_id,),
        ).fetchall()
        if len(pareto_rows) != 1:
            _fail(
                "PARETO_POLICY_INVALID",
                "study must own exactly one trusted Pareto policy",
                {"study_id": study_id},
            )
        profile = FunnelProfile(
            candidate_limit=candidate_limit,
            top_k=int(pareto_rows[0]["top_k"]),
            screen_sample_count=int(manifest_rows["screen"]["sample_count"]),
            screen_repeat_count=int(manifest_rows["screen"]["repeat_count"]),
            selection_sample_count=int(manifest_rows["selection"]["sample_count"]),
            selection_repeat_count=int(manifest_rows["selection"]["repeat_count"]),
            dev_sample_count=int(manifest_rows["development"]["sample_count"]),
            dev_repeat_count=int(manifest_rows["development"]["repeat_count"]),
            protected_sample_count=int(manifest_rows["protected"]["sample_count"]),
            protected_repeat_count=int(manifest_rows["protected"]["repeat_count"]),
        )
        return minimum_funnel_requirements(profile)

    def _exhaustion_assessment(
        self, study_id: str, *, candidate_limit: int = 2
    ) -> ExhaustionAssessment:
        """Assess whether the smallest valid complete Episode fits hard budgets."""

        requirements = self._minimum_funnel_requirements(study_id, candidate_limit)
        counters = [
            {
                "name": str(row["name"]),
                "hard_limit": int(row["hard_limit"]),
                "used": int(row["used"]),
                "reserved": self._reserved_budget(study_id, str(row["name"])),
            }
            for row in self._connection.execute(
                "SELECT name, hard_limit, used FROM budget_counters WHERE study_id = ?",
                (study_id,),
            ).fetchall()
        ]
        return assess_hard_budget_exhaustion(
            counters=counters, requirements=requirements
        )

    def _exhaustion_requirement_rows(
        self, study_id: str, requirements: Sequence[tuple[str, int]]
    ) -> list[dict[str, int | str]]:
        """Project required and remaining hard budget for certificate hashing."""

        rows: list[dict[str, int | str]] = []
        for name, required in requirements:
            counter = self._connection.execute(
                "SELECT hard_limit, used FROM budget_counters WHERE study_id = ? AND name = ?",
                (study_id, name),
            ).fetchone()
            remaining = (
                0
                if counter is None
                else int(counter["hard_limit"])
                - int(counter["used"])
                - self._reserved_budget(study_id, name)
            )
            rows.append(
                {"name": name, "required": int(required), "remaining": remaining}
            )
        return rows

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

    def _gate_budget_requirements(
        self, study_id: str
    ) -> list[tuple[str, int]] | None:
        """Return Gate resources only when one protected manifest is present."""

        rows = self._connection.execute(
            "SELECT repeat_count FROM protected_manifests WHERE study_id = ?",
            (study_id,),
        ).fetchall()
        if len(rows) != 1:
            return None
        repeat_count = int(rows[0]["repeat_count"])
        return [
            ("gate_requests", 1),
            ("model_calls", 2 * repeat_count),
            ("protected_runs", 1),
        ]

    def _evaluation_launch_result(self, action: sqlite3.Row) -> dict[str, Any]:
        """Project one persisted evaluation attempt launch with its latest status."""

        result = json.loads(str(action["launch_result_json"]))
        result["status"] = str(action["status"])
        projected_budgets = {
            str(item["name"]): item
            for item in self._reservation_projection(
                str(action["study_id"]),
                self._evaluation_reservations(
                    str(action["study_id"]), str(action["evaluation_run_id"])
                ),
            )
        }
        stored_budgets = result.get("budgets")
        if not isinstance(stored_budgets, list):
            _fail("EVALUATION_STATE_INVALID", "persisted Evaluation launch budgets are invalid")
        result["budgets"] = [
            projected_budgets[str(item["name"])]
            for item in stored_budgets
            if isinstance(item, dict) and str(item.get("name") or "") in projected_budgets
        ]
        if len(result["budgets"]) != len(projected_budgets):
            _fail("EVALUATION_STATE_INVALID", "persisted Evaluation launch budgets are incomplete")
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

    @staticmethod
    def _evaluator_temperature(value: Any, error_code: str) -> float | None:
        """Validate an optional frozen evaluator sampling temperature."""

        if value is None:
            return None
        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(value)
            or value < 0
            or value > 2
        ):
            _fail(error_code, "evaluator_temperature must be between 0 and 2")
        return float(value)

    def _validated_evaluator_metadata(
        self,
        request: Mapping[str, Any],
        error_code: str,
        *,
        required_grade: str | None = None,
    ) -> dict[str, Any]:
        """Validate and canonicalize one non-secret evaluator backend identity."""

        backend_id = request.get("evaluator_backend_id")
        if (
            not isinstance(backend_id, str)
            or EVALUATOR_BACKEND_ID_PATTERN.fullmatch(backend_id) is None
        ):
            _fail(error_code, "evaluator_backend_id must be a stable lowercase identity")
        evidence_grade = request.get("evaluator_evidence_grade")
        if evidence_grade not in EVALUATOR_EVIDENCE_GRADES:
            _fail(error_code, "evaluator_evidence_grade must be advisory or authoritative")
        if required_grade is not None and evidence_grade != required_grade:
            _fail(
                "EVALUATOR_EVIDENCE_INSUFFICIENT",
                f"{required_grade} evaluator evidence is required for this operation",
                {"required_grade": required_grade, "actual_grade": str(evidence_grade)},
            )
        execution_mode = request.get("evaluator_execution_mode")
        if execution_mode not in EVALUATOR_EXECUTION_MODES:
            _fail(error_code, "evaluator_execution_mode must be online or batch")
        raw_identity = request.get("evaluator_execution_identity")
        if not isinstance(raw_identity, dict) or not raw_identity or len(raw_identity) > 32:
            _fail(error_code, "evaluator_execution_identity must contain 1-32 fields")
        identity: dict[str, str | int | float | bool] = {}
        for key, value in raw_identity.items():
            if (
                not isinstance(key, str)
                or EVALUATOR_EXECUTION_IDENTITY_KEY_PATTERN.fullmatch(key) is None
            ):
                _fail(error_code, "evaluator_execution_identity contains an invalid field name")
            if isinstance(value, str):
                if (
                    not value
                    or value != value.strip()
                    or len(value.encode("utf-8")) > 1024
                    or any(ord(character) < 32 for character in value)
                ):
                    _fail(error_code, "evaluator_execution_identity contains an invalid string")
            elif isinstance(value, bool):
                pass
            elif isinstance(value, (int, float)):
                if not math.isfinite(value) or abs(value) > MAX_SAFE_INTEGER:
                    _fail(error_code, "evaluator_execution_identity contains an invalid number")
            else:
                _fail(error_code, "evaluator_execution_identity values must be JSON scalars")
            identity[key] = value
        identity_json = json.dumps(identity, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        if len(identity_json.encode("utf-8")) > MAX_EVALUATOR_EXECUTION_IDENTITY_BYTES:
            _fail(error_code, "evaluator_execution_identity exceeds its byte limit")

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
            _fail(error_code, "evaluator_max_tokens must be a positive safe integer")
        evaluator_temperature = self._evaluator_temperature(
            request.get("evaluator_temperature"), error_code
        )
        raw_reasoning_effort = request.get("evaluator_reasoning_effort")
        evaluator_reasoning_effort = (
            None
            if raw_reasoning_effort is None
            else self._evaluator_identity(raw_reasoning_effort, "evaluator_reasoning_effort")
        )
        expected_identity: dict[str, str | int | float] = {
            "provider": evaluator_provider,
            "model": evaluator_model,
            "max_tokens": evaluator_max_tokens,
        }
        if evaluator_temperature is not None:
            expected_identity["temperature"] = evaluator_temperature
        if evaluator_reasoning_effort is not None:
            expected_identity["reasoning_effort"] = evaluator_reasoning_effort
        for key, value in expected_identity.items():
            if identity.get(key) != value:
                _fail(error_code, f"evaluator_execution_identity.{key} does not match the frozen evaluator route")
        return {
            "evaluator_backend_id": backend_id,
            "evaluator_evidence_grade": evidence_grade,
            "evaluator_execution_mode": execution_mode,
            "evaluator_execution_identity": identity,
            "evaluator_execution_identity_json": identity_json,
            "evaluator_provider": evaluator_provider,
            "evaluator_model": evaluator_model,
            "evaluator_max_tokens": evaluator_max_tokens,
            "evaluator_temperature": evaluator_temperature,
            "evaluator_reasoning_effort": evaluator_reasoning_effort,
        }

    def _validate_screen_request(
        self, study_id: str, request: Mapping[str, Any]
    ) -> dict[str, Any]:
        """Validate one Candidate Screen and freeze its trusted inputs."""

        candidate_id = request.get("candidate_id")
        if not isinstance(candidate_id, str) or not CANDIDATE_ID_PATTERN.fullmatch(candidate_id):
            _fail("INVALID_CANDIDATE_ID", "candidate_id must be a Kernel-generated Candidate identity")
        candidate = self._connection.execute(
            """
            SELECT hypothesis_id, status, prompt_artifact_ref, prompt_sha256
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
        evaluator_metadata: dict[str, Any] | None = None
        if profile == STATIC_SCREEN_PROFILE:
            existing = self._connection.execute(
                """
                SELECT evaluation_run_id FROM evaluation_runs
                WHERE study_id = ? AND candidate_id = ?
                  AND evaluation_scope = 'screen' AND evaluation_profile = ?
                """,
                (study_id, candidate_id, profile),
            ).fetchone()
        else:
            evaluator_metadata = self._validated_evaluator_metadata(
                request, "EVALUATION_SCHEMA_INVALID"
            )
            existing = self._connection.execute(
                """
                SELECT evaluation_run_id FROM evaluation_runs
                WHERE study_id = ? AND candidate_id = ?
                  AND evaluation_scope = 'screen' AND evaluation_profile = ?
                  AND evaluator_evidence_grade = ?
                """,
                (
                    study_id,
                    candidate_id,
                    profile,
                    evaluator_metadata["evaluator_evidence_grade"],
                ),
            ).fetchone()
        if existing is not None:
            _fail(
                "EVALUATION_ALREADY_EXISTS",
                "Candidate already has this Screen Evaluation Run",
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
        candidate_ref = str(candidate["prompt_artifact_ref"])
        if candidate_ref != f"artifact:sha256:{candidate['prompt_sha256']}":
            _fail("ARTIFACT_INTEGRITY_ERROR", "Candidate Prompt metadata is inconsistent")
        self.artifacts.read_text(candidate_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        if profile == STATIC_SCREEN_PROFILE:
            forbidden = sorted(
                field
                for field in (
                    "evaluator_backend_id",
                    "evaluator_evidence_grade",
                    "evaluator_execution_mode",
                    "evaluator_execution_identity",
                    "evaluator_provider",
                    "evaluator_model",
                    "evaluator_max_tokens",
                    "evaluator_temperature",
                    "evaluator_reasoning_effort",
                )
                if field in request
            )
            if forbidden:
                _fail(
                    "EVALUATION_SCHEMA_INVALID",
                    "static-v1 does not accept evaluator route fields",
                    {"fields": forbidden},
                )
            return {
                "candidate_id": candidate_id,
                "evaluation_scope": "screen",
                "evaluation_profile": profile,
                "candidate_prompt_ref": None,
                "checkpoint_prompt_ref": None,
                "screen_manifest_id": None,
                "screen_manifest_sha256": None,
                "selection_manifest_id": None,
                "selection_manifest_sha256": None,
                "evaluator_backend_id": None,
                "evaluator_evidence_grade": None,
                "evaluator_execution_mode": None,
                "evaluator_execution_identity": None,
                "evaluator_execution_identity_json": None,
                "evaluator_provider": None,
                "evaluator_model": None,
                "evaluator_max_tokens": None,
                "evaluator_temperature": None,
                "evaluator_reasoning_effort": None,
                "sample_count": 0,
                "repeat_count": 0,
                "evidence_refs": evidence_refs,
                "rationale": rationale,
            }

        if evaluator_metadata is None:
            raise AssertionError("model-backed Screen must freeze evaluator metadata")
        manifests = self._connection.execute(
            "SELECT * FROM screen_manifests WHERE study_id = ?", (study_id,)
        ).fetchall()
        if len(manifests) != 1:
            _fail(
                "SCREEN_MANIFEST_INVALID",
                "study must own exactly one trusted opt_train Screen manifest",
                {"study_id": study_id},
            )
        manifest = manifests[0]
        study = self._study_row(study_id)
        checkpoint_ref = str(study["prompt_artifact_ref"])
        self.artifacts.read_text(checkpoint_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        samples = self._screen_samples(study_id, str(manifest["manifest_id"]))
        hypothesis = self._connection.execute(
            """
            SELECT target_cluster_ids_json FROM hypotheses
            WHERE study_id = ? AND hypothesis_id = ?
            """,
            (study_id, candidate["hypothesis_id"]),
        ).fetchone()
        if hypothesis is None:
            _fail("HYPOTHESIS_NOT_FOUND", "Screen Candidate hypothesis does not exist")
        target_cluster_ids = set(json.loads(str(hypothesis["target_cluster_ids_json"])))
        target_count = sum(sample.cluster_id in target_cluster_ids for sample in samples)
        if target_count == 0 or target_count == len(samples):
            _fail(
                "SCREEN_MANIFEST_INVALID",
                "opt_train Screen requires at least one target and one guard sample",
            )
        return {
            "candidate_id": candidate_id,
            "evaluation_scope": "screen",
            "evaluation_profile": profile,
            "candidate_prompt_ref": candidate_ref,
            "candidate_prompt_sha256": str(candidate["prompt_sha256"]),
            "checkpoint_prompt_ref": checkpoint_ref,
            "screen_manifest_id": str(manifest["manifest_id"]),
            "screen_manifest_ref": str(manifest["manifest_ref"]),
            "screen_manifest_sha256": str(manifest["manifest_sha256"]),
            "selection_manifest_id": None,
            "selection_manifest_sha256": None,
            **evaluator_metadata,
            "sample_count": int(manifest["sample_count"]),
            "repeat_count": int(manifest["repeat_count"]),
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
            SELECT hypothesis_id, episode_id, status, prompt_artifact_ref, prompt_sha256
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
        episode = self._connection.execute(
            "SELECT status FROM episodes WHERE study_id = ? AND episode_id = ?",
            (study_id, candidate["episode_id"]),
        ).fetchone()
        if episode is None:
            _fail("EPISODE_NOT_FOUND", "Selection Candidate Episode does not exist")
        if str(episode["status"]) != "selection" or str(candidate["status"]) != "shortlisted":
            _fail(
                "CANDIDATE_NOT_SHORTLISTED",
                "Selection Evaluation requires a shortlisted Candidate in a selecting Episode",
                {"study_id": study_id, "candidate_id": candidate_id},
            )
        passed_screen = self._connection.execute(
            """
            SELECT metrics_json FROM evaluation_runs
            WHERE study_id = ? AND candidate_id = ?
              AND evaluation_scope = 'screen'
              AND evaluation_profile IN ('static-v1', 'opt-train-screen-v1')
              AND (evaluation_profile = 'static-v1' OR evaluator_evidence_grade = 'authoritative')
              AND status = 'completed'
            ORDER BY position DESC LIMIT 1
            """,
            (study_id, candidate_id),
        ).fetchone()
        if passed_screen is None or not any(
            json.loads(str(passed_screen["metrics_json"])).get(name) == 10_000
            for name in ("static_screen_pass_bps", "screen_pass_bps")
        ):
            _fail(
                "EVALUATION_PREREQUISITE_MISSING",
                "selection evaluation requires a successful Candidate Screen",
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
        evaluator_metadata = self._validated_evaluator_metadata(
            request, 'EVALUATION_SCHEMA_INVALID', required_grade='authoritative'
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
            "screen_manifest_id": None,
            "screen_manifest_sha256": None,
            "selection_manifest_id": str(manifest["manifest_id"]),
            "selection_manifest_ref": str(manifest["manifest_ref"]),
            "selection_manifest_sha256": str(manifest["manifest_sha256"]),
            "candidate_prompt_sha256": str(candidate["prompt_sha256"]),
            **evaluator_metadata,
            "sample_count": int(manifest["sample_count"]),
            "repeat_count": int(manifest["repeat_count"]),
            "evidence_refs": evidence_refs,
            "rationale": rationale,
        }

    def _validate_finalist_request(
        self, study_id: str, request: Mapping[str, Any]
    ) -> dict[str, Any]:
        """Validate one K-repeat dev Evaluation for the selected Pareto finalist."""

        candidate_id = request.get("candidate_id")
        if not isinstance(candidate_id, str) or not CANDIDATE_ID_PATTERN.fullmatch(candidate_id):
            _fail("INVALID_CANDIDATE_ID", "candidate_id must be a Kernel-generated Candidate identity")
        candidate = self._connection.execute(
            """
            SELECT hypothesis_id, episode_id, status, prompt_artifact_ref, prompt_sha256
            FROM candidates WHERE study_id = ? AND candidate_id = ?
            """,
            (study_id, candidate_id),
        ).fetchone()
        if candidate is None:
            _fail(
                "CANDIDATE_NOT_FOUND",
                "finalist evaluation requires an in-study Candidate",
                {"study_id": study_id, "candidate_id": candidate_id},
            )
        if str(candidate["status"]) != "finalist":
            _fail(
                "CANDIDATE_NOT_FINALIST",
                "dev Evaluation requires the Episode's selected Pareto finalist",
                {"study_id": study_id, "candidate_id": candidate_id},
            )
        episode = self._connection.execute(
            "SELECT status, selected_candidate_id FROM episodes WHERE study_id = ? AND episode_id = ?",
            (study_id, candidate["episode_id"]),
        ).fetchone()
        if (
            episode is None
            or str(episode["status"]) != "finalist_selected"
            or str(episode["selected_candidate_id"] or "") != candidate_id
        ):
            _fail("EPISODE_FINALIST_MISMATCH", "Candidate does not match the Episode finalist")
        profile = request.get("evaluation_profile")
        if not isinstance(profile, str) or profile not in SUPPORTED_DEVELOPMENT_PROFILES:
            _fail(
                "EVALUATION_PROFILE_INVALID",
                "evaluation_profile is not supported",
                {"evaluation_profile": str(profile or "")},
            )
        selection = self._connection.execute(
            """
            SELECT metrics_json, evidence_ref, selection_manifest_id
            FROM evaluation_runs
            WHERE study_id = ? AND candidate_id = ?
              AND evaluation_scope = 'selection' AND evaluation_profile = 'selection-v1'
              AND status = 'completed'
            """,
            (study_id, candidate_id),
        ).fetchone()
        if selection is None:
            _fail(
                "EVALUATION_PREREQUISITE_MISSING",
                "dev Evaluation requires completed opt_val Selection evidence",
                {"study_id": study_id, "candidate_id": candidate_id},
            )
        selection_manifest = self._connection.execute(
            "SELECT repeat_count FROM selection_manifests WHERE study_id = ? AND manifest_id = ?",
            (study_id, selection["selection_manifest_id"]),
        ).fetchone()
        if selection_manifest is None or int(selection_manifest["repeat_count"]) < 3:
            _fail(
                "FINALIST_EVIDENCE_INSUFFICIENT",
                "finalist eligibility requires at least three opt_val repeats",
            )
        existing = self._connection.execute(
            """
            SELECT evaluation_run_id FROM evaluation_runs
            WHERE study_id = ? AND candidate_id = ?
              AND evaluation_scope = 'development' AND evaluation_profile = 'dev-v1'
            """,
            (study_id, candidate_id),
        ).fetchone()
        if existing is not None:
            _fail(
                "EVALUATION_ALREADY_EXISTS",
                "Candidate already has a dev Evaluation Run",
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
                "dev Evaluation must cite Pareto and opt_val evidence",
            )
        self._validate_evidence_scope(study_id, evidence_refs)
        rationale = self._bounded_text(
            request.get("rationale"),
            "rationale",
            "EVALUATION_SCHEMA_INVALID",
            MAX_RATIONALE_CHARS,
        )
        evaluator_metadata = self._validated_evaluator_metadata(
            request, 'EVALUATION_SCHEMA_INVALID', required_grade='authoritative'
        )
        manifests = self._connection.execute(
            "SELECT * FROM dev_manifests WHERE study_id = ?", (study_id,)
        ).fetchall()
        if len(manifests) != 1:
            _fail(
                "DEV_MANIFEST_INVALID",
                "study must own exactly one trusted dev manifest",
                {"study_id": study_id},
            )
        manifest = manifests[0]
        study = self._study_row(study_id)
        checkpoint_ref = str(study["prompt_artifact_ref"])
        candidate_ref = str(candidate["prompt_artifact_ref"])
        self.artifacts.read_text(checkpoint_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        self.artifacts.read_text(candidate_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        samples = self._dev_samples(study_id, str(manifest["manifest_id"]))
        hypothesis = self._connection.execute(
            "SELECT target_cluster_ids_json FROM hypotheses WHERE study_id = ? AND hypothesis_id = ?",
            (study_id, candidate["hypothesis_id"]),
        ).fetchone()
        if hypothesis is None:
            _fail("HYPOTHESIS_NOT_FOUND", "finalist Candidate hypothesis does not exist")
        target_cluster_ids = set(json.loads(str(hypothesis["target_cluster_ids_json"])))
        target_count = sum(sample.cluster_id in target_cluster_ids for sample in samples)
        if target_count == 0 or target_count == len(samples):
            _fail(
                "DEV_MANIFEST_INVALID",
                "dev Evaluation requires at least one target and one guard sample",
            )
        return {
            "candidate_id": candidate_id,
            "evaluation_scope": "development",
            "evaluation_profile": DEVELOPMENT_PROFILE,
            "candidate_prompt_ref": candidate_ref,
            "candidate_prompt_sha256": str(candidate["prompt_sha256"]),
            "checkpoint_prompt_ref": checkpoint_ref,
            "screen_manifest_id": None,
            "screen_manifest_sha256": None,
            "selection_manifest_id": None,
            "selection_manifest_sha256": None,
            "dev_manifest_id": str(manifest["manifest_id"]),
            "dev_manifest_ref": str(manifest["manifest_ref"]),
            "dev_manifest_sha256": str(manifest["manifest_sha256"]),
            "protected_manifest_id": None,
            "protected_manifest_sha256": None,
            **evaluator_metadata,
            "sample_count": int(manifest["sample_count"]),
            "repeat_count": int(manifest["repeat_count"]),
            "evidence_refs": evidence_refs,
            "rationale": rationale,
        }

    def _validate_gate_request(
        self, study_id: str, request: Mapping[str, Any]
    ) -> dict[str, Any]:
        """Validate one approved Gate request and freeze its protected inputs."""

        candidate_id = request.get("candidate_id")
        if not isinstance(candidate_id, str) or not CANDIDATE_ID_PATTERN.fullmatch(candidate_id):
            _fail("INVALID_CANDIDATE_ID", "candidate_id must be a Kernel-generated Candidate identity")
        candidate = self._connection.execute(
            """
            SELECT hypothesis_id, status, prompt_artifact_ref, prompt_sha256
            FROM candidates WHERE study_id = ? AND candidate_id = ?
            """,
            (study_id, candidate_id),
        ).fetchone()
        if candidate is None:
            _fail(
                "CANDIDATE_NOT_FOUND",
                "Gate request requires an in-study Candidate",
                {"study_id": study_id, "candidate_id": candidate_id},
            )
        if str(candidate["status"]) != "gate_ready":
            _fail(
                "CANDIDATE_NOT_GATE_READY",
                "Gate request requires the Study's gate-ready finalist",
                {"study_id": study_id, "candidate_id": candidate_id},
            )
        finalists = self._connection.execute(
            """
            SELECT candidate_id FROM candidates
            WHERE study_id = ? AND status = 'gate_ready'
            ORDER BY position
            """,
            (study_id,),
        ).fetchall()
        if len(finalists) != 1 or str(finalists[0]["candidate_id"]) != candidate_id:
            _fail(
                "GATE_FINALIST_INVALID",
                "Gate requires exactly one gate-ready finalist",
                {"study_id": study_id},
            )
        promoted = self._connection.execute(
            "SELECT candidate_id FROM promotions WHERE study_id = ?",
            (study_id,),
        ).fetchone()
        if promoted is not None:
            _fail(
                "CANDIDATE_ALREADY_PROMOTED",
                "Study already has a promoted Candidate",
                {"study_id": study_id, "candidate_id": str(promoted["candidate_id"])},
            )
        evidence_refs = self._normalize_refs(
            request.get("evidence_refs"),
            ARTIFACT_REF_PATTERN,
            "evidence_refs",
            "FORBIDDEN_ARTIFACT_REF",
            MAX_EVIDENCE_REFS,
            shape_error_code="GATE_SCHEMA_INVALID",
        )
        if not evidence_refs:
            _fail(
                "GATE_SCHEMA_INVALID",
                "Gate request must cite at least one in-study evidence artifact",
            )
        self._validate_evidence_scope(study_id, evidence_refs)
        rationale = self._bounded_text(
            request.get("rationale"),
            "rationale",
            "GATE_SCHEMA_INVALID",
            MAX_RATIONALE_CHARS,
        )
        evaluator_metadata = self._validated_evaluator_metadata(
            request, 'GATE_SCHEMA_INVALID', required_grade='authoritative'
        )
        goal_objective_sha256 = request.get("goal_objective_sha256")
        if (
            not isinstance(goal_objective_sha256, str)
            or SHA256_PATTERN.fullmatch(goal_objective_sha256) is None
        ):
            _fail(
                "GATE_SCHEMA_INVALID",
                "goal_objective_sha256 must be a lowercase SHA-256",
            )
        manifests = self._connection.execute(
            "SELECT * FROM protected_manifests WHERE study_id = ?",
            (study_id,),
        ).fetchall()
        if len(manifests) != 1:
            _fail(
                "PROTECTED_MANIFEST_INVALID",
                "study must own exactly one protected evaluation manifest",
                {"study_id": study_id},
            )
        manifest = manifests[0]
        study = self._study_row(study_id)
        checkpoint_ref = str(study["prompt_artifact_ref"])
        candidate_ref = str(candidate["prompt_artifact_ref"])
        self.artifacts.read_text(checkpoint_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        self.artifacts.read_text(candidate_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES)
        samples = self._protected_samples(study_id, str(manifest["manifest_id"]))
        hypothesis = self._connection.execute(
            """
            SELECT target_cluster_ids_json FROM hypotheses
            WHERE study_id = ? AND hypothesis_id = ?
            """,
            (study_id, candidate["hypothesis_id"]),
        ).fetchone()
        if hypothesis is None:
            _fail("HYPOTHESIS_NOT_FOUND", "Gate Candidate hypothesis does not exist")
        target_cluster_ids = set(json.loads(str(hypothesis["target_cluster_ids_json"])))
        target_count = sum(sample.cluster_id in target_cluster_ids for sample in samples)
        if target_count == 0 or target_count == len(samples):
            _fail(
                "PROTECTED_MANIFEST_INVALID",
                "protected evaluation requires at least one target and one guard sample",
            )
        return {
            "candidate_id": candidate_id,
            "evaluation_scope": "protected",
            "evaluation_profile": PROTECTED_PROFILE,
            "candidate_prompt_ref": candidate_ref,
            "checkpoint_prompt_ref": checkpoint_ref,
            "screen_manifest_id": None,
            "screen_manifest_sha256": None,
            "selection_manifest_id": None,
            "selection_manifest_sha256": None,
            "protected_manifest_id": str(manifest["manifest_id"]),
            "protected_manifest_ref": str(manifest["manifest_ref"]),
            "protected_manifest_sha256": str(manifest["manifest_sha256"]),
            "goal_objective_sha256": goal_objective_sha256,
            "candidate_prompt_sha256": str(candidate["prompt_sha256"]),
            **evaluator_metadata,
            "sample_count": int(manifest["sample_count"]),
            "repeat_count": int(manifest["repeat_count"]),
            "evidence_refs": evidence_refs,
            "rationale": rationale,
        }

    @staticmethod
    def _evaluation_budget_requirements(validated: Mapping[str, Any]) -> list[tuple[str, int]]:
        """Return the exact hard resources reserved before Evaluation dispatch."""

        scope = str(validated["evaluation_scope"])
        if scope == "screen" and validated["evaluation_profile"] == STATIC_SCREEN_PROFILE:
            return [("episodes", 1)]
        repeat_count = int(validated["repeat_count"])
        if scope == "screen":
            return [
                ("episodes", 1),
                ("model_calls", 2 * repeat_count),
                ("screening_samples", 2 * int(validated["sample_count"]) * repeat_count),
            ]
        sample_count = int(validated["sample_count"])
        if scope == "protected":
            return [
                ("gate_requests", 1),
                ("model_calls", 2 * repeat_count),
                ("protected_runs", 1),
            ]
        return [
            ("episodes", 1),
            ("model_calls", 2 * repeat_count),
            (
                "development_samples" if scope == "development" else "selection_samples",
                2 * sample_count * repeat_count,
            ),
        ]

    def _prepare_evaluation(self, request: Mapping[str, Any], *, scope: str) -> dict[str, Any]:
        """Atomically freeze one Evaluation Run and reserve all required hard budgets."""

        allowed_fields = (
            GATE_REQUEST_FIELDS
            if scope == "protected"
            else SELECTION_EXPERIMENT_REQUEST_FIELDS
            if scope in {"selection", "development"}
            else SCREEN_EXPERIMENT_REQUEST_FIELDS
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
        operation = "request_gate" if scope == "protected" else str(request.get("operation") or "")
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
            allowed_states = ("gate_ready",) if scope == "protected" else CANDIDATE_WRITE_STATES
            if str(row["state"]) not in allowed_states:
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
                self._validate_gate_request(study_id, request)
                if scope == "protected"
                else self._validate_finalist_request(study_id, request)
                if scope == "development"
                else self._validate_selection_request(study_id, request)
                if scope == "selection"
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
                "operation": operation,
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
            if scope == "screen" and validated["evaluation_profile"] == MODEL_SCREEN_PROFILE:
                launch["screen"] = {
                    "checkpoint_artifact_ref": validated["checkpoint_prompt_ref"],
                    "checkpoint_sha256": str(row["prompt_sha256"]),
                    "candidate_artifact_ref": validated["candidate_prompt_ref"],
                    "candidate_sha256": validated["candidate_prompt_sha256"],
                    "manifest_artifact_ref": validated["screen_manifest_ref"],
                    "manifest_sha256": validated["screen_manifest_sha256"],
                    "sample_count": validated["sample_count"],
                    "repeat_count": validated["repeat_count"],
                    "evaluator_backend_id": validated["evaluator_backend_id"],
                    "evaluator_evidence_grade": validated["evaluator_evidence_grade"],
                    "evaluator_execution_mode": validated["evaluator_execution_mode"],
                    "evaluator_execution_identity": validated["evaluator_execution_identity"],
                    "evaluator_provider": validated["evaluator_provider"],
                    "evaluator_model": validated["evaluator_model"],
                    "evaluator_max_tokens": validated["evaluator_max_tokens"],
                    **(
                        {}
                        if validated["evaluator_temperature"] is None
                        else {"evaluator_temperature": validated["evaluator_temperature"]}
                    ),
                    **(
                        {}
                        if validated["evaluator_reasoning_effort"] is None
                        else {"evaluator_reasoning_effort": validated["evaluator_reasoning_effort"]}
                    ),
                }
            elif scope == "selection":
                launch["selection"] = {
                    "checkpoint_artifact_ref": validated["checkpoint_prompt_ref"],
                    "checkpoint_sha256": str(row["prompt_sha256"]),
                    "candidate_artifact_ref": validated["candidate_prompt_ref"],
                    "candidate_sha256": validated["candidate_prompt_sha256"],
                    "manifest_artifact_ref": validated["selection_manifest_ref"],
                    "manifest_sha256": validated["selection_manifest_sha256"],
                    "sample_count": validated["sample_count"],
                    "repeat_count": validated["repeat_count"],
                    "evaluator_backend_id": validated["evaluator_backend_id"],
                    "evaluator_evidence_grade": validated["evaluator_evidence_grade"],
                    "evaluator_execution_mode": validated["evaluator_execution_mode"],
                    "evaluator_execution_identity": validated["evaluator_execution_identity"],
                    "evaluator_provider": validated["evaluator_provider"],
                    "evaluator_model": validated["evaluator_model"],
                    "evaluator_max_tokens": validated["evaluator_max_tokens"],
                    **(
                        {}
                        if validated["evaluator_temperature"] is None
                        else {"evaluator_temperature": validated["evaluator_temperature"]}
                    ),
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
            elif scope == "development":
                launch["development"] = {
                    "checkpoint_artifact_ref": validated["checkpoint_prompt_ref"],
                    "checkpoint_sha256": str(row["prompt_sha256"]),
                    "candidate_artifact_ref": validated["candidate_prompt_ref"],
                    "candidate_sha256": validated["candidate_prompt_sha256"],
                    "manifest_artifact_ref": validated["dev_manifest_ref"],
                    "manifest_sha256": validated["dev_manifest_sha256"],
                    "sample_count": validated["sample_count"],
                    "repeat_count": validated["repeat_count"],
                    "evaluator_backend_id": validated["evaluator_backend_id"],
                    "evaluator_evidence_grade": validated["evaluator_evidence_grade"],
                    "evaluator_execution_mode": validated["evaluator_execution_mode"],
                    "evaluator_execution_identity": validated["evaluator_execution_identity"],
                    "evaluator_provider": validated["evaluator_provider"],
                    "evaluator_model": validated["evaluator_model"],
                    "evaluator_max_tokens": validated["evaluator_max_tokens"],
                    **(
                        {}
                        if validated["evaluator_temperature"] is None
                        else {"evaluator_temperature": validated["evaluator_temperature"]}
                    ),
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
            elif scope == "protected":
                launch["protected"] = {
                    "sample_count": validated["sample_count"],
                    "repeat_count": validated["repeat_count"],
                    "evaluator_backend_id": validated["evaluator_backend_id"],
                    "evaluator_evidence_grade": validated["evaluator_evidence_grade"],
                    "evaluator_execution_mode": validated["evaluator_execution_mode"],
                    "evaluator_execution_identity": validated["evaluator_execution_identity"],
                    "evaluator_provider": validated["evaluator_provider"],
                    "evaluator_model": validated["evaluator_model"],
                    "evaluator_max_tokens": validated["evaluator_max_tokens"],
                    **(
                        {}
                        if validated["evaluator_temperature"] is None
                        else {"evaluator_temperature": validated["evaluator_temperature"]}
                    ),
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
                   screen_manifest_id, screen_manifest_sha256,
                   selection_manifest_id, selection_manifest_sha256, dev_manifest_id,
                   dev_manifest_sha256, protected_manifest_id, protected_manifest_sha256,
                   goal_objective_sha256, evaluator_backend_id, evaluator_evidence_grade,
                   evaluator_execution_mode, evaluator_execution_identity_json,
                   evaluator_provider, evaluator_model, evaluator_max_tokens,
                   evaluator_temperature, evaluator_reasoning_effort,
                   status, current_attempt,
                   current_action_id, metrics_json, evidence_ref, reason_code,
                   created_revision, settled_revision)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'prepared', 1, ?, NULL, NULL,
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
                    validated.get("screen_manifest_id"),
                    validated.get("screen_manifest_sha256"),
                    validated.get("selection_manifest_id"),
                    validated.get("selection_manifest_sha256"),
                    validated.get("dev_manifest_id"),
                    validated.get("dev_manifest_sha256"),
                    validated.get("protected_manifest_id"),
                    validated.get("protected_manifest_sha256"),
                    validated.get("goal_objective_sha256"),
                    validated["evaluator_backend_id"],
                    validated["evaluator_evidence_grade"],
                    validated["evaluator_execution_mode"],
                    validated["evaluator_execution_identity_json"],
                    validated["evaluator_provider"],
                    validated["evaluator_model"],
                    validated["evaluator_max_tokens"],
                    validated["evaluator_temperature"],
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
                    operation,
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

        return self._prepare_evaluation(request, scope="screen")

    def _prepare_selection_evaluation(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Prepare one model-backed Selection Evaluation."""

        return self._prepare_evaluation(request, scope="selection")

    def _prepare_finalist_evaluation(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Prepare one K-repeat dev Evaluation for the selected Pareto finalist."""

        return self._prepare_evaluation(request, scope="development")

    def request_gate(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Prepare one approved protected Evaluation for the gate-ready finalist."""

        return self._prepare_evaluation(request, scope="protected")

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
                always_commit_names=(
                    frozenset({"gate_requests"})
                    if str(run["evaluation_scope"]) == "protected"
                    else frozenset()
                ),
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
            next_state = (
                "gate_ready"
                if str(run["evaluation_scope"]) == "protected"
                else "exploring"
            )
            db.execute(
                "UPDATE studies SET state = ?, revision = revision + 1 WHERE id = ?",
                (next_state, study_id),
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
        always_commit_names: frozenset[str] = frozenset(),
    ) -> list[dict[str, Any]]:
        """Commit successful remainder or release unused terminal reservation units."""

        for reservation in reservations:
            name = str(reservation["budget_name"])
            amount = int(reservation["amount"])
            committed = int(reservation["committed_amount"])
            if completed or name in always_commit_names:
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

            scope = str(run["evaluation_scope"])
            completed_metrics: dict[str, int] | None = None
            evidence_ref: str | None = None
            evidence_sha256: str | None = None
            evidence_byte_size: int | None = None
            gate_decision: dict[str, Any] | None = None
            finalist_decision: dict[str, Any] | None = None
            if outcome == "completed":
                if scope == "screen" and str(run["evaluation_profile"]) == STATIC_SCREEN_PROFILE:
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
                if scope == "protected":
                    raw_gate_decision = canonical.get("gate_decision")
                    if not isinstance(raw_gate_decision, dict):
                        _fail("INTERNAL", "protected Evaluation did not produce a Gate decision")
                    gate_decision = dict(raw_gate_decision)
                self.artifacts.verify(
                    evidence_ref,
                    byte_size=evidence_byte_size,
                    max_bytes=max(
                        MAX_EVALUATION_EVIDENCE_BYTES,
                        MAX_SELECTION_EVIDENCE_BYTES,
                        MAX_PROTECTED_EVIDENCE_BYTES,
                    ),
                )

            budgets = self._settle_evaluation_reservations(
                study_id,
                evaluation_run_id,
                reservations,
                completed=outcome == "completed",
                settled_revision=revision + 1,
                always_commit_names=(
                    frozenset({"gate_requests", "protected_runs"})
                    if scope == "protected"
                    else frozenset()
                ),
            )
            if outcome == "completed":
                artifact_kind = (
                    "protected_evaluation_evidence"
                    if scope == "protected"
                    else "finalist_evaluation_evidence"
                    if scope == "development"
                    else "evaluation_evidence"
                )
                db.execute(
                    """
                    INSERT INTO artifact_objects
                      (ref, sha256, kind, media_type, byte_size, created_action_id)
                    VALUES (?, ?, ?, 'application/json; charset=utf-8', ?, ?)
                    ON CONFLICT(ref) DO NOTHING
                    """,
                    (
                        evidence_ref,
                        evidence_sha256,
                        artifact_kind,
                        evidence_byte_size,
                        action["action_id"],
                    ),
                )
                stored_artifact = db.execute(
                    "SELECT sha256, kind, byte_size FROM artifact_objects WHERE ref = ?",
                    (evidence_ref,),
                ).fetchone()
                if stored_artifact is None or (
                    str(stored_artifact["sha256"]) != evidence_sha256
                    or str(stored_artifact["kind"]) != artifact_kind
                    or int(stored_artifact["byte_size"]) != evidence_byte_size
                ):
                    _fail(
                        "ARTIFACT_INTEGRITY_ERROR",
                        "evaluation evidence metadata conflicts with its content identity",
                    )
                if scope != "protected" and db.execute(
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

            causal_evidence_ref: str | None = None
            if scope == "selection" and outcome == "completed":
                if evidence_ref is None:
                    _fail("INTERNAL", "completed Selection evidence is missing")
                try:
                    selection_payload = json.loads(
                        self.artifacts.read_text(
                            evidence_ref, max_bytes=MAX_SELECTION_EVIDENCE_BYTES
                        )
                    )
                except json.JSONDecodeError as error:
                    raise KernelError(
                        "ARTIFACT_INTEGRITY_ERROR",
                        "Selection evidence is not valid JSON",
                    ) from error
                sample_outcomes = selection_payload.get("sample_outcomes")
                if not isinstance(sample_outcomes, list) or not sample_outcomes:
                    _fail("ARTIFACT_INTEGRITY_ERROR", "Selection evidence lacks sample outcomes")
                candidate_identity = db.execute(
                    "SELECT hypothesis_id FROM candidates WHERE study_id = ? AND candidate_id = ?",
                    (study_id, run["candidate_id"]),
                ).fetchone()
                if candidate_identity is None:
                    _fail("CANDIDATE_NOT_FOUND", "Selection Candidate disappeared before causal commit")
                causal = build_causal_ledger(
                    self.artifacts,
                    evaluation_run_id=evaluation_run_id,
                    candidate_id=str(run["candidate_id"]),
                    hypothesis_id=str(candidate_identity["hypothesis_id"]),
                    metrics=completed_metrics or {},
                    sample_outcomes=sample_outcomes,
                )
                db.execute(
                    """
                    INSERT INTO artifact_objects
                      (ref, sha256, kind, media_type, byte_size, created_action_id)
                    VALUES (?, ?, 'causal_evidence', 'application/json; charset=utf-8', ?, ?)
                    ON CONFLICT(ref) DO NOTHING
                    """,
                    (
                        causal.evidence.ref,
                        causal.evidence.sha256,
                        causal.evidence.byte_size,
                        action["action_id"],
                    ),
                )
                stored_causal = db.execute(
                    "SELECT sha256, kind, byte_size FROM artifact_objects WHERE ref = ?",
                    (causal.evidence.ref,),
                ).fetchone()
                if stored_causal is None or (
                    str(stored_causal["sha256"]) != causal.evidence.sha256
                    or str(stored_causal["kind"]) != "causal_evidence"
                    or int(stored_causal["byte_size"]) != causal.evidence.byte_size
                ):
                    _fail("ARTIFACT_INTEGRITY_ERROR", "causal evidence metadata is inconsistent")
                if db.execute(
                    "SELECT 1 FROM artifact_refs WHERE study_id = ? AND ref = ?",
                    (study_id, causal.evidence.ref),
                ).fetchone() is None:
                    next_position = int(db.execute(
                        "SELECT COALESCE(MAX(position), -1) + 1 FROM artifact_refs WHERE study_id = ?",
                        (study_id,),
                    ).fetchone()[0])
                    db.execute(
                        "INSERT INTO artifact_refs VALUES (?, ?, ?)",
                        (study_id, next_position, causal.evidence.ref),
                    )
                db.execute(
                    """
                    INSERT INTO causal_ledger_entries
                      (study_id, evaluation_run_id, candidate_id, hypothesis_id,
                       hypothesis_outcome, aligned_sample_count, outcome_counts_json,
                       cluster_outcomes_json, evidence_ref, evidence_sha256,
                       committed_revision)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        study_id,
                        evaluation_run_id,
                        run["candidate_id"],
                        candidate_identity["hypothesis_id"],
                        causal.summary["hypothesis_outcome"],
                        causal.summary["aligned_sample_count"],
                        json.dumps(causal.summary["outcome_counts"], sort_keys=True, separators=(",", ":")),
                        json.dumps(causal.summary["cluster_outcomes"], sort_keys=True, separators=(",", ":")),
                        causal.evidence.ref,
                        causal.evidence.sha256,
                        revision + 1,
                    ),
                )
                causal_evidence_ref = causal.evidence.ref

            next_state = "exploring"
            if (
                scope == "screen"
                and outcome == "completed"
                and (
                    str(run["evaluation_profile"]) == STATIC_SCREEN_PROFILE
                    or str(run["evaluator_evidence_grade"]) == "authoritative"
                )
            ):
                screen_passed = completed_metrics is not None and any(
                    completed_metrics.get(name) == 10_000
                    for name in ("static_screen_pass_bps", "screen_pass_bps")
                )
                db.execute(
                    "UPDATE candidates SET status = ? WHERE study_id = ? AND candidate_id = ?",
                    (
                        "screen_passed" if screen_passed else "screen_rejected",
                        study_id,
                        run["candidate_id"],
                    ),
                )
            if scope == "selection" and outcome == "completed":
                candidate_state = db.execute(
                    "SELECT status FROM candidates WHERE study_id = ? AND candidate_id = ?",
                    (study_id, run["candidate_id"]),
                ).fetchone()
                if candidate_state is None:
                    _fail("CANDIDATE_NOT_FOUND", "Selection Candidate disappeared before settlement")
                if str(candidate_state["status"]) != "shortlisted":
                    _fail(
                        "CANDIDATE_NOT_SHORTLISTED",
                        "Selection Evaluation settlement requires a shortlisted Candidate",
                        {"study_id": study_id, "candidate_id": str(run["candidate_id"])},
                    )
                db.execute(
                    "UPDATE candidates SET status = 'evaluated' WHERE study_id = ? AND candidate_id = ?",
                    (study_id, run["candidate_id"]),
                )
            elif scope == "development":
                if outcome == "completed":
                    if completed_metrics is None or evidence_ref is None:
                        _fail("INTERNAL", "completed dev Evaluation is incomplete")
                    finalist = db.execute(
                        """
                        SELECT candidate.episode_id, candidate.hypothesis_id,
                               episode.selected_candidate_id
                        FROM candidates AS candidate
                        JOIN episodes AS episode
                          ON episode.study_id = candidate.study_id
                         AND episode.episode_id = candidate.episode_id
                        WHERE candidate.study_id = ? AND candidate.candidate_id = ?
                          AND candidate.status = 'finalist'
                          AND episode.status = 'finalist_selected'
                        """,
                        (study_id, run["candidate_id"]),
                    ).fetchone()
                    if finalist is None or str(finalist["selected_candidate_id"] or "") != str(run["candidate_id"]):
                        _fail("EPISODE_FINALIST_MISMATCH", "dev Evaluation finalist changed before settlement")
                    opt_val = db.execute(
                        """
                        SELECT metrics_json, evidence_ref FROM evaluation_runs
                        WHERE study_id = ? AND candidate_id = ?
                          AND evaluation_scope = 'selection'
                          AND evaluation_profile = 'selection-v1'
                          AND status = 'completed'
                        """,
                        (study_id, run["candidate_id"]),
                    ).fetchone()
                    if opt_val is None or opt_val["metrics_json"] is None or opt_val["evidence_ref"] is None:
                        _fail("FINALIST_EVIDENCE_INSUFFICIENT", "finalist opt_val evidence is incomplete")
                    previous_band_row = db.execute(
                        """
                        SELECT gate_band FROM finalist_decisions
                        WHERE study_id = ? ORDER BY committed_revision DESC LIMIT 1
                        """,
                        (study_id,),
                    ).fetchone()
                    decision, decision_reason, gate_band, reason_codes = evaluate_finalist_gate(
                        opt_val_metrics=json.loads(str(opt_val["metrics_json"])),
                        dev_metrics=completed_metrics,
                        previous_band=(
                            None if previous_band_row is None else str(previous_band_row["gate_band"])
                        ),
                        policy=self._finalist_policy(study_id),
                    )
                    report_payload = {
                        "schema_version": 1,
                        "evaluation_run_id": evaluation_run_id,
                        "candidate_id": str(run["candidate_id"]),
                        "episode_id": str(finalist["episode_id"]),
                        "decision": decision,
                        "reason_code": decision_reason,
                        "gate_band": gate_band,
                        "reason_codes": list(reason_codes),
                        "opt_val_evidence_ref": str(opt_val["evidence_ref"]),
                        "dev_evidence_ref": evidence_ref,
                        "opt_val_metrics": json.loads(str(opt_val["metrics_json"])),
                        "dev_metrics": completed_metrics,
                    }
                    report = self.artifacts.put_text(
                        "finalist_report",
                        json.dumps(report_payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                        max_bytes=MAX_SELECTION_EVIDENCE_BYTES,
                    )
                    db.execute(
                        """
                        INSERT INTO artifact_objects
                          (ref, sha256, kind, media_type, byte_size, created_action_id)
                        VALUES (?, ?, 'finalist_report', 'application/json; charset=utf-8', ?, ?)
                        ON CONFLICT(ref) DO NOTHING
                        """,
                        (report.ref, report.sha256, report.byte_size, action["action_id"]),
                    )
                    if db.execute(
                        "SELECT 1 FROM artifact_refs WHERE study_id = ? AND ref = ?",
                        (study_id, report.ref),
                    ).fetchone() is None:
                        next_position = int(db.execute(
                            "SELECT COALESCE(MAX(position), -1) + 1 FROM artifact_refs WHERE study_id = ?",
                            (study_id,),
                        ).fetchone()[0])
                        db.execute(
                            "INSERT INTO artifact_refs VALUES (?, ?, ?)",
                            (study_id, next_position, report.ref),
                        )
                    db.execute(
                        """
                        INSERT INTO finalist_decisions
                          (study_id, evaluation_run_id, candidate_id, episode_id,
                           decision, reason_code, gate_band, reason_codes_json,
                           opt_val_evidence_ref, dev_evidence_ref, decision_hash,
                           report_ref, committed_revision)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            study_id,
                            evaluation_run_id,
                            run["candidate_id"],
                            finalist["episode_id"],
                            decision,
                            decision_reason,
                            gate_band,
                            json.dumps(list(reason_codes), separators=(",", ":")),
                            opt_val["evidence_ref"],
                            evidence_ref,
                            report.sha256,
                            report.ref,
                            revision + 1,
                        ),
                    )
                    if decision == "eligible":
                        db.execute(
                            "UPDATE candidates SET status = 'gate_ready' WHERE study_id = ? AND candidate_id = ?",
                            (study_id, run["candidate_id"]),
                        )
                        next_state = "gate_ready"
                    else:
                        db.execute(
                            "UPDATE candidates SET status = 'ineligible' WHERE study_id = ? AND candidate_id = ?",
                            (study_id, run["candidate_id"]),
                        )
                        db.execute(
                            """
                            UPDATE episodes SET status = 'closed', closed_revision = ?
                            WHERE study_id = ? AND episode_id = ?
                            """,
                            (revision + 1, study_id, finalist["episode_id"]),
                        )
                        next_state = "exploring"
                    finalist_decision = {
                        "decision": decision,
                        "reason_code": decision_reason,
                        "gate_band": gate_band,
                        "reason_codes": list(reason_codes),
                        "decision_hash": report.sha256,
                        "report_ref": report.ref,
                    }
            elif scope == "protected":
                if outcome == "completed":
                    if gate_decision is None or completed_metrics is None or evidence_ref is None:
                        _fail("INTERNAL", "completed protected Evaluation is incomplete")
                    decision = str(gate_decision["decision"])
                    decision_reason = str(gate_decision["reason_code"])
                    decision_hash = str(gate_decision["decision_hash"])
                    repeat_count = int(gate_decision["repeat_count"])
                    if decision_hash != evidence_sha256:
                        _fail("ARTIFACT_INTEGRITY_ERROR", "Gate decision hash does not match its evidence")
                    db.execute(
                        """
                        INSERT INTO gate_decisions
                          (study_id, evaluation_run_id, candidate_id, decision, reason_code,
                           repeat_count, metrics_json, decision_hash, evidence_ref,
                           committed_revision)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            study_id,
                            evaluation_run_id,
                            run["candidate_id"],
                            decision,
                            decision_reason,
                            repeat_count,
                            json.dumps(completed_metrics, sort_keys=True, separators=(",", ":")),
                            decision_hash,
                            evidence_ref,
                            revision + 1,
                        ),
                    )
                    if decision == "pass":
                        candidate = db.execute(
                            """
                            SELECT prompt_artifact_ref, prompt_sha256 FROM candidates
                            WHERE study_id = ? AND candidate_id = ? AND status = 'gate_ready'
                            """,
                            (study_id, run["candidate_id"]),
                        ).fetchone()
                        if candidate is None:
                            _fail("GATE_FINALIST_INVALID", "Gate finalist changed before promotion")
                        if db.execute(
                            "SELECT 1 FROM promotions WHERE study_id = ?",
                            (study_id,),
                        ).fetchone() is not None:
                            _fail("CANDIDATE_ALREADY_PROMOTED", "Study already has a promotion")
                        db.execute(
                            """
                            INSERT INTO promotions
                              (study_id, candidate_id, evaluation_run_id, prompt_artifact_ref,
                               prompt_sha256, protected_decision_hash, promoted_revision)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                study_id,
                                run["candidate_id"],
                                evaluation_run_id,
                                candidate["prompt_artifact_ref"],
                                candidate["prompt_sha256"],
                                decision_hash,
                                revision + 1,
                            ),
                        )
                        db.execute(
                            "UPDATE candidates SET status = 'promoted' WHERE study_id = ? AND candidate_id = ?",
                            (study_id, run["candidate_id"]),
                        )
                        next_state = "completed"
                    else:
                        db.execute(
                            "UPDATE candidates SET status = 'vetoed' WHERE study_id = ? AND candidate_id = ?",
                            (study_id, run["candidate_id"]),
                        )
                        next_state = "exploring"
                else:
                    next_state = "gate_ready"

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
                "UPDATE studies SET state = ?, revision = revision + 1 WHERE id = ?",
                (next_state, study_id),
            )

            completion_certificate: dict[str, object] | None = None
            if next_state == "completed":
                certificate = self._build_completion_certificate(study_id)
                db.execute(
                    """
                    INSERT INTO completion_certificates
                      (study_id, certificate_id, certificate_sha256, study_revision,
                       terminal_state, outcome, candidate_id, evaluation_run_id,
                       harness_session_id, goal_id, goal_objective_sha256,
                       metrics_summary_sha256, protected_decision_sha256,
                       budget_audit_sha256, artifact_manifest_sha256, payload_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        study_id,
                        certificate["certificate_id"],
                        certificate["certificate_sha256"],
                        certificate["study_revision"],
                        certificate["terminal_state"],
                        certificate["outcome"],
                        certificate["candidate_id"],
                        certificate["evaluation_run_id"],
                        certificate["harness_session_id"],
                        certificate["goal_id"],
                        certificate["goal_objective_sha256"],
                        certificate["metrics_summary_sha256"],
                        certificate["protected_decision_sha256"],
                        certificate["budget_audit_sha256"],
                        certificate["artifact_manifest_sha256"],
                        json.dumps(
                            certificate,
                            ensure_ascii=False,
                            sort_keys=True,
                            separators=(",", ":"),
                        ),
                    ),
                )
                completion_certificate = public_completion_certificate(certificate)

            settlement_id = "evaluation-settlement-" + hashlib.sha256(
                (evaluation_run_id + chr(0) + str(attempt)).encode()
            ).hexdigest()
            result: dict[str, Any] = {
                "schema_version": 1,
                "settlement_id": settlement_id,
                "study_id": study_id,
                "evaluation_run_id": evaluation_run_id,
                "candidate_id": str(run["candidate_id"]),
                "evaluation_scope": scope,
                "evaluation_profile": str(run["evaluation_profile"]),
                "status": outcome,
                "attempt": attempt,
                "budgets": budgets,
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            if outcome == "completed":
                if scope == "protected":
                    result["gate_decision"] = gate_decision
                    if completion_certificate is not None:
                        result["completion_certificate"] = completion_certificate
                else:
                    result["metrics"] = completed_metrics
                    result["evidence_ref"] = evidence_ref
                    if causal_evidence_ref is not None:
                        result["causal_evidence_ref"] = causal_evidence_ref
                    if finalist_decision is not None:
                        result["finalist_decision"] = finalist_decision
            else:
                result["reason_code"] = reason_code
            encoded_result = json.dumps(
                result,
                ensure_ascii=False,
                sort_keys=True,
                separators=(",", ":"),
            )
            updated = db.execute(
                """
                UPDATE evaluation_actions SET status = ?, settlement_result_json = ?
                WHERE study_id = ? AND action_id = ? AND status = 'running'
                """,
                (outcome, encoded_result, study_id, action["action_id"]),
            )
            if updated.rowcount != 1:
                _fail("EVALUATION_ATTEMPT_STALE", "evaluation action changed before settlement")
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise

    def recover_evaluation(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Create one retry attempt for a lost or safely retryable evaluation run."""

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
            run_status = str(run["status"])
            retry_terminal = run_status in EVALUATION_RETRYABLE_TERMINAL_STATUSES
            if run_status not in EVALUATION_ACTIVE_STATUSES and not retry_terminal:
                _fail(
                    "EVALUATION_NOT_RECOVERABLE",
                    "only a lost non-terminal or safely retryable terminal evaluation can be recovered",
                )
            if retry_terminal:
                reason_code = str(run["reason_code"] or "")
                if reason_code in EVALUATION_RETRY_FORBIDDEN_REASON_CODES:
                    _fail(
                        "EVALUATION_NOT_RECOVERABLE",
                        "evaluation failure cannot be replayed without risking duplicate remote work",
                    )
                if not self._evaluation_retry_target_is_current(study_id, run):
                    _fail(
                        "EVALUATION_NOT_RECOVERABLE",
                        "terminal evaluation no longer belongs to the active Candidate lifecycle",
                    )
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
            if retry_terminal:
                if str(current_action["status"]) != run_status:
                    _fail("EVALUATION_NOT_RECOVERABLE", "terminal evaluation attempt state is inconsistent")
            elif str(current_action["status"]) not in EVALUATION_ACTIVE_STATUSES:
                _fail("EVALUATION_NOT_RECOVERABLE", "non-terminal evaluation attempt state is inconsistent")
            next_attempt = int(run["current_attempt"]) + 1
            if next_attempt > MAX_SAFE_INTEGER:
                _fail("EVALUATION_NOT_RECOVERABLE", "evaluation attempt counter is exhausted")
            reservations = self._evaluation_reservations(study_id, evaluation_run_id)
            if not reservations:
                _fail("BUDGET_RESERVATION_INVALID", "recoverable Evaluation has no reservations")
            if retry_terminal:
                requirements: list[tuple[str, int]] = []
                for item in reservations:
                    amount = int(item["amount"])
                    committed = int(item["committed_amount"])
                    released = int(item["released_amount"])
                    if (
                        str(item["status"])
                        not in {"committed", "released", "partially_committed"}
                        or committed + released != amount
                    ):
                        _fail(
                            "BUDGET_RESERVATION_INVALID",
                            "terminal Evaluation has invalid settled reservations",
                        )
                    remaining = amount - committed
                    if remaining > 0:
                        requirements.append((str(item["budget_name"]), remaining))
                if not self._budgets_available(study_id, requirements):
                    _fail(
                        "BUDGET_EXHAUSTED",
                        "remaining hard budget cannot fund an Evaluation retry",
                        {"budget_names": [name for name, _amount in requirements]},
                    )
                db.execute(
                    """
                    UPDATE budget_reservations
                    SET released_amount = 0, status = 'reserved', settled_revision = NULL
                    WHERE study_id = ? AND evaluation_run_id = ?
                    """,
                    (study_id, evaluation_run_id),
                )
                reservations = self._evaluation_reservations(study_id, evaluation_run_id)
            elif any(str(item["status"]) != "reserved" for item in reservations):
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
            if (
                str(run["evaluation_scope"]) == "screen"
                and str(run["evaluation_profile"]) == MODEL_SCREEN_PROFILE
            ):
                manifest = db.execute(
                    """
                    SELECT sample_count, repeat_count FROM screen_manifests
                    WHERE study_id = ? AND manifest_id = ?
                    """,
                    (study_id, run["screen_manifest_id"]),
                ).fetchone()
                if manifest is None:
                    _fail("SCREEN_MANIFEST_INVALID", "Screen manifest disappeared before recovery")
                launch["screen"] = {
                    "checkpoint_artifact_ref": str(run["checkpoint_prompt_ref"]),
                    "checkpoint_sha256": ArtifactStore.digest_from_ref(str(run["checkpoint_prompt_ref"])),
                    "candidate_artifact_ref": str(run["candidate_prompt_ref"]),
                    "candidate_sha256": ArtifactStore.digest_from_ref(str(run["candidate_prompt_ref"])),
                    "manifest_artifact_ref": f"artifact:sha256:{run['screen_manifest_sha256']}",
                    "manifest_sha256": str(run["screen_manifest_sha256"]),
                    "sample_count": int(manifest["sample_count"]),
                    "repeat_count": int(manifest["repeat_count"]),
                    "evaluator_backend_id": str(run["evaluator_backend_id"]),
                    "evaluator_evidence_grade": str(run["evaluator_evidence_grade"]),
                    "evaluator_execution_mode": str(run["evaluator_execution_mode"]),
                    "evaluator_execution_identity": json.loads(str(run["evaluator_execution_identity_json"])),
                    "evaluator_provider": str(run["evaluator_provider"]),
                    "evaluator_model": str(run["evaluator_model"]),
                    "evaluator_max_tokens": int(run["evaluator_max_tokens"]),
                    **(
                        {}
                        if run["evaluator_temperature"] is None
                        else {"evaluator_temperature": float(run["evaluator_temperature"])}
                    ),
                    **(
                        {}
                        if run["evaluator_reasoning_effort"] is None
                        else {"evaluator_reasoning_effort": str(run["evaluator_reasoning_effort"])}
                    ),
                }
            elif str(run["evaluation_scope"]) == "selection":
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
                    "evaluator_backend_id": str(run["evaluator_backend_id"]),
                    "evaluator_evidence_grade": str(run["evaluator_evidence_grade"]),
                    "evaluator_execution_mode": str(run["evaluator_execution_mode"]),
                    "evaluator_execution_identity": json.loads(str(run["evaluator_execution_identity_json"])),
                    "evaluator_provider": str(run["evaluator_provider"]),
                    "evaluator_model": str(run["evaluator_model"]),
                    "evaluator_max_tokens": int(run["evaluator_max_tokens"]),
                    **(
                        {}
                        if run["evaluator_temperature"] is None
                        else {"evaluator_temperature": float(run["evaluator_temperature"])}
                    ),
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
            elif str(run["evaluation_scope"]) == "development":
                manifest = db.execute(
                    """
                    SELECT sample_count, repeat_count FROM dev_manifests
                    WHERE study_id = ? AND manifest_id = ?
                    """,
                    (study_id, run["dev_manifest_id"]),
                ).fetchone()
                if manifest is None:
                    _fail("DEV_MANIFEST_INVALID", "dev manifest disappeared before recovery")
                launch["development"] = {
                    "checkpoint_artifact_ref": str(run["checkpoint_prompt_ref"]),
                    "checkpoint_sha256": ArtifactStore.digest_from_ref(str(run["checkpoint_prompt_ref"])),
                    "candidate_artifact_ref": str(run["candidate_prompt_ref"]),
                    "candidate_sha256": ArtifactStore.digest_from_ref(str(run["candidate_prompt_ref"])),
                    "manifest_artifact_ref": f"artifact:sha256:{run['dev_manifest_sha256']}",
                    "manifest_sha256": str(run["dev_manifest_sha256"]),
                    "sample_count": int(manifest["sample_count"]),
                    "repeat_count": int(manifest["repeat_count"]),
                    "evaluator_backend_id": str(run["evaluator_backend_id"]),
                    "evaluator_evidence_grade": str(run["evaluator_evidence_grade"]),
                    "evaluator_execution_mode": str(run["evaluator_execution_mode"]),
                    "evaluator_execution_identity": json.loads(str(run["evaluator_execution_identity_json"])),
                    "evaluator_provider": str(run["evaluator_provider"]),
                    "evaluator_model": str(run["evaluator_model"]),
                    "evaluator_max_tokens": int(run["evaluator_max_tokens"]),
                    **(
                        {}
                        if run["evaluator_temperature"] is None
                        else {"evaluator_temperature": float(run["evaluator_temperature"])}
                    ),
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
            elif str(run["evaluation_scope"]) == "protected":
                manifest = db.execute(
                    """
                    SELECT sample_count, repeat_count FROM protected_manifests
                    WHERE study_id = ? AND manifest_id = ?
                    """,
                    (study_id, run["protected_manifest_id"]),
                ).fetchone()
                if manifest is None:
                    _fail(
                        "PROTECTED_MANIFEST_INVALID",
                        "protected manifest disappeared before recovery",
                    )
                launch["protected"] = {
                    "sample_count": int(manifest["sample_count"]),
                    "repeat_count": int(manifest["repeat_count"]),
                    "evaluator_backend_id": str(run["evaluator_backend_id"]),
                    "evaluator_evidence_grade": str(run["evaluator_evidence_grade"]),
                    "evaluator_execution_mode": str(run["evaluator_execution_mode"]),
                    "evaluator_execution_identity": json.loads(str(run["evaluator_execution_identity_json"])),
                    "evaluator_provider": str(run["evaluator_provider"]),
                    "evaluator_model": str(run["evaluator_model"]),
                    "evaluator_max_tokens": int(run["evaluator_max_tokens"]),
                    **(
                        {}
                        if run["evaluator_temperature"] is None
                        else {"evaluator_temperature": float(run["evaluator_temperature"])}
                    ),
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
            if not retry_terminal:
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
                SET status = 'prepared', current_attempt = ?, current_action_id = ?,
                    metrics_json = NULL, evidence_ref = NULL, reason_code = NULL,
                    settled_revision = NULL
                WHERE study_id = ? AND evaluation_run_id = ?
                """,
                (next_attempt, action_id, study_id, evaluation_run_id),
            )
            db.execute(
                "UPDATE studies SET state = 'job_running', revision = revision + 1 WHERE id = ?",
                (study_id,),
            )
            db.commit()
            _ = rationale
            return launch
        except Exception:
            db.rollback()
            raise

    def _evaluation_retry_target_is_current(
        self, study_id: str, run: Mapping[str, Any]
    ) -> bool:
        """Return whether one terminal run still owns the current Candidate transition."""

        candidate = self._connection.execute(
            """
            SELECT candidate.status AS candidate_status, episode.status AS episode_status
            FROM candidates AS candidate
            JOIN episodes AS episode
              ON episode.study_id = candidate.study_id
             AND episode.episode_id = candidate.episode_id
            WHERE candidate.study_id = ? AND candidate.candidate_id = ?
            """,
            (study_id, run["candidate_id"]),
        ).fetchone()
        if candidate is None:
            return False
        scope = str(run["evaluation_scope"])
        candidate_status = str(candidate["candidate_status"])
        episode_status = str(candidate["episode_status"])
        if scope == "screen":
            return candidate_status == "materialized" and episode_status == "open"
        if scope == "selection":
            return candidate_status == "shortlisted" and episode_status == "selection"
        if scope == "development":
            return candidate_status == "finalist" and episode_status == "finalist_selected"
        if scope == "protected":
            return False
        return False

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
            SELECT manifest_ref, manifest_sha256, task, repeat_count, sample_count,
                   min_overall_f1_lcb_bps, min_target_f1_lcb_bps,
                   min_guard_f1_lcb_bps, min_overall_combined_lcb_bps,
                   min_hard_validity_bps, max_parse_failure_count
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
                "policy": self._policy_payload(manifest),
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

    def _screen_samples(self, study_id: str, manifest_id: str) -> list[SelectionSample]:
        """Load and verify one frozen trusted opt_train Screen dataset."""

        manifest = self._connection.execute(
            """
            SELECT manifest_ref, manifest_sha256, task, repeat_count, sample_count,
                   min_overall_f1_delta_bps, min_target_f1_delta_bps,
                   min_guard_f1_delta_bps, min_hard_validity_delta_bps,
                   max_parse_failure_count, max_new_regression_rate_bps,
                   new_regression_policy, require_positive_direction
            FROM screen_manifests
            WHERE study_id = ? AND manifest_id = ?
            """,
            (study_id, manifest_id),
        ).fetchone()
        if manifest is None:
            _fail("SCREEN_MANIFEST_INVALID", "opt_train Screen manifest does not exist")
        rows = self._connection.execute(
            """
            SELECT sample_id, input_text, expected_segments_json, cluster_id
            FROM screen_samples
            WHERE study_id = ? AND manifest_id = ?
            ORDER BY position
            """,
            (study_id, manifest_id),
        ).fetchall()
        if not rows or len(rows) != int(manifest["sample_count"]):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "opt_train Screen manifest sample rows do not match their recorded count",
            )
        samples: list[SelectionSample] = []
        payload_samples: list[dict[str, Any]] = []
        for row in rows:
            try:
                expected_raw = json.loads(str(row["expected_segments_json"]))
            except json.JSONDecodeError as error:
                raise KernelError(
                    "ARTIFACT_INTEGRITY_ERROR",
                    "opt_train Screen sample metadata is not valid JSON",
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
                    "opt_train Screen sample metadata is inconsistent",
                )
            sample_id = str(row["sample_id"])
            cluster_id = None if row["cluster_id"] is None else str(row["cluster_id"])
            expected_segments = tuple(expected_raw)
            samples.append(SelectionSample(sample_id, input_text, expected_segments, cluster_id))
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
                "policy": self._screen_policy_payload(manifest),
                "samples": payload_samples,
            },
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        canonical_bytes = _utf8_bytes(canonical, "screen manifest", "ARTIFACT_INTEGRITY_ERROR")
        manifest_ref = str(manifest["manifest_ref"])
        manifest_sha256 = str(manifest["manifest_sha256"])
        if (
            hashlib.sha256(canonical_bytes).hexdigest() != manifest_sha256
            or manifest_ref != f"artifact:sha256:{manifest_sha256}"
        ):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "opt_train Screen manifest rows do not match their frozen content identity",
            )
        artifact = self._connection.execute(
            "SELECT sha256, kind, media_type, byte_size FROM artifact_objects WHERE ref = ?",
            (manifest_ref,),
        ).fetchone()
        if artifact is None or (
            str(artifact["sha256"]) != manifest_sha256
            or str(artifact["kind"]) != "screen_manifest"
            or str(artifact["media_type"]) != "application/json; charset=utf-8"
            or int(artifact["byte_size"]) != len(canonical_bytes)
        ):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "opt_train Screen manifest Artifact metadata is inconsistent",
            )
        self.artifacts.verify(
            manifest_ref,
            byte_size=len(canonical_bytes),
            max_bytes=MAX_SCREEN_MANIFEST_BYTES,
        )
        return samples

    def _dev_samples(self, study_id: str, manifest_id: str) -> list[SelectionSample]:
        """Load and verify one frozen trusted dev dataset without public projection."""

        manifest = self._connection.execute(
            """
            SELECT manifest_ref, manifest_sha256, task, repeat_count, sample_count
            FROM dev_manifests WHERE study_id = ? AND manifest_id = ?
            """,
            (study_id, manifest_id),
        ).fetchone()
        if manifest is None:
            _fail("DEV_MANIFEST_INVALID", "dev manifest does not exist")
        rows = self._connection.execute(
            """
            SELECT sample_id, input_text, expected_segments_json, cluster_id
            FROM dev_samples WHERE study_id = ? AND manifest_id = ? ORDER BY position
            """,
            (study_id, manifest_id),
        ).fetchall()
        if not rows or len(rows) != int(manifest["sample_count"]):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "dev manifest sample rows do not match their recorded count",
            )
        samples: list[SelectionSample] = []
        payload_samples: list[dict[str, Any]] = []
        for row in rows:
            try:
                expected_raw = json.loads(str(row["expected_segments_json"]))
            except json.JSONDecodeError as error:
                raise KernelError(
                    "ARTIFACT_INTEGRITY_ERROR",
                    "dev manifest sample metadata is not valid JSON",
                ) from error
            input_text = str(row["input_text"])
            if (
                not isinstance(expected_raw, list)
                or not expected_raw
                or any(not isinstance(segment, str) or not segment for segment in expected_raw)
                or "".join(expected_raw) != input_text
            ):
                _fail("ARTIFACT_INTEGRITY_ERROR", "dev manifest sample metadata is inconsistent")
            sample_id = str(row["sample_id"])
            cluster_id = None if row["cluster_id"] is None else str(row["cluster_id"])
            expected_segments = tuple(expected_raw)
            samples.append(SelectionSample(sample_id, input_text, expected_segments, cluster_id))
            payload_samples.append({
                "sample_id": sample_id,
                "input": input_text,
                "expected_segments": list(expected_segments),
                "cluster_id": cluster_id,
            })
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
        canonical_bytes = _utf8_bytes(canonical, "dev manifest", "ARTIFACT_INTEGRITY_ERROR")
        manifest_ref = str(manifest["manifest_ref"])
        manifest_sha256 = str(manifest["manifest_sha256"])
        if (
            hashlib.sha256(canonical_bytes).hexdigest() != manifest_sha256
            or manifest_ref != f"artifact:sha256:{manifest_sha256}"
        ):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "dev manifest rows do not match their frozen content identity",
            )
        artifact = self._connection.execute(
            "SELECT sha256, kind, media_type, byte_size FROM artifact_objects WHERE ref = ?",
            (manifest_ref,),
        ).fetchone()
        if artifact is None or (
            str(artifact["sha256"]) != manifest_sha256
            or str(artifact["kind"]) != "dev_manifest"
            or str(artifact["media_type"]) != "application/json; charset=utf-8"
            or int(artifact["byte_size"]) != len(canonical_bytes)
        ):
            _fail("ARTIFACT_INTEGRITY_ERROR", "dev manifest Artifact metadata is inconsistent")
        self.artifacts.verify(
            manifest_ref,
            byte_size=len(canonical_bytes),
            max_bytes=MAX_DEV_MANIFEST_BYTES,
        )
        return samples

    def _protected_samples(self, study_id: str, manifest_id: str) -> list[SelectionSample]:
        """Load and verify one private protected dataset without public projection."""

        manifest = self._connection.execute(
            """
            SELECT manifest_ref, manifest_sha256, task, repeat_count, sample_count,
                   min_overall_f1_lcb_bps, min_target_f1_lcb_bps,
                   min_guard_f1_lcb_bps, min_overall_combined_lcb_bps,
                   min_hard_validity_bps, max_parse_failure_count
            FROM protected_manifests
            WHERE study_id = ? AND manifest_id = ?
            """,
            (study_id, manifest_id),
        ).fetchone()
        if manifest is None:
            _fail("PROTECTED_MANIFEST_INVALID", "protected manifest does not exist")
        rows = self._connection.execute(
            """
            SELECT sample_id, input_text, expected_segments_json, cluster_id
            FROM protected_samples
            WHERE study_id = ? AND manifest_id = ?
            ORDER BY position
            """,
            (study_id, manifest_id),
        ).fetchall()
        if not rows or len(rows) != int(manifest["sample_count"]):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "protected manifest sample rows do not match their recorded count",
            )
        samples: list[SelectionSample] = []
        payload_samples: list[dict[str, Any]] = []
        for row in rows:
            try:
                expected_raw = json.loads(str(row["expected_segments_json"]))
            except json.JSONDecodeError as error:
                raise KernelError(
                    "ARTIFACT_INTEGRITY_ERROR",
                    "protected manifest sample metadata is not valid JSON",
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
                    "protected manifest sample metadata is inconsistent",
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
                "policy": self._policy_payload(manifest),
                "samples": payload_samples,
            },
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        canonical_bytes = _utf8_bytes(
            canonical,
            "protected manifest",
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
                "protected manifest rows do not match their frozen content identity",
            )
        artifact = self._connection.execute(
            "SELECT sha256, kind, media_type, byte_size FROM artifact_objects WHERE ref = ?",
            (manifest_ref,),
        ).fetchone()
        if artifact is None or (
            str(artifact["sha256"]) != manifest_sha256
            or str(artifact["kind"]) != "protected_manifest"
            or str(artifact["media_type"]) != "application/json; charset=utf-8"
            or int(artifact["byte_size"]) != len(canonical_bytes)
        ):
            _fail(
                "ARTIFACT_INTEGRITY_ERROR",
                "protected manifest Artifact metadata is inconsistent",
            )
        self.artifacts.verify(
            manifest_ref,
            byte_size=len(canonical_bytes),
            max_bytes=MAX_PROTECTED_MANIFEST_BYTES,
        )
        return samples

    @staticmethod
    def _screen_policy_payload(row: Mapping[str, Any]) -> dict[str, Any]:
        """Project one persisted opt_train Screen policy into canonical JSON."""

        return {
            "min_overall_f1_delta_bps": int(row["min_overall_f1_delta_bps"]),
            "min_target_f1_delta_bps": int(row["min_target_f1_delta_bps"]),
            "min_guard_f1_delta_bps": int(row["min_guard_f1_delta_bps"]),
            "min_hard_validity_delta_bps": int(row["min_hard_validity_delta_bps"]),
            "max_parse_failure_count": int(row["max_parse_failure_count"]),
            "max_new_regression_rate_bps": int(row["max_new_regression_rate_bps"]),
            "new_regression_policy": str(row["new_regression_policy"]),
            "require_positive_direction": bool(row["require_positive_direction"]),
        }

    def _screen_policy(self, study_id: str, manifest_id: str) -> ScreenPolicy:
        """Read one frozen opt_train Screen policy."""

        row = self._connection.execute(
            "SELECT * FROM screen_manifests WHERE study_id = ? AND manifest_id = ?",
            (study_id, manifest_id),
        ).fetchone()
        if row is None:
            _fail("SCREEN_MANIFEST_INVALID", "opt_train Screen policy does not exist")
        return ScreenPolicy(**self._screen_policy_payload(row))

    @staticmethod
    def _policy_payload(row: Mapping[str, Any]) -> dict[str, int]:
        """Project one persisted paired Evaluation policy into canonical JSON."""

        return {
            "min_overall_f1_lcb_bps": int(row["min_overall_f1_lcb_bps"]),
            "min_target_f1_lcb_bps": int(row["min_target_f1_lcb_bps"]),
            "min_guard_f1_lcb_bps": int(row["min_guard_f1_lcb_bps"]),
            "min_overall_combined_lcb_bps": int(row["min_overall_combined_lcb_bps"]),
            "min_hard_validity_bps": int(row["min_hard_validity_bps"]),
            "max_parse_failure_count": int(row["max_parse_failure_count"]),
        }

    def _paired_gate_policy(
        self, table: str, study_id: str, manifest_id: str
    ) -> ProtectedGatePolicy:
        """Read one frozen deterministic paired Evaluation policy."""

        if table not in {"selection_manifests", "protected_manifests"}:
            _fail("INTERNAL", "paired Evaluation policy table is unsupported")
        row = self._connection.execute(
            f"""
            SELECT min_overall_f1_lcb_bps, min_target_f1_lcb_bps,
                   min_guard_f1_lcb_bps, min_overall_combined_lcb_bps,
                   min_hard_validity_bps, max_parse_failure_count
            FROM {table} WHERE study_id = ? AND manifest_id = ?
            """,
            (study_id, manifest_id),
        ).fetchone()
        if row is None:
            _fail("EVALUATION_POLICY_INVALID", "paired Evaluation policy does not exist")
        return ProtectedGatePolicy(**self._policy_payload(row))

    def _finalist_policy(self, study_id: str) -> AdaptiveGatePolicy:
        """Read the deployment-owned adaptive finalist eligibility policy."""

        row = self._connection.execute(
            "SELECT * FROM finalist_policies WHERE study_id = ?", (study_id,)
        ).fetchone()
        if row is None:
            _fail("FINALIST_POLICY_INVALID", "Study has no finalist eligibility policy")
        return AdaptiveGatePolicy(**{
            field: int(row[field])
            for field in AdaptiveGatePolicy.__dataclass_fields__
        })

    @staticmethod
    def _metrics_meet_gate_policy(
        metrics: Mapping[str, int], policy: ProtectedGatePolicy
    ) -> bool:
        """Return whether aggregate paired metrics satisfy every eligibility threshold."""

        from .gate_policy import evaluate_paired_gate

        decision, _reason = evaluate_paired_gate(
            metrics, policy, reason_prefix="SELECTION"
        )
        return decision == "pass"

    @staticmethod
    def _selection_call_id(evaluation_run_id: str, arm: str, repeat_index: int) -> str:
        """Derive one stable model-call identity from its frozen run coordinates."""

        return "evaluation-call-" + hashlib.sha256(
            (evaluation_run_id + chr(0) + arm + chr(0) + str(repeat_index)).encode()
        ).hexdigest()

    def _paired_run_manifest(
        self,
        study_id: str,
        run: sqlite3.Row,
    ) -> tuple[sqlite3.Row, list[SelectionSample], str, str]:
        """Resolve and verify the manifest frozen into one paired Evaluation Run."""

        scope = str(run["evaluation_scope"])
        if scope == "screen" and str(run["evaluation_profile"]) == MODEL_SCREEN_PROFILE:
            manifest_id = str(run["screen_manifest_id"])
            manifest = self._connection.execute(
                """
                SELECT repeat_count, sample_count, manifest_ref, manifest_sha256
                FROM screen_manifests WHERE study_id = ? AND manifest_id = ?
                """,
                (study_id, manifest_id),
            ).fetchone()
            expected_sha256 = str(run["screen_manifest_sha256"])
            samples = self._screen_samples(study_id, manifest_id)
            manifest_key = "screen_manifest"
            error_code = "SCREEN_MANIFEST_INVALID"
        elif scope == "selection":
            manifest_id = str(run["selection_manifest_id"])
            manifest = self._connection.execute(
                """
                SELECT repeat_count, sample_count, manifest_ref, manifest_sha256
                FROM selection_manifests WHERE study_id = ? AND manifest_id = ?
                """,
                (study_id, manifest_id),
            ).fetchone()
            expected_sha256 = str(run["selection_manifest_sha256"])
            samples = self._selection_samples(study_id, manifest_id)
            manifest_key = "selection_manifest"
            error_code = "SELECTION_MANIFEST_INVALID"
        elif scope == "development":
            manifest_id = str(run["dev_manifest_id"])
            manifest = self._connection.execute(
                """
                SELECT repeat_count, sample_count, manifest_ref, manifest_sha256
                FROM dev_manifests WHERE study_id = ? AND manifest_id = ?
                """,
                (study_id, manifest_id),
            ).fetchone()
            expected_sha256 = str(run["dev_manifest_sha256"])
            samples = self._dev_samples(study_id, manifest_id)
            manifest_key = "dev_manifest"
            error_code = "DEV_MANIFEST_INVALID"
        elif scope == "protected":
            manifest_id = str(run["protected_manifest_id"])
            manifest = self._connection.execute(
                """
                SELECT repeat_count, sample_count, manifest_ref, manifest_sha256
                FROM protected_manifests WHERE study_id = ? AND manifest_id = ?
                """,
                (study_id, manifest_id),
            ).fetchone()
            expected_sha256 = str(run["protected_manifest_sha256"])
            samples = self._protected_samples(study_id, manifest_id)
            manifest_key = "protected_manifest"
            error_code = "PROTECTED_MANIFEST_INVALID"
        else:
            _fail(
                "EVALUATION_PROFILE_INVALID",
                "evaluation work is unavailable for this Evaluation profile",
            )
        if manifest is None or str(manifest["manifest_sha256"]) != expected_sha256:
            _fail(error_code, f"{scope} manifest identity changed after preparation")
        return manifest, samples, manifest_key, error_code

    def evaluation_work(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Return only missing private model calls for one paired Evaluation attempt."""

        study_id, evaluation_run_id, _attempt, _job_id, run, _action = self._bound_evaluation_attempt(
            request, EVALUATION_WORK_REQUEST_FIELDS
        )
        manifest, samples, manifest_key, _error_code = self._paired_run_manifest(
            study_id, run
        )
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
            self.artifacts.read_text(checkpoint_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES),
            samples,
        )
        candidate_work = build_selection_work(
            self.artifacts.read_text(candidate_ref, max_bytes=MAX_CANDIDATE_PROMPT_BYTES),
            samples,
        )
        if baseline_work["user_prompt"] != candidate_work["user_prompt"]:
            _fail("INTERNAL", "paired Evaluation arms produced different shared inputs")
        for repeat_index in range(1, int(manifest["repeat_count"]) + 1):
            for arm in ("baseline", "candidate"):
                call_id = self._selection_call_id(evaluation_run_id, arm, repeat_index)
                if call_id not in completed:
                    calls.append(
                        {"call_id": call_id, "arm": arm, "repeat_index": repeat_index}
                    )
        return {
            "schema_version": 1,
            "study_id": study_id,
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": str(run["candidate_id"]),
            "evaluation_scope": str(run["evaluation_scope"]),
            "evaluation_profile": str(run["evaluation_profile"]),
            "request_template": SELECTION_REQUEST_TEMPLATE,
            "evaluator_backend_id": str(run["evaluator_backend_id"]),
            "evaluator_evidence_grade": str(run["evaluator_evidence_grade"]),
            "evaluator_execution_mode": str(run["evaluator_execution_mode"]),
            "evaluator_execution_identity": json.loads(str(run["evaluator_execution_identity_json"])),
            "evaluator_provider": str(run["evaluator_provider"]),
            "evaluator_model": str(run["evaluator_model"]),
            "evaluator_max_tokens": int(run["evaluator_max_tokens"]),
            **(
                {}
                if run["evaluator_temperature"] is None
                else {"evaluator_temperature": float(run["evaluator_temperature"])}
            ),
            **(
                {}
                if run["evaluator_reasoning_effort"] is None
                else {"evaluator_reasoning_effort": str(run["evaluator_reasoning_effort"])}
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
            manifest_key: {
                "artifact_ref": str(manifest["manifest_ref"]),
                "sha256": str(manifest["manifest_sha256"]),
                "sample_count": int(manifest["sample_count"]),
                "repeat_count": int(manifest["repeat_count"]),
            },
            "user_prompt": baseline_work["user_prompt"],
            "calls": calls,
        }

    def record_evaluation_call(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Persist one private paired-Evaluation model output idempotently."""

        study_id, evaluation_run_id, attempt, _job_id, run, _action = self._bound_evaluation_attempt(
            request, EVALUATION_RECORD_CALL_REQUEST_FIELDS
        )
        manifest, _samples, _manifest_key, _error_code = self._paired_run_manifest(
            study_id, run
        )
        call_id = str(request.get("call_id") or "")
        output_text = request.get("output_text")
        if not EVALUATION_CALL_ID_PATTERN.fullmatch(call_id):
            _fail("EVALUATION_RESULT_INVALID", "call_id is not a paired Evaluation call identity")
        if not isinstance(output_text, str) or not output_text:
            _fail("EVALUATION_OUTPUT_INVALID", "paired Evaluation output must be non-empty text")
        output_bytes = _utf8_bytes(output_text, "output_text", "EVALUATION_OUTPUT_INVALID")
        if len(output_bytes) > MAX_SELECTION_OUTPUT_BYTES:
            _fail(
                "EVALUATION_OUTPUT_INVALID",
                f"paired Evaluation output cannot exceed {MAX_SELECTION_OUTPUT_BYTES} UTF-8 bytes",
            )
        coordinates = {
            self._selection_call_id(evaluation_run_id, arm, repeat_index): (arm, repeat_index)
            for repeat_index in range(1, int(manifest["repeat_count"]) + 1)
            for arm in ("baseline", "candidate")
        }
        if call_id not in coordinates:
            _fail("EVALUATION_RESULT_INVALID", "call_id is outside the frozen paired Evaluation plan")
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
                        "paired Evaluation call identity already has different output",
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
            self._commit_reserved_budget(study_id, evaluation_run_id, "model_calls", 1)
            scope = str(run["evaluation_scope"])
            if scope == "screen":
                self._commit_reserved_budget(
                    study_id, evaluation_run_id, "screening_samples", int(manifest["sample_count"])
                )
            elif scope == "selection":
                self._commit_reserved_budget(
                    study_id, evaluation_run_id, "selection_samples", int(manifest["sample_count"])
                )
            elif scope == "development":
                self._commit_reserved_budget(
                    study_id, evaluation_run_id, "development_samples", int(manifest["sample_count"])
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
        """Score all durable private paired outputs and persist aggregate evidence."""

        study_id, evaluation_run_id, _attempt, _job_id, run, _action = self._bound_evaluation_attempt(
            request, EVALUATION_WORK_REQUEST_FIELDS
        )
        manifest, samples, _manifest_key, _error_code = self._paired_run_manifest(
            study_id, run
        )
        candidate = self._connection.execute(
            """
            SELECT hypothesis_id, prompt_sha256 FROM candidates
            WHERE study_id = ? AND candidate_id = ?
            """,
            (study_id, run["candidate_id"]),
        ).fetchone()
        if candidate is None:
            _fail("CANDIDATE_NOT_FOUND", "Evaluation Candidate disappeared before scoring")
        hypothesis = self._connection.execute(
            """
            SELECT target_cluster_ids_json FROM hypotheses
            WHERE study_id = ? AND hypothesis_id = ?
            """,
            (study_id, candidate["hypothesis_id"]),
        ).fetchone()
        if hypothesis is None:
            _fail("HYPOTHESIS_NOT_FOUND", "Evaluation Candidate hypothesis disappeared before scoring")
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
        common = {
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": str(run["candidate_id"]),
            "checkpoint_sha256": ArtifactStore.digest_from_ref(str(run["checkpoint_prompt_ref"])),
            "candidate_sha256": str(candidate["prompt_sha256"]),
            "manifest_sha256": str(manifest["manifest_sha256"]),
            "target_cluster_ids": json.loads(str(hypothesis["target_cluster_ids_json"])),
            "samples": samples,
            "calls": calls,
            "repeat_count": int(manifest["repeat_count"]),
        }
        scope = str(run["evaluation_scope"])
        if scope == "screen":
            result = score_screen_outputs(
                self.artifacts,
                **common,
                policy=self._screen_policy(study_id, str(run["screen_manifest_id"])),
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
        if scope == "selection":
            result = score_selection_outputs(self.artifacts, **common)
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
        if scope == "development":
            result = score_selection_outputs(
                self.artifacts,
                **common,
                evaluation_profile=DEVELOPMENT_PROFILE,
                manifest_field="dev_manifest_sha256",
                artifact_kind="finalist_evaluation_evidence",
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
        protected = score_protected_outputs(
            self.artifacts,
            **common,
            policy=self._paired_gate_policy(
                "protected_manifests", study_id, str(run["protected_manifest_id"])
            ),
        )
        return {
            "schema_version": 1,
            "study_id": study_id,
            "evaluation_run_id": evaluation_run_id,
            "candidate_id": str(run["candidate_id"]),
            "evaluation_profile": str(run["evaluation_profile"]),
            "metrics": protected.metrics,
            "evidence_artifact_ref": protected.evidence.ref,
            "evidence_sha256": protected.evidence.sha256,
            "evidence_byte_size": protected.evidence.byte_size,
            "gate_decision": {
                "decision": protected.decision,
                "reason_code": protected.reason_code,
                "decision_hash": protected.evidence.sha256,
                "repeat_count": int(manifest["repeat_count"]),
                "promoted": protected.decision == "pass",
            },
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
        if (
            str(run["evaluation_scope"]) != "screen"
            or str(run["evaluation_profile"]) != STATIC_SCREEN_PROFILE
        ):
            _fail("EVALUATION_PROFILE_INVALID", "evaluation_execute is only available for static-v1 Screen runs")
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
        """Project durable aggregate evaluation facts without private protected metrics."""

        summaries: list[dict[str, Any]] = []
        for row in self._rows(
            """
            SELECT evaluation_run_id, candidate_id, evaluation_scope, evaluation_profile,
                   screen_manifest_sha256, selection_manifest_sha256, dev_manifest_sha256,
                   evaluator_backend_id, evaluator_evidence_grade, evaluator_execution_mode,
                   status, current_attempt, metrics_json,
                   evidence_ref, reason_code
            FROM evaluation_runs WHERE study_id = ? ORDER BY position
            """,
            study_id,
        ):
            scope = str(row["evaluation_scope"])
            item: dict[str, Any] = {
                "evaluation_run_id": str(row["evaluation_run_id"]),
                "candidate_id": str(row["candidate_id"]),
                "evaluation_scope": scope,
                "evaluation_profile": str(row["evaluation_profile"]),
                **(
                    {}
                    if row["evaluator_backend_id"] is None
                    else {
                        "evaluator_backend_id": str(row["evaluator_backend_id"]),
                        "evaluator_evidence_grade": str(row["evaluator_evidence_grade"]),
                        "evaluator_execution_mode": str(row["evaluator_execution_mode"]),
                    }
                ),
                "status": str(row["status"]),
                "attempt": int(row["current_attempt"]),
            }
            if scope == "screen" and row["screen_manifest_sha256"] is not None:
                item["screen_manifest_sha256"] = str(row["screen_manifest_sha256"])
            if scope == "selection" and row["selection_manifest_sha256"] is not None:
                item["selection_manifest_sha256"] = str(row["selection_manifest_sha256"])
            if scope == "development" and row["dev_manifest_sha256"] is not None:
                item["dev_manifest_sha256"] = str(row["dev_manifest_sha256"])
            if scope != "protected":
                if row["metrics_json"] is not None:
                    item["aggregate_metrics"] = json.loads(str(row["metrics_json"]))
                if row["evidence_ref"] is not None:
                    item["evidence_ref"] = str(row["evidence_ref"])
            else:
                gate = self._connection.execute(
                    """
                    SELECT decision, reason_code, repeat_count, decision_hash
                    FROM gate_decisions
                    WHERE study_id = ? AND evaluation_run_id = ?
                    """,
                    (study_id, row["evaluation_run_id"]),
                ).fetchone()
                if gate is not None:
                    item["gate_decision"] = {
                        "decision": str(gate["decision"]),
                        "reason_code": str(gate["reason_code"]),
                        "repeat_count": int(gate["repeat_count"]),
                        "decision_hash": str(gate["decision_hash"]),
                        "promoted": str(gate["decision"]) == "pass",
                    }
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

    def _completion_metrics_sha256(
        self, study_id: str, promotion_evaluation_run_id: str
    ) -> str:
        """Hash public Evaluation facts and the Gate that authorized promotion."""

        study = self._study_row(study_id)
        evaluations: list[dict[str, Any]] = []
        for row in self._connection.execute(
            """
            SELECT evaluation_run_id, candidate_id, evaluation_scope, evaluation_profile,
                   screen_manifest_sha256, selection_manifest_sha256, dev_manifest_sha256,
                   evaluator_backend_id, evaluator_evidence_grade, evaluator_execution_mode,
                   status, current_attempt, metrics_json, evidence_ref, reason_code
            FROM evaluation_runs WHERE study_id = ? ORDER BY evaluation_run_id
            """,
            (study_id,),
        ).fetchall():
            scope = str(row["evaluation_scope"])
            item: dict[str, Any] = {
                "evaluation_run_id": str(row["evaluation_run_id"]),
                "candidate_id": str(row["candidate_id"]),
                "evaluation_scope": scope,
                "evaluation_profile": str(row["evaluation_profile"]),
                **(
                    {}
                    if row["evaluator_backend_id"] is None
                    else {
                        "evaluator_backend_id": str(row["evaluator_backend_id"]),
                        "evaluator_evidence_grade": str(row["evaluator_evidence_grade"]),
                        "evaluator_execution_mode": str(row["evaluator_execution_mode"]),
                    }
                ),
                "status": str(row["status"]),
                "attempt": int(row["current_attempt"]),
            }
            for name in (
                "screen_manifest_sha256",
                "selection_manifest_sha256",
                "dev_manifest_sha256",
            ):
                if row[name] is not None:
                    item[name] = str(row[name])
            if scope == "protected":
                gate = self._connection.execute(
                    """
                    SELECT decision, reason_code, repeat_count, decision_hash
                    FROM gate_decisions
                    WHERE study_id = ? AND evaluation_run_id = ?
                    """,
                    (study_id, row["evaluation_run_id"]),
                ).fetchone()
                if gate is not None:
                    item["gate_decision"] = {
                        "decision": str(gate["decision"]),
                        "reason_code": str(gate["reason_code"]),
                        "repeat_count": int(gate["repeat_count"]),
                        "decision_hash": str(gate["decision_hash"]),
                        "promoted": str(gate["decision"]) == "pass",
                    }
            else:
                if row["metrics_json"] is not None:
                    item["aggregate_metrics"] = json.loads(str(row["metrics_json"]))
                if row["evidence_ref"] is not None:
                    item["evidence_sha256"] = ArtifactStore.digest_from_ref(
                        str(row["evidence_ref"])
                    )
            if row["reason_code"] is not None:
                item["reason_code"] = str(row["reason_code"])
            evaluations.append(item)

        rankings = []
        for item in self._candidate_pool_ranking_summaries(study_id):
            rankings.append(
                {
                    "action_id": item["action_id"],
                    "operation": item["operation"],
                    "episode_id": item["episode_id"],
                    "status": item["status"],
                    "selected_candidate_ids": item["selected_candidate_ids"],
                    **(
                        {}
                        if item.get("finalist_candidate_id") is None
                        else {"finalist_candidate_id": item["finalist_candidate_id"]}
                    ),
                    "report_sha256": item["report_sha256"],
                    "committed_revision": item["committed_revision"],
                }
            )

        causal_ledger = []
        for row in self._connection.execute(
            """
            SELECT causal.evaluation_run_id, causal.candidate_id, causal.hypothesis_id,
                   causal.hypothesis_outcome, causal.aligned_sample_count,
                   causal.outcome_counts_json, causal.cluster_outcomes_json,
                   causal.evidence_sha256, causal.committed_revision, evaluation.metrics_json
            FROM causal_ledger_entries AS causal
            JOIN evaluation_runs AS evaluation
              ON evaluation.study_id = causal.study_id
             AND evaluation.evaluation_run_id = causal.evaluation_run_id
            WHERE causal.study_id = ? ORDER BY causal.evaluation_run_id
            """,
            (study_id,),
        ).fetchall():
            outcome_counts = json.loads(str(row["outcome_counts_json"]))
            cluster_outcomes = json.loads(str(row["cluster_outcomes_json"]))
            causal_ledger.append({
                "evaluation_run_id": str(row["evaluation_run_id"]),
                "candidate_id": str(row["candidate_id"]),
                "hypothesis_id": str(row["hypothesis_id"]),
                "hypothesis_outcome": str(row["hypothesis_outcome"]),
                "aligned_sample_count": int(row["aligned_sample_count"]),
                "outcome_counts": outcome_counts,
                "cluster_outcomes": cluster_outcomes,
                "reflection": build_reflection_summary(
                    metrics=json.loads(str(row["metrics_json"])),
                    outcome_counts=outcome_counts,
                    cluster_outcomes=cluster_outcomes,
                ),
                "evidence_sha256": str(row["evidence_sha256"]),
                "committed_revision": int(row["committed_revision"]),
            })
        finalist_decisions = [
            {
                "evaluation_run_id": str(row["evaluation_run_id"]),
                "candidate_id": str(row["candidate_id"]),
                "episode_id": str(row["episode_id"]),
                "decision": str(row["decision"]),
                "reason_code": str(row["reason_code"]),
                "gate_band": str(row["gate_band"]),
                "reason_codes": json.loads(str(row["reason_codes_json"])),
                "decision_hash": str(row["decision_hash"]),
                "committed_revision": int(row["committed_revision"]),
            }
            for row in self._connection.execute(
                """
                SELECT evaluation_run_id, candidate_id, episode_id, decision,
                       reason_code, gate_band, reason_codes_json, decision_hash,
                       committed_revision
                FROM finalist_decisions WHERE study_id = ? ORDER BY evaluation_run_id
                """,
                (study_id,),
            ).fetchall()
        ]
        gate = self._connection.execute(
            """
            SELECT evaluation_run_id, candidate_id, decision, reason_code,
                   repeat_count, decision_hash, committed_revision
            FROM gate_decisions
            WHERE study_id = ? AND evaluation_run_id = ?
            """,
            (study_id, promotion_evaluation_run_id),
        ).fetchone()
        if gate is None or str(gate["decision"]) != "pass":
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "promotion completion requires its passing Gate decision",
                {
                    "study_id": study_id,
                    "evaluation_run_id": promotion_evaluation_run_id,
                },
            )
        return metrics_summary_sha256(
            aggregate_metrics=json.loads(str(study["aggregate_metrics_json"])),
            evaluations=evaluations,
            rankings=rankings,
            causal_ledger=causal_ledger,
            finalist_decisions=finalist_decisions,
            gate_decision={
                "evaluation_run_id": str(gate["evaluation_run_id"]),
                "candidate_id": str(gate["candidate_id"]),
                "decision": str(gate["decision"]),
                "reason_code": str(gate["reason_code"]),
                "repeat_count": int(gate["repeat_count"]),
                "decision_hash": str(gate["decision_hash"]),
                "committed_revision": int(gate["committed_revision"]),
            },
        )

    def _completion_budget_sha256(self, study_id: str) -> str:
        """Hash terminal hard-budget accounting and reject unfinished work."""

        if self._connection.execute(
            """
            SELECT 1 FROM evaluation_runs
            WHERE study_id = ? AND status IN ('prepared', 'running') LIMIT 1
            """,
            (study_id,),
        ).fetchone() is not None:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "completion certificate cannot cover an active Evaluation Run",
                {"study_id": study_id},
            )
        if self._connection.execute(
            "SELECT 1 FROM candidate_actions WHERE study_id = ? AND status = 'prepared' LIMIT 1",
            (study_id,),
        ).fetchone() is not None:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "completion certificate cannot cover a prepared Candidate action",
                {"study_id": study_id},
            )
        reservations = self._connection.execute(
            """
            SELECT evaluation_run_id, budget_name, amount, committed_amount,
                   released_amount, status
            FROM budget_reservations WHERE study_id = ?
            ORDER BY evaluation_run_id, budget_name
            """,
            (study_id,),
        ).fetchall()
        if any(
            str(row["status"]) == "reserved"
            or int(row["committed_amount"]) + int(row["released_amount"])
            != int(row["amount"])
            for row in reservations
        ):
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "completion certificate requires terminal budget reservations",
                {"study_id": study_id},
            )
        counters = []
        for row in self._connection.execute(
            """
            SELECT name, hard_limit, used FROM budget_counters
            WHERE study_id = ? ORDER BY name
            """,
            (study_id,),
        ).fetchall():
            reserved = self._reserved_budget(study_id, str(row["name"]))
            if reserved != 0:
                _fail(
                    "COMPLETION_CERTIFICATE_INVALID",
                    "completion certificate requires zero reserved budget",
                    {"study_id": study_id, "budget_name": str(row["name"])},
                )
            counters.append(
                {
                    "name": str(row["name"]),
                    "hard_limit": int(row["hard_limit"]),
                    "used": int(row["used"]),
                    "reserved": reserved,
                }
            )
        return budget_audit_sha256(counters=counters, reservations=reservations)

    def _completion_artifact_sha256(self, study_id: str) -> str:
        """Hash every Study-owned Artifact identity, including private Gate evidence."""

        rows = self._connection.execute(
            """
            WITH refs(ref) AS (
              SELECT ref FROM artifact_refs WHERE study_id = ?
              UNION SELECT prompt_artifact_ref FROM studies WHERE id = ?
              UNION SELECT prompt_artifact_ref FROM candidates WHERE study_id = ?
              UNION SELECT manifest_ref FROM screen_manifests WHERE study_id = ?
              UNION SELECT manifest_ref FROM selection_manifests WHERE study_id = ?
              UNION SELECT manifest_ref FROM dev_manifests WHERE study_id = ?
              UNION SELECT manifest_ref FROM protected_manifests WHERE study_id = ?
              UNION SELECT evidence_ref FROM evaluation_runs
                WHERE study_id = ? AND evidence_ref IS NOT NULL
              UNION SELECT evidence_ref FROM causal_ledger_entries WHERE study_id = ?
              UNION SELECT report_ref FROM candidate_pool_actions WHERE study_id = ?
              UNION SELECT report_ref FROM finalist_decisions WHERE study_id = ?
              UNION SELECT evidence_ref FROM gate_decisions WHERE study_id = ?
              UNION SELECT prompt_artifact_ref FROM promotions WHERE study_id = ?
            )
            SELECT refs.ref, artifact.sha256, artifact.kind, artifact.byte_size
            FROM refs LEFT JOIN artifact_objects AS artifact ON artifact.ref = refs.ref
            ORDER BY refs.ref
            """,
            (study_id,) * 13,
        ).fetchall()
        artifacts: list[dict[str, Any]] = []
        maximum = max(
            MAX_CANDIDATE_PROMPT_BYTES,
            MAX_SCREEN_MANIFEST_BYTES,
            MAX_SELECTION_MANIFEST_BYTES,
            MAX_DEV_MANIFEST_BYTES,
            MAX_PROTECTED_MANIFEST_BYTES,
            MAX_EVALUATION_EVIDENCE_BYTES,
            MAX_SELECTION_EVIDENCE_BYTES,
            MAX_PROTECTED_EVIDENCE_BYTES,
        )
        for row in rows:
            ref = str(row["ref"])
            digest = ArtifactStore.digest_from_ref(ref)
            if row["sha256"] is not None:
                if str(row["sha256"]) != digest:
                    _fail(
                        "ARTIFACT_INTEGRITY_ERROR",
                        "Artifact metadata hash does not match its reference",
                    )
                self.artifacts.verify(
                    ref,
                    byte_size=int(row["byte_size"]),
                    max_bytes=maximum,
                )
            artifacts.append(
                {
                    "ref": ref,
                    "sha256": digest,
                    "kind": None if row["kind"] is None else str(row["kind"]),
                    "byte_size": (
                        None if row["byte_size"] is None else int(row["byte_size"])
                    ),
                }
            )
        return artifact_manifest_sha256(artifacts)

    def _build_completion_certificate(self, study_id: str) -> dict[str, object]:
        """Rebuild the authoritative promotion certificate from current facts."""

        study = self._study_row(study_id)
        if str(study["state"]) != "completed":
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "completion certificate requires a completed Study",
                {"study_id": study_id},
            )
        promotion = self._connection.execute(
            "SELECT * FROM promotions WHERE study_id = ?",
            (study_id,),
        ).fetchone()
        if promotion is None:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "completed Study has no promotion",
                {"study_id": study_id},
            )
        candidate = self._connection.execute(
            "SELECT status FROM candidates WHERE study_id = ? AND candidate_id = ?",
            (study_id, promotion["candidate_id"]),
        ).fetchone()
        if candidate is None or str(candidate["status"]) != "promoted":
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "completion Candidate is not promoted",
                {"study_id": study_id, "candidate_id": str(promotion["candidate_id"])},
            )
        run = self._connection.execute(
            "SELECT * FROM evaluation_runs WHERE study_id = ? AND evaluation_run_id = ?",
            (study_id, promotion["evaluation_run_id"]),
        ).fetchone()
        if (
            run is None
            or str(run["evaluation_scope"]) != "protected"
            or str(run["status"]) != "completed"
            or run["goal_objective_sha256"] is None
        ):
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "promotion does not reference a completed protected Evaluation",
                {"study_id": study_id},
            )
        gate = self._connection.execute(
            """
            SELECT decision, decision_hash FROM gate_decisions
            WHERE study_id = ? AND evaluation_run_id = ?
            """,
            (study_id, promotion["evaluation_run_id"]),
        ).fetchone()
        if (
            gate is None
            or str(gate["decision"]) != "pass"
            or str(gate["decision_hash"]) != str(promotion["protected_decision_hash"])
        ):
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "promotion and Gate decision are inconsistent",
                {"study_id": study_id},
            )
        origin = self._connection.execute(
            """
            SELECT harness_session_id, goal_id FROM evaluation_actions
            WHERE study_id = ? AND evaluation_run_id = ? AND operation = 'request_gate'
            ORDER BY attempt LIMIT 1
            """,
            (study_id, promotion["evaluation_run_id"]),
        ).fetchone()
        if origin is None:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "promotion Evaluation has no originating Gate action",
                {"study_id": study_id},
            )
        revision = int(study["revision"])
        if int(promotion["promoted_revision"]) != revision:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "promotion revision does not match the completed Study",
                {"study_id": study_id, "revision": revision},
            )
        return build_completion_certificate(
            study_id=study_id,
            study_revision=revision,
            candidate_id=str(promotion["candidate_id"]),
            evaluation_run_id=str(promotion["evaluation_run_id"]),
            harness_session_id=str(origin["harness_session_id"]),
            goal_id=str(origin["goal_id"]),
            goal_objective_sha256=str(run["goal_objective_sha256"]),
            metrics_summary_sha256=self._completion_metrics_sha256(
                study_id, str(promotion["evaluation_run_id"])
            ),
            protected_decision_sha256=str(promotion["protected_decision_hash"]),
            budget_audit_sha256=self._completion_budget_sha256(study_id),
            artifact_manifest_sha256=self._completion_artifact_sha256(study_id),
        )

    def _validated_completion_certificate(
        self, study_id: str
    ) -> dict[str, object] | None:
        """Return and revalidate one persisted certificate for a completed Study."""

        stored = self._connection.execute(
            "SELECT * FROM completion_certificates WHERE study_id = ?",
            (study_id,),
        ).fetchone()
        if stored is None:
            return None
        rebuilt = self._build_completion_certificate(study_id)
        try:
            payload = json.loads(str(stored["payload_json"]))
        except json.JSONDecodeError as error:
            raise KernelError(
                "COMPLETION_CERTIFICATE_INVALID",
                "completion certificate payload is not valid JSON",
                {"study_id": study_id},
            ) from error
        comparable = {
            key: stored[key]
            for key in (
                "certificate_id",
                "certificate_sha256",
                "study_revision",
                "terminal_state",
                "outcome",
                "candidate_id",
                "evaluation_run_id",
                "harness_session_id",
                "goal_id",
                "goal_objective_sha256",
                "metrics_summary_sha256",
                "protected_decision_sha256",
                "budget_audit_sha256",
                "artifact_manifest_sha256",
            )
        }
        expected = {key: rebuilt[key] for key in comparable}
        if payload != rebuilt or comparable != expected:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "completion certificate does not match authoritative Study facts",
                {
                    "study_id": study_id,
                    "certificate_id": str(stored["certificate_id"]),
                },
            )
        return public_completion_certificate(rebuilt)

    def _build_exhaustion_certificate(self, study_id: str) -> dict[str, object]:
        """Rebuild the authoritative hard-budget exhaustion certificate."""

        study = self._study_row(study_id)
        if str(study["state"]) != "exhausted":
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion certificate requires an exhausted Study",
                {"study_id": study_id},
            )
        if self._connection.execute(
            "SELECT 1 FROM promotions WHERE study_id = ?", (study_id,)
        ).fetchone() is not None:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhausted Study cannot carry a promotion",
                {"study_id": study_id},
            )
        directives = self._connection.execute(
            """
            SELECT * FROM continuation_directives
            WHERE study_id = ? AND operation = 'mark_exhausted'
            ORDER BY position
            """,
            (study_id,),
        ).fetchall()
        if len(directives) != 1:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhausted Study requires exactly one exhaustion directive",
                {"study_id": study_id},
            )
        directive = directives[0]
        revision = int(study["revision"])
        if (
            int(directive["committed_revision"]) != revision
            or str(directive["next_action"]) != "stop"
            or json.loads(str(directive["target_cluster_ids_json"])) != []
        ):
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion directive does not match the terminal Study revision",
                {"study_id": study_id},
            )
        action = self._connection.execute(
            """
            SELECT * FROM directive_actions
            WHERE study_id = ? AND directive_id = ?
            """,
            (study_id, directive["directive_id"]),
        ).fetchone()
        if (
            action is None
            or str(action["operation"]) != "mark_exhausted"
            or str(action["episode_id"]) != str(directive["episode_id"])
            or str(action["hypothesis_id"]) != str(directive["hypothesis_id"])
            or int(action["committed_revision"]) != revision
        ):
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion directive has no matching committed action",
                {"study_id": study_id},
            )
        request_json = str(action["request_json"])
        if hashlib.sha256(request_json.encode("utf-8")).hexdigest() != str(
            action["request_sha256"]
        ):
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion action request hash is inconsistent",
                {"study_id": study_id},
            )
        try:
            request = json.loads(request_json)
            evidence_refs = json.loads(str(directive["evidence_refs_json"]))
        except json.JSONDecodeError as error:
            raise KernelError(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion evidence is not valid JSON",
                {"study_id": study_id},
            ) from error
        goal_objective_sha256 = request.get("goal_objective_sha256")
        if (
            not isinstance(goal_objective_sha256, str)
            or SHA256_PATTERN.fullmatch(goal_objective_sha256) is None
            or request.get("operation") != "mark_exhausted"
            or request.get("episode_id") != directive["episode_id"]
            or request.get("harness_session_id") != action["harness_session_id"]
            or request.get("goal_id") != action["goal_id"]
            or not isinstance(evidence_refs, list)
            or not evidence_refs
            or request.get("evidence_refs") != evidence_refs
        ):
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion action identity or evidence is inconsistent",
                {"study_id": study_id},
            )
        episode = self._connection.execute(
            """
            SELECT status, hypothesis_id FROM episodes
            WHERE study_id = ? AND episode_id = ?
            """,
            (study_id, directive["episode_id"]),
        ).fetchone()
        if (
            episode is None
            or str(episode["status"]) != "closed"
            or str(episode["hypothesis_id"]) != str(directive["hypothesis_id"])
        ):
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion source Episode is not terminal",
                {"study_id": study_id},
            )
        active_episodes = self._connection.execute(
            "SELECT episode_id FROM episodes WHERE study_id = ? AND status != 'closed'",
            (study_id,),
        ).fetchall()
        if active_episodes:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhausted Study still has non-terminal Episodes",
                {
                    "study_id": study_id,
                    "episode_ids": [str(row["episode_id"]) for row in active_episodes],
                },
            )
        assessment = self._exhaustion_assessment(study_id)
        if not assessment.eligible:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhausted Study can still fund one complete Candidate funnel",
                {"study_id": study_id},
            )
        requirements = self._exhaustion_requirement_rows(
            study_id, assessment.requirements
        )
        try:
            return build_exhaustion_certificate(
                study_id=study_id,
                study_revision=revision,
                directive_id=str(directive["directive_id"]),
                episode_id=str(directive["episode_id"]),
                hypothesis_id=str(directive["hypothesis_id"]),
                reason_codes=assessment.reason_codes,
                insufficient_budget_names=assessment.insufficient_budget_names,
                harness_session_id=str(action["harness_session_id"]),
                goal_id=str(action["goal_id"]),
                goal_objective_sha256=goal_objective_sha256,
                exhaustion_summary_sha256=exhaustion_summary_sha256(
                    directive_id=str(directive["directive_id"]),
                    episode_id=str(directive["episode_id"]),
                    hypothesis_id=str(directive["hypothesis_id"]),
                    reason_codes=assessment.reason_codes,
                    insufficient_budget_names=assessment.insufficient_budget_names,
                    requirements=requirements,
                    evidence_refs=evidence_refs,
                ),
                budget_audit_sha256=self._completion_budget_sha256(study_id),
                artifact_manifest_sha256=self._completion_artifact_sha256(study_id),
            )
        except ValueError as error:
            raise KernelError(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion certificate fields are invalid",
                {"study_id": study_id},
            ) from error

    def _validated_exhaustion_certificate(
        self, study_id: str
    ) -> dict[str, object] | None:
        """Return and revalidate one persisted certificate for an exhausted Study."""

        stored = self._connection.execute(
            "SELECT * FROM exhaustion_certificates WHERE study_id = ?",
            (study_id,),
        ).fetchone()
        if stored is None:
            return None
        rebuilt = self._build_exhaustion_certificate(study_id)
        try:
            payload = json.loads(str(stored["payload_json"]))
            reason_codes = json.loads(str(stored["reason_codes_json"]))
            insufficient_budget_names = json.loads(
                str(stored["insufficient_budget_names_json"])
            )
        except json.JSONDecodeError as error:
            raise KernelError(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion certificate payload is not valid JSON",
                {"study_id": study_id},
            ) from error
        comparable = {
            "certificate_id": stored["certificate_id"],
            "certificate_sha256": stored["certificate_sha256"],
            "study_revision": stored["study_revision"],
            "terminal_state": stored["terminal_state"],
            "outcome": stored["outcome"],
            "directive_id": stored["directive_id"],
            "episode_id": stored["episode_id"],
            "hypothesis_id": stored["hypothesis_id"],
            "reason_codes": reason_codes,
            "insufficient_budget_names": insufficient_budget_names,
            "harness_session_id": stored["harness_session_id"],
            "goal_id": stored["goal_id"],
            "goal_objective_sha256": stored["goal_objective_sha256"],
            "exhaustion_summary_sha256": stored["exhaustion_summary_sha256"],
            "budget_audit_sha256": stored["budget_audit_sha256"],
            "artifact_manifest_sha256": stored["artifact_manifest_sha256"],
        }
        expected = {key: rebuilt[key] for key in comparable}
        if payload != rebuilt or comparable != expected:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "exhaustion certificate does not match authoritative Study facts",
                {
                    "study_id": study_id,
                    "certificate_id": str(stored["certificate_id"]),
                },
            )
        return public_exhaustion_certificate(rebuilt)

    def _completion_certificate_summary(self, study_id: str) -> dict[str, object] | None:
        """Project the unique model-safe, fully revalidated terminal certificate."""

        study = self._study_row(study_id)
        state = str(study["state"])
        promotion_exists = self._connection.execute(
            "SELECT 1 FROM completion_certificates WHERE study_id = ?",
            (study_id,),
        ).fetchone() is not None
        exhaustion_exists = self._connection.execute(
            "SELECT 1 FROM exhaustion_certificates WHERE study_id = ?",
            (study_id,),
        ).fetchone() is not None
        if promotion_exists and exhaustion_exists:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "Study cannot carry both promotion and exhaustion certificates",
                {"study_id": study_id},
            )
        if state == "completed":
            if exhaustion_exists:
                _fail(
                    "COMPLETION_CERTIFICATE_INVALID",
                    "completed Study cannot carry an exhaustion certificate",
                    {"study_id": study_id},
                )
            return self._validated_completion_certificate(study_id)
        if state == "exhausted":
            if promotion_exists:
                _fail(
                    "COMPLETION_CERTIFICATE_INVALID",
                    "exhausted Study cannot carry a promotion certificate",
                    {"study_id": study_id},
                )
            return self._validated_exhaustion_certificate(study_id)
        if promotion_exists or exhaustion_exists:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "non-terminal Study cannot carry a completion certificate",
                {"study_id": study_id},
            )
        return None

    def _promotion_summary(self, study_id: str) -> dict[str, Any] | None:
        """Project the one promoted Candidate without protected evidence or metrics."""

        row = self._connection.execute(
            """
            SELECT candidate_id, evaluation_run_id, prompt_artifact_ref, prompt_sha256,
                   protected_decision_hash, promoted_revision
            FROM promotions WHERE study_id = ?
            """,
            (study_id,),
        ).fetchone()
        if row is None:
            return None
        return {
            "candidate_id": str(row["candidate_id"]),
            "evaluation_run_id": str(row["evaluation_run_id"]),
            "prompt": {
                "artifact_ref": str(row["prompt_artifact_ref"]),
                "sha256": str(row["prompt_sha256"]),
            },
            "protected_decision_hash": str(row["protected_decision_hash"]),
            "promoted_revision": int(row["promoted_revision"]),
        }

    def _open_episode(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Atomically open one bounded CandidatePool for an existing hypothesis."""

        unknown_fields = sorted(set(request) - OPEN_EPISODE_EXPERIMENT_REQUEST_FIELDS)
        if unknown_fields:
            _fail(
                "EPISODE_SCHEMA_INVALID",
                "Episode request has unknown fields",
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
            request, "EPISODE_SCHEMA_INVALID"
        )
        hypothesis_id = request.get("hypothesis_id")
        if not isinstance(hypothesis_id, str) or not HYPOTHESIS_ID_PATTERN.fullmatch(hypothesis_id):
            _fail("INVALID_HYPOTHESIS_ID", "hypothesis_id has an invalid format")
        candidate_limit = request.get("candidate_limit")
        if (
            isinstance(candidate_limit, bool)
            or not isinstance(candidate_limit, int)
            or candidate_limit < 2
            or candidate_limit > MAX_EPISODE_CANDIDATES
        ):
            _fail(
                "EPISODE_SCHEMA_INVALID",
                f"candidate_limit must be between 2 and {MAX_EPISODE_CANDIDATES}",
            )
        evidence_refs = self._normalize_refs(
            request.get("evidence_refs"),
            ARTIFACT_REF_PATTERN,
            "evidence_refs",
            "FORBIDDEN_ARTIFACT_REF",
            MAX_EVIDENCE_REFS,
            shape_error_code="EPISODE_SCHEMA_INVALID",
        )
        if not evidence_refs:
            _fail("EPISODE_SCHEMA_INVALID", "Episode must cite at least one in-study evidence artifact")
        rationale = self._bounded_text(
            request.get("rationale"), "rationale", "EPISODE_SCHEMA_INVALID", MAX_RATIONALE_CHARS
        )
        request_json = json.dumps(
            dict(request), ensure_ascii=False, sort_keys=True, separators=(",", ":")
        )
        request_sha256 = hashlib.sha256(
            _utf8_bytes(request_json, "Episode request", "EPISODE_SCHEMA_INVALID")
        ).hexdigest()
        action_id = "episode-action-" + hashlib.sha256(
            (study_id + chr(0) + idempotency_key).encode()
        ).hexdigest()
        episode_id = "episode-" + hashlib.sha256(
            (study_id + chr(0) + action_id).encode()
        ).hexdigest()

        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            replay = db.execute(
                "SELECT request_sha256, result_json FROM episode_actions WHERE study_id = ? AND idempotency_key = ?",
                (study_id, idempotency_key),
            ).fetchone()
            row = self._study_row(study_id)
            revision = int(row["revision"])
            if replay is not None:
                if str(replay["request_sha256"]) != request_sha256:
                    _fail(
                        "IDEMPOTENCY_CONFLICT",
                        "idempotency_key was already used for a different Episode request",
                        {"study_id": study_id, "idempotency_key": idempotency_key},
                    )
                result = json.loads(str(replay["result_json"]))
                db.commit()
                return result
            self._assert_no_prepared_candidate_action(study_id)
            if revision != expected_revision:
                _fail(
                    "STUDY_REVISION_MISMATCH",
                    "study revision does not match expected_revision",
                    {"study_id": study_id, "expected_revision": expected_revision, "actual_revision": revision},
                )
            if str(row["state"]) not in CANDIDATE_WRITE_STATES:
                _fail(
                    "ACTION_NOT_ALLOWED",
                    "Episode creation is not executable in the current Study state",
                    {"study_id": study_id, "state": str(row["state"])},
                )
            lease = self._active_controller_lease(study_id)
            if lease is None:
                _fail("CONTROLLER_LEASE_REQUIRED", "Episode creation requires an active Controller Lease")
            if (
                str(lease["harness_session_id"]) != harness_session_id
                or str(lease["goal_id"]) != goal_id
            ):
                _fail(
                    "CONTROLLER_LEASE_MISMATCH",
                    "the calling Session and Goal do not own the Controller Lease",
                )
            if goal_phase != "active":
                _fail("CONTROLLER_GOAL_NOT_WRITABLE", "Episode creation requires an active Goal")
            hypothesis = db.execute(
                "SELECT status FROM hypotheses WHERE study_id = ? AND hypothesis_id = ?",
                (study_id, hypothesis_id),
            ).fetchone()
            if hypothesis is None:
                _fail("HYPOTHESIS_NOT_FOUND", "Episode requires an in-study hypothesis")
            if str(hypothesis["status"]) not in MUTABLE_HYPOTHESIS_STATES:
                _fail("HYPOTHESIS_NOT_MUTABLE", "Episode requires a proposed or active hypothesis")
            existing = db.execute(
                """
                SELECT episode_id FROM episodes
                WHERE study_id = ? AND status != 'closed'
                ORDER BY position LIMIT 1
                """,
                (study_id,),
            ).fetchone()
            if existing is not None:
                _fail(
                    "EPISODE_ALREADY_OPEN",
                    "study already has a non-terminal Episode",
                    {"study_id": study_id, "episode_id": str(existing["episode_id"])},
                )
            pending_episode = self._pending_continuation_episode(study_id, hypothesis_id)
            if pending_episode is not None:
                _fail(
                    "CONTINUATION_DIRECTIVE_REQUIRED",
                    "the failed source Hypothesis requires a continuation directive before another Episode",
                    {
                        "study_id": study_id,
                        "hypothesis_id": hypothesis_id,
                        "episode_id": str(pending_episode["episode_id"]),
                    },
                )
            self._validate_evidence_scope(study_id, evidence_refs)
            exhaustion = self._exhaustion_assessment(
                study_id, candidate_limit=candidate_limit
            )
            if exhaustion.eligible:
                _fail(
                    "EXHAUSTION_REQUIRED",
                    "remaining hard budgets cannot fund the requested complete Candidate funnel",
                    {
                        "study_id": study_id,
                        "reason_codes": list(exhaustion.reason_codes),
                        "insufficient_budget_names": list(
                            exhaustion.insufficient_budget_names
                        ),
                    },
                )
            position = int(
                db.execute(
                    "SELECT COALESCE(MAX(position), -1) + 1 FROM episodes WHERE study_id = ?",
                    (study_id,),
                ).fetchone()[0]
            )
            result = {
                "schema_version": 1,
                "action_id": action_id,
                "study_id": study_id,
                "operation": "open_episode",
                "episode_id": episode_id,
                "hypothesis_id": hypothesis_id,
                "status": "open",
                "candidate_limit": candidate_limit,
                "candidate_count": 0,
                "controller_lease_id": str(lease["lease_id"]),
                "controller_lease_generation": int(lease["generation"]),
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            db.execute(
                """
                INSERT INTO episode_actions
                  (study_id, action_id, idempotency_key, operation, episode_id,
                   hypothesis_id, candidate_limit, controller_lease_id,
                   controller_generation, harness_session_id, goal_id,
                   expected_revision, committed_revision, request_sha256,
                   request_json, result_json)
                VALUES (?, ?, ?, 'open_episode', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    action_id,
                    idempotency_key,
                    episode_id,
                    hypothesis_id,
                    candidate_limit,
                    str(lease["lease_id"]),
                    int(lease["generation"]),
                    harness_session_id,
                    goal_id,
                    revision,
                    revision + 1,
                    request_sha256,
                    json.dumps(
                        {
                            **dict(request),
                            "rationale": rationale,
                            "evidence_refs": evidence_refs,
                        },
                        ensure_ascii=False,
                        sort_keys=True,
                        separators=(",", ":"),
                    ),
                    json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                ),
            )
            db.execute(
                """
                INSERT INTO episodes
                  (study_id, position, episode_id, hypothesis_id, status,
                   candidate_limit, selected_candidate_id, created_action_id,
                   created_revision, closed_revision)
                VALUES (?, ?, ?, ?, 'open', ?, NULL, ?, ?, NULL)
                """,
                (study_id, position, episode_id, hypothesis_id, candidate_limit, action_id, revision + 1),
            )
            db.execute("UPDATE studies SET revision = revision + 1 WHERE id = ?", (study_id,))
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise

    def _commit_candidate_pool_action(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Atomically shortlist screened Candidates or select one Pareto finalist."""

        unknown_fields = sorted(set(request) - CANDIDATE_POOL_EXPERIMENT_REQUEST_FIELDS)
        if unknown_fields:
            _fail(
                "CANDIDATE_POOL_SCHEMA_INVALID",
                "CandidatePool request has unknown fields",
                {"fields": unknown_fields},
            )
        study_id = str(request.get("study_id") or "")
        if not STUDY_ID_PATTERN.fullmatch(study_id):
            _fail("INVALID_STUDY_ID", "study_id has an invalid format")
        operation = str(request.get("operation") or "")
        if operation not in {"select_candidates", "select_finalist"}:
            _fail("CANDIDATE_POOL_SCHEMA_INVALID", "CandidatePool operation is unsupported")
        episode_id = str(request.get("episode_id") or "")
        if not EPISODE_ID_PATTERN.fullmatch(episode_id):
            _fail("INVALID_EPISODE_ID", "episode_id must be a Kernel-generated Episode identity")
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
            _fail("INVALID_IDEMPOTENCY_KEY", "idempotency_key has an invalid format")
        harness_session_id, goal_id, goal_phase = self._controller_context(
            request, "CANDIDATE_POOL_SCHEMA_INVALID"
        )
        evidence_refs = self._normalize_refs(
            request.get("evidence_refs"), ARTIFACT_REF_PATTERN, "evidence_refs",
            "FORBIDDEN_ARTIFACT_REF", MAX_EVIDENCE_REFS,
            shape_error_code="CANDIDATE_POOL_SCHEMA_INVALID",
        )
        if not evidence_refs:
            _fail("CANDIDATE_POOL_SCHEMA_INVALID", "CandidatePool action must cite evidence")
        rationale = self._bounded_text(
            request.get("rationale"), "rationale", "CANDIDATE_POOL_SCHEMA_INVALID", MAX_RATIONALE_CHARS
        )
        request_json = json.dumps(dict(request), ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        request_sha256 = hashlib.sha256(
            _utf8_bytes(request_json, "CandidatePool request", "CANDIDATE_POOL_SCHEMA_INVALID")
        ).hexdigest()
        action_id = "candidate-pool-action-" + hashlib.sha256(
            (study_id + chr(0) + idempotency_key).encode()
        ).hexdigest()

        db = self._connection
        db.execute("BEGIN IMMEDIATE")
        try:
            replay = db.execute(
                "SELECT request_sha256, result_json FROM candidate_pool_actions WHERE study_id = ? AND idempotency_key = ?",
                (study_id, idempotency_key),
            ).fetchone()
            row = self._study_row(study_id)
            revision = int(row["revision"])
            if replay is not None:
                if str(replay["request_sha256"]) != request_sha256:
                    _fail("IDEMPOTENCY_CONFLICT", "idempotency_key was already used for a different CandidatePool request")
                result = json.loads(str(replay["result_json"]))
                db.commit()
                return result
            self._assert_no_prepared_candidate_action(study_id)
            if revision != expected_revision:
                _fail(
                    "STUDY_REVISION_MISMATCH",
                    "study revision does not match expected_revision",
                    {"study_id": study_id, "expected_revision": expected_revision, "actual_revision": revision},
                )
            if str(row["state"]) not in CANDIDATE_WRITE_STATES:
                _fail("ACTION_NOT_ALLOWED", "CandidatePool action is not executable in the current Study state")
            lease = self._active_controller_lease(study_id)
            if lease is None:
                _fail("CONTROLLER_LEASE_REQUIRED", "CandidatePool action requires an active Controller Lease")
            if str(lease["harness_session_id"]) != harness_session_id or str(lease["goal_id"]) != goal_id:
                _fail("CONTROLLER_LEASE_MISMATCH", "the calling Session and Goal do not own the Controller Lease")
            if goal_phase != "active":
                _fail("CONTROLLER_GOAL_NOT_WRITABLE", "CandidatePool action requires an active Goal")
            self._validate_evidence_scope(study_id, evidence_refs)
            episode = db.execute(
                "SELECT * FROM episodes WHERE study_id = ? AND episode_id = ?",
                (study_id, episode_id),
            ).fetchone()
            if episode is None:
                _fail("EPISODE_NOT_FOUND", "CandidatePool action requires an in-study Episode")

            selected_ids: list[str]
            finalist_id: str | None = None
            rankings: list[dict[str, Any]] = []
            if operation == "select_candidates":
                if str(episode["status"]) != "open":
                    _fail("EPISODE_NOT_OPEN", "Candidate shortlist requires an open Episode")
                candidates = db.execute(
                    """
                    SELECT candidate.candidate_id, candidate.status, artifact.byte_size,
                           screen.metrics_json
                    FROM candidates AS candidate
                    JOIN artifact_objects AS artifact ON artifact.ref = candidate.prompt_artifact_ref
                    LEFT JOIN evaluation_runs AS screen
                      ON screen.study_id = candidate.study_id
                     AND screen.candidate_id = candidate.candidate_id
                     AND screen.evaluation_scope = 'screen'
                     AND (screen.evaluation_profile = 'static-v1' OR screen.evaluator_evidence_grade = 'authoritative')
                     AND screen.status = 'completed'
                    WHERE candidate.study_id = ? AND candidate.episode_id = ?
                    ORDER BY candidate.candidate_ordinal
                    """,
                    (study_id, episode_id),
                ).fetchall()
                if len(candidates) < 2:
                    _fail("CANDIDATE_POOL_INSUFFICIENT", "Candidate shortlist requires at least two Candidates")
                if any(item["metrics_json"] is None for item in candidates):
                    _fail("CANDIDATE_POOL_INCOMPLETE", "every Episode Candidate must complete Screen before shortlisting")
                if any(str(item["status"]) not in {"screen_passed", "screen_rejected"} for item in candidates):
                    _fail("CANDIDATE_POOL_INCOMPLETE", "every Episode Candidate must have a terminal Screen state")
                eligible = []
                for item in candidates:
                    metrics = json.loads(str(item["metrics_json"]))
                    candidate_id = str(item["candidate_id"])
                    passed = str(item["status"]) == "screen_passed" and any(
                        metrics.get(name) == 10_000
                        for name in ("screen_pass_bps", "static_screen_pass_bps")
                    )
                    if passed:
                        eligible.append((candidate_id, metrics, int(item["byte_size"])))
                    else:
                        rankings.append({"candidate_id": candidate_id, "selected": False, "frontier": False, "metrics": metrics, "reason_codes": ["SCREEN_REJECTED"]})
                policy_row = db.execute("SELECT * FROM pareto_policies WHERE study_id = ?", (study_id,)).fetchone()
                if policy_row is None:
                    _fail("PARETO_POLICY_INVALID", "Study has no Pareto policy")
                ranked = sorted(
                    eligible,
                    key=lambda item: (
                        -int(item[1].get("screen_utility_bps", item[1].get("static_screen_pass_bps", 0))),
                        -int(item[1].get("target_delta_combined_score_bps", 0)),
                        -int(item[1].get("overall_delta_combined_score_bps", 0)),
                        item[2],
                        item[0],
                    ),
                )
                selected_ids = [item[0] for item in ranked[: int(policy_row["top_k"])]]
                insufficient_survivors = len(selected_ids) < 2
                if insufficient_survivors:
                    selected_ids = []
                for rank, (candidate_id, metrics, _byte_size) in enumerate(ranked, 1):
                    rankings.append({
                        "candidate_id": candidate_id,
                        **({} if insufficient_survivors else {"rank": rank}),
                        "selected": False if insufficient_survivors else candidate_id in selected_ids,
                        "frontier": False,
                        "metrics": metrics,
                        "reason_codes": (
                            ["INSUFFICIENT_SCREEN_SURVIVORS"]
                            if insufficient_survivors
                            else ([] if candidate_id in selected_ids else ["OUTSIDE_TOP_K"])
                        ),
                    })
                report_payload = {
                    "schema_version": 1,
                    "stage": "screen",
                    "episode_id": episode_id,
                    "top_k": int(policy_row["top_k"]),
                    "selected_candidate_ids": selected_ids,
                    "rankings": rankings,
                }
                next_episode_status = "closed" if insufficient_survivors else "selection"
                action_status = "closed" if insufficient_survivors else "shortlisted"
            else:
                if str(episode["status"]) != "selection":
                    _fail("EPISODE_NOT_SELECTING", "Pareto selection requires a shortlisted Episode")
                pending = int(db.execute(
                    "SELECT COUNT(*) FROM candidates WHERE study_id = ? AND episode_id = ? AND status = 'shortlisted'",
                    (study_id, episode_id),
                ).fetchone()[0])
                if pending:
                    _fail("CANDIDATE_POOL_INCOMPLETE", "every shortlisted Candidate must complete Selection")
                rows = db.execute(
                    """
                    SELECT candidate.candidate_id, candidate.prompt_artifact_ref, artifact.byte_size,
                           selection.metrics_json
                    FROM candidates AS candidate
                    JOIN artifact_objects AS artifact ON artifact.ref = candidate.prompt_artifact_ref
                    JOIN evaluation_runs AS selection
                      ON selection.study_id = candidate.study_id
                     AND selection.candidate_id = candidate.candidate_id
                     AND selection.evaluation_scope = 'selection'
                     AND selection.status = 'completed'
                    WHERE candidate.study_id = ? AND candidate.episode_id = ?
                      AND candidate.status = 'evaluated'
                    ORDER BY candidate.candidate_ordinal
                    """,
                    (study_id, episode_id),
                ).fetchall()
                if not rows:
                    _fail("CANDIDATE_POOL_INSUFFICIENT", "Pareto selection requires evaluated Candidates")
                policy_row = db.execute("SELECT * FROM pareto_policies WHERE study_id = ?", (study_id,)).fetchone()
                if policy_row is None:
                    _fail("PARETO_POLICY_INVALID", "Study has no Pareto policy")
                checkpoint = db.execute(
                    "SELECT byte_size FROM artifact_objects WHERE ref = ?", (row["prompt_artifact_ref"],)
                ).fetchone()
                if checkpoint is None:
                    _fail("ARTIFACT_INTEGRITY_ERROR", "checkpoint Artifact metadata is missing")
                evidence = [
                    CandidateEvidence(
                        candidate_id=str(item["candidate_id"]),
                        metrics=json.loads(str(item["metrics_json"])),
                        prompt_byte_size=int(item["byte_size"]),
                        checkpoint_byte_size=int(checkpoint["byte_size"]),
                    )
                    for item in rows
                ]
                result = select_pareto_finalist(
                    evidence,
                    ParetoPolicy(
                        top_k=int(policy_row["top_k"]),
                        min_guard_f1_lcb_bps=int(policy_row["min_guard_f1_lcb_bps"]),
                        min_guard_combined_lcb_bps=int(policy_row["min_guard_combined_lcb_bps"]),
                        min_hard_validity_bps=int(policy_row["min_hard_validity_bps"]),
                        max_parse_failure_count=int(policy_row["max_parse_failure_count"]),
                    ),
                )
                selected_ids = list(result.ranked_candidate_ids)
                finalist_id = result.finalist_candidate_id
                rejection_by_id = {str(item["candidate_id"]): list(item["reason_codes"]) for item in result.rejected}
                for candidate in evidence:
                    candidate_id = candidate.candidate_id
                    rankings.append({
                        "candidate_id": candidate_id,
                        **({} if candidate_id not in selected_ids else {"rank": selected_ids.index(candidate_id) + 1}),
                        "selected": candidate_id == finalist_id,
                        "frontier": candidate_id in result.frontier_candidate_ids,
                        "metrics": result.candidate_objectives[candidate_id],
                        "reason_codes": rejection_by_id.get(candidate_id, []),
                    })
                report_payload = {
                    "schema_version": 1,
                    "stage": "pareto",
                    "episode_id": episode_id,
                    "frontier_candidate_ids": list(result.frontier_candidate_ids),
                    "ranked_candidate_ids": selected_ids,
                    "finalist_candidate_id": finalist_id,
                    "rejected": list(result.rejected),
                    "candidate_objectives": result.candidate_objectives,
                }
                next_episode_status = "finalist_selected" if finalist_id is not None else "closed"
                action_status = next_episode_status

            report = self.artifacts.put_text(
                "pareto_report",
                json.dumps(report_payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                max_bytes=131_072,
            )
            db.execute(
                """
                INSERT INTO artifact_objects
                  (ref, sha256, kind, media_type, byte_size, created_action_id)
                VALUES (?, ?, 'pareto_report', 'application/json; charset=utf-8', ?, ?)
                ON CONFLICT(ref) DO NOTHING
                """,
                (report.ref, report.sha256, report.byte_size, action_id),
            )
            stored_report = db.execute(
                "SELECT sha256, kind, byte_size FROM artifact_objects WHERE ref = ?",
                (report.ref,),
            ).fetchone()
            if stored_report is None or (
                str(stored_report["sha256"]) != report.sha256
                or str(stored_report["kind"]) != "pareto_report"
                or int(stored_report["byte_size"]) != report.byte_size
            ):
                _fail("ARTIFACT_INTEGRITY_ERROR", "CandidatePool report metadata is inconsistent")
            if db.execute(
                "SELECT 1 FROM artifact_refs WHERE study_id = ? AND ref = ?", (study_id, report.ref)
            ).fetchone() is None:
                position = int(db.execute(
                    "SELECT COALESCE(MAX(position), -1) + 1 FROM artifact_refs WHERE study_id = ?", (study_id,)
                ).fetchone()[0])
                db.execute("INSERT INTO artifact_refs VALUES (?, ?, ?)", (study_id, position, report.ref))
            for item in rankings:
                db.execute(
                    """
                    INSERT INTO candidate_rankings
                      (study_id, episode_id, stage, candidate_id, rank, selected,
                       frontier, metrics_json, reason_codes_json, action_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        study_id, episode_id, "screen" if operation == "select_candidates" else "pareto",
                        item["candidate_id"], item.get("rank"), int(bool(item["selected"])),
                        int(bool(item["frontier"])),
                        json.dumps(item["metrics"], sort_keys=True, separators=(",", ":")),
                        json.dumps(item["reason_codes"], sort_keys=True, separators=(",", ":")),
                        action_id,
                    ),
                )
            if operation == "select_candidates":
                db.execute(
                    """
                    UPDATE candidates SET status = 'screened_out'
                    WHERE study_id = ? AND episode_id = ? AND status = 'screen_passed'
                    """,
                    (study_id, episode_id),
                )
                if selected_ids:
                    placeholders = ",".join("?" for _ in selected_ids)
                    db.execute(
                        f"UPDATE candidates SET status = 'shortlisted' WHERE study_id = ? AND candidate_id IN ({placeholders})",
                        (study_id, *selected_ids),
                    )
            else:
                db.execute(
                    """
                    UPDATE candidates SET status = 'pareto_rejected'
                    WHERE study_id = ? AND episode_id = ? AND status = 'evaluated'
                    """,
                    (study_id, episode_id),
                )
                if finalist_id is not None:
                    db.execute(
                        "UPDATE candidates SET status = 'finalist' WHERE study_id = ? AND candidate_id = ?",
                        (study_id, finalist_id),
                    )
                    causal = db.execute(
                        """
                        SELECT hypothesis_id, hypothesis_outcome
                        FROM causal_ledger_entries
                        WHERE study_id = ? AND candidate_id = ?
                        ORDER BY committed_revision DESC LIMIT 1
                        """,
                        (study_id, finalist_id),
                    ).fetchone()
                    if causal is not None:
                        db.execute(
                            """
                            UPDATE hypotheses SET status = ?
                            WHERE study_id = ? AND hypothesis_id = ? AND status != 'retired'
                            """,
                            (
                                causal["hypothesis_outcome"],
                                study_id,
                                causal["hypothesis_id"],
                            ),
                        )
            db.execute(
                """
                UPDATE episodes
                SET status = ?, selected_candidate_id = ?, closed_revision = ?
                WHERE study_id = ? AND episode_id = ?
                """,
                (
                    next_episode_status,
                    finalist_id,
                    revision + 1 if next_episode_status == "closed" else None,
                    study_id,
                    episode_id,
                ),
            )
            result_payload = {
                "schema_version": 1,
                "action_id": action_id,
                "study_id": study_id,
                "operation": operation,
                "episode_id": episode_id,
                "status": action_status,
                "selected_candidate_ids": selected_ids,
                **({} if finalist_id is None else {"finalist_candidate_id": finalist_id}),
                "report_ref": report.ref,
                "report_sha256": report.sha256,
                "controller_lease_id": str(lease["lease_id"]),
                "controller_lease_generation": int(lease["generation"]),
                "previous_revision": revision,
                "new_revision": revision + 1,
            }
            db.execute(
                """
                INSERT INTO candidate_pool_actions
                  (study_id, action_id, idempotency_key, operation, episode_id,
                   controller_lease_id, controller_generation, harness_session_id,
                   goal_id, expected_revision, committed_revision, request_sha256,
                   request_json, result_json, report_ref, report_sha256)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id, action_id, idempotency_key, operation, episode_id,
                    str(lease["lease_id"]), int(lease["generation"]), harness_session_id,
                    goal_id, revision, revision + 1, request_sha256,
                    json.dumps({**dict(request), "rationale": rationale, "evidence_refs": evidence_refs}, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                    json.dumps(result_payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")),
                    report.ref, report.sha256,
                ),
            )
            db.execute("UPDATE studies SET revision = revision + 1 WHERE id = ?", (study_id,))
            db.commit()
            return result_payload
        except Exception:
            db.rollback()
            raise

    def commit_experiment(self, request: Mapping[str, Any]) -> dict[str, Any]:
        """Prepare, materialize, and commit one bounded Candidate artifact."""

        if not isinstance(request, dict):
            _fail("INVALID_REQUEST", "experiment request must be an object")
        operation = str(request.get("operation") or "")
        if operation not in EXPERIMENT_OPERATIONS:
            _fail(
                "EVALUATION_SCHEMA_INVALID",
                "operation must be open_episode, materialize_candidate, screen_candidate, select_candidates, evaluate_candidate, select_finalist, or evaluate_finalist",
            )
        if operation == "open_episode":
            return self._open_episode(request)
        if operation in {"select_candidates", "select_finalist"}:
            return self._commit_candidate_pool_action(request)
        if operation == "screen_candidate":
            return self._prepare_screen_evaluation(request)
        if operation == "evaluate_candidate":
            return self._prepare_selection_evaluation(request)
        if operation == "evaluate_finalist":
            return self._prepare_finalist_evaluation(request)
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
                      (study_id, action_id, idempotency_key, operation, episode_id, hypothesis_id,
                       candidate_id, candidate_ordinal,
                       parent_candidate_ids_json, prompt_artifact_ref, prompt_sha256, prompt_byte_size,
                       controller_lease_id, controller_generation, harness_session_id, goal_id,
                       expected_revision, committed_revision, request_sha256, request_json, status, result_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'prepared', NULL)
                    """,
                    (
                        study_id,
                        action_id,
                        idempotency_key,
                        operation,
                        validated["episode_id"],
                        validated["hypothesis_id"],
                        candidate_id,
                        validated["candidate_ordinal"],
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
                  (study_id, position, candidate_id, episode_id, candidate_ordinal,
                   hypothesis_id, status, generation,
                   prompt_artifact_ref, prompt_sha256, created_action_id, created_revision)
                VALUES (?, ?, ?, ?, ?, ?, 'materialized', ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    int(next_candidate[0]),
                    candidate_id,
                    validated["episode_id"],
                    validated["candidate_ordinal"],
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
                "episode_id": validated["episode_id"],
                "candidate_ordinal": validated["candidate_ordinal"],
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

    def _candidate_pool_ranking_summaries(self, study_id: str) -> list[dict[str, Any]]:
        """Project immutable Screen Top-K and Pareto decisions without report content."""

        summaries: list[dict[str, Any]] = []
        for row in self._rows(
            """
            SELECT action_id, operation, episode_id, result_json, report_ref,
                   report_sha256, committed_revision
            FROM candidate_pool_actions WHERE study_id = ? ORDER BY committed_revision
            """,
            study_id,
        ):
            result = json.loads(str(row["result_json"]))
            summaries.append({
                "action_id": str(row["action_id"]),
                "operation": str(row["operation"]),
                "episode_id": str(row["episode_id"]),
                "status": str(result["status"]),
                "selected_candidate_ids": list(result["selected_candidate_ids"]),
                **(
                    {}
                    if result.get("finalist_candidate_id") is None
                    else {"finalist_candidate_id": str(result["finalist_candidate_id"])}
                ),
                "report_ref": str(row["report_ref"]),
                "report_sha256": str(row["report_sha256"]),
                "committed_revision": int(row["committed_revision"]),
            })
        return summaries

    def _causal_ledger_summaries(self, study_id: str) -> list[dict[str, Any]]:
        """Project opt_val-only causal summaries without per-sample outcomes."""

        summaries: list[dict[str, Any]] = []
        for row in self._rows(
            """
            SELECT causal.evaluation_run_id, causal.candidate_id, causal.hypothesis_id,
                   causal.hypothesis_outcome, causal.aligned_sample_count,
                   causal.outcome_counts_json, causal.cluster_outcomes_json,
                   causal.evidence_ref, causal.committed_revision, evaluation.metrics_json
            FROM causal_ledger_entries AS causal
            JOIN evaluation_runs AS evaluation
              ON evaluation.study_id = causal.study_id
             AND evaluation.evaluation_run_id = causal.evaluation_run_id
            WHERE causal.study_id = ? ORDER BY causal.committed_revision
            """,
            study_id,
        ):
            outcome_counts = json.loads(str(row["outcome_counts_json"]))
            cluster_outcomes = json.loads(str(row["cluster_outcomes_json"]))
            metrics = json.loads(str(row["metrics_json"]))
            summaries.append({
                "evaluation_run_id": str(row["evaluation_run_id"]),
                "candidate_id": str(row["candidate_id"]),
                "hypothesis_id": str(row["hypothesis_id"]),
                "hypothesis_outcome": str(row["hypothesis_outcome"]),
                "aligned_sample_count": int(row["aligned_sample_count"]),
                "outcome_counts": outcome_counts,
                "cluster_outcomes": cluster_outcomes,
                "reflection": build_reflection_summary(
                    metrics=metrics,
                    outcome_counts=outcome_counts,
                    cluster_outcomes=cluster_outcomes,
                ),
                "evidence_ref": str(row["evidence_ref"]),
                "committed_revision": int(row["committed_revision"]),
            })
        return summaries

    def _finalist_decision_summaries(self, study_id: str) -> list[dict[str, Any]]:
        """Project aggregate finalist eligibility decisions without private dev rows."""

        return [
            {
                "evaluation_run_id": str(row["evaluation_run_id"]),
                "candidate_id": str(row["candidate_id"]),
                "episode_id": str(row["episode_id"]),
                "decision": str(row["decision"]),
                "reason_code": str(row["reason_code"]),
                "gate_band": str(row["gate_band"]),
                "reason_codes": json.loads(str(row["reason_codes_json"])),
                "decision_hash": str(row["decision_hash"]),
                "report_ref": str(row["report_ref"]),
                "committed_revision": int(row["committed_revision"]),
            }
            for row in self._rows(
                """
                SELECT evaluation_run_id, candidate_id, episode_id, decision,
                       reason_code, gate_band, reason_codes_json, decision_hash,
                       report_ref, committed_revision
                FROM finalist_decisions WHERE study_id = ? ORDER BY committed_revision
                """,
                study_id,
            )
        ]

    def _candidate_summaries(self, study_id: str) -> list[dict[str, Any]]:
        """Project durable Candidates without reading their Prompt artifacts."""

        summaries: list[dict[str, Any]] = []
        for row in self._rows(
            """
            SELECT candidate_id, episode_id, candidate_ordinal, hypothesis_id, status, generation,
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
                "episode_id": str(row["episode_id"]),
                "candidate_ordinal": int(row["candidate_ordinal"]),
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

    def _episode_summaries(self, study_id: str) -> list[dict[str, Any]]:
        """Project durable CandidatePool episodes without private Prompt content."""

        summaries: list[dict[str, Any]] = []
        for row in self._rows(
            """
            SELECT episode_id, hypothesis_id, status, candidate_limit,
                   selected_candidate_id, created_revision, closed_revision
            FROM episodes WHERE study_id = ? ORDER BY position
            """,
            study_id,
        ):
            candidate_ids = [
                str(candidate["candidate_id"])
                for candidate in self._connection.execute(
                    """
                    SELECT candidate_id FROM candidates
                    WHERE study_id = ? AND episode_id = ? ORDER BY candidate_ordinal
                    """,
                    (study_id, row["episode_id"]),
                ).fetchall()
            ]
            summaries.append(
                {
                    "episode_id": str(row["episode_id"]),
                    "hypothesis_id": str(row["hypothesis_id"]),
                    "status": str(row["status"]),
                    "candidate_limit": int(row["candidate_limit"]),
                    "candidate_ids": candidate_ids,
                    **(
                        {}
                        if row["selected_candidate_id"] is None
                        else {"selected_candidate_id": str(row["selected_candidate_id"])}
                    ),
                    "created_revision": int(row["created_revision"]),
                    **(
                        {}
                        if row["closed_revision"] is None
                        else {"closed_revision": int(row["closed_revision"])}
                    ),
                }
            )
        return summaries

    def _directive_summaries(self, study_id: str) -> list[dict[str, Any]]:
        """Project evidence-grounded continuation decisions without rationale or private data."""

        return [
            {
                "directive_id": str(row["directive_id"]),
                "operation": str(row["operation"]),
                "episode_id": str(row["episode_id"]),
                "hypothesis_id": str(row["hypothesis_id"]),
                "target_cluster_ids": json.loads(str(row["target_cluster_ids_json"])),
                "evidence_refs": json.loads(str(row["evidence_refs_json"])),
                "next_action": str(row["next_action"]),
                "committed_revision": int(row["committed_revision"]),
            }
            for row in self._rows(
                """
                SELECT directive_id, operation, episode_id, hypothesis_id,
                       target_cluster_ids_json, evidence_refs_json, next_action,
                       committed_revision
                FROM continuation_directives WHERE study_id = ? ORDER BY position
                """,
                study_id,
            )
        ]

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
        if state in {"completed", "exhausted"}:
            can_complete = (
                controller_status == "owned"
                and goal_phase in {"active", "paused", "blocked"}
            )
            return [
                {
                    "kind": "complete_goal",
                    "mode": "execute" if can_complete else "suggest_only",
                    "reason": (
                        "The owning Goal may complete from the revalidated terminal certificate."
                        if can_complete
                        else "Goal completion requires the Session and Goal bound by the terminal certificate."
                    ),
                }
            ]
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
        retryable_evaluation = next(
            (
                run
                for run in self._connection.execute(
                    """
                    SELECT * FROM evaluation_runs
                    WHERE study_id = ? AND status IN ('killed', 'failed')
                    ORDER BY position DESC
                    """,
                    (study_id,),
                ).fetchall()
                if str(run["reason_code"] or "")
                not in EVALUATION_RETRY_FORBIDDEN_REASON_CODES
                and self._evaluation_retry_target_is_current(study_id, run)
            ),
            None,
        )
        if retryable_evaluation is not None:
            can_retry = (
                revision < MAX_SAFE_INTEGER
                and controller_status == "owned"
                and goal_phase == "active"
            )
            return [
                {
                    "kind": "recover",
                    "mode": "execute" if can_retry else "suggest_only",
                    "reason": (
                        "Retry the terminal Evaluation Run through its frozen evaluator route."
                        if can_retry
                        else "Evaluation retry requires the active owning Session and Goal."
                    ),
                },
                {
                    "kind": "stop",
                    "mode": "suggest_only",
                    "reason": "The retryable Evaluation must settle before another research mutation.",
                },
            ]
        if state == "gate_ready":
            finalist = self._connection.execute(
                "SELECT candidate_id FROM candidates WHERE study_id = ? AND status = 'gate_ready'",
                (study_id,),
            ).fetchall()
            gate_requirements = self._gate_budget_requirements(study_id)
            can_request = (
                len(finalist) == 1
                and revision < MAX_SAFE_INTEGER
                and controller_status == "owned"
                and goal_phase == "active"
                and gate_requirements is not None
                and self._budgets_available(study_id, gate_requirements)
            )
            return [
                {
                    "kind": "request_gate",
                    "mode": "execute" if can_request else "suggest_only",
                    "reason": (
                        "The active owning Goal may request an approved protected Gate for the sole finalist."
                        if can_request
                        else "A protected Gate requires one finalist, active ownership, approval, and sufficient hard budget."
                    ),
                },
                {
                    "kind": "stop",
                    "mode": "suggest_only",
                    "reason": "The agent may recommend stopping instead of requesting protected evaluation.",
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
        candidate_count = int(self._connection.execute(
            "SELECT COUNT(*) FROM candidates WHERE study_id = ?", (study_id,)
        ).fetchone()[0])
        open_episode_count = int(self._connection.execute(
            "SELECT COUNT(*) FROM episodes WHERE study_id = ? AND status = 'open'", (study_id,)
        ).fetchone()[0])
        open_pool_slots = int(self._connection.execute(
            """
            SELECT COALESCE(SUM(episode.candidate_limit - (
              SELECT COUNT(*) FROM candidates AS candidate
              WHERE candidate.study_id = episode.study_id
                AND candidate.episode_id = episode.episode_id
            )), 0)
            FROM episodes AS episode
            WHERE episode.study_id = ? AND episode.status = 'open'
            """,
            (study_id,),
        ).fetchone()[0])
        candidate_budget = self._connection.execute(
            "SELECT hard_limit, used FROM budget_counters WHERE study_id = ? AND name = 'candidates'",
            (study_id,),
        ).fetchone()
        can_materialize = (
            mutable_count > 0
            and open_pool_slots > 0
            and candidate_budget is not None
            and int(candidate_budget["used"]) < int(candidate_budget["hard_limit"])
        )
        screenable_count = int(
            self._connection.execute(
                """
                SELECT COUNT(*) FROM candidates AS candidate
                JOIN episodes AS episode
                  ON episode.study_id = candidate.study_id
                 AND episode.episode_id = candidate.episode_id
                WHERE candidate.study_id = ?
                  AND candidate.status = 'materialized'
                  AND episode.status = 'open'
                  AND NOT EXISTS (
                    SELECT 1 FROM evaluation_runs AS screen
                    WHERE screen.study_id = candidate.study_id
                      AND screen.candidate_id = candidate.candidate_id
                      AND screen.evaluation_scope = 'screen'
                      AND screen.evaluation_profile IN ('static-v1', 'opt-train-screen-v1')
                      AND (screen.evaluation_profile = 'static-v1' OR screen.evaluator_evidence_grade = 'authoritative')
                  )
                """,
                (study_id,),
            ).fetchone()[0]
        )
        screen_manifest = self._connection.execute(
            "SELECT sample_count, repeat_count FROM screen_manifests WHERE study_id = ?",
            (study_id,),
        ).fetchone()
        can_screen = False
        if screenable_count > 0 and screen_manifest is not None:
            screen_repeat_count = int(screen_manifest["repeat_count"])
            screen_sample_count = int(screen_manifest["sample_count"])
            can_screen = self._budgets_available(
                study_id,
                [
                    ("episodes", 1),
                    ("model_calls", 2 * screen_repeat_count),
                    ("screening_samples", 2 * screen_sample_count * screen_repeat_count),
                ],
            )
        can_select_candidates = int(self._connection.execute(
            """
            SELECT COUNT(*) FROM episodes AS episode
            WHERE episode.study_id = ? AND episode.status = 'open'
              AND 0 = (
                SELECT COUNT(*) FROM candidates AS pending
                WHERE pending.study_id = episode.study_id
                  AND pending.episode_id = episode.episode_id
                  AND pending.status NOT IN ('screen_passed', 'screen_rejected')
              )
              AND 2 <= (
                SELECT COUNT(*) FROM candidates AS settled
                WHERE settled.study_id = episode.study_id
                  AND settled.episode_id = episode.episode_id
                  AND settled.status IN ('screen_passed', 'screen_rejected')
              )
            """,
            (study_id,),
        ).fetchone()[0]) > 0
        manifest = self._connection.execute(
            "SELECT sample_count, repeat_count FROM selection_manifests WHERE study_id = ?",
            (study_id,),
        ).fetchone()
        selectable_count = int(self._connection.execute(
            "SELECT COUNT(*) FROM candidates WHERE study_id = ? AND status = 'shortlisted'",
            (study_id,),
        ).fetchone()[0])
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
        can_select_finalist = int(self._connection.execute(
            """
            SELECT COUNT(*) FROM episodes AS episode
            WHERE episode.study_id = ? AND episode.status = 'selection'
              AND 0 = (
                SELECT COUNT(*) FROM candidates AS pending
                WHERE pending.study_id = episode.study_id
                  AND pending.episode_id = episode.episode_id
                  AND pending.status = 'shortlisted'
              )
              AND 0 < (
                SELECT COUNT(*) FROM candidates AS evaluated
                WHERE evaluated.study_id = episode.study_id
                  AND evaluated.episode_id = episode.episode_id
                  AND evaluated.status = 'evaluated'
              )
            """,
            (study_id,),
        ).fetchone()[0]) > 0
        dev_manifest = self._connection.execute(
            "SELECT sample_count, repeat_count FROM dev_manifests WHERE study_id = ?",
            (study_id,),
        ).fetchone()
        finalist_count = int(self._connection.execute(
            """
            SELECT COUNT(*) FROM candidates AS candidate
            WHERE candidate.study_id = ? AND candidate.status = 'finalist'
              AND NOT EXISTS (
                SELECT 1 FROM evaluation_runs AS development
                WHERE development.study_id = candidate.study_id
                  AND development.candidate_id = candidate.candidate_id
                  AND development.evaluation_scope = 'development'
                  AND development.evaluation_profile = 'dev-v1'
              )
            """,
            (study_id,),
        ).fetchone()[0])
        can_evaluate_finalist = False
        if finalist_count == 1 and dev_manifest is not None:
            repeat_count = int(dev_manifest["repeat_count"])
            sample_count = int(dev_manifest["sample_count"])
            can_evaluate_finalist = self._budgets_available(
                study_id,
                [
                    ("episodes", 1),
                    ("model_calls", 2 * repeat_count),
                    ("development_samples", 2 * sample_count * repeat_count),
                ],
            )
        has_non_terminal_episode = self._connection.execute(
            "SELECT 1 FROM episodes WHERE study_id = ? AND status != 'closed' LIMIT 1",
            (study_id,),
        ).fetchone() is not None
        minimum_funnel_fits = not self._exhaustion_assessment(study_id).eligible
        can_open_episode = (
            not has_non_terminal_episode
            and minimum_funnel_fits
            and int(
                self._connection.execute(
                    """
                    SELECT COUNT(*) FROM hypotheses AS hypothesis
                    WHERE hypothesis.study_id = ?
                      AND hypothesis.status IN ('proposed', 'active')
                      AND NOT EXISTS (
                        SELECT 1 FROM episodes AS failed
                        WHERE failed.study_id = hypothesis.study_id
                          AND failed.hypothesis_id = hypothesis.hypothesis_id
                          AND (failed.status = 'closed'
                            OR (failed.status = 'finalist_selected' AND EXISTS (
                              SELECT 1 FROM candidates AS candidate
                              WHERE candidate.study_id = failed.study_id
                                AND candidate.candidate_id = failed.selected_candidate_id
                                AND candidate.status = 'vetoed'
                            )))
                          AND NOT EXISTS (
                            SELECT 1 FROM continuation_directives AS directive
                            WHERE directive.study_id = failed.study_id
                              AND directive.episode_id = failed.episode_id
                          )
                      )
                    """,
                    (study_id,),
                ).fetchone()[0]
            )
            > 0
        )
        if mutable_count > 0 or candidate_count > 0 or open_episode_count > 0:
            if prepared is not None:
                mode = "suggest_only"
                reason = "A prepared Candidate action must be retried with its original idempotency key."
            elif writable and controller_status == "owned" and goal_phase == "active" and (
                can_open_episode
                or can_materialize
                or can_screen
                or can_select_candidates
                or can_select
                or can_select_finalist
                or can_evaluate_finalist
            ):
                mode = "execute"
                available = []
                if can_open_episode:
                    available.append("open one bounded Episode")
                if can_materialize:
                    available.append("materialize one Candidate")
                if can_screen:
                    available.append("screen one materialized Candidate")
                if can_select_candidates:
                    available.append("commit deterministic Screen Top-K")
                if can_select:
                    available.append("evaluate one shortlisted Candidate on selection-v1")
                if can_select_finalist:
                    available.append("select one Pareto finalist")
                if can_evaluate_finalist:
                    available.append("evaluate the Pareto finalist on dev-v1")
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
            elif not any((
                can_screen,
                can_materialize,
                can_select_candidates,
                can_select,
                can_select_finalist,
                can_evaluate_finalist,
            )):
                mode = "suggest_only"
                reason = "No CandidatePool transition or remaining hard budget permits another experiment action."
            else:
                mode = "suggest_only"
                reason = "Experiment actions require an active owning Goal and an advanceable revision."
            actions.append({"kind": "request_experiment", "mode": mode, "reason": reason})
        continuable_episode_count = int(self._connection.execute(
            """
            SELECT COUNT(*) FROM episodes AS episode
            WHERE episode.study_id = ?
              AND (episode.status = 'closed'
                OR (episode.status = 'finalist_selected' AND EXISTS (
                  SELECT 1 FROM candidates AS candidate
                  WHERE candidate.study_id = episode.study_id
                    AND candidate.candidate_id = episode.selected_candidate_id
                    AND candidate.status = 'vetoed'
                )))
              AND NOT EXISTS (
                SELECT 1 FROM continuation_directives AS directive
                WHERE directive.study_id = episode.study_id
                  AND directive.episode_id = episode.episode_id
              )
              AND NOT EXISTS (
                SELECT 1 FROM episodes AS unfinished
                WHERE unfinished.study_id = episode.study_id
                  AND unfinished.hypothesis_id = episode.hypothesis_id
                  AND unfinished.episode_id != episode.episode_id
                  AND unfinished.status IN ('open', 'selection')
              )
              AND (EXISTS (
                SELECT 1 FROM candidate_pool_actions AS pool
                WHERE pool.study_id = episode.study_id
                  AND pool.episode_id = episode.episode_id
              ) OR EXISTS (
                SELECT 1 FROM candidates AS candidate
                JOIN causal_ledger_entries AS causal
                  ON causal.study_id = candidate.study_id
                 AND causal.candidate_id = candidate.candidate_id
                WHERE candidate.study_id = episode.study_id
                  AND candidate.episode_id = episode.episode_id
              ) OR EXISTS (
                SELECT 1 FROM finalist_decisions AS finalist
                WHERE finalist.study_id = episode.study_id
                  AND finalist.episode_id = episode.episode_id
              ))
            """,
            (study_id,),
        ).fetchone()[0])
        if continuable_episode_count > 0:
            can_direct = writable and controller_status == "owned" and goal_phase == "active"
            actions.append({
                "kind": "choose_direction",
                "mode": "execute" if can_direct else "suggest_only",
                "reason": (
                    "The active Goal may commit one evidence-grounded continuation, reframe, domain switch, or exhaustion decision."
                    if can_direct
                    else "A continuation decision requires the active owning Goal and an advanceable revision."
                ),
            })
        actions.append({
            "kind": "stop",
            "mode": "suggest_only",
            "reason": "Stopping requires a promotion or Kernel-proven hard-budget exhaustion certificate.",
        })
        return actions

    def authorize_goal_completion(
        self, request: Mapping[str, Any]
    ) -> dict[str, object]:
        """Authorize Goal completion from one unique, revalidated certificate."""

        if not isinstance(request, dict):
            _fail(
                "INVALID_REQUEST",
                "Goal completion authorization request must be an object",
            )
        unknown_fields = sorted(set(request) - GOAL_COMPLETION_AUTHORIZATION_FIELDS)
        if unknown_fields:
            _fail(
                "INVALID_REQUEST",
                "Goal completion authorization has unknown fields",
                {"fields": unknown_fields},
            )
        harness_session_id = self._controller_identity(
            request.get("harness_session_id"),
            "harness_session_id",
            "INVALID_CONTROLLER_CONTEXT",
        )
        goal_id = self._controller_identity(
            request.get("goal_id"), "goal_id", "INVALID_CONTROLLER_CONTEXT"
        )
        goal_phase = request.get("goal_phase")
        if goal_phase not in {"active", "paused", "blocked"}:
            _fail(
                "CONTROLLER_GOAL_NOT_WRITABLE",
                "Goal completion authorization requires a non-complete Goal",
                {"goal_id": goal_id, "goal_phase": str(goal_phase or "")},
            )
        goal_objective_sha256 = request.get("goal_objective_sha256")
        if (
            not isinstance(goal_objective_sha256, str)
            or SHA256_PATTERN.fullmatch(goal_objective_sha256) is None
        ):
            _fail(
                "INVALID_CONTROLLER_CONTEXT",
                "goal_objective_sha256 must be a lowercase SHA-256",
            )

        db = self._connection
        db.execute("BEGIN")
        try:
            exact = db.execute(
                """
                WITH certificates AS (
                  SELECT study_id, certificate_id, harness_session_id, goal_id,
                         goal_objective_sha256
                  FROM completion_certificates
                  UNION ALL
                  SELECT study_id, certificate_id, harness_session_id, goal_id,
                         goal_objective_sha256
                  FROM exhaustion_certificates
                )
                SELECT study_id, certificate_id FROM certificates
                WHERE harness_session_id = ? AND goal_id = ?
                  AND goal_objective_sha256 = ?
                ORDER BY study_id, certificate_id
                """,
                (harness_session_id, goal_id, goal_objective_sha256),
            ).fetchall()
            if not exact:
                earlier = db.execute(
                    """
                    WITH certificates AS (
                      SELECT study_id, certificate_id, harness_session_id, goal_id,
                             goal_objective_sha256
                      FROM completion_certificates
                      UNION ALL
                      SELECT study_id, certificate_id, harness_session_id, goal_id,
                             goal_objective_sha256
                      FROM exhaustion_certificates
                    )
                    SELECT study_id, certificate_id, goal_objective_sha256
                    FROM certificates
                    WHERE harness_session_id = ? AND goal_id = ?
                    ORDER BY study_id, certificate_id
                    """,
                    (harness_session_id, goal_id),
                ).fetchall()
                if earlier:
                    _fail(
                        "GOAL_OBJECTIVE_MISMATCH",
                        "the available completion certificate belongs to another Goal objective",
                        {
                            "goal_id": goal_id,
                            "certificate_ids": [
                                str(row["certificate_id"]) for row in earlier
                            ],
                        },
                    )
                _fail(
                    "COMPLETION_CERTIFICATE_NOT_FOUND",
                    "no completion certificate matches the current Session and Goal",
                    {"goal_id": goal_id},
                )
            duplicate_studies = sorted(
                {
                    str(row["study_id"])
                    for row in exact
                    if sum(
                        other["study_id"] == row["study_id"] for other in exact
                    )
                    > 1
                }
            )
            if duplicate_studies:
                _fail(
                    "COMPLETION_CERTIFICATE_INVALID",
                    "a Study cannot carry multiple completion certificates",
                    {"study_ids": duplicate_studies},
                )
            if len(exact) != 1:
                _fail(
                    "COMPLETION_CERTIFICATE_AMBIGUOUS",
                    "multiple completion certificates match the current Session and Goal",
                    {
                        "goal_id": goal_id,
                        "study_ids": [str(row["study_id"]) for row in exact],
                    },
                )
            study_id = str(exact[0]["study_id"])
            try:
                certificate = self._completion_certificate_summary(study_id)
            except KernelError as error:
                if error.code == "COMPLETION_CERTIFICATE_INVALID":
                    raise
                raise KernelError(
                    "COMPLETION_CERTIFICATE_INVALID",
                    "completion certificate integrity validation failed",
                    {
                        "study_id": study_id,
                        "certificate_id": str(exact[0]["certificate_id"]),
                    },
                ) from error
            if certificate is None:
                _fail(
                    "COMPLETION_CERTIFICATE_INVALID",
                    "completion certificate disappeared during authorization",
                    {"study_id": study_id},
                )
            if (
                certificate["goal_id"] != goal_id
                or certificate["goal_objective_sha256"] != goal_objective_sha256
            ):
                _fail(
                    "COMPLETION_CERTIFICATE_INVALID",
                    "completion certificate Goal binding is inconsistent",
                    {"study_id": study_id},
                )
            db.commit()
            return certificate
        except Exception:
            db.rollback()
            raise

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

        completion_certificate = self._completion_certificate_summary(study_id)
        terminal = str(row["state"]) in {"completed", "exhausted"}
        if terminal and completion_certificate is None:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "terminal Study is missing its completion certificate",
                {"study_id": study_id},
            )
        if not terminal and completion_certificate is not None:
            _fail(
                "COMPLETION_CERTIFICATE_INVALID",
                "non-terminal Study cannot carry a completion certificate",
                {"study_id": study_id},
            )

        observation: dict[str, Any] = {
            "schema_version": 12,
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
            "candidate_pool": {
                "episodes": self._episode_summaries(study_id),
                "rankings": self._candidate_pool_ranking_summaries(study_id),
            },
            "frontier": {"candidates": self._candidate_summaries(study_id)},
            "evaluations": self._evaluation_summaries(study_id),
            "causal_ledger": self._causal_ledger_summaries(study_id),
            "finalist_decisions": self._finalist_decision_summaries(study_id),
            "directives": self._directive_summaries(study_id),
            "promotion": self._promotion_summary(study_id),
            "completion_certificate": completion_certificate,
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
                "protected_inputs_included": False,
                "protected_outputs_included": False,
            },
        }
        validate_public_observation(observation)
        public_strings = list(_string_leaves(observation))
        protected_rows = self._rows(
            "SELECT input_text AS payload FROM protected_samples WHERE study_id = ?", study_id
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
