# Agent Note: Hypothesis Ledger vertical slice

Status: implemented

English | [中文](2026-08-20-hypothesis-ledger-vertical-slice.zh.md)

## Problem

The Hypothesis Ledger gives a model bounded research authority without conflating hypothesis mutation with Candidate materialization, evaluation, promotion, or protected-data authority. It must preserve blind-observation guarantees across the real Loader, agent loop, tool, subprocess, Python, SQLite, Session Event, and persistence path. A generic subprocess or workflow launch would let the model select execution details and hide strategic transitions inside one call.

## Decision

The model-facing capability remains a three-package seam. `@deepseek-ai/dsh-prompt-optimization` owns `ctx.promptOptimization`, blind observation types, discriminated write requests, branded identities, stable errors, and observation/action invariants. `@deepseek-ai/dsh-prompt-optimization-local` owns subprocess lifecycle and strict wire parsing. `@deepseek-ai/dsh-tool-prompt-optimization` owns the four model tools and their fixed guidance. The repository-owned Python package is the sole authority for Study, Hypothesis Ledger, Candidate, Evaluation, Artifact, and budget facts. Human ownership is a separate Consumer recorded by the [Controller Lease decision](2026-08-22-controller-lease-session-goal-binding.md), while Candidate persistence is owned by the [Candidate and Artifact foundation](2026-08-23-candidate-artifact-foundation.md).

SQLite schema version 7 stores hypotheses with target-cluster and evidence-reference arrays plus rationale, and stores each hypothesis mutation with its canonical request, canonical result, request hash, operation, hypothesis identity, authorizing Controller Lease, Harness Session and Goal identities, and consumed/committed revisions. Candidate, Artifact, Screen, Selection, private evaluator-call, and reservation tables share the same pre-release schema version. Opening an older database fails, and trusted deployment bootstraps a new one.

`commitHypothesis(agent, request)` accepts a closed `propose`/`revise`/`retire` union and derives trusted Session and Goal identity from the exact live Agent. Every request requires a positive `expectedRevision`, retry-stable `idempotencyKey`, caller-owned `HypothesisId`, at least one in-study evidence reference, and bounded rationale. Propose and revise also require a bounded statement, bounded non-trivial rejection condition, and at least one in-study failure cluster; retire rejects those replacement fields and produces the explicit `retired` state. These checks establish structure and scope but do not claim semantic proof that natural-language statements are scientifically falsifiable.

One `BEGIN IMMEDIATE` transaction performs same-key replay detection, revision fencing, Study lifecycle and action-authority checks, active Controller Lease and active Goal verification, request validation, ledger mutation, canonical audit persistence, and a one-step Study revision increment. An identical retry returns the stored result even after the revision moves; a different request under the same key fails with `IDEMPOTENCY_CONFLICT`. Successful results carry a stable `HypothesisActionId`, the affected hypothesis, resulting state, authorizing Lease identity and generation, and exact previous/new revisions.

`allowed_actions` is derived from authoritative Study, Goal, Controller, Hypothesis, Candidate, Evaluation, manifest, prepared-action, and budget facts. A `ready` or `exploring` Study grants `propose_hypothesis/execute` only when the calling Session and active Goal own the current Lease. `request_experiment/execute` additionally requires at least one permitted atomic action: materializing a mutable Hypothesis within the `candidates` budget, screening a materialized Candidate within the `episodes` budget, or evaluating a successfully screened Candidate within the `episodes`, `model_calls`, and `selection_samples` budgets. Unbound or foreign callers receive `suggest_only`, active Evaluations move the Study to `job_running`, and stop remains `suggest_only`. The Service invariant rejects executable write authority without ownership or the corresponding durable preconditions.

Blind observation schema version 5 projects aggregate facts, caller-relative Controller state, hypothesis summaries, Candidate identities and lineage, Screen and Selection Evaluation summaries, used and reserved budget counters, dynamic action authority, and opaque Artifact references. It excludes Candidate Prompt content, Selection inputs and expected outputs, evaluator prompts, per-call outputs, protected metrics, Harness identities, Lease identities, process diagnostics, and paths. The Store reads private Selection outputs and protected rows only to verify that none of their literal content entered the public value; neither source enters the projection.

The Consumer exposes `prompt_optimization_observe` plus non-concurrency-safe `prompt_optimization_hypothesis`, `prompt_optimization_experiment`, and `prompt_optimization_recover`. The hypothesis tool requires explicit hypothesis identity, revision, idempotency, evidence, and rationale fields, applies operation-specific structural checks, and returns the complete action revision transition. Neither write tool can submit Controller identity or ownership changes. Each successful read and write emits the corresponding typed event, while ordinary `tool/call` and `tool/result` Session Events preserve model-visible evidence.

Write authority remains development-only. `examples/prompt-optimizer/` creates an active Goal, uses the human `/prompt-optimizer attach` command, then runs the scripted or real model through hypothesis commit, Candidate materialization, a static Screen Job, a paired Selection Job, settlement, and re-observation. The [Atomic Screen Evaluation and durable Job recovery](2026-08-24-atomic-screen-evaluation-durable-job-recovery.md) and [Atomic Selection Evaluation](2026-08-24-atomic-selection-evaluation.md) own those later protocols. The repository does not ship a writable Prompt Optimizer preset because protected evaluation, promotion, completion certificates, and autonomous multi-round control remain absent.

The standalone independence check scans the package, Python, and example roots for source symlinks and references to the earlier prompt-optimization repository. Runtime executables, database paths, seeds, and working directories remain trusted deployment configuration rather than model arguments.

## Testing

Python standard-library tests cover schema-version rejection, version-7 columns, strict RPC fields, commit and replay, conflicting idempotency payloads, stale revisions, Controller ownership, caller-owned identities, revise/retire state transitions, dynamic action authority, unknown clusters, forbidden artifacts, required evidence, structural rejection-condition checks, rollback without stray action rows, protected canary variants, and POSIX/Windows/UNC/file path rejection.

TypeScript tests cover observation and action invariants, exact revision transitions, ownership-dependent executable authority, strict action parsing, stable error mapping, real subprocess commits and replays, fork and resume behavior, operation-specific tool validation, HMR disposal, and all four registered model tools. The keyless e2e and snapshot run human attach → observe → hypothesis commit → observe → Candidate materialization → Screen → Selection through the real Loader composition, inspect persisted Session Events, and verify SQLite, private evaluator-call, budget, and Artifact Store facts after process exit. The real-model e2e uses the same external persistence assertions when a key is available.

## Alternatives considered

**Expose the earlier Python workflow or a generic subprocess command.** Rejected because executable, path, and routing choices would cross the model boundary and the repository would depend on undeclared external state.

**Implement Study state separately in TypeScript.** Rejected because two persistence authorities would diverge before experiment protocols exist; TypeScript validates transport and projects the Python-owned facts.

**Allocate hypothesis identities inside the Kernel.** Rejected because caller-owned identities make retries deterministic and let the Kernel reject duplicate or foreign entries without hidden naming behavior.

**Treat a text heuristic as semantic falsifiability validation.** Rejected because bounded text checks cannot establish scientific meaning. The API names the field as a rejection condition and documents structural validation only.

**Use only a revision fence as write authority.** Rejected because a revision proves freshness but not which Harness Session and Goal may control a Study. The Controller Lease decision supplies that ownership separately.

**Combine hypothesis mutation with Candidate materialization or evaluation.** Rejected because these operations have different identities, validation, persistence, budget, and recovery semantics. Returning control after each atomic mutation keeps strategic transitions visible and auditable.

## Consequences

The Prompt Optimizer can durably record one model-selected research mutation while deterministic code retains revision, lifecycle, ownership, reference, data-exposure, and audit authority. Replays are exact, conflicting retries fail closed, retire is distinguishable from inconclusive evidence, and every successful action returns control to the model through a new observation.

The Hypothesis Ledger does not itself grant product availability or evaluation progress. Candidate materialization and its hard-budget commit, Static Screen Jobs, Selection comparison, multi-resource reservation, and explicit recovery are separate capabilities. Protected evaluation, gates, certificates, promotion, and autonomous multi-round control remain absent. A future writable preset must complete those governance paths rather than reuse the development composition unchanged.
