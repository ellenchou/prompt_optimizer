# @deepseek-ai/dsh-prompt-optimization

English | [中文](README.zh.md)

Service Definition for blind Prompt Optimization study observation and atomic Hypothesis Ledger writes. The abstract `PromptOptimizationService` is published as `ctx.promptOptimization`; a Service Provider implements `observe({ studyId, expectedRevision?, signal? })` and `commitHypothesis(request)`.

`HypothesisRequest` is a discriminated union over `propose`, `revise`, and `retire`. Every operation requires the Study revision, a retry-stable idempotency key, a caller-owned `HypothesisId`, in-study evidence references, and a non-sensitive rationale. `propose` and `revise` also require a statement, rejection condition, and target cluster identities; `retire` accepts none of those replacement fields. A successful `HypothesisAction` records a stable `HypothesisActionId` and an exact `previousRevision` to `newRevision` transition.

`Observation` contains the objective, prompt hash, aggregate metrics, aggregate failure clusters, sanitized hypotheses, hard-budget counters, dynamically derived action authority, opaque artifact references, and explicit negative protection flags. It contains no experiment executor, raw sample, per-example output, protected metric, or filesystem location.

Every validated observation emits `prompt-optimization/observed`, and every validated commit result emits `prompt-optimization/hypothesis-committed`. The invariant companion checks positive safe revisions, exact budget arithmetic, blind protection flags, the one-revision action transition, operation/status consistency, non-empty action identities, and that only hypothesis writes may carry `execute` authority.

## Model Experience

### Blind observation and hypothesis service

#### What the model sees

Nothing directly. A Consumer such as [`dsh-tool-prompt-optimization`](../tool-prompt-optimization/README.md) decides how validated observations and actions enter model context.

#### Token effect

No direct token cost. A Consumer owns the schema and result tokens for its projection.

#### KV Cache effect

No direct invalidation. A Consumer owns any request-prefix or append-only history change.

## Known Limitations and Deferred Work

- **The ledger does not execute research** — experiment execution, candidate generation, budget reservation, recovery, promotion gates, and completion certificates remain absent.
- **Write authority is not bound to a controller** — Controller Lease and Harness Session/Goal ownership must exist before this capability can ship in a writable product preset.
- **Rejection conditions receive structural validation only** — deterministic code checks bounded non-trivial text and references but does not prove that natural-language claims are semantically falsifiable.
- **The observation and action schemas are version 1 only** — later evolution needs an explicit compatibility policy.
