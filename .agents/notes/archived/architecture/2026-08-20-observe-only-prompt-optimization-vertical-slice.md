# Agent Note: Observe-only Prompt Optimization vertical slice

Status: implemented
Archived: 2026-08-21

English | [中文](2026-08-20-observe-only-prompt-optimization-vertical-slice.zh.md)

## Problem

The autonomous Prompt Optimizer architecture needs a first executable boundary that proves the Harness can give a model durable study awareness without giving it experiment, data, budget, or promotion authority. A Service or tool unit test alone would not prove the real Loader, agent loop, subprocess, Python, SQLite, tool logging, and persistence path, while calling the earlier prompt-optimization repository would violate this project's standalone ownership decision.

## Decision

The first capability is a read-only three-package seam. `@deepseek-ai/dsh-prompt-optimization` owns the abstract `ctx.promptOptimization` Service Definition and blind `Observation` vocabulary. `@deepseek-ai/dsh-prompt-optimization-local` is a Service Provider that invokes the repository-owned `prompt_optimizer_kernel` through `ctx.subprocess`, strictly validates its versioned JSON response, and publishes only validated observations. `@deepseek-ai/dsh-tool-prompt-optimization` is the Consumer that registers one fixed Observe-only prompt section and exactly one model tool, `prompt_optimization_observe`.

The Python package owns a schema-versioned SQLite Study Store. Trusted deployment bootstrap persists objectives, prompt hashes, aggregate metrics, aggregate failure clusters, sanitized hypotheses, hard-budget counters, suggest-only actions, opaque artifact references, and protected samples. Ordinary observation never queries the protected-sample table and runs a recursive public-value leak check before returning. Revision fences fail closed, and model-visible failures do not carry local process diagnostics or paths.

The dedicated preset grants only the observation capability; it does not add shell, filesystem, Web, workflow, subagent, or mutation tools. The keyless example boots the real Loader and agent loop with a scripted model, performs the actual Tool -> Service -> subprocess -> Python/SQLite round trip, logs the call and result as Session Events, persists JSONL evidence, and then recommends one bounded falsifiable experiment while explicitly denying that any mutation, budget spend, protected-data access, or promotion occurred.

An independence gate recursively scans the capability, Python, example, and preset roots, rejects source symlinks and references to the earlier repository, and is part of `hygiene`. Package-manager links under `node_modules` and generated `lib` output are outside that source-ownership check.

## Alternatives considered

**Expose the existing Python workflow as a generic subprocess tool.** Rejected because executable, path, and action selection would cross the model boundary and recreate workflow-shaped authority without a typed capability seam.

**Implement observation entirely in TypeScript.** Rejected for this slice because the deterministic optimization kernel and its later experiment protocols are Python-owned; a second state implementation would split metric and persistence authority before writes even exist.

**Add mutation tools immediately.** Rejected because the observation contract, protected-data boundary, session evidence, and independent repository gate need executable proof before autonomous writes can be evaluated safely.

**Return raw examples so the model can diagnose failures.** Rejected because ordinary model context is not the protected evaluation boundary. Aggregate clusters, sanitized hypotheses, and opaque evidence references are the maximum authority of this phase.

## Testing

Python standard-library tests cover idempotent bootstrap, revision and identity errors, incompatible seeds, budget bounds, protocol envelopes, and the protected canary. TypeScript tests cover observation invariants, real local-provider integration, stale revisions, the strict tool projection, prompt/schema composition, and plugin disposal. The keyless Loader e2e test snapshots event types, the exact tool call, blind-result facts, final recommendation, and persisted tool evidence; both streamed and persisted records reject the protected canary. The standalone gate and Cordis config gate run independently.

## Consequences

The Harness now provides genuine autonomous awareness rather than a fixed workflow step: the model chooses how to interpret aggregate evidence and which bounded experiment to recommend next, while every fact and permission it sees comes from deterministic code. The same Service Definition can gain later bounded-write methods without exposing storage or executable paths to the model.

The slice intentionally stops before autonomous action. It has no hypothesis mutation, experiment execution, Job recovery, controller lease, promotion gate, or completion certificate. Observe-only success is therefore a prerequisite for, not evidence of, Shadow or Bounded-control safety.
