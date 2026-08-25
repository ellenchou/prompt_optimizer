# Agent Note: Atomic Screen Evaluation and durable Job recovery

Status: implemented

English | [中文](2026-08-24-atomic-screen-evaluation-durable-job-recovery.zh.md)

## Problem

A durable Candidate is not evidence that its Prompt is usable. Prompt Optimization needs an executable evaluation step, but Harness Jobs are process-local lifecycle handles rather than durable experiment facts. Dispatching work without an atomic budget reservation can oversubscribe concurrent runs, while treating a missing Job as a failed experiment can lose an in-flight decision or charge the same work twice. Evaluation output must also remain blind: a model may receive aggregate evidence but not raw examples, per-example outputs, worker diagnostics, or filesystem paths.

## Decision

The Python Kernel owns each Screen as a durable Evaluation Run. SQLite schema version 7 retains `evaluation_runs`, `evaluation_actions`, and `budget_reservations` and adds Selection-specific durable inputs and private call records. `screen_candidate` validates the exact Controller Session and active Goal, Study revision and state, materialized Candidate, in-Study evidence, closed `static-v1` profile, idempotency key, and available episode budget under one `BEGIN IMMEDIATE` transaction. The transaction creates one Run and first attempt, reserves one `episodes` unit, moves the Study to `job_running`, and increments the revision before external execution begins.

The TypeScript Local Provider starts a `prompt-optimization-evaluation` Harness Job only after durable preparation. It binds the returned process-local Job ID to the attempt before running the worker and appends exactly one `prompt-optimization/evaluation-job` Session Event that correlates the action, Run, Candidate, attempt, Job, Session, Goal, and revision transition. The durable Evaluation Run is authoritative; the Job registry owns cancellation, completion notice, and output collection for the current process only.

The repository-owned `static-v1` worker reads Candidate Prompt bytes through the private Artifact Store and produces deterministic structural metrics plus a content-addressed aggregate Evidence Artifact. It does not invoke a model or access protected evaluation data. The Provider commits `evaluation_settle` before allowing the Harness Job to become terminal. Successful settlement commits the episode reservation and evidence; owner cancellation, worker timeout, or worker failure records a stable reason and releases the reservation. If Job admission or binding fails before publication, `evaluation_abandon` marks the Run failed, releases the reservation, returns the Study to `exploring`, and advances the revision.

`prompt_optimization_recover` is a separate model action for a recoverable non-terminal Run whose Session-recorded Job is absent or terminal. Recovery preserves the Run and reservation, increments the attempt, creates a new recovery action, and binds a new process-local Job. A matching active Job rejects recovery with `EVALUATION_ALREADY_RUNNING`; replay of a running action whose Job is absent or terminal requires explicit recovery with `EVALUATION_RECOVERY_REQUIRED`. Provider disposal does not cancel an accepted Job, because ownership transfers to the Job lifecycle after publication.

Observation schema version 5 projects durable Screen and Selection Evaluation summaries and budget `used`, `reserved`, and `remaining` values. It exposes only Run and Candidate identity, profile, status, attempt, aggregate metrics or stable reason code, opaque evidence reference, and reservation state. The Web plugin renders the same Session-reconstructed fields and never queries SQLite or the Artifact Store.

This decision extends the [Candidate and Artifact foundation](2026-08-23-candidate-artifact-foundation.md) and reuses the [Controller Lease Session and Goal binding](2026-08-22-controller-lease-session-goal-binding.md). The separate [Atomic Selection Evaluation](2026-08-24-atomic-selection-evaluation.md) builds paired non-protected quality comparison on the Screen prerequisite; protected evaluation, Gate or promotion decisions, completion certificates, and automatic multi-round continuation remain absent.

## Verification

Python tests cover preparation, reservation arithmetic, idempotent replay and conflict, binding, successful and failed settlement, cancellation, abandonment, recovery, stale attempts, aggregate evidence persistence, and protected-data exclusion. Service invariants cover Run/Candidate relations, `job_running` consistency, reservation totals, terminal fields, and unique matching Evaluation Job Session Events. Local Provider tests use the real Python subprocess and fake Job registry to verify bind-before-worker, settlement-before-terminal, cancellation, timeout and worker failure classification, admission rollback, active-Job recovery rejection, same-process recovery after a terminal recovery-required Job, and restart-style recovery. Tool tests cover closed Screen and recovery schemas. The keyless Loader and snapshot scenario verifies the Screen segment through revision `8`; the assembled scenario then runs Selection through revision `10`, with one Job correlation event per Evaluation, committed multi-resource budgets, private Selection call records, and independently hashed Candidate and Evaluation Artifacts.

## Alternatives considered

**Use Harness Jobs as the durable Evaluation authority.** Rejected because Job identities and in-memory state do not survive process restart and do not own Study revision, evidence, or budget truth.

**Reserve budget after Job dispatch.** Rejected because concurrent requests could start work against the same remaining balance and leave an admitted Job with no accountable resource claim.

**Run Candidate materialization and Screen in one Tool call.** Rejected because they are separate strategic decisions and failure domains. Returning to the Agent after materialization preserves one research mutation per call and lets the Agent choose whether the Candidate merits evaluation.

**Automatically restart every missing Job.** Rejected because absence detection and retry timing require an explicit current Controller decision. Automatic restart could duplicate external work or conceal operator intent after a crash.

**Expose worker output or paths for debugging.** Rejected because diagnostics and storage locations are not research evidence and can reveal protected or deployment-specific data. Only aggregate metrics, stable reason codes, and opaque Artifact references cross the model-visible interface.

## Consequences

A Controller-owned Candidate can produce one durable, budgeted Screen Evaluation whose identity and settlement survive Job loss. Successful, cancelled, failed, and admission-failed paths account for the episode exactly once, and recovery creates another attempt without duplicating the Run or reservation. The Agent receives a Job handle for asynchronous coordination and must re-observe the authoritative Study after completion.

The Screen still proves only deterministic structural properties; the separate Selection protocol adds non-protected quality evidence without changing that meaning. Recovery remains explicit, the Job registry cannot reconstruct a lost process, and the development preset stays non-product until protected evaluation, Gate and promotion policy, completion certificates, and autonomous multi-round control are implemented.
