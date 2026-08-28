# @deepseek-ai/dsh-tool-prompt-optimization

English | [中文](README.zh.md)

Controller-aware model Consumer for [`ctx.promptOptimization`](../prompt-optimization/README.md). It registers one system-prompt policy and six tools: `prompt_optimization_observe`, `prompt_optimization_hypothesis`, `prompt_optimization_experiment`, `prompt_optimization_directive`, `prompt_optimization_request_gate`, and `prompt_optimization_recover`.

Every tool requires the calling Agent supplied by the Harness tool pipeline. No schema accepts Session id, Goal id, Lease id, Lease generation, executable, working directory, or Artifact Store path. The Service Provider derives authority from the exact live Agent and current Goal. Observation returns `controller.status` as `owned`, `unbound`, or `held_by_other`, plus the active generation when bound. Writes, Gate requests, and recovery are executable only for an `owned` Controller with an active Goal; otherwise guidance directs the model to request human `attach` or `transfer`.

`prompt_optimization_hypothesis` validates a caller-owned hypothesis identity, positive safe revision, retry-stable idempotency key, in-Study evidence references, and rationale. `propose` and `revise` require statement, falsification condition, and target clusters; `retire` rejects those fields.

`prompt_optimization_experiment` accepts exactly one `open_episode`, `materialize_candidate`, `screen_candidate`, `select_candidates`, `evaluate_candidate`, `select_finalist`, or `evaluate_finalist` operation. Episodes bind one Hypothesis to a Candidate limit. Materialization validates ordered parents and bounded Prompt content, then returns Candidate lineage, Episode ordinal, immutable Prompt Artifact identity, one committed `candidates` unit, and the revision transition. Screen requires `opt-train-screen-v1` and optionally accepts `evidence_grade: advisory | authoritative`; omission requests authoritative evidence. Advisory Screen evidence is observable but cannot change Candidate lifecycle or unlock Top-K. Selection requires a shortlisted Candidate and `selection-v1`; Pareto finalist selection follows all completed authoritative opt_val runs, and authoritative `dev-v1` independently decides Gate eligibility. Other operations reject `evidence_grade`. Evaluation results return the durable Run, scope, attempt, process-local Harness Job identity, all reserved resources, and frozen non-secret evaluator metadata.

`prompt_optimization_directive` records exactly one evidence-grounded continuation, hypothesis reframe, domain switch, or exhaustion decision after an unsuccessful Episode. Unfinished work for the source Hypothesis blocks the decision. After the Episode settles unsuccessfully, the source Hypothesis cannot be reopened, revised, or retired until this tool records its directive; an independent Hypothesis remains actionable. Non-terminal directives return a recommended next action without performing it. `mark_exhausted` requires an empty target-cluster list and succeeds only when the Kernel proves that no smallest complete funnel fits the remaining hard budgets; the result includes the public exhaustion Certificate.

`prompt_optimization_request_gate` is a separate non-concurrency-safe tool for the sole gate-ready finalist. It accepts only Study, revision, idempotency key, Candidate, in-Study aggregate evidence references, and rationale. The paired Gate policy asks the human before this tool body runs, so denial or an unavailable approval channel cannot reserve `gate_requests`, `protected_runs`, or `model_calls`. The evaluator route, protected manifest, samples, expected outputs, thresholds, decision logic, and promotion write remain deployment- or Kernel-owned and cannot be overridden through the tool.

`prompt_optimization_recover` is a separate non-concurrency-safe tool for one observed recoverable Evaluation Run. It cannot select a Candidate or profile, reserve another budget unit, or recover while the recorded Job is still active. After any Screen, Selection, dev, protected Gate, or recovery launch, guidance tells the model to collect the returned Job once with `job_output` when blocked and then re-observe before choosing another research action. A closed CandidatePool, missing Pareto finalist, rejected dev finalist, or protected veto requires one directive before the Agent starts another research branch. The autonomous admission policy can then schedule a fresh Goal Round; it never lets this tool chain the next mutation internally.

## Model Experience

### Controller-aware Evaluation and Gate guidance

#### What the model sees

Every request in the plugin scope says to observe before each write, proceed only with executable authority, submit one atomic Hypothesis, CandidatePool, Candidate, Evaluation, directive, Gate, or recovery action, and re-observe after each committed or settled fact. The guidance distinguishes a durable Evaluation Run from its process-local Harness Job, distinguishes Selection evidence from protected Gate authority, and tells the model that a Gate needs one-shot human approval before private execution.

#### Token effect

Small fixed input cost per request while the plugin is active.

#### KV Cache effect

Prefix-stable while the plugin scope and guidance text are unchanged. Activation or disposal may invalidate reuse from this prompt section.

### Tool schemas

#### What the model sees

The generated [Prompt Optimization tool schemas](../../../docs/tool-catalog.md#deepseek-aidsh-tool-prompt-optimization). Observation schema version 11 contains aggregate Study facts, checkpoint, Episode, and Candidate identities, Screen Top-K and Pareto rankings, durable Screen, Selection, dev, and protected summaries, causal entries, finalist decisions, directives, optional promotion and public Completion Certificate identity, hard-budget counters, caller-relative Controller status, and `execute` or `suggest_only` authority. Candidate Prompt content appears only as the explicit input to materialization and remains in Session Tool history. Protected results expose only run identity, public execution metadata, budget state, pass or veto reason, decision hash, promotion identity, and public Certificate hashes; they omit protected manifest identity, samples, expected outputs, per-call outputs, metrics, evidence, thresholds, and local paths.

#### Token effect

Fixed schema cost on every request where the tools are visible. Candidate materialization adds variable input tokens proportional to the bounded Prompt text; observations grow with aggregate clusters, hypotheses, Candidates, Evaluations, counters, and public references.

#### KV Cache effect

Prefix-stable while tool definitions and visibility are unchanged. Tool calls and results append after the reusable request prefix.

### Observation and action results

#### What the model sees

Pretty-printed JSON containing blind aggregate Study facts, one committed Hypothesis, CandidatePool, Candidate, or directive action, or one started Evaluation attempt. Screen, Selection, and dev Job output may expose aggregate metrics and ordinary evidence references. Protected Job output and the following observation expose only terminal status, pass or veto, stable reason code, decision hash, promotion state, budget settlement, revision, and the public Certificate after a pass. A successful `mark_exhausted` result and its terminal observation expose only reason codes, insufficient budget names, audit hashes, and Certificate identity, not private requirement amounts. Guidance requires `get_goal` followed by `update_goal complete` for either terminal Certificate; the separate completion policy revalidates it.

#### Token effect

Variable result cost proportional to the current aggregate state and action metadata. Results remain in Session history until another configured subsystem compacts them.

#### KV Cache effect

Append-only; new results follow the reusable request prefix and do not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

- **Gate approval is one-shot** — every protected Gate request asks independently; no reusable grant is persisted.
- **No writable product preset exists** — autonomous multi-round execution is available in the development example, but product packaging, defaults, lifecycle support, and upgrade policy remain undecided.
- **Aggregate arrays are not paginated** — trusted Study construction must keep version-11 observations within the Provider output cap.
- **Deterministic checks do not ensure research quality** — they protect authority, references, bounds, lifecycle, budget, protected-data isolation, and promotion monotonicity rather than judging a hypothesis or Prompt.
