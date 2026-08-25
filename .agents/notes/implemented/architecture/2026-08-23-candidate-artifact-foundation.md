# Agent Note: Candidate and Artifact foundation

Status: implemented

English | [中文](2026-08-23-candidate-artifact-foundation.zh.md)

## Problem

The [Hypothesis Ledger](2026-08-20-hypothesis-ledger-vertical-slice.md) records what to test, but a durable optimization loop also needs a stable Candidate identity, exact Prompt content identity, parent lineage, and a recoverable write protocol before evaluation can begin. Persisting Prompt text directly in the action ledger would mix audit metadata with large content, while writing SQLite and a filesystem object in one nominal transaction is impossible. A model-selected Candidate must also consume a hard budget exactly once and remain bound to the [Controller Lease](2026-08-22-controller-lease-session-goal-binding.md).

## Decision

SQLite schema version 4 introduced `candidate_actions`, `candidates`, `candidate_parents`, and `artifact_objects`; schema version 7 retains them alongside durable Screen and Selection Evaluation records. The Kernel generates `CandidateActionId` and `CandidateId` deterministically from the Study and idempotency identity. Candidate rows bind one mutable Hypothesis, an ordered parent set, a derived generation, one Prompt Artifact reference, its exact SHA-256, the creating action, and the committed Study revision. A Study rejects a second Candidate with identical Prompt bytes even when a different idempotency key is used.

The private content-addressed Artifact Store is the authoritative Candidate Prompt payload store. The reference is `artifact:sha256:<digest>` over the exact UTF-8 bytes, and the file path is derived internally from that digest. SQLite stores the reference, digest, media type, byte size, and creating action but not the Prompt text. Observation schema version 5 projects Candidate identity, Hypothesis, status, generation, parents, Prompt digest, and Artifact reference without reading or returning the content or filesystem path. The model-submitted Tool arguments remain in the Session log under the repository model-visible logging rule.

`materialize_candidate` uses a recoverable two-transaction protocol around the filesystem write. The first `BEGIN IMMEDIATE` transaction checks idempotent replay, the absence of another prepared Candidate action, Study revision and lifecycle, exact Session/Goal Lease ownership, mutable Hypothesis state, parent existence, evidence scope, duplicate Prompt content, and remaining `candidates` budget, then records a `prepared` action. The Artifact Store writes or verifies the immutable object atomically and rejects symbolic links, Windows reparse points, non-private objects, identity changes, and hash or size mismatches. The second `BEGIN IMMEDIATE` transaction rechecks the prepared action, revision, Lease, Artifact metadata, and budget, then commits the Candidate, parent rows, Study Artifact scope, one budget unit, action result, and next revision. A matching retry resumes or replays the action; another mutation receives `ACTION_IN_PROGRESS` and cannot overtake it.

The TypeScript Service Definition adds branded `ArtifactRef`, `CandidateId`, and `CandidateActionId` values, Candidate frontier and action types, `commitExperiment(agent, request)`, and `prompt-optimization/candidate-committed`. The Local Provider supplies trusted Session and Goal facts, invokes the Python `experiment` RPC, strictly parses the returned fields, verifies that identity, lineage, Prompt hash, operation, and revision match the request, then emits the event. The model Consumer adds non-concurrency-safe `prompt_optimization_experiment`, whose closed schema currently accepts only `materialize_candidate` and rejects invalid identities, duplicate or excessive parents, undersized or oversized Prompt bytes, malformed evidence references, and empty rationale before calling the Service.

The [Web presentation](../feature/2026-08-22-prompt-optimization-web-presentation.md) remains replay-only. Observation rows show Candidate frontier metadata, and a dedicated Candidate action row shows identity, lineage, Artifact reference and hash, budget remainder, and revision transition. Its dedicated summary does not render Candidate Prompt text and does not read SQLite or Artifact files; the shared Tool inspector can display the original arguments already retained in the Session log.

Candidate materialization itself does not run evaluation. The separate [Atomic Screen Evaluation and durable Job recovery](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md) protocol consumes the committed Candidate identity in another model-selected action, preserving the strategic boundary established here.

## Verification

Python tests cover deterministic identities, exact Artifact bytes and hash, lineage generation, duplicate Prompt rejection, Controller and Hypothesis checks, foreign references, protected-content rejection, hard-budget atomicity, idempotent replay, prepared-action recovery, missing or tampered Artifact detection, POSIX symlink rejection, Windows reparse metadata plus junction and file-symlink integration, permission rejection, directory synchronization, and stable invalid-Unicode errors. TypeScript tests cover strict wire parsing, request-bound response identity, duplicate and conflicting Controller Session Events, process-local replay suppression with retry after listener failure, stable error mapping, Candidate invariants, Tool validation, real Python subprocess persistence, and private Artifact verification. The keyless Loader scenario runs Candidate materialization as a separate action before the Screen protocol and independently checks Session JSONL, SQLite schema version 7, Candidate rows, action audit, budget use, Artifact metadata, and file hash. TypeScript and Python SDK expected outputs carry real `prompt-optimization/controller-change`, `prompt-optimization/evaluation-job`, and private-data-safe `prompt-optimization/evaluation-llm-request` events. The browser replay runs the same five Tool calls, confirms that the dedicated row omits the Prompt while the shared inspector and Session Tool arguments retain it, and reconstructs the rows after reload.

## Alternatives considered

**Store Candidate Prompt text in SQLite.** Rejected because the action and relational stores need compact queryable identity and audit facts, while immutable content belongs in a content-addressed object store with an independently verifiable digest.

**Write the Artifact before recording intent.** Rejected because a crash would leave an object with no durable action identity or recovery decision. The prepared record establishes ownership and expected metadata before external I/O.

**Commit SQLite before writing the Artifact.** Rejected because an observation could expose a Candidate whose required content object does not exist. The Candidate becomes visible only after the Artifact has been written and verified.

**Let the model choose Candidate or Artifact identities.** Rejected because caller-selected content identities can disagree with bytes and invite collisions or spoofed lineage. The Kernel derives both identities from trusted action and content inputs.

**Start evaluation in the same Tool call.** Rejected because materialization and evaluation are separate strategic and failure domains. Returning to the Agent after the Candidate commit preserves one mutation per call and leaves Harness Job, reservation, cancellation, and recovery semantics to the next protocol.

**Treat the committed Candidate budget unit as a general reservation system.** Rejected because synchronous materialization has no long-running resource interval to reserve. Evaluation requires separate reservation, commit, and rollback records rather than overloading this counter update.

## Consequences

A Controller-owned Hypothesis can now produce a durable Candidate with deterministic identity, explicit lineage, immutable Prompt content, independently verifiable metadata, exact idempotent replay, and one atomic hard-budget charge. Observations and Web replay can explain the Candidate without exposing its Prompt content or storage path.

The two-transaction protocol deliberately blocks other Study mutations while a Candidate action is prepared; Candidate recovery occurs only when the same idempotency request is retried. Artifact garbage collection and abandoned Candidate-action administration remain future decisions. Asynchronous Screen execution, Selection comparison, multi-resource reservation, private evaluator-call checkpoints, and lost-Job recovery are owned by the separate [Screen](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md) and [Selection](2026-08-24-atomic-selection-evaluation.md) protocols; protected evaluation, promotion, and completion certificates remain future decisions.
