# @deepseek-ai/dsh-tool-prompt-optimization

English | [中文](README.zh.md)

Controller-aware model Consumer for [`ctx.promptOptimization`](../prompt-optimization/README.md). It registers one system-prompt policy and four tools: `prompt_optimization_observe`, `prompt_optimization_hypothesis`, `prompt_optimization_experiment`, and `prompt_optimization_recover`.

Every tool requires the calling Agent supplied by the Harness tool pipeline. No schema accepts Session id, Goal id, Lease id, Lease generation, executable, working directory, or Artifact Store path. The Service Provider derives authority from the exact live Agent and current Goal. Observation returns `controller.status` as `owned`, `unbound`, or `held_by_other`, plus the active generation when bound. Writes and recovery are executable only for an `owned` Controller with an active Goal; otherwise guidance directs the model to request human `attach` or `transfer`.

`prompt_optimization_hypothesis` validates a caller-owned hypothesis identity, positive safe revision, retry-stable idempotency key, in-Study evidence references, and rationale. `propose` and `revise` require statement, falsification condition, and target clusters; `retire` rejects those fields.

`prompt_optimization_experiment` accepts exactly one `materialize_candidate`, `screen_candidate`, or `evaluate_candidate` operation. Materialization validates the Hypothesis, ordered parents, 10 to 131072 UTF-8 bytes of Prompt content, evidence, and rationale, then returns Candidate lineage, immutable Prompt Artifact identity, one committed `candidates` unit, and the revision transition. Screening validates a materialized Candidate and `static-v1`. Selection validates a successfully screened Candidate and `selection-v1`. Evaluation results return the durable Run, scope, attempt, process-local Harness Job identity, all reserved resources, and frozen checkpoint, manifest, and evaluator identities for Selection.

`prompt_optimization_recover` is a separate non-concurrency-safe tool for one observed recoverable Evaluation Run. It cannot select a Candidate or profile, reserve another budget unit, or recover while the recorded Job is still live. After a Screen, Selection, or recovery launch, guidance tells the model to collect the returned Job once with `job_output` when blocked and then re-observe before choosing another research action.

## Model Experience

### Controller-aware Evaluation guidance

#### What the model sees

Every request in the plugin scope says to observe before each write, proceed only with executable authority, submit one atomic hypothesis, Candidate, Screen, Selection, or recovery action, and re-observe after each committed or settled fact. The guidance distinguishes a durable Evaluation Run from its process-local Harness Job and states that `static-v1` is structural evidence while `selection-v1` is a non-protected paired quality comparison, neither of which authorizes promotion.

#### Token effect

Small fixed input cost per request while the plugin is active.

#### KV Cache effect

Prefix-stable while the plugin scope and guidance text are unchanged. Activation or disposal may invalidate reuse from this prompt section.

### Tool schemas

#### What the model sees

The generated [Prompt Optimization tool schemas](../../../docs/tool-catalog.md#deepseek-aidsh-tool-prompt-optimization). Observation schema version 5 contains aggregate Study facts, checkpoint and Candidate identities, durable Screen and Selection summaries, used/reserved/remaining hard-budget counters, caller-relative Controller status, and `execute` or `suggest_only` authority. Candidate Prompt content appears only as the explicit input to materialization and remains in Session Tool history. Selection results expose frozen hashes, evaluator identity, budget reservations, and aggregate metrics, never trusted inputs, expected outputs, per-call outputs, or evaluation prompts.

#### Token effect

Fixed schema cost on every request where the tools are visible. Candidate materialization adds variable input tokens proportional to the bounded Prompt text; observations grow with aggregate clusters, hypotheses, Candidates, Evaluations, counters, and references.

#### KV Cache effect

Prefix-stable while tool definitions and visibility are unchanged. Tool calls and results append after the reusable request prefix.

### Observation and action results

#### What the model sees

Pretty-printed JSON containing blind aggregate Study facts, one committed hypothesis or Candidate action, or one started Evaluation attempt. Job output and the following observation expose only terminal status, aggregate metrics, stable reason codes, budget settlement, and opaque evidence references.

#### Token effect

Variable result cost proportional to the current aggregate state and action metadata. Results remain in Session history until another configured subsystem compacts them.

#### KV Cache effect

Append-only; new results follow the reusable request prefix and do not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

- **Selection is not a promotion Gate** — `selection-v1` evaluates trusted non-protected samples; protected evaluation, Gate, promotion, and completion remain absent.
- **No writable product preset exists** — the tools remain in the development example until the autonomous loop and remaining deterministic governance capabilities exist.
- **Aggregate arrays are not paginated** — trusted Study construction must keep version-5 observations within the Provider output cap.
- **Deterministic checks do not ensure research quality** — they protect authority, references, bounds, lifecycle, budget, and data exposure rather than judging a hypothesis or Prompt.
