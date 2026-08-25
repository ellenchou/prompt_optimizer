# Prompt Optimization observation, Controller Lease, Hypothesis Ledger, Candidates, and Evaluations

English | [中文](prompt-optimization.zh.md)

The Prompt Optimization capability gives a Harness agent a revision-fenced blind Study view plus Controller-authorized atomic Hypothesis, Candidate, Screen, and Selection Evaluation actions. The Service Definition is [`@deepseek-ai/dsh-prompt-optimization`](../../packages/prompt-optimization/prompt-optimization/README.md), the local Service Provider is [`@deepseek-ai/dsh-prompt-optimization-local`](../../packages/prompt-optimization/prompt-optimization-local/README.md), the model-facing Consumer is [`@deepseek-ai/dsh-tool-prompt-optimization`](../../packages/prompt-optimization/tool-prompt-optimization/README.md), and the human control Consumer is [`@deepseek-ai/dsh-command-prompt-optimization`](../../packages/prompt-optimization/command-prompt-optimization/README.md).

## Observation and action types

`ObserveRequest` identifies a Study and may carry an exact positive revision. Every Service operation also receives the exact live Harness `Agent`; the Provider derives its Session and current Goal rather than accepting either identity in a Tool or command request. A revision mismatch fails instead of returning a different state.

`Observation` schema version 5 contains the objective, current checkpoint Prompt Artifact identity, aggregate metrics, failure clusters, sanitized hypotheses, materialized Candidate frontier, durable Evaluation Runs, hard-budget `used`, `reserved`, and `remaining` counters, caller-relative Controller status, dynamically derived `execute` or `suggest_only` action authority, opaque Artifact references, and explicit false protection flags. Evaluation summaries contain only Run and Candidate identity, scope, profile, trusted Selection manifest hash when applicable, state, attempt, aggregate metrics or stable failure reason, evidence reference, and every budget settlement. Observations exclude Candidate Prompt content, trusted Selection inputs, expected outputs, per-call model outputs, protected metrics, worker diagnostics, executable choices, and filesystem paths.

`ControllerLeaseRequest` is a closed human-authorized `acquire`/`transfer`/`release` mutation with a Study revision fence and retry-stable idempotency key. `ControllerLeaseAction` returns the affected Lease identity and generation, bound Session and Goal, resulting status, and exact revision transition. The command Consumer observes the latest revision and submits one CAS attempt; it does not retry concurrent changes implicitly.

`HypothesisRequest` is a closed `propose`/`revise`/`retire` union. Every operation requires `studyId`, `expectedRevision`, `idempotencyKey`, a caller-owned `hypothesisId`, `evidenceRefs`, and `rationale`; propose and revise additionally require `statement`, `falsificationCondition`, and `targetClusterIds`. `HypothesisAction` returns a stable action identity, the authorizing Controller Lease, resulting hypothesis status, and exact revision transition.

`ExperimentRequest` is a closed `materialize_candidate`/`screen_candidate`/`evaluate_candidate` union. Materialization carries one mutable Hypothesis, ordered in-Study parents, bounded Prompt content, evidence, rationale, revision fence, and idempotency key; `CandidateAction` returns stable Candidate and Artifact identity, lineage, one committed `candidates` unit, and the revision transition. Screening names one materialized Candidate and `static-v1`. Selection names one successfully screened Candidate and `selection-v1`. `EvaluationAction` returns the durable Run, scope, profile, attempt, all reserved resources, process-local Harness Job identity, and frozen checkpoint, manifest, and evaluator identities for Selection.

`EvaluationRecoveryRequest` identifies one durable non-terminal Run whose recorded process-local Job is absent. Recovery preserves the Run and reservation while incrementing the attempt. `EvaluationSettlement` records aggregate completion evidence and commits the reservation, or records a stable cancellation/failure reason and releases it, before the Harness Job becomes terminal.

## Ownership and durability

The Python/SQLite Kernel owns persisted Study facts, Controller Lease generations, canonical action records, Candidate lineage, Evaluation Runs and attempts, hard-budget counters and reservations, protected-sample storage, dynamic action authority, and output redaction. Each Study has at most one active Lease. Hypothesis, Candidate, Screen, Selection, and recovery execution require that the exact calling Session and active Goal own that Lease. A fork therefore observes `held_by_other` until a human explicitly transfers control, while a rebuilt runtime with the same durable Session and Goal identities remains `owned`.

Candidate materialization uses a two-transaction recovery protocol around Artifact I/O. The first `BEGIN IMMEDIATE` validates revision, ownership, Hypothesis state, parent lineage, evidence scope, duplicate Prompt content, and remaining Candidate budget, then writes one `prepared` action containing Prompt hash and byte size but not Prompt text. The private Artifact Store atomically writes exact UTF-8 bytes by SHA-256. The second transaction verifies the prepared action and Artifact, then commits Candidate metadata, ordered parents, Study Artifact scope, one budget unit, and revision. A matching idempotent retry resumes or replays the action; unrelated Study mutations fail with `ACTION_IN_PROGRESS` while it remains prepared.

Screen preparation atomically creates the durable Evaluation Run, attempt, action record, and one-unit episode reservation before a Harness Job starts. Selection preparation additionally requires a completed Screen, freezes checkpoint/Candidate Prompt references, trusted manifest identity, evaluator route and output-token cap, requires target and guard samples, and reserves `episodes`, `model_calls`, and `selection_samples` together. The TypeScript Provider binds the process-local Job before execution, records one `prompt-optimization/evaluation-job` Session Event, obtains shared Selection work under a dedicated 2 MiB response cap, and validates frozen identities plus deterministic call coordinates before dispatch. Each Selection model request first appends `prompt-optimization/evaluation-llm-request` with Artifact references, template identity, evaluator settings, and Prompt hashes but no raw sample or output. Evaluator output must be text-only and at most 131072 UTF-8 bytes; each accepted output is privately persisted and atomically commits its model-call and sample-arm budget units. Kernel settlement recomputes canonical Screen or Selection evidence from owned inputs. Success commits the remaining reservations; cancellation, timeout, or worker failure preserves completed-call usage and releases only unused units, while Job admission or binding failure releases every reservation. Provider disposal does not cancel an already published Job.

The durable Evaluation Run is authoritative; `ctx.jobs` owns only the process-local attempt handle, cancellation, completion notice, and output collection. Recovery is explicit after a restart or lost Job and cannot run while the Session-recorded Job remains active; a terminal recovery-required Job does not block a replacement attempt in the same process. Session Events retain Controller changes, Run-to-Job correlation, and private-data-safe model-request reconstruction; SQLite records experiment facts, and the Artifact Store records Prompt payloads, manifests, and aggregate evidence without duplicating each store's authority.

The model Consumer owns prompt guidance, Tool schemas, snake_case projection, and the observation, hypothesis, experiment, and recovery tools. It cannot mutate Controller ownership. The human command Consumer owns `/prompt-optimizer status`, `attach`, `transfer`, and `release`; command arguments cannot provide Session, Goal, Lease, or generation values. No product preset grants write authority because protected evaluation, promotion, and completion certificates remain absent.

## Web presentation

[`@deepseek-ai/dsh-client-ui-prompt-optimization`](../../packages/client/ui-prompt-optimization/README.md) is a replay-only presentation Consumer loaded by the Web bundle. It replaces generic rows for Prompt Optimization observation, hypothesis, experiment, and recovery tools with expandable summaries and projects durable `/prompt-optimizer` command inputs into the existing conversation flow. Observation rows show checkpoint and Candidate identity, durable Screen and Selection status, aggregate evidence, and budget reservations; Screen, Selection, and recovery rows correlate the durable Run with its process-local Harness Job. The plugin reads Session-reconstructed Tool and `command/run` events; it does not call the Service, read SQLite or Artifact files, expose trusted Selection inputs, per-call outputs, protected data, or worker diagnostics, or mutate Study state.

The [development Web example](../../examples/prompt-optimizer/README.md#web-demo) supplies `Prompt 自优化（实验）` through the existing Agent Preset selector. The preset can be selected only while a Session is blank and becomes read-only after the Session starts. The ordinary product preset roster does not advertise this experimental composition. The current UI has no Study dashboard, Candidate comparison, direct Job control, Gate decisions, promotion controls, or browser mutations.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxpromptoptimization--promptoptimizationservice-abstract-seam"></a>

### `ctx.promptOptimization` — `PromptOptimizationService` (abstract seam)

Abstract blind-observation service; implementations own persistence and protocol mechanics.

```ts cordis-catalog
/**
 * Read a revision-fenced observation containing only aggregate, model-safe facts.
 * @param agent - exact live Agent supplying caller-relative Session and Goal identity.
 * @param request - study identity, optional revision fence, and cancellation.
 * @returns the complete blind observation.
 */
abstract observe(agent: Agent, request: ObserveRequest): Promise<Observation>

/**
 * Commit one human-authorized Controller Lease mutation for an exact live Agent and current Goal.
 * @param agent - exact live Agent supplying Session and Goal identity.
 * @param request - Study revision fence, operation, idempotency key, and cancellation.
 * @returns the committed Controller Lease action.
 */
abstract commitControllerLease(agent: Agent, request: ControllerLeaseRequest): Promise<ControllerLeaseAction>

/**
 * Commit one atomic hypothesis operation under a revision fence, idempotency key, and Controller Lease.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - study identity, revision fence, operation, and cancellation.
 * @returns the committed hypothesis action.
 */
abstract commitHypothesis(agent: Agent, request: HypothesisRequest): Promise<HypothesisAction>

/**
 * Commit one bounded Candidate materialization or start one asynchronous Screen or Selection Evaluation.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - closed experiment operation with its revision, identity, and evidence fields.
 * @returns a committed Candidate action or a durable Evaluation Run bound to a Harness Job.
 */
abstract commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction>

/**
 * Start a new Harness Job attempt for one durable non-terminal Evaluation Run.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - revision-fenced, idempotent recovery request.
 * @returns the durable run and newly bound process-local Job attempt.
 */
abstract recoverEvaluation(agent: Agent, request: EvaluationRecoveryRequest): Promise<EvaluationAction>
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:181`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimization-events"></a>

### `prompt-optimization/*` events

<a id="prompt-optimizationcandidate-committed--emit"></a>

#### `prompt-optimization/candidate-committed` — emit

Announce one Candidate after its Prompt Artifact, budget charge, and Study revision commit. Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.

```ts cordis-catalog
/**
 * Announce one Candidate after its Prompt Artifact, budget charge, and Study revision commit.
 * Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.
 * @param action - validated Candidate action returned to the caller.
 * @mode emit
 */
'prompt-optimization/candidate-committed'(action: CandidateAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:146`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationcontroller-lease-committed--emit"></a>

#### `prompt-optimization/controller-lease-committed` — emit

Announce a Controller Lease mutation after the Kernel commit and matching unique Session Event have both been published. Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.

```ts cordis-catalog
/**
 * Announce a Controller Lease mutation after the Kernel commit and matching
 * unique Session Event have both been published. Delivery is at least once
 * across provider restarts; consumers deduplicate by `actionId`.
 * @param payload.agent - exact live Agent whose Session owns the event.
 * @param payload.action - validated Controller Lease action.
 * @mode emit
 */
'prompt-optimization/controller-lease-committed'(payload: { agent: Agent action: ControllerLeaseAction }): void
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:128`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationevaluation-settled--emit"></a>

#### `prompt-optimization/evaluation-settled` — emit

Announce one terminal evaluation settlement after metrics and budget facts commit.

```ts cordis-catalog
/**
 * Announce one terminal evaluation settlement after metrics and budget facts commit.
 * @param settlement - validated terminal evaluation result.
 * @mode emit
 */
'prompt-optimization/evaluation-settled'(settlement: EvaluationSettlement): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:159`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationevaluation-started--emit"></a>

#### `prompt-optimization/evaluation-started` — emit

Announce one durable evaluation attempt after its Harness Job is bound.

```ts cordis-catalog
/**
 * Announce one durable evaluation attempt after its Harness Job is bound.
 * @param payload.agent - exact live Agent that owns the Job.
 * @param payload.action - validated evaluation launch or recovery action.
 * @mode emit
 */
'prompt-optimization/evaluation-started'(payload: { agent: Agent; action: EvaluationAction }): void
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:153`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationhypothesis-committed--emit"></a>

#### `prompt-optimization/hypothesis-committed` — emit

Announce one committed hypothesis action after the provider returns its new revision and complete idempotent commit record. Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.

```ts cordis-catalog
/**
 * Announce one committed hypothesis action after the provider returns its
 * new revision and complete idempotent commit record. Delivery is at least
 * once across provider restarts; consumers deduplicate by `actionId`.
 * @param action - validated hypothesis action returned to the caller.
 * @mode emit
 */
'prompt-optimization/hypothesis-committed'(action: HypothesisAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:139`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationobserved--emit"></a>

#### `prompt-optimization/observed` — emit

Observe one successfully validated blind study snapshot after the provider has accepted its complete RPC response.

```ts cordis-catalog
/**
 * Observe one successfully validated blind study snapshot after the provider
 * has accepted its complete RPC response.
 * @param observation - validated observation returned to the caller.
 * @mode emit
 */
'prompt-optimization/observed'(observation: Observation): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:119`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)
<!-- END GENERATED cordis-surface -->
