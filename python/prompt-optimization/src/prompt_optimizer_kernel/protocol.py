"""Versioned single-request JSON protocol for the local Harness provider."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, TextIO

from .store import KernelError, StudyStore

PROTOCOL_VERSION = 1
MAX_REQUEST_BYTES = 1_048_576
REQUEST_FIELDS = {"version", "method", "params"}
BOOTSTRAP_PARAMS_FIELDS = {"seed_file"}
DATASET_SOURCES_PARAMS_FIELDS = {"workspace_root", "workspace_id", "harness_session_id", "query"}
DATASET_IMPORT_PREVIEW_PARAMS_FIELDS = {
    "study_id", "workspace_id", "harness_session_id", "source_handle_ids", "template_file"
}
DATASET_IMPORT_COMMIT_PARAMS_FIELDS = {
    "study_id", "workspace_id", "harness_session_id", "preview_id",
    "source_fingerprint", "idempotency_key", "template_file"
}
OBSERVE_PARAMS_FIELDS = {"study_id", "expected_revision", "harness_session_id", "goal_id", "goal_phase"}
CONTROLLER_LEASE_PARAMS_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "harness_session_id",
    "goal_id",
    "goal_phase",
}
EXPERIMENT_PARAMS_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "episode_id",
    "hypothesis_id",
    "candidate_limit",
    "parent_candidate_ids",
    "candidate_prompt",
    "candidate_id",
    "evaluation_profile",
    "evaluator_backend_id",
    "evaluator_evidence_grade",
    "evaluator_execution_mode",
    "evaluator_execution_identity",
    "evaluator_backend_id",
    "evaluator_evidence_grade",
    "evaluator_execution_mode",
    "evaluator_execution_identity",
    "evaluator_backend_id",
    "evaluator_evidence_grade",
    "evaluator_execution_mode",
    "evaluator_execution_identity",
    "evaluator_provider",
    "evaluator_model",
    "evaluator_max_tokens",
    "evaluator_temperature",
    "evaluator_reasoning_effort",
    "evidence_refs",
    "rationale",
    "harness_session_id",
    "goal_id",
    "goal_phase",
}
DIRECTIVE_PARAMS_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "operation",
    "episode_id",
    "target_cluster_ids",
    "evidence_refs",
    "rationale",
    "goal_objective_sha256",
    "harness_session_id",
    "goal_id",
    "goal_phase",
}
GATE_PARAMS_FIELDS = {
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
    "evaluator_backend_id",
    "evaluator_evidence_grade",
    "evaluator_execution_mode",
    "evaluator_execution_identity",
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
    "harness_session_id",
    "goal_id",
    "goal_phase",
}
EVALUATION_EXECUTE_PARAMS_FIELDS = {"study_id", "evaluation_run_id"}
EVALUATION_WORK_PARAMS_FIELDS = {"study_id", "evaluation_run_id", "attempt", "job_id"}
EVALUATION_RECORD_CALL_PARAMS_FIELDS = {
    *EVALUATION_WORK_PARAMS_FIELDS,
    "call_id",
    "output_text",
}
EVALUATION_BIND_PARAMS_FIELDS = {
    "study_id",
    "evaluation_run_id",
    "attempt",
    "job_id",
    "harness_session_id",
    "goal_id",
    "goal_phase",
}
EVALUATION_SETTLE_PARAMS_FIELDS = {
    "study_id",
    "evaluation_run_id",
    "attempt",
    "job_id",
    "outcome",
    "reason_code",
}
EVALUATION_ABANDON_PARAMS_FIELDS = {
    "study_id",
    "evaluation_run_id",
    "action_id",
    "attempt",
    "reason_code",
}
EVALUATION_RECOVER_PARAMS_FIELDS = {
    "study_id",
    "expected_revision",
    "idempotency_key",
    "evaluation_run_id",
    "rationale",
    "harness_session_id",
    "goal_id",
    "goal_phase",
}
GOAL_COMPLETION_AUTHORIZATION_PARAMS_FIELDS = {
    "harness_session_id",
    "goal_id",
    "goal_phase",
    "goal_objective_sha256",
}
HYPOTHESIS_PARAMS_FIELDS = {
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
    "harness_session_id",
    "goal_id",
    "goal_phase",
}


def _error(error: KernelError) -> dict[str, Any]:
    return {
        "version": PROTOCOL_VERSION,
        "ok": False,
        "error": {"code": error.code, "message": error.message, "details": error.details},
    }


def _reject_unknown_fields(value: dict[str, Any], allowed: set[str], name: str) -> None:
    unknown = sorted(set(value) - allowed)
    if unknown:
        raise KernelError(
            "INVALID_REQUEST",
            f"{name} contain unsupported fields",
            {"fields": unknown},
        )


def handle_request(store: StudyStore, request: Any) -> dict[str, Any]:
    """Validate and execute one trusted-provider RPC request."""

    try:
        if not isinstance(request, dict) or request.get("version") != PROTOCOL_VERSION:
            raise KernelError("INVALID_REQUEST", "request version must be 1")
        _reject_unknown_fields(request, REQUEST_FIELDS, "request")
        method = request.get("method")
        params = request.get("params", {})
        if not isinstance(method, str) or not isinstance(params, dict):
            raise KernelError("INVALID_REQUEST", "request method and params are invalid")
        if method == "health":
            _reject_unknown_fields(params, set(), "health params")
            result: dict[str, Any] = {"schema_version": 1, "protocol_version": PROTOCOL_VERSION}
        elif method == "bootstrap":
            _reject_unknown_fields(params, BOOTSTRAP_PARAMS_FIELDS, "bootstrap params")
            seed_file = params.get("seed_file")
            if not isinstance(seed_file, str) or not seed_file:
                raise KernelError("INVALID_REQUEST", "bootstrap requires seed_file")
            try:
                seed = json.loads(Path(seed_file).read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as error:
                raise KernelError("INVALID_SEED", "trusted study seed cannot be read") from error
            if not isinstance(seed, dict):
                raise KernelError("INVALID_SEED", "trusted study seed must be an object")
            result = store.bootstrap(seed)
        elif method == "dataset_sources":
            _reject_unknown_fields(params, DATASET_SOURCES_PARAMS_FIELDS, "dataset_sources params")
            result = store.list_dataset_sources(params)
        elif method == "dataset_import_preview":
            _reject_unknown_fields(
                params, DATASET_IMPORT_PREVIEW_PARAMS_FIELDS, "dataset_import_preview params"
            )
            result = store.preview_dataset_import(params)
        elif method == "dataset_import_commit":
            _reject_unknown_fields(
                params, DATASET_IMPORT_COMMIT_PARAMS_FIELDS, "dataset_import_commit params"
            )
            result = store.commit_dataset_import(params)
        elif method == "observe":
            _reject_unknown_fields(params, OBSERVE_PARAMS_FIELDS, "observe params")
            study_id = params.get("study_id")
            expected_revision = params.get("expected_revision")
            if not isinstance(study_id, str):
                raise KernelError("INVALID_REQUEST", "observe requires study_id")
            if expected_revision is not None and (
                isinstance(expected_revision, bool) or not isinstance(expected_revision, int)
            ):
                raise KernelError("INVALID_REQUEST", "expected_revision must be an integer")
            controller_fields = (
                params.get("harness_session_id"),
                params.get("goal_id"),
                params.get("goal_phase"),
            )
            if any(value is not None for value in controller_fields) and any(
                value is None for value in controller_fields
            ):
                raise KernelError(
                    "INVALID_REQUEST",
                    "observe controller context fields must be supplied together",
                )
            result = store.observe(
                study_id,
                expected_revision,
                harness_session_id=params.get("harness_session_id"),
                goal_id=params.get("goal_id"),
                goal_phase=params.get("goal_phase"),
            )
        elif method == "controller_lease":
            _reject_unknown_fields(
                params, CONTROLLER_LEASE_PARAMS_FIELDS, "controller_lease params"
            )
            result = store.commit_controller_lease(params)
        elif method == "hypothesis":
            _reject_unknown_fields(params, HYPOTHESIS_PARAMS_FIELDS, "hypothesis params")
            result = store.commit_hypothesis(params)
        elif method == "experiment":
            _reject_unknown_fields(params, EXPERIMENT_PARAMS_FIELDS, "experiment params")
            result = store.commit_experiment(params)
        elif method == "directive":
            _reject_unknown_fields(params, DIRECTIVE_PARAMS_FIELDS, "directive params")
            result = store.commit_directive(params)
        elif method == "gate":
            _reject_unknown_fields(params, GATE_PARAMS_FIELDS, "gate params")
            result = store.request_gate(params)
        elif method == "evaluation_execute":
            _reject_unknown_fields(params, EVALUATION_EXECUTE_PARAMS_FIELDS, "evaluation_execute params")
            study_id = params.get("study_id")
            evaluation_run_id = params.get("evaluation_run_id")
            if not isinstance(study_id, str) or not isinstance(evaluation_run_id, str):
                raise KernelError("INVALID_REQUEST", "evaluation_execute requires study_id and evaluation_run_id")
            result = store.run_screen_evaluation(study_id, evaluation_run_id)
        elif method == "evaluation_work":
            _reject_unknown_fields(params, EVALUATION_WORK_PARAMS_FIELDS, "evaluation_work params")
            result = store.evaluation_work(params)
        elif method == "evaluation_record_call":
            _reject_unknown_fields(
                params,
                EVALUATION_RECORD_CALL_PARAMS_FIELDS,
                "evaluation_record_call params",
            )
            result = store.record_evaluation_call(params)
        elif method == "evaluation_score":
            _reject_unknown_fields(params, EVALUATION_WORK_PARAMS_FIELDS, "evaluation_score params")
            result = store.score_selection_evaluation(params)
        elif method == "evaluation_bind":
            _reject_unknown_fields(params, EVALUATION_BIND_PARAMS_FIELDS, "evaluation_bind params")
            result = store.bind_evaluation_job(params)
        elif method == "evaluation_settle":
            _reject_unknown_fields(params, EVALUATION_SETTLE_PARAMS_FIELDS, "evaluation_settle params")
            result = store.settle_evaluation(params)
        elif method == "evaluation_abandon":
            _reject_unknown_fields(params, EVALUATION_ABANDON_PARAMS_FIELDS, "evaluation_abandon params")
            result = store.abandon_evaluation(params)
        elif method == "evaluation_recover":
            _reject_unknown_fields(params, EVALUATION_RECOVER_PARAMS_FIELDS, "evaluation_recover params")
            result = store.recover_evaluation(params)
        elif method == "goal_completion_authorization":
            _reject_unknown_fields(
                params,
                GOAL_COMPLETION_AUTHORIZATION_PARAMS_FIELDS,
                "goal_completion_authorization params",
            )
            result = store.authorize_goal_completion(params)
        else:
            raise KernelError("METHOD_NOT_FOUND", "requested method is unavailable")
        return {"version": PROTOCOL_VERSION, "ok": True, "result": result}
    except KernelError as error:
        return _error(error)


def serve_once(database: str, artifact_root: str, source: TextIO, sink: TextIO) -> int:
    """Read one bounded JSON request and write one JSON response."""

    raw = source.read(MAX_REQUEST_BYTES + 1)
    try:
        raw_size = len(raw.encode("utf-8"))
    except UnicodeEncodeError:
        response = _error(KernelError("INVALID_REQUEST", "request contains invalid Unicode text"))
    else:
        if raw_size > MAX_REQUEST_BYTES:
            response = _error(KernelError("INVALID_REQUEST", "request exceeds the byte limit"))
        else:
            try:
                request = json.loads(raw)
            except json.JSONDecodeError:
                response = _error(KernelError("INVALID_REQUEST", "request is not valid JSON"))
            else:
                try:
                    with StudyStore(database, artifact_root) as store:
                        response = handle_request(store, request)
                except KernelError as error:
                    response = _error(error)
                except Exception:
                    response = _error(KernelError("INTERNAL", "prompt optimization kernel failed"))
    sink.write(json.dumps(response, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
    sink.write("\n")
    sink.flush()
    return 0
