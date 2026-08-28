# Agent Note: Evaluator authority and durable routing

Status: implemented

English | [中文](2026-08-27-evaluator-authority-and-durable-routing.zh.md)

## Problem

Prompt Optimization evaluation was coupled to the Local Provider's direct `ctx.llm` calls. That coupling made one online route responsible for both inexpensive research probes and promotion-bearing evidence, prevented a durable batch backend from owning remote lifecycle state, and made recovery depend on whichever provider configuration happened to be active after restart.

Evidence authority also needs an enforceable distinction. A low-cost exploratory result may inform the Agent without being strong enough to change Candidate lifecycle, enter Top-K, choose a finalist, access protected evaluation, or support a Completion Certificate.

## Decision

`@deepseek-ai/dsh-prompt-optimization-evaluator` defines the Host-plane `ctx.promptOptimizationEvaluators` registry. Providers register a stable backend id, `advisory` or `authoritative` evidence grade, `online` or `batch` execution mode, cancellation and recovery capabilities, a local availability check, preparation, and execution. Deployment configuration may select one backend for each evidence grade. Without an explicit choice, resolution succeeds only when exactly one available backend has the requested grade; registration order never chooses a backend.

Preparation occurs before the Kernel creates an Evaluation Run. It freezes a bounded JSON-safe execution identity containing only non-secret values needed to reproduce the route. SQLite schema version 18 persists the backend id, evidence grade, execution mode, and execution identity with the Run. Recovery looks up the exact frozen backend id and rejects missing, unavailable, or metadata-mismatched providers instead of rerunning current deployment selection.

The Local Provider owns Study, Kernel RPC, Harness Job, budget, and settlement coordination but no longer calls `ctx.llm` or owns evaluator sampling configuration. It requests evaluator preparation, binds the returned metadata to Kernel work, asks the registry to execute the complete set of missing calls, and verifies that action, work, and backend metadata agree before accepting output.

`@deepseek-ai/dsh-prompt-optimization-evaluator-online` registers `online_evaluator`. It resolves the exact Agent provider and model through `ctx.llm`, freezes output-token, optional temperature, and optional reasoning-effort settings, enforces text-only bounded output, and appends private-data-safe reconstruction events before dispatch. It defaults to advisory evidence; trusted development or small-data deployments may configure it as authoritative.

`@deepseek-ai/dsh-prompt-optimization-evaluator-glm-oss` registers authoritative `glm_oss_evaluator`. It converts each missing logical call into deterministic sample-level Chat Completions records, shards by request count and UTF-8 byte size, stores inputs and result files under immutable OSS prefixes, and keeps remote lifecycle plus parsed private sample results in a Provider-owned SQLite ledger. Credentials resolve per operation through `ctx.credentials` and never enter the durable execution identity.

The model may request `advisory` or `authoritative` only for `screen_candidate`; omitting the field requests authoritative evidence. Advisory Screen settlement produces aggregate evidence but leaves the Candidate materialized and cannot satisfy CandidatePool Top-K prerequisites. Selection, dev, and protected evaluation always require authoritative evidence. No model-visible request can name a backend, execution mode, provider credential, or backend execution identity.

## Recovery and privacy

The Kernel call ledger remains authoritative for completed task outputs. An evaluator receives only missing call identities plus private Prompt and manifest work. Online recovery replays missing calls through the frozen route. A lost running attempt retains its reservations; a terminal failed or killed Screen, Selection, or dev attempt preserves the Run, frozen route, completed call checkpoints, and committed units, then re-reserves only released units for the next attempt. Protected failures require a fresh approved Gate. Batch providers may maintain additional durable remote lifecycle state, but they must return results under the same call identities and must not expose raw samples, expected outputs, per-sample outputs, credentials, Host paths, or protected evidence through Tool results, Session Events, Web projection, or ordinary logs. The GLM OSS ledger writes `submitting` before the remote call, binds remote state to the monotonic Kernel attempt, resumes known batch ids, and reuses completed shards. A later attempt resets safely terminal failed or cancelled shards for resubmission and confirms any pending cancellation before resubmitting. Retryable local transport failures preserve remote work. A `submitting` shard without a batch id is an irreducible remote-submission ambiguity and cannot be replayed automatically because the first request may already be running. Result URLs are accepted only from the configured bucket, region, and submitted output prefix. Provider disposal aborts active executions and uses the same best-effort remote cancellation path before closing the ledger.

Provider execution returns exactly one non-empty text result per requested call and cannot omit or fabricate call identities. The Local Provider checkpoints each accepted result in the Kernel before scoring. Backend transport failure is not research evidence and follows the existing Evaluation failure and reservation-settlement path.

## Verification

Registry tests cover registration disposal, duplicate ids, explicit and automatic selection, unavailable and ambiguous backends, metadata mismatch, invalid execution identities, and incomplete or fabricated result sets. Online Provider tests cover route preparation, configuration bounds, cancellation, exact route replay, text-only output, byte limits, request reconstruction events, and advisory versus authoritative deployment configuration. GLM OSS tests cover stable sample request identity, count and byte sharding, success/error result parsing, SQLite reopen, completed and submitted recovery, attempt-aware failed and cancelled resubmission, persisted submission ambiguity, retryable query failures, owner and Provider-disposal cancellation, result-prefix isolation, credential checks, and configuration drift. Local Provider and Python tests cover metadata binding, lost-Job recovery, terminal Screen/Selection/dev retry with partial call reuse and no double charging, protected and remote-ambiguity rejection, advisory Screen non-progression, authoritative Screen after an advisory probe, Top-K rejection without authoritative Screen evidence, and authoritative-only Selection, dev, and protected preparation. Tool tests cover `evidence_grade` mapping and reject it outside Screen. A credentialed real-model Screen failed after earlier call checkpoints, resumed as attempt 2 under the same Run, executed only missing work, settled successfully, and allowed the autonomous Study to reach its deterministic exhaustion Certificate.

The keyless composition keeps the deterministic online evaluator authoritative. The development Web and default real-model compositions select online advisory evaluation and GLM OSS authoritative evaluation; the Web replay test explicitly selects the keyless online-authoritative route.

## Alternatives considered

**Keep evaluator execution inside the Local Provider.** Rejected because transport-specific configuration, retries, cancellation, and remote persistence would continue to expand the Kernel adapter and prevent independent backend evolution.

**Let the Agent choose a backend id.** Rejected because provider availability, credentials, cost policy, and promotion authority belong to deployment governance. The Agent chooses only whether a Screen is advisory or authoritative.

**Resolve the backend again during recovery.** Rejected because registration or deployment changes could route the same durable Evaluation Run to a different model or transport and make its evidence non-reconstructable.

**Treat every online result as authoritative.** Rejected because low-cost probes need a path that can inform research without silently satisfying promotion prerequisites. Deployments that accept online evidence as authoritative must opt in explicitly.

**Persist credentials in the execution identity.** Rejected because durable Run metadata appears in operational state and reconstruction events. Backends resolve secrets at execution time from the credentials capability and persist only non-secret identity.

## Consequences

Prompt Optimization supports durable batch execution without changing the Agent tools, Kernel scoring protocol, or Local Provider lifecycle. Evidence authority is explicit and enforced by the Kernel rather than inferred from backend names. Recovery remains tied to the original backend and non-secret route identity; remote batch recovery remains separate from the Kernel call ledger so either layer can reject conflicting state.

The registry adds a required Host service to every composition that installs the Local Provider. A deployment with no available backend for the requested evidence grade fails before Evaluation mutation. Advisory Screen probes consume their reserved resources and produce evidence, but a separate authoritative Screen is still required before Top-K.

This decision refines the evaluator-setting portion of [Prompt Optimization governance hardening](../bug-fix/2026-08-26-prompt-optimization-governance-hardening.md) without changing its split-isolation, continuation, Certificate, or cancellation decisions. The durable Evaluation and call-checkpoint rules remain owned by [Atomic Screen Evaluation and durable Job recovery](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md) and [Atomic Selection Evaluation and private call checkpoints](2026-08-24-atomic-selection-evaluation.md).
