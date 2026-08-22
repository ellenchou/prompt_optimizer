# Agent Note: Hypothesis Ledger vertical slice

Status: implemented

English | [中文](2026-08-20-hypothesis-ledger-vertical-slice.zh.md)

## Problem

The Prompt Optimizer needs a first writable capability that gives a model bounded research authority without giving it experiment, candidate, budget, promotion, or protected-data authority. The same capability must preserve the earlier blind-observation guarantees across the real Loader, agent loop, tool, subprocess, Python, SQLite, Session Event, and persistence path. A generic subprocess or workflow launch would let the model select execution details and hide strategic transitions inside one call.

## Decision

The capability remains a three-package seam. `@deepseek-ai/dsh-prompt-optimization` owns `ctx.promptOptimization`, blind observation types, the discriminated hypothesis request union, branded Study, hypothesis, and action identities, stable errors, and observation/action invariants. `@deepseek-ai/dsh-prompt-optimization-local` owns subprocess lifecycle and strict wire parsing. `@deepseek-ai/dsh-tool-prompt-optimization` owns the two model tools and their fixed guidance. The repository-owned Python package is the sole authority for Study and Hypothesis Ledger facts.

SQLite schema version 2 stores hypotheses with target-cluster and evidence-reference arrays plus rationale, and stores each mutation action with its canonical request, canonical result, request hash, operation, hypothesis identity, and consumed/committed revisions. This pre-release format has no version-1 migration: opening an older database fails, and trusted deployment bootstraps a new one.

`commitHypothesis` accepts a closed `propose`/`revise`/`retire` union. Every request requires a positive `expectedRevision`, retry-stable `idempotencyKey`, caller-owned `HypothesisId`, at least one in-study evidence reference, and bounded rationale. Propose and revise also require a bounded statement, bounded non-trivial rejection condition, and at least one in-study failure cluster; retire rejects those replacement fields and produces the explicit `retired` state. These checks establish structure and scope but do not claim semantic proof that natural-language statements are scientifically falsifiable.

One `BEGIN IMMEDIATE` transaction performs same-key replay detection, revision fencing, Study lifecycle and action-authority checks, request validation, ledger mutation, canonical audit persistence, and a one-step Study revision increment. An identical retry returns the stored result even after the revision moves; a different request under the same key fails with `IDEMPOTENCY_CONFLICT`. Successful results carry a stable `HypothesisActionId`, the affected hypothesis, resulting state, and exact previous/new revisions.

`allowed_actions` is derived from authoritative Study facts. A `ready` or `exploring` Study grants `propose_hypothesis/execute`; experiment and stop directions remain `suggest_only`, and non-writable Study states grant no hypothesis action. The Service invariant permits only hypothesis execution authority and rejects executable experiment or stop directions.

Blind observation projects aggregate facts, hypothesis summaries, budget counters, dynamic action authority, and opaque artifacts. It excludes raw examples, per-example outputs, protected metrics, process diagnostics, and paths. The Store reads protected rows only after building the public value to reject literal canary containment; protected rows never enter the projection.

The Consumer exposes `prompt_optimization_observe` and non-concurrency-safe `prompt_optimization_hypothesis`. The write tool requires explicit identity, revision, idempotency, evidence, and rationale fields, applies operation-specific structural checks, and returns the complete action revision transition. Each successful read and write emits the corresponding typed event, while ordinary `tool/call` and `tool/result` Session Events preserve model-visible evidence.

Write authority remains development-only. `examples/prompt-optimizer/` contains the runnable composition, scripted model, keyless e2e, formal `test:snapshot` scenario, and self-skipping real-model e2e. The repository does not ship a writable Prompt Optimizer preset because Controller Lease and Harness Session/Goal binding are absent; those mechanisms are prerequisites for product exposure, not properties of this ledger.

The standalone independence gate scans the package, Python, and example roots for source symlinks and references to the earlier prompt-optimization repository. Runtime executables, database paths, seeds, and working directories remain trusted deployment configuration rather than model arguments.

## Testing

Python standard-library tests cover schema-version rejection, version-2 columns, strict RPC fields, commit and replay, conflicting idempotency payloads, stale revisions, caller-owned identities, revise/retire state transitions, dynamic action authority, unknown clusters, forbidden artifacts, required evidence, structural rejection-condition checks, rollback without stray action rows, protected canary variants, and POSIX/Windows/UNC/file path rejection.

TypeScript tests cover observation and action invariants, exact revision transitions, executable-authority restrictions, strict action parsing, stable error mapping, real subprocess commits and replays, retire status, operation-specific tool validation, HMR disposal, and both registered tools. The keyless e2e and snapshot run observe → commit → observe through the real Loader composition, inspect persisted Session Events, and query SQLite after process exit. The real-model e2e uses the same external SQLite assertion when a key is available.

## Alternatives considered

**Expose the earlier Python workflow or a generic subprocess command.** Rejected because executable, path, and routing choices would cross the model boundary and the repository would depend on undeclared external state.

**Implement Study state separately in TypeScript.** Rejected because two persistence authorities would diverge before experiment protocols exist; TypeScript validates transport and projects the Python-owned facts.

**Allocate hypothesis identities inside the kernel.** Rejected because caller-owned identities make retries deterministic and let the kernel reject duplicate or foreign entries without hidden naming behavior.

**Treat a text heuristic as semantic falsifiability validation.** Rejected because bounded text checks cannot establish scientific meaning. The API names the field as a rejection condition and documents structural validation only.

**Ship the writable tool in a product preset immediately.** Rejected because a revision fence does not establish which Harness Session or Goal controls a Study. The development example proves the capability while Controller Lease remains deferred.

**Jump directly to experiment execution.** Rejected because jobs, budget reservation, candidates, recovery, and protected evaluation require separate durable protocols. The ledger proves one atomic strategic write first.

## Consequences

The Prompt Optimizer can durably record one model-selected research mutation while deterministic code retains revision, lifecycle, reference, data-exposure, and audit authority. Replays are exact, conflicting retries fail closed, retire is distinguishable from inconclusive evidence, and every successful action returns control to the model through a new observation.

The slice deliberately gives up product availability and experiment progress. Candidate generation, hard-budget writes, Controller Lease, Harness Session/Goal ownership, jobs, recovery, gates, certificates, and promotion remain absent. A future writable preset must add controller ownership rather than reusing this development composition unchanged.
