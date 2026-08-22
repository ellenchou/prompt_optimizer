# @deepseek-ai/dsh-prompt-optimization-local

English | [中文](README.zh.md)

Local Service Provider for [`ctx.promptOptimization`](../prompt-optimization/README.md). It calls the repository-owned Python module with `ctx.subprocess`, validates the complete versioned JSON response with strict Zod schemas, converts wire fields into Service Definition types, and emits an observation or hypothesis action only after validation succeeds.

Deployment configuration owns `pythonExecutable`, `kernelRoot`, `databasePath`, and optional `seedFile`; model tool arguments cannot select any of them. Service initialization performs a protocol health check and may idempotently bootstrap one trusted seed. Each call has a timeout, bounded stdout/stderr collection, cancellation propagation, and process-tree teardown.

`commitHypothesis()` maps the discriminated request union to the closed Python RPC fields, omits replacement fields for `retire`, and accepts only a complete action record with a valid operation/status pair, `action_id`, and a one-step `previous_revision` to `new_revision` transition. Known kernel failures retain their stable code and model-safe details; unknown failures, malformed responses, process diagnostics, and local paths do not cross the capability boundary.

## Model Experience

### Local observation and commit provider

#### What the model sees

Nothing directly. The provider returns a strict `Observation` or `HypothesisAction` to its Consumer; it never registers prompt text or tool schemas itself.

#### Token effect

No direct token cost. The model-facing Consumer owns result rendering and retention.

#### KV Cache effect

No direct invalidation. Provider health, bootstrap, SQLite access, and subprocess lifecycle are model-hidden.

## Known Limitations and Deferred Work

- **The transport creates one local process per RPC** — a persistent worker may reduce latency later but must preserve cancellation, output bounds, and fail-closed validation.
- **SQLite schema version 2 has no version-1 migration** — this pre-release provider rejects an older database and requires trusted re-bootstrap.
- **Experiment execution and candidates are absent** — the provider only reads studies and commits ledger actions.
- **The provider requires a compatible Python 3.11+ runtime** — remote and packaged-runtime Service Providers are deferred.
