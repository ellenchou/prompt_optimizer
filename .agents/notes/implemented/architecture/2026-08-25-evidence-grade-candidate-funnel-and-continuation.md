# Agent Note: Evidence-grade Candidate funnel and continuation directives

Status: implemented

English | [中文](2026-08-25-evidence-grade-candidate-funnel-and-continuation.zh.md)

## Problem

A single Candidate with one structural Screen cannot support autonomous Prompt Optimization. The research loop needs bounded Candidate diversity, inexpensive empirical screening, repeated non-protected comparison, deterministic multi-objective selection, independent development evidence, and an explicit response when no Candidate is promotable. These stages must not expose trusted samples or let a model supply scores, thresholds, ranking, eligibility, protected decisions, or promotion instructions.

The Harness Agent must remain the strategic router. Encoding the funnel as a fixed workflow would hide research choices, make failure branches implicit, and combine independently auditable mutations into one execution path.

## Decision

SQLite schema version 16 and Observation schema version 11 represent the Candidate funnel as explicit durable facts. One Episode binds a mutable Hypothesis to a candidate limit between two and eight. Candidate materialization assigns a stable Episode-local ordinal and preserves content-addressed Prompt identity and parent lineage. At most one `open` Episode exists for a Hypothesis, while independent Hypotheses may own separate unfinished Episodes.

Each Candidate first runs `opt-train-screen-v1` against a deployment-owned opt_train manifest with one paired checkpoint/Candidate repeat. The Kernel freezes the evaluator route, reserves `episodes`, `model_calls`, and `screening_samples`, checkpoints private outputs, computes Boundary F1, exact match, hard validity, combined score, regression counts, and deterministic utility, and records a pass or reject reason. `static-v1` remains an internal deterministic test profile.

After every Candidate in the Episode reaches a terminal Screen state, `select_candidates` ranks passing Candidates by deterministic utility, target and overall combined-score gain, Prompt byte size, and Candidate identity. The configured Top-K becomes `shortlisted`. Fewer than two survivors closes the Episode atomically with an empty shortlist and reason-coded rankings, so no open CandidatePool remains stranded.

Every shortlisted Candidate runs paired `selection-v1` calls on the trusted opt_val split. The Kernel requires three to five paired repeats and computes their means, sample standard deviation, SEM, confidence bounds, hard-validity and parse-failure facts, and fixed-badcase and new-regression counts. Settlement changes only `shortlisted` to `evaluated` and derives an opt_val-only Causal Ledger entry; dev and protected evidence never enter that ledger.

`select_finalist` applies deployment-owned safety floors and deterministic Pareto dominance over target combined-score lower bound, overall combined-score lower bound, badcase recovery rate, and Prompt growth. It records the frontier, ranking, rejection reasons, and at most one `finalist`. No acceptable Candidate closes the Episode without a finalist.

The finalist runs `dev-v1` on an independent manifest with three to five paired repeats. The eligibility policy combines opt_val and dev confidence bounds, hard-validity and parse-failure constraints, adaptive low/mid/high bands, high-band hysteresis, and a bounded late-round exception. An eligible decision is the only path from `finalist` to `gate_ready`; rejection changes the Candidate to `ineligible` and closes the Episode. Protected evaluation requires the same three-to-five paired-repeat range and remains a later human-approved veto and is excluded from Screen, Top-K, Pareto, dev eligibility, and ordinary causal evidence.

## Continuation ownership

A settled unsuccessful Episode accepts one revision-fenced `continue`, `reframe_hypothesis`, `switch_domain`, or `mark_exhausted` directive. The request must cite aggregate CandidatePool, opt_val causal, or finalist evidence belonging to that Episode. The Kernel persists the directive, its source Hypothesis and Episode, target clusters, evidence references, rationale, recommended next action, Controller identity, and revision transition, but it never executes the recommended Hypothesis or Episode mutation.

An unfinished Episode for the same source Hypothesis blocks a direction change. After an unsuccessful Episode settles, the missing directive blocks another Episode for that Hypothesis and blocks revising or retiring it. An unfinished Episode for another Hypothesis does not block the directive or independent work because it represents a separate research branch. Any active Evaluation still blocks Study mutation globally. The Agent must re-observe after the directive and decide whether to issue the next atomic action.

## Harness routing and presentation

Every mutation and Evaluation settlement returns control to the Harness Agent. The Agent observes current authority and evidence, chooses one Tool, waits for a returned Harness Job only when blocked, and observes again after settlement. The Local Provider coordinates subprocess and Job lifecycle but does not choose Candidates or automatically advance stages. The Web plugin reconstructs Episode, ranking, causal, finalist, directive, and budget summaries from Session records without becoming a workflow controller or reading private storage.

## Verification

Python tests cover Candidate limits and ordinals, opt_train Screen scoring and budgets, deterministic Top-K and atomic insufficient-survivor closure, shortlisted-only Selection, K-repeat statistics, Causal Ledger isolation, Pareto ranking, independent dev eligibility and rejection, adaptive bands and hysteresis, directive evidence scope, idempotency, same-Hypothesis blocking, unrelated-Hypothesis independence, and protected-data exclusion. TypeScript tests cover closed request and result parsing, branded identities, lifecycle invariants, exact Agent and Goal binding, Job ordering and recovery, Tool validation, Session Events, and Web projection.

The keyless, snapshot, and Web replay scenarios execute the two-Candidate success path through revision 22 and verify six Evaluation Jobs, deterministic ranking and eligibility facts, budget accounting, promotion, and private-data exclusion. The credentialed real-model scenario accepts only evidence-grounded Screen closure, Pareto closure, dev rejection, protected veto, or promotion; every unsuccessful settled Episode records a continuation directive.

## Alternatives considered

**Encode the funnel as one workflow.** Rejected because Candidate generation, screening, ranking, evaluation, continuation, and Gate entry are strategic decisions with distinct evidence and failure states. Returning control after each atomic action keeps the Agent autonomous and every transition visible.

**Let the Agent rank Candidates or calculate confidence thresholds.** Rejected because model-generated arithmetic and threshold choices are neither deterministic nor deployment-governed. The Kernel computes metrics and policy decisions from trusted inputs.

**Reuse opt_val for dev eligibility.** Rejected because a research loop can adapt to model-visible opt_val evidence. An independent dev split provides a separate non-protected check before protected evaluation.

**Use a scalar score instead of Pareto selection.** Rejected because target improvement, overall quality, recovered badcases, and Prompt growth encode distinct trade-offs. Pareto filtering preserves non-dominated options before deterministic tie-breaking.

**Allow any unfinished Episode to block continuation.** Rejected because unrelated Hypotheses are independent research branches. Only unfinished work for the directive's source Hypothesis makes its next direction ambiguous.

**Automatically execute the directive.** Rejected because a directive is a durable strategic decision, not authority to mutate another Hypothesis or start another Episode. A new observation and a separate Tool call preserve revision fencing and auditability.

## Consequences

The development composition can evaluate a bounded Candidate set with empirical Screen evidence, repeated opt_val statistics, deterministic Pareto selection, independent dev eligibility, and protected promotion while keeping raw evaluation data private and budgets durable. Failed Episodes terminate cleanly and leave an explicit evidence-grounded continuation record instead of silently stalling.

The [Completion Certificate and Goal policy](2026-08-26-promotion-completion-certificate-and-goal-policy.md) authorizes both terminal outcomes, and [autonomous multi-round continuation with exhaustion certification](2026-08-27-autonomous-multi-round-exhaustion-certificate.md) turns recorded directives into later Agent-selected rounds without executing them inside the Kernel. The repository still does not publish a writable product Prompt Optimizer preset or Bundle.
