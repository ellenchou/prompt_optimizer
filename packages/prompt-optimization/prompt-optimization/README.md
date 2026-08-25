# @deepseek-ai/dsh-prompt-optimization

English | [中文](README.zh.md)

Service Definition for blind Prompt Optimization Study observation, human-controlled Controller Lease mutations, atomic Hypothesis and Candidate writes, and asynchronous Screen plus Selection Evaluation. `PromptOptimizationService` exposes `observe(agent, request)`, `commitControllerLease(agent, request)`, `commitHypothesis(agent, request)`, `commitExperiment(agent, request)`, and `recoverEvaluation(agent, request)`; every method requires the exact live Harness Agent so a Provider derives Session and current Goal identity instead of accepting those fields from a model or command argument.

`ControllerLeaseRequest` is a revision-fenced `acquire`, `transfer`, or `release` mutation with a retry-stable idempotency key. `ControllerLeaseAction` records the Lease identity and generation, bound Session and Goal, resulting status, and exact Study revision transition. The Local Provider records each accepted action once as `prompt-optimization/controller-change` in the bound Session before emitting `prompt-optimization/controller-lease-committed`.

`HypothesisRequest` is a discriminated union over `propose`, `revise`, and `retire`. Every operation requires the Study revision, a retry-stable idempotency key, a caller-owned `HypothesisId`, in-Study evidence references, and a non-sensitive rationale. `propose` and `revise` also require a statement, rejection condition, and target cluster identities; `retire` accepts none of those replacement fields. A successful `HypothesisAction` records the authorizing Controller Lease and exact revision transition.

`ExperimentRequest` permits `materialize_candidate`, `screen_candidate`, and `evaluate_candidate`. Materialization identifies one mutable Hypothesis, ordered in-Study parent Candidates, bounded Candidate Prompt content, evidence references, rationale, revision fence, and idempotency key. Its `CandidateAction` returns the Kernel-generated Candidate identity, lineage, immutable Prompt Artifact identity, one committed `candidates` budget unit, the authorizing Lease, and the exact revision transition. A Screen request names one materialized Candidate and `static-v1`; a Selection request names one successfully screened Candidate and `selection-v1`. `EvaluationAction` returns the durable Run, scope, profile, attempt, all reserved hard resources, process-local Harness Job identity, and frozen checkpoint, manifest, and evaluator identities for Selection.

`EvaluationRecoveryRequest` starts another Harness Job attempt only for a durable non-terminal run whose recorded process-local Job is absent. Recovery retains the Evaluation Run and original budget reservations, increments the attempt, and does not repeat the experiment or reserve another unit. `EvaluationSettlement` records completed, killed, or failed terminal facts before the Harness Job settles; completion commits the reservation and aggregate evidence, while cancellation or failure preserves already committed per-call usage and releases only the unconsumed remainder.

`Observation` schema version 5 contains the objective, current checkpoint Prompt Artifact identity, aggregate metrics, failure clusters, sanitized hypotheses, Candidate frontier, durable Evaluation summaries, hard-budget `used` and `reserved` counters, caller-relative Controller status, dynamically derived action authority, opaque Artifact references, and explicit negative protection flags. Evaluation summaries expose only Run and Candidate identity, scope, profile, trusted Selection manifest hash when applicable, status, attempt, aggregate metrics or stable failure reason, evidence reference, and all budget states. They exclude Candidate Prompt content, raw Selection or protected samples, per-call outputs, evaluation prompts, worker diagnostics, and filesystem locations.

The invariant companion checks revisions, Lease generations, budget arithmetic and reservation totals, blind protection flags, operation/status consistency, Candidate lineage and Prompt identity, Evaluation/Candidate relationships, terminal settlement fields, ownership-dependent execution authority, and the unique matching Session Events required by Controller and Evaluation Job capability events.

## Model Experience

### Blind observation and mutation service

#### What the model sees

Nothing directly. A Consumer such as [`dsh-tool-prompt-optimization`](../tool-prompt-optimization/README.md) decides how validated observations and actions enter model context.

#### Token effect

No direct token cost. A Consumer owns the schema and result tokens for its projection.

#### KV Cache effect

No direct invalidation. A Consumer owns any request-prefix or append-only history change.

## Known Limitations and Deferred Work

- **Evaluation stops before protected data** — `static-v1` checks Prompt structure and `selection-v1` compares checkpoint and Candidate on trusted non-protected samples; neither authorizes promotion.
- **Protected evaluation remains absent** — no Gate, promotion, finalist selection, or completion certificate exists.
- **Recovery is explicit** — the caller may recover only after the process-local Harness Job is absent; the current slice does not automatically scan and restart lost runs.
- **Controller ownership is single-writer and human-operated** — no automatic handoff, expiration, or multi-controller mode exists.
- **Natural-language quality receives structural validation only** — deterministic code checks bounded non-trivial text and references but does not judge hypotheses or Candidate Prompts semantically.
- **Observation schema version 5 and action schema version 1 have no compatibility layer** — this pre-release interface evolves by coordinated replacement.
