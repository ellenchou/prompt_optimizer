# @deepseek-ai/dsh-prompt-optimization

English | [中文](README.zh.md)

Service Definition for human-authorized Workspace dataset import, blind Prompt Optimization Study observation, human-controlled Controller Lease mutations, atomic Hypothesis and CandidatePool writes, asynchronous Screen, Selection, and independent dev Evaluation, continuation directives, approved protected Gate requests, and certificate-backed Goal completion authorization. `PromptOptimizationService` exposes `listDatasetSources(agent, request)`, `previewDatasetImport(agent, request)`, `commitDatasetImport(agent, request)`, `observe(agent, request)`, `commitControllerLease(agent, request)`, `commitHypothesis(agent, request)`, `commitExperiment(agent, request)`, `commitDirective(agent, request)`, `requestGate(agent, request)`, `recoverEvaluation(agent, request)`, and `authorizeGoalCompletion(agent, request)`; every method requires the exact live Harness Agent so a Provider derives Session and current Goal identity instead of accepting those fields from a model or command argument.

Dataset discovery returns bounded Workspace-relative `.jsonl` names, sizes, and short-lived opaque handles. Preview consumes exactly one handle for each `opt_train`, `opt_val`, `dev`, and `protected` split, validates the supported records and cross-split overlap, freezes the selected bytes and trusted Study template, and returns only counts, hashes, issues, overlap summaries, and a minimum-budget estimate. Commit accepts the preview identity, its full source fingerprint, and a retry-stable idempotency key; success creates revision 1, stores immutable private manifest Artifacts, and returns a redacted `DatasetImportAction`. Opaque handles, source fingerprints, absolute paths, raw samples, expected outputs, and protected content are not public projection fields.

`ControllerLeaseRequest` is a revision-fenced `acquire`, `transfer`, or `release` mutation with a retry-stable idempotency key. `ControllerLeaseAction` records the Lease identity and generation, bound Session and Goal, resulting status, and exact Study revision transition. The Local Provider records each accepted action once as `prompt-optimization/controller-change` in the bound Session before emitting `prompt-optimization/controller-lease-committed`.

`HypothesisRequest` is a discriminated union over `propose`, `revise`, and `retire`. Every operation requires the Study revision, a retry-stable idempotency key, a caller-owned `HypothesisId`, in-Study evidence references, and a non-sensitive rationale. `propose` and `revise` also require a statement, rejection condition, and target cluster identities; `retire` accepts none of those replacement fields. A successful `HypothesisAction` records the authorizing Controller Lease and exact revision transition.

`ExperimentRequest` permits `open_episode`, `materialize_candidate`, `screen_candidate`, `select_candidates`, `evaluate_candidate`, `select_finalist`, and `evaluate_finalist`. An Episode binds a mutable Hypothesis to a Candidate limit. Materialization returns the Kernel-generated Candidate identity, Episode ordinal, lineage, immutable Prompt Artifact identity, one committed `candidates` budget unit, the authorizing Lease, and the exact revision transition. `opt-train-screen-v1` produces empirical Screen evidence; deterministic `select_candidates` either commits at least two Top-K survivors or closes the Episode with an empty shortlist. `selection-v1` accepts only shortlisted Candidates and produces opt_val evidence from three to five paired repeats. `select_finalist` applies deterministic Pareto ranking, and `dev-v1` uses the same repeat range to make the independent eligibility decision that alone can create a `gate_ready` Candidate. `EvaluationAction` returns the durable Run, scope, profile, attempt, all reserved hard resources, process-local Harness Job identity, and frozen evaluator metadata, including an optional deployment-owned temperature.

`ContinuationDirectiveRequest` records exactly one evidence-grounded `continue`, `reframe_hypothesis`, `switch_domain`, or `mark_exhausted` decision for a settled unsuccessful Episode. Unfinished work for the same source Hypothesis blocks the directive. After an unsuccessful Episode settles, the source Hypothesis cannot be reopened, revised, or retired until its directive is recorded; another Hypothesis remains independent. Non-terminal directives name a recommended next operation but perform no automatic Hypothesis, Episode, Candidate, Evaluation, Gate, or promotion write. `mark_exhausted` additionally requires every other Episode to be terminal and the Kernel to prove that the smallest valid complete funnel cannot fit the remaining hard budgets; the same transaction moves the Study to `exhausted` and issues an exhaustion Completion Certificate.

`GateRequest` names the sole `gate_ready` Candidate under the same revision, idempotency, evidence, rationale, Controller, and Goal rules. The `protected-v1` action runs three to five paired repeats and exposes the sample and repeat counts plus the frozen evaluator route, but not protected manifest identity, samples, expected outputs, thresholds, metrics, or evidence. A completed protected `EvaluationSettlement` exposes only pass or veto, a stable reason code, repeat count, decision hash, promotion flag, budgets, and revision transition. A pass atomically records one `PromotionSummary` and one promotion `CompletionCertificate`, marks the Candidate `promoted`, and moves the Study to `completed`; a veto marks the Candidate `vetoed` and returns the Study to `exploring`. Promotion Certificate validation follows the passing Gate referenced by the promotion and retains earlier veto decisions as history. The separate exhaustion Certificate binds its directive, source Episode and Hypothesis, deterministic reason codes, insufficient budget names, Goal objective, budget audit, and Artifact manifest.

`EvaluationRecoveryRequest` starts another Harness Job attempt only for a durable non-terminal run whose recorded process-local Job is absent. Recovery retains the Evaluation Run, frozen identities, completed private calls, and original budget reservations, increments the attempt, and does not repeat already durable work. A pre-dispatch protected failure commits the approved `gate_requests` unit but releases `protected_runs` and unused model calls; a bound protected failure also commits the `protected_runs` unit and releases only unconsumed calls.

`Observation` schema version 11 contains the objective, checkpoint Prompt Artifact identity, aggregate metrics, failure clusters, sanitized hypotheses, CandidatePool Episodes and rankings, Candidate frontier, durable Evaluation summaries, opt_val causal entries, dev finalist decisions, continuation directives, optional promotion and Completion Certificate, hard-budget counters, caller-relative Controller status, dynamically derived action authority, opaque public Artifact references, and explicit negative protection flags. Ordinary evaluations expose decision-grade aggregates while complete metrics remain in evidence Artifacts. Protected summaries omit aggregate metrics, evidence references, manifest identity, samples, expected outputs, and per-call outputs; they expose only lifecycle, aggregate pass/veto reason, decision hash, promotion state, and budget settlement.

The invariant companion checks revisions, Lease generations, budget arithmetic and reservation totals, blind protection flags, Episode and CandidatePool relationships, Candidate lineage and Prompt identity, Evaluation/Candidate relationships, causal and finalist evidence, one directive per Episode, deterministic exhaustion Certificate consistency, Gate-ready authority, protected decision semantics, atomic promotion identity, terminal settlement fields, and the unique matching Session Events required by Controller and Evaluation Job capability events.

## Model Experience

### Blind observation and mutation service

#### What the model sees

Nothing directly. A Consumer such as [`dsh-tool-prompt-optimization`](../tool-prompt-optimization/README.md) decides how validated observations and actions enter model context.

#### Token effect

No direct token cost. A Consumer owns the schema and result tokens for its projection.

#### KV Cache effect

No direct invalidation. A Consumer owns any request-prefix or append-only history change.

## Known Limitations and Deferred Work

- **Recovery is explicit** — the caller may recover only after the process-local Harness Job is absent; the current slice does not automatically scan and restart lost runs.
- **Controller ownership is single-writer and human-operated** — no automatic handoff, expiration, or multi-controller mode exists.
- **Natural-language quality receives structural validation only** — deterministic code checks bounded non-trivial text and references but does not judge hypotheses or Candidate Prompts semantically.
- **Observation schema version 11 and action schema version 1 have no compatibility layer** — this pre-release interface evolves by coordinated replacement.
