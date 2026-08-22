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
OBSERVE_PARAMS_FIELDS = {"study_id", "expected_revision"}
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
            result = store.observe(study_id, expected_revision)
        elif method == "hypothesis":
            _reject_unknown_fields(params, HYPOTHESIS_PARAMS_FIELDS, "hypothesis params")
            result = store.commit_hypothesis(params)
        else:
            raise KernelError("METHOD_NOT_FOUND", "requested method is unavailable")
        return {"version": PROTOCOL_VERSION, "ok": True, "result": result}
    except KernelError as error:
        return _error(error)


def serve_once(database: str, source: TextIO, sink: TextIO) -> int:
    """Read one bounded JSON request and write one JSON response."""

    raw = source.read(MAX_REQUEST_BYTES + 1)
    if len(raw.encode("utf-8")) > MAX_REQUEST_BYTES:
        response = _error(KernelError("INVALID_REQUEST", "request exceeds the byte limit"))
    else:
        try:
            request = json.loads(raw)
        except json.JSONDecodeError:
            response = _error(KernelError("INVALID_REQUEST", "request is not valid JSON"))
        else:
            try:
                with StudyStore(database) as store:
                    response = handle_request(store, request)
            except KernelError as error:
                response = _error(error)
            except Exception:
                response = _error(KernelError("INTERNAL", "prompt optimization kernel failed"))
    sink.write(json.dumps(response, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
    sink.write("\n")
    sink.flush()
    return 0
