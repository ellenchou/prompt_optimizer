# Prompt Optimization observation, ownership, evaluation, and promotion

English | [中文](prompt-optimization.zh.md)

The Prompt Optimization capability gives humans a preview-fenced Workspace dataset import and gives a Harness agent a revision-fenced blind Study view plus Controller-authorized atomic Hypothesis, CandidatePool, Candidate, Screen, Selection, independent dev, continuation-directive, protected Gate, and recovery actions. The Service Definition is [`@deepseek-ai/dsh-prompt-optimization`](../../packages/prompt-optimization/prompt-optimization/README.md), evaluator selection is owned by [`@deepseek-ai/dsh-prompt-optimization-evaluator`](../../packages/prompt-optimization/prompt-optimization-evaluator/README.md), online execution is provided by [`@deepseek-ai/dsh-prompt-optimization-evaluator-online`](../../packages/prompt-optimization/prompt-optimization-evaluator-online/README.md), authoritative batch execution is provided by [`@deepseek-ai/dsh-prompt-optimization-evaluator-glm-oss`](../../packages/prompt-optimization/prompt-optimization-evaluator-glm-oss/README.md), the local Kernel Provider is [`@deepseek-ai/dsh-prompt-optimization-local`](../../packages/prompt-optimization/prompt-optimization-local/README.md), the model-facing Consumer is [`@deepseek-ai/dsh-tool-prompt-optimization`](../../packages/prompt-optimization/tool-prompt-optimization/README.md), the Web import and presentation Consumer is [`@deepseek-ai/dsh-client-ui-prompt-optimization`](../../packages/client/ui-prompt-optimization/README.md), the human Gate policy is [`@deepseek-ai/dsh-prompt-optimization-gate-policy`](../../packages/prompt-optimization/prompt-optimization-gate-policy/README.md), the Goal completion policy is [`@deepseek-ai/dsh-prompt-optimization-policy`](../../packages/prompt-optimization/prompt-optimization-policy/README.md), the Goal Round admission policy is [`@deepseek-ai/dsh-prompt-optimization-autonomy-policy`](../../packages/prompt-optimization/prompt-optimization-autonomy-policy/README.md), and the Controller command Consumer is [`@deepseek-ai/dsh-command-prompt-optimization`](../../packages/prompt-optimization/command-prompt-optimization/README.md).

## Observation and action types

`DatasetSourceListRequest` identifies the owning Workspace and an optional relative-path query. `DatasetSourceList` returns bounded `.jsonl` candidates as relative paths, byte sizes, and short-lived opaque handles bound to the exact Session and Workspace. `DatasetImportPreviewRequest` assigns one handle to each of `opt_train`, `opt_val`, `dev`, and `protected`; its redacted result contains split counts, content hashes, parse issues, cross-split overlap summaries, minimum budgets, expiration, and a full source fingerprint used only for commit. `DatasetImportCommitRequest` submits that fingerprint plus a retry-stable idempotency key. `DatasetImportAction` contains Study, revision, Workspace, split counts, and action identity but no handles, paths, samples, expected outputs, or protected content.

`ObserveRequest` identifies a Study and may carry an exact positive revision. Every Service operation also receives the exact live Harness `Agent`; the Provider derives its Session and current Goal rather than accepting either identity in a Tool or command request. A revision mismatch fails instead of returning a different state.

`Observation` schema version 12 contains the objective, current checkpoint Prompt Artifact identity, aggregate metrics, failure clusters, sanitized hypotheses, CandidatePool Episodes and rankings, Candidate frontier, durable Evaluation Runs, opt_val-only Causal Ledger entries, independent-dev finalist decisions, continuation directives, optional promotion and public Completion Certificate identity, hard-budget counters, caller-relative Controller status, dynamically derived action authority, opaque public Artifact references, and explicit false protection flags. Screen, Selection, and dev summaries expose only decision-grade aggregate metrics and evidence references; full aggregate payloads remain in evidence Artifacts. Protected summaries contain only lifecycle, pass or veto reason, repeat count, decision hash, promotion state, and budget settlement. Observations exclude Candidate Prompt content, trusted evaluation samples and expected outputs, per-call model outputs, protected metrics and evidence, worker diagnostics, executable choices, and filesystem paths.

`ControllerLeaseRequest` is a closed human-authorized `acquire`/`transfer`/`release` mutation with a Study revision fence and retry-stable idempotency key. `ControllerLeaseAction` returns the affected Lease identity and generation, bound Session and Goal, resulting status, and exact revision transition. The command Consumer observes the latest revision and submits one CAS attempt; it does not retry concurrent changes implicitly.

`HypothesisRequest` is a closed `propose`/`revise`/`retire` union. Every operation requires `studyId`, `expectedRevision`, `idempotencyKey`, a caller-owned `hypothesisId`, `evidenceRefs`, and `rationale`; propose and revise additionally require `statement`, `falsificationCondition`, and `targetClusterIds`. `HypothesisAction` returns a stable action identity, the authorizing Controller Lease, resulting hypothesis status, and exact revision transition.

`ExperimentRequest` is a closed `open_episode`/`materialize_candidate`/`screen_candidate`/`select_candidates`/`evaluate_candidate`/`select_finalist`/`evaluate_finalist` union. An Episode binds one mutable Hypothesis to a candidate limit. Materialization carries its Episode, ordered in-Study parents, bounded Prompt content, evidence, rationale, revision fence, and idempotency key; `CandidateAction` returns stable Candidate and Artifact identity, Episode ordinal, lineage, one committed `candidates` unit, and the revision transition. Screening names one materialized Candidate and `opt-train-screen-v1`, and it may request advisory or authoritative evidence; omission requests authoritative evidence. Advisory Screen settlement records aggregate evidence without changing Candidate lifecycle or satisfying Top-K prerequisites. `static-v1` remains an internal deterministic test profile. `select_candidates` closes the Episode when fewer than two Candidates survive authoritative Screen, otherwise commits deterministic Top-K and changes the survivors to `shortlisted`. Selection accepts only a shortlisted Candidate in an Episode whose status is `selection` and runs three to five paired authoritative `selection-v1` repeats on opt_val. `select_finalist` chooses the unique deterministic Pareto finalist after every shortlisted Candidate settles. `evaluate_finalist` runs three to five paired authoritative `dev-v1` repeats; only an eligible dev decision changes that finalist to `gate_ready`. `EvaluationAction` returns the durable Run, scope, profile, attempt, all reserved resources, process-local Harness Job identity, and frozen non-secret evaluator backend id, evidence grade, execution mode, and execution identity.

`ContinuationDirectiveRequest` records exactly one `continue`, `reframe_hypothesis`, `switch_domain`, or `mark_exhausted` decision for a settled unsuccessful Episode. It cites the Episode's aggregate CandidatePool, causal, or finalist evidence. Non-terminal directives record the recommended next action without executing it. Unfinished work for the same source Hypothesis blocks the directive; after an unsuccessful Episode settles, the missing directive blocks reopening, revising, or retiring that source Hypothesis. Work for another Hypothesis remains independent. `mark_exhausted` additionally requires every other Episode to be terminal and the Kernel to prove that the minimum complete two-Candidate funnel cannot fit `hard_limit - used - reserved`; success atomically creates the exhausted Study revision and exhaustion Completion Certificate.

`GateRequest` is a separate revision-fenced request for the sole `gate_ready` Candidate. It accepts no protected manifest, sample, expected output, threshold, evaluator, or promotion override. The Gate policy resolves human approval before the Tool body executes. `protected-v1` returns one Harness Job after approval; its terminal settlement exposes only pass or veto, stable reason code, repeat count, decision hash, promotion flag, resource settlement, and revision. A pass atomically creates `PromotionSummary` plus a deterministic Completion Certificate and completes the Study; a veto returns the Study to exploration. Certificate validation binds the promotion's passing Gate, so retained historical veto decisions do not invalidate a later successful promotion.

`EvaluationRecoveryRequest` identifies one durable non-terminal Run whose recorded process-local Job is absent. Recovery preserves the Run, frozen evaluator identity, private completed calls, and reservation while incrementing the attempt. `EvaluationSettlement` records public completion evidence for Screen, Selection, or dev, a redacted Gate decision for protected execution, or a stable cancellation/failure reason before the Harness Job becomes terminal.

## Ownership and durability

The Python/SQLite Kernel owns persisted Study facts, Controller Lease generations, canonical action records, Candidate lineage, Evaluation Runs and attempts, hard-budget counters and reservations, Selection and protected datasets, Gate decisions, promotions, dynamic action authority, and output redaction. Workspace import accepts only regular `.jsonl` files under the canonical Workspace root, rejects symbolic links and Windows reparse points, rechecks file identity around reads, validates `text` plus `gold_seg`, rejects duplicate inputs within and across splits, and freezes both source bytes and the trusted Study template before commit. Commit copies the four manifests into the private content-addressed Artifact Store, records private source provenance, and creates revision 1 atomically; later Workspace file changes cannot alter the Study. Trusted bootstrap applies the same cross-split input rule and reports only split names, sample identity, and an input hash. Each Study has at most one active Lease. Hypothesis, Candidate, Screen, Selection, Gate, and recovery execution require that the exact calling Session and active Goal own that Lease. A fork therefore observes `held_by_other` until a human explicitly transfers control, while a rebuilt runtime with the same durable Session and Goal identities remains `owned`.

Candidate materialization uses a two-transaction recovery protocol around Artifact I/O. The first `BEGIN IMMEDIATE` validates revision, ownership, Hypothesis state, parent lineage, evidence scope, duplicate Prompt content, and remaining Candidate budget, then writes one `prepared` action containing Prompt hash and byte size but not Prompt text. The private Artifact Store atomically writes exact UTF-8 bytes by SHA-256. The second transaction verifies the prepared action and Artifact, then commits Candidate metadata, ordered parents, Study Artifact scope, one budget unit, and revision. A matching idempotent retry resumes or replays the action; unrelated Study mutations fail with `ACTION_IN_PROGRESS` while it remains prepared.

The evaluator registry selects a backend by deployment-owned evidence grade before Kernel preparation. Each backend declares a stable id, evidence grade, execution mode, cancellation and recovery support, and a bounded non-secret execution identity. Explicit configuration must identify a registered, available backend with the matching grade; otherwise exactly one available backend of that grade must exist. The Kernel persists the selected backend metadata, and recovery executes that exact backend rather than rerunning deployment selection. The model can request advisory or authoritative Screen evidence but cannot name a backend or modify its execution identity. Selection, dev, and protected evaluation always require authoritative evidence.

The GLM OSS backend maps every missing logical call to sample-granular Chat Completions records and shards them by request count and exact UTF-8 bytes. Its private SQLite ledger stores deterministic request hashes, immutable OSS keys, submission intent, remote batch ids, polling state, and parsed sample results. Completed shards are reused; submitted shards resume by batch id; retryable upload, download, propagation, throttling, and query failures leave work recoverable. A `submitting` row without a batch id is never replayed automatically because the server may already have accepted the request. Result URLs must remain under the configured bucket, region, and submitted prefix.

Screen preparation atomically creates the durable Evaluation Run, attempt, action record, and resource reservations before a Harness Job starts. `opt-train-screen-v1` freezes a trusted Screen manifest and reserves `episodes`, paired `model_calls`, and `screening_samples`; settlement computes Boundary F1, exact match, hard validity, combined score, regression counts, and deterministic Screen utility. Advisory settlement preserves those aggregates but leaves the Candidate materialized. After every Candidate reaches an authoritative `screen_passed` or `screen_rejected` state, `select_candidates` either commits deterministic Top-K or atomically closes the Episode with an empty shortlist and stable rejection reasons.

Selection preparation requires `episode.status = selection` and `candidate.status = shortlisted`, freezes checkpoint/Candidate Prompt references, the trusted opt_val manifest, and the authoritative evaluator identity, requires target and guard samples, and reserves `episodes`, `model_calls`, and `selection_samples` together. Backend-specific identity may include an online provider, model, output-token cap, temperature, and reasoning effort or a batch execution plan, but never credentials. The same frozen request settings survive recovery and appear in private-data-safe Session reconstruction events. Settlement changes only `shortlisted` to `evaluated`, computes mean, sample standard deviation, SEM, and confidence bounds from three to five paired repeats, and writes the opt_val-only Causal Ledger. `select_finalist` applies deterministic multi-objective Pareto ranking. The chosen `finalist` must complete the independent `dev-v1` Evaluation with three to five authoritative paired repeats; adaptive-band and hysteresis policy records an eligible or rejected finalist decision, and only an eligible decision changes the Candidate to `gate_ready`.

Protected Gate preparation runs only after approval and atomically verifies the sole finalist, freezes a protected manifest configured for three to five paired repeats and the evaluator route, and reserves `gate_requests`, `protected_runs`, and paired `model_calls`. The TypeScript Provider binds the process-local Job before execution, validates private work and deterministic call coordinates, and records a private-data-safe request event before each evaluator dispatch. Each call result is persisted privately. The Kernel recomputes canonical paired metrics, applies the frozen policy, persists private protected evidence, and commits pass/veto plus promotion in one settlement transaction. Protected metrics and evidence do not enter the public settlement, Observation, Job output, or Web projection.

The durable Evaluation Run is authoritative; `ctx.jobs` owns only the process-local attempt handle, cancellation, completion notice, and output collection. Recovery is explicit after a restart or lost Job and cannot run while the Session-recorded Job remains active; a terminal recovery-required Job does not block a replacement attempt in the same process. Screen, Selection, and dev Runs may also retry after a terminal failed or killed attempt: completed calls, frozen evaluator settings, and committed budget units survive, while only units released by the failed attempt are reserved again. Protected failures require a fresh approved Gate, and remote-submission ambiguity is never replayed automatically. Caller cancellation retains the standard Tool Runtime cancellation result instead of being rewritten as a Completion Certificate denial. A protected Job that fails before dispatch consumes the approved Gate request but releases the protected-run and model-call reservations; failure after binding also consumes the protected-run unit and releases only unfinished calls.

The model Consumer owns prompt guidance, Tool schemas, snake_case projection, and the observation, hypothesis, experiment, directive, Gate, and recovery tools. The completion policy independently revalidates the current Session, Goal revision, objective hash, and unique promotion or exhaustion Certificate before allowing `update_goal complete`. It cannot mutate Controller ownership or directly select a terminal outcome. The Prompt Optimization autonomy policy uses the generic Goal Round Driver's `allow`, `defer`, `block`, and external-wake protocol to continue the configured Study from fresh observations, defer while a live Job exists, expose recovery when a recorded Job is absent, and block a rejected Gate for the exact Goal revision. A directive never creates the next Hypothesis, Episode, Candidate, or Evaluation, so every strategic transition returns control to the Agent. The human command Consumer owns `/prompt-optimizer status`, `attach`, `transfer`, and `release`; command arguments cannot provide Session, Goal, Lease, or generation values. The autonomous composition remains development-only because no product preset or Bundle is published.

## Web control and presentation

[`@deepseek-ai/dsh-client-ui-prompt-optimization`](../../packages/client/ui-prompt-optimization/README.md) exposes a human-only dataset import Dock and durable conversation presentation. For a `prompt-optimizer` Session attached to a Workspace, each of four split buttons opens the shared `@` menu over bounded `.jsonl` candidates. The Session-local controller retains opaque handles privately, calls generated Host Remotes for preview and commit, and locks after success. The committed `prompt-optimization/datasets-imported` event reconstructs a row containing only Study, revision, Workspace, split counts, and action identity. The browser never receives absolute paths, source fingerprints, raw records, expected outputs, or protected content.

The same plugin replaces generic rows for Prompt Optimization observation, hypothesis, experiment, directive, Gate, and recovery tools with expandable summaries and projects durable `/prompt-optimizer` command inputs into the existing conversation flow. Observation rows show Episode status, Screen Top-K and Pareto rankings, Candidate identity and ordinal, Screen/Selection/dev lifecycle, opt_val causal outcomes, finalist eligibility and adaptive Gate band, continuation directives, protected pass/veto, promotion identity, public promotion or exhaustion Completion Certificate hashes, exhaustion reason codes and insufficient budget names, and budget settlement. Gate launch rows show only non-sensitive execution metadata; the following Observation row shows the public decision fields. The presentation path reads Session-reconstructed Tool, command, and import events and never reads SQLite or Artifact files.

The [development Web example](../../examples/prompt-optimizer/README.md#web-demo) supplies `Prompt 自优化（实验）` through the existing Agent Preset selector. The preset can be selected only while a Session is blank and becomes read-only after the Session starts. The Prompt Optimization Provider is a Host service shared by browser Remotes and preset-selected Consumers; the preset owns only tools and policies. Gate approval reuses the existing approval UI. The ordinary product preset roster does not advertise this experimental composition. The current UI has no cross-Study dashboard, Candidate comparison workspace, direct Job control, page-level Certificate governance, or browser mutation beyond preview-fenced Study creation.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — this section is byte-identical in both language sides of the page. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxpromptoptimization--promptoptimizationservice-abstract-seam"></a>

### `ctx.promptOptimization` — `PromptOptimizationService` (abstract seam)

Abstract blind-observation service; implementations own persistence and protocol mechanics.

```ts cordis-catalog
/**
 * List bounded JSONL sources in the Workspace that owns this live Session.
 * @param agent - exact live Agent whose Session must belong to the Workspace.
 * @param request - Workspace identity and relative-path search query.
 * @returns opaque source handles without absolute filesystem paths.
 */
abstract listDatasetSources(agent: Agent, request: DatasetSourceListRequest): Promise<DatasetSourceList>

/**
 * Validate four selected dataset sources without creating a Study.
 * @param agent - exact live Agent whose Session owns the source handles.
 * @param request - Study identity, Workspace identity, and four source handles.
 * @returns a redacted short-lived preview used to fence the commit.
 */
abstract previewDatasetImport(agent: Agent, request: DatasetImportPreviewRequest): Promise<DatasetImportPreview>

/**
 * Atomically create one Study from a valid dataset import preview.
 * @param agent - exact live Agent whose Session owns the preview.
 * @param request - preview identity, source fingerprint, and idempotency key.
 * @returns the durable redacted import action.
 */
abstract commitDatasetImport(agent: Agent, request: DatasetImportCommitRequest): Promise<DatasetImportAction>

/**
 * List bounded JSONL sources through the generated browser Remote.
 * @param agent - exact live Agent resolved from the Session wire identity.
 * @param request - Workspace identity and relative-path search query.
 * @param signal - transport cancellation for discovery.
 * @returns opaque Workspace source handles without absolute paths.
 * @internal
 */
@Remote('listDatasetSources') remoteExportListDatasetSources( agent: Agent, request: DatasetSourceListRemoteRequest, signal: AbortSignal, ): Promise<DatasetSourceList>

/**
 * Validate four selected Workspace sources through the generated browser Remote.
 * @param agent - exact live Agent resolved from the Session wire identity.
 * @param request - Study identity, Workspace identity, and source handles.
 * @param signal - transport cancellation for preview work.
 * @returns the redacted short-lived import preview.
 * @internal
 */
@Remote('previewDatasetImport') remoteExportPreviewDatasetImport( agent: Agent, request: DatasetImportPreviewRemoteRequest, signal: AbortSignal, ): Promise<DatasetImportPreview>

/**
 * Commit one preview-fenced Study import through the generated browser Remote.
 * @param agent - exact live Agent resolved from the Session wire identity.
 * @param request - preview identity, source fingerprint, and idempotency key.
 * @param signal - transport cancellation for the commit request.
 * @returns the durable redacted dataset import action.
 * @internal
 */
@Remote('commitDatasetImport') remoteExportCommitDatasetImport( agent: Agent, request: DatasetImportCommitRemoteRequest, signal: AbortSignal, ): Promise<DatasetImportAction>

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
 * Commit one evidence-grounded strategic direction without executing its recommended next action.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - revision-fenced directive over one settled Episode.
 * @returns the committed directive and its next atomic action.
 */
abstract commitDirective( agent: Agent, request: ContinuationDirectiveRequest, ): Promise<ContinuationDirectiveAction>

/**
 * Commit one bounded CandidatePool transition or start one asynchronous Screen, Selection, or dev Evaluation.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - closed experiment operation with its revision, identity, and evidence fields.
 * @returns a committed Episode, Candidate, or ranking action, or a durable Evaluation Run bound to a Harness Job.
 */
abstract commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction>

/**
 * Request one human-approved protected Gate for the sole dev-eligible gate-ready finalist.
 * @param agent - exact live Agent whose Session and Goal own the Lease.
 * @param request - revision-fenced Candidate, evidence, and rationale.
 * @returns a durable protected Evaluation Run bound to a Harness Job.
 */
abstract requestGate(agent: Agent, request: GateRequest): Promise<EvaluationAction>

/**
 * Revalidate the unique promotion or hard-budget exhaustion certificate bound to the current Session, Goal, and objective.
 * @param agent - exact live Agent supplying trusted Session and Goal state.
 * @param request - exact current Goal identity, revision, and cancellation.
 * @returns the revalidated model-safe completion certificate.
 */
abstract authorizeGoalCompletion( agent: Agent, request: GoalCompletionAuthorizationRequest, ): Promise<CompletionCertificate>

/**
 * Start a new Harness Job attempt for one lost or safely retryable Evaluation Run.
 * @param agent - exact live Agent whose Session and Goal must own the Lease.
 * @param request - revision-fenced, idempotent recovery request.
 * @returns the durable run and newly bound process-local Job attempt.
 */
abstract recoverEvaluation(agent: Agent, request: EvaluationRecoveryRequest): Promise<EvaluationAction>
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:291`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="ctxpromptoptimizationevaluators--promptoptimizationevaluatorregistry"></a>

### `ctx.promptOptimizationEvaluators` — `PromptOptimizationEvaluatorRegistry`

Host-plane evaluator registry shared by every Prompt Optimization Session.

```ts cordis-catalog
/**
 * Register one evaluator backend for the calling plugin's lifetime.
 * @param provider - backend descriptor and implementation.
 * @returns an idempotent disposer that removes this exact registration.
 */
register(provider: PromptOptimizationEvaluatorBackend): () => void

/**
 * Select one backend by evidence authority and freeze its non-secret execution identity.
 * @param grade - advisory or authoritative evidence required by the caller.
 * @param agent - exact live Agent whose route may participate in provider preparation.
 * @param request - Evaluation profile and caller-owned cancellation.
 * @returns the immutable backend identity persisted with the Evaluation Run.
 */
async prepare( grade: EvaluatorEvidenceGrade, agent: Agent, request: EvaluatorPrepareRequest, ): Promise<PreparedEvaluator>

/**
 * Execute private paired work through the exact backend frozen by the Kernel.
 * @param request - complete private work and frozen backend identity.
 * @returns exactly one non-empty output for every requested call.
 */
async execute(request: EvaluatorExecutionRequest): Promise<EvaluatorExecutionResult>
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization-evaluator/src/index.ts:52`](../../packages/prompt-optimization/prompt-optimization-evaluator/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:249`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationcandidate-pool-committed--emit"></a>

#### `prompt-optimization/candidate-pool-committed` — emit

Announce one deterministic CandidatePool shortlist or Pareto finalist action.

```ts cordis-catalog
/**
 * Announce one deterministic CandidatePool shortlist or Pareto finalist action.
 * @param action - validated CandidatePool action returned to the caller.
 * @mode emit
 */
'prompt-optimization/candidate-pool-committed'(action: CandidatePoolAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:255`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:219`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationdatasets-imported--emit"></a>

#### `prompt-optimization/datasets-imported` — emit

Announce one human-authorized dataset import after the Study and immutable manifests commit.

```ts cordis-catalog
/**
 * Announce one human-authorized dataset import after the Study and immutable manifests commit.
 * @param payload.agent - exact live Agent whose Session owns the import event.
 * @param payload.action - redacted durable import action.
 * @mode emit
 */
'prompt-optimization/datasets-imported'(payload: { agent: Agent; action: DatasetImportAction }): void
```

Types: [Agent](core.md)

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:203`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationdirective-committed--emit"></a>

#### `prompt-optimization/directive-committed` — emit

Announce one evidence-grounded continuation directive after its durable commit.

```ts cordis-catalog
/**
 * Announce one evidence-grounded continuation directive after its durable commit.
 * @param action - validated directive action returned to the caller.
 * @mode emit
 */
'prompt-optimization/directive-committed'(action: ContinuationDirectiveAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:236`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationepisode-committed--emit"></a>

#### `prompt-optimization/episode-committed` — emit

Announce one bounded CandidatePool Episode after its durable revision commit.

```ts cordis-catalog
/**
 * Announce one bounded CandidatePool Episode after its durable revision commit.
 * @param action - validated Episode action returned to the caller.
 * @mode emit
 */
'prompt-optimization/episode-committed'(action: EpisodeAction): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:242`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

<a id="prompt-optimizationevaluation-settled--emit"></a>

#### `prompt-optimization/evaluation-settled` — emit

Announce one terminal evaluation settlement after public result and budget facts commit. Protected settlements expose only their deterministic Gate decision, never protected metrics or evidence.

```ts cordis-catalog
/**
 * Announce one terminal evaluation settlement after public result and budget facts commit.
 * Protected settlements expose only their deterministic Gate decision, never protected metrics or evidence.
 * @param settlement - validated terminal evaluation result.
 * @mode emit
 */
'prompt-optimization/evaluation-settled'(settlement: EvaluationSettlement): void
```

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:269`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:262`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:230`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)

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

Source: [`packages/prompt-optimization/prompt-optimization/src/index.ts:210`](../../packages/prompt-optimization/prompt-optimization/src/index.ts)
<!-- END GENERATED cordis-surface -->
